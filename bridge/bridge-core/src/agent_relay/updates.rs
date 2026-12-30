//! Keeps the person's Codex and Claude Code current. The models a run can pick
//! are the ones the installed program lists, so an old program means old models.
//!
//! Each copy is updated the way it came. Where that can't be done, or leaves a
//! copy of Codex old, Spectra's own copy takes over (`own_codex.rs`). Nothing is
//! updated while a program works, and none starts while one is being replaced.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::Duration;

use semver::Version;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::io::{AsyncRead, AsyncReadExt as _};
use tokio::process::Command;
use tokio::sync::Notify;

use super::copies::{self, Came, Copy, Places, package};
use super::releases::{self, Release};
use super::{own_codex, standing};
use crate::code::model::{Agent, now};
use crate::locks::Locked as _;

pub(crate) const AGENTS: [Agent; 2] = [Agent::Codex, Agent::Claude];

const MINUTE: i64 = 60_000;
const HOUR: i64 = 60 * MINUTE;
const DAY: i64 = 24 * HOUR;
/// Starting the computer is not slowed.
const FIRST: Duration = Duration::from_secs(60);
/// How often it is seen whether something is due. Costs next to nothing.
const TICK: Duration = Duration::from_secs(10 * 60);
/// How often the makers are asked for their newest, and after they didn't answer.
const LOOKS: i64 = 4 * HOUR;
const LOOKS_AFTER_NONE: i64 = HOUR;
/// Someone who releases every day never lets a release get a day old.
const LONGEST_BEHIND: i64 = 3 * DAY;
/// A failed update is tried once more, this much later.
const AGAIN_AFTER: i64 = 6 * HOUR;
const MOST_TRIES: u32 = 2;
/// An installer is never closed: half done, it leaves a program that doesn't start.
/// After this long nobody waits for it any more.
const LONGEST: Duration = Duration::from_secs(15 * 60);
/// How long an update that was asked for waits for work to end.
const WAITS_FOR_WORK: Duration = Duration::from_secs(60 * 60);
/// What an updater said last is what tells why it failed.
const TAIL: usize = 16 * 1024;

/* ------------------------------------------------ Who runs, and who may start */

#[derive(Default)]
struct Gate {
    up: [usize; 2],
    held: [bool; 2],
}

fn gate() -> &'static (Mutex<Gate>, Condvar) {
    static GATE: OnceLock<(Mutex<Gate>, Condvar)> = OnceLock::new();
    GATE.get_or_init(Default::default)
}

/// One of these for each program that Spectra started, for as long as it is open.
pub(crate) struct Up(Agent);

impl Up {
    /// Waits while the program is being replaced. Call it where a thread may wait.
    pub fn come(agent: Agent) -> Self {
        let (gate, free) = gate();
        let mut gate = gate.locked();
        while gate.held[agent as usize] {
            gate = free.wait(gate).unwrap_or_else(|poisoned| poisoned.into_inner());
        }
        gate.up[agent as usize] += 1;
        Self(agent)
    }
}

impl Drop for Up {
    fn drop(&mut self) {
        gate().0.locked().up[self.0 as usize] -= 1;
    }
}

/// Whether the program is being replaced now, so a start waits.
pub(crate) fn held(agent: Agent) -> bool {
    gate().0.locked().held[agent as usize]
}

pub(crate) fn waits_line(agent: Agent) -> String {
    format!("{} is being updated. This starts as soon as that is done.", agent.name())
}

struct Hold(Agent);

impl Hold {
    /// None while one is open.
    fn take(agent: Agent) -> Option<Self> {
        let mut gate = gate().0.locked();
        let free = gate.up[agent as usize] == 0 && !gate.held[agent as usize];
        gate.held[agent as usize] |= free;
        // Not `then_some`: a hold made only to be thrown away would let go of the gate it stands in.
        if free { Some(Self(agent)) } else { None }
    }
}

impl Drop for Hold {
    fn drop(&mut self) {
        let (gate, free) = gate();
        gate.locked().held[self.0 as usize] = false;
        free.notify_all();
    }
}

/* ------------------------------------------------------------ What is known */

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Known {
    newest: Option<Version>,
    /// When that came out, or when it was first seen.
    out: i64,
    looked_at: i64,
    look_failed_at: i64,
    /// Since when there has been something newer than what is here.
    behind_since: i64,
    /// A model someone chose is only in a newer version.
    wanted: bool,
    tried: Option<Tried>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Tried {
    version: Version,
    times: u32,
    at: i64,
    why: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
enum Doing {
    #[default]
    Nothing,
    /// Asked for, and waiting for work to end.
    Waiting,
    Updating,
    /// Nobody waits for the installer any more, but it is still there.
    Stuck,
}

#[derive(Default)]
struct State {
    known: [Known; 2],
    doing: [Doing; 2],
}

fn file(places: &Places) -> Option<PathBuf> {
    Some(places.own.as_ref()?.join("programs").join("updates.json"))
}

fn state() -> &'static Mutex<State> {
    static STATE: OnceLock<Mutex<State>> = OnceLock::new();
    STATE.get_or_init(|| {
        let kept = if cfg!(test) { None } else { file(&Places::here()).and_then(|file| std::fs::read(file).ok()) };
        let known = kept.and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
        Mutex::new(State { known, doing: Default::default() })
    })
}

/// Changes what is known and writes it down.
fn change<T>(agent: Agent, act: impl FnOnce(&mut Known) -> T) -> T {
    let (done, changed, all) = {
        let mut state = state().locked();
        let before = state.known[agent as usize].clone();
        let done = act(&mut state.known[agent as usize]);
        (done, before != state.known[agent as usize], state.known.clone())
    };
    if changed {
        if !cfg!(test) && let Some(file) = file(&Places::here()) {
            write_json(&file, &all);
        }
        standing::changed();
    }
    done
}

fn known(agent: Agent) -> Known {
    state().locked().known[agent as usize].clone()
}

fn doing(agent: Agent) -> Doing {
    state().locked().doing[agent as usize]
}

/// One update of a program at a time.
fn claim(agent: Agent) -> bool {
    let free = {
        let doing = &mut state().locked().doing[agent as usize];
        let free = *doing == Doing::Nothing;
        if free {
            *doing = Doing::Updating;
        }
        free
    };
    if free {
        standing::changed();
    }
    free
}

fn is_doing(agent: Agent, doing: Doing) {
    state().locked().doing[agent as usize] = doing;
    standing::changed();
}

/// Beside and then in place, so a reader never finds half of it.
pub(super) fn write_json(path: &Path, value: &impl Serialize) {
    let Some(folder) = path.parent() else { return };
    let beside = path.with_extension(format!("{}.new", &crate::code::model::new_id()[..8]));
    let written = std::fs::create_dir_all(folder).and_then(|()| std::fs::write(&beside, serde_json::to_vec(value).unwrap_or_default())).and_then(|()| std::fs::rename(&beside, path));
    if written.is_err() {
        let _ = std::fs::remove_file(&beside);
    }
}

/// A test build changes nothing of the person's: only what is in a folder made for the test.
fn may_change() -> bool {
    !crate::edition::DEVELOPMENT || copies::test_folder().is_some()
}

/* ------------------------------------------------------------------- When */

/// Whether to update by itself now.
fn due(known: &Known, here: &Version, now: i64) -> bool {
    let Some(newest) = known.newest.as_ref().filter(|newest| *newest > here) else { return false };
    if let Some(tried) = known.tried.as_ref().filter(|tried| tried.version == *newest)
        && (tried.times >= MOST_TRIES || now - tried.at < AGAIN_AFTER) {
            return false;
        }
    known.wanted || now - known.out >= DAY || (known.behind_since > 0 && now - known.behind_since >= LONGEST_BEHIND)
}

/// Takes in what the maker says is newest.
fn seen(known: &mut Known, release: &Release, here: Option<&Version>, now: i64) {
    if known.newest.as_ref() != Some(&release.version) {
        known.newest = Some(release.version.clone());
        known.out = release.out.filter(|out| *out <= now).unwrap_or(now);
        // Another release: what went wrong with the one before says nothing of it.
        known.tried = None;
    }
    known.looked_at = now;
    known.look_failed_at = 0;
    is_here(known, here, now);
}

fn is_here(known: &mut Known, here: Option<&Version>, now: i64) {
    let behind = here.is_some_and(|here| known.newest.as_ref().is_some_and(|newest| newest > here));
    if !behind {
        known.behind_since = 0;
        known.wanted = false;
        known.tried = None;
    } else if known.behind_since == 0 {
        known.behind_since = now;
    }
}

fn nudge() -> &'static Notify {
    static NUDGE: OnceLock<Notify> = OnceLock::new();
    NUDGE.get_or_init(Notify::new)
}

/// The program doesn't know a model that was asked for. Its list is read again, and when there
/// is a newer version, that one doesn't wait its day.
pub(crate) fn unknown_model(agent: Agent) {
    change(agent, |known| {
        known.wanted = true;
        known.looked_at = 0;
    });
    standing::read_again(agent);
    nudge().notify_one();
}

/// For as long as Spectra runs.
pub async fn run_cli_updates() {
    tokio::time::sleep(FIRST).await;
    loop {
        if super::hub_enabled() {
            for agent in AGENTS {
                round(agent).await;
            }
            standing::note_programs().await;
        }
        tokio::select! {
            () = tokio::time::sleep(TICK) => {}
            // What refused the model is still ending.
            () = nudge().notified() => tokio::time::sleep(Duration::from_secs(20)).await,
        }
    }
}

async fn round(agent: Agent) {
    let Some(here) = copies_of(agent).await.and_then(|copies| copies::newest(&copies).and_then(|copy| copy.version.clone())) else { return };
    let known_before = known(agent);
    if now() - known_before.looked_at >= LOOKS && now() - known_before.look_failed_at >= LOOKS_AFTER_NONE {
        let _ = look(agent, Some(&here)).await;
    }
    change(agent, |known| is_here(known, Some(&here), now()));
    // Nobody works: the copies of Codex that were replaced can go.
    if agent == Agent::Codex && doing(agent) == Doing::Nothing && let Some(hold) = Hold::take(agent) {
        let _ = tokio::task::spawn_blocking(|| own_codex::tidy(&Places::here())).await;
        drop(hold);
    }
    if due(&known(agent), &here, now()) && may_change() && super::live_sessions() == 0 && claim(agent) {
        update(agent, false).await;
    }
}

async fn copies_of(agent: Agent) -> Option<Vec<Copy>> {
    tokio::task::spawn_blocking(move || copies::copies(agent, &Places::here())).await.ok()
}

async fn look(agent: Agent, here: Option<&Version>) -> Result<Release, String> {
    match releases::newest(agent, &Places::here()).await {
        Ok(release) => {
            change(agent, |known| seen(known, &release, here, now()));
            Ok(release)
        }
        Err(why) => {
            change(agent, |known| known.look_failed_at = now());
            Err(format!("Spectra couldn't ask for the newest {}: {why}.", agent.name()))
        }
    }
}

/* -------------------------------------------------------------------- How */

/// One updater to run.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Way {
    program: PathBuf,
    args: Vec<String>,
    env: Vec<(&'static str, PathBuf)>,
    /// Where its files are. While any of them runs they can't be replaced on Windows.
    files: Option<PathBuf>,
}

/// How this copy is updated from here. None: only its own app can, or nobody knows how.
fn way(agent: Agent, copy: &Copy, version: &Version, find: &dyn Fn(&str) -> Option<PathBuf>) -> Option<Way> {
    let package = package(agent);
    let exact = format!("{package}@{version}");
    let made = |program: PathBuf, args: &[&str]| Some(Way { program, args: args.iter().map(ToString::to_string).collect(), env: Vec::new(), files: None });
    // The manager beside the copy is the one that put it there.
    let manager = |name: &str| copy.cli.parent().and_then(|dir| copies::resolve_in(name, &[dir.to_path_buf()], &[])).or_else(|| find(name));
    match &copy.came {
        Came::Maker => {
            let mut way = made(copy.cli.clone(), &["update"])?;
            if agent == Agent::Codex {
                way.env.push(("CODEX_NON_INTERACTIVE", "1".into()));
                way.env.extend(codex_home(&copy.cli).map(|home| ("CODEX_HOME", home)));
            }
            Some(way)
        }
        Came::Npm { prefix } => {
            // Without its own prefix npm installs a second copy wherever its settings say.
            let mut way = made(manager("npm")?, &["install", "-g", "--prefix", &prefix.to_string_lossy(), "--no-fund", "--no-audit", &format!("--allow-scripts={package}"), &exact])?;
            let modules = if cfg!(windows) { prefix.join("node_modules") } else { prefix.join("lib").join("node_modules") };
            way.files = Some(modules.join(package));
            Some(way)
        }
        Came::Pnpm if agent == Agent::Claude => made(manager("pnpm")?, &["add", "-g", &format!("--allow-build={package}"), &exact]),
        Came::Pnpm => made(manager("pnpm")?, &["add", "-g", &exact]),
        Came::Bun { root } => {
            let mut way = made(manager("bun")?, &["add", "-g", "--trust", &exact])?;
            way.env.push(("BUN_INSTALL", root.clone()));
            Some(way)
        }
        Came::Volta => made(manager("volta")?, &["install", &exact]),
        Came::Yarn => made(manager("yarn")?, &["global", "add", &exact]),
        Came::Winget => {
            let id = if agent == Agent::Codex { "OpenAI.Codex" } else { "Anthropic.ClaudeCode" };
            made(find("winget")?, &["upgrade", "--id", id, "--exact", "--silent", "--disable-interactivity", "--accept-source-agreements", "--accept-package-agreements"])
        }
        Came::Scoop => made(manager("scoop")?, &["update", scoop_name(agent, &copy.cli).as_deref().unwrap_or(if agent == Agent::Codex { "codex" } else { "claude-code" })]),
        Came::Homebrew { brew, name, cask: true } => made(brew.clone(), &["upgrade", "--cask", name]),
        Came::Homebrew { brew, name, cask: false } => made(brew.clone(), &["upgrade", name]),
        // Claude Code knows most of the ways it can have come.
        Came::Unknown if agent == Agent::Claude => made(copy.cli.clone(), &["update"]),
        Came::App | Came::Ours | Came::Unknown => None,
    }
}

/// `<home>/packages/standalone/…`: the installer must be told when that isn't the usual one.
fn codex_home(cli: &Path) -> Option<PathBuf> {
    let real = std::fs::canonicalize(cli).ok()?;
    let packages = real.ancestors().find(|dir| dir.ends_with(Path::new("packages").join("standalone")))?;
    let home = packages.parent()?.parent()?.to_string_lossy().into_owned();
    Some(PathBuf::from(home.strip_prefix(r"\\?\").unwrap_or(&home)))
}

/// Scoop's shim names the app it is of: `path = "…\scoop\apps\<name>\current\…"`.
fn scoop_name(agent: Agent, cli: &Path) -> Option<String> {
    let shim = std::fs::read_to_string(cli.with_file_name(format!("{}.shim", agent.program()))).ok()?.replace('\\', "/");
    let name = shim.split("/apps/").nth(1)?.split('/').next()?;
    (!name.is_empty() && name.chars().all(|letter| letter.is_ascii_alphanumeric() || "-_.".contains(letter))).then(|| name.to_string())
}

/// Why it wasn't updated.
#[derive(Debug, PartialEq)]
enum Not {
    /// Spectra itself works in it. No failure: it is tried when that is done.
    Working,
    /// Another program on this computer has it open.
    Open(String),
    Failed(String),
}

/// Updates it now, for whoever claimed it. `asked`: the person pressed Update, so it waits for work to end.
async fn update(agent: Agent, asked: bool) {
    standing::note_programs().await;
    let done = updating(agent, asked).await;
    copies::forget_versions();
    let here = copies_of(agent).await.and_then(|copies| copies::newest(&copies).and_then(|copy| copy.version.clone()));
    change(agent, |known| {
        let failed = match &done {
            Err(Not::Failed(why) | Not::Open(why)) => Some((why.clone(), 1)),
            // Only who asked is told; by itself it is looked at again soon.
            Err(Not::Working) if asked => Some((format!("{} is working. Update it when that is done.", agent.name()), 0)),
            _ => None,
        };
        if let (Some((why, more)), Some(version)) = (failed, known.newest.clone()) {
            let before = known.tried.as_ref().filter(|tried| tried.version == version).map_or(0, |tried| tried.times);
            // However often it is pressed, it is still tried once more by itself.
            known.tried = Some(Tried { version, times: if asked { before.max(more) } else { before + more }, at: now(), why });
        }
        is_here(known, here.as_ref(), now());
    });
    if doing(agent) != Doing::Stuck {
        is_doing(agent, Doing::Nothing);
    }
    standing::note_programs().await;
    standing::read_again(agent);
}

async fn updating(agent: Agent, asked: bool) -> Result<(), Not> {
    let places = Places::here();
    let mut found = copies_of(agent).await.unwrap_or_default();
    found.sort_by(|a, b| b.version.cmp(&a.version));
    let here = found.first().and_then(|copy| copy.version.clone());
    let release = look(agent, here.as_ref()).await.map_err(Not::Failed)?;
    let there = |copies: &[Copy]| copies.iter().any(|copy| copy.version.as_ref() >= Some(&release.version));
    if there(&found) {
        return Ok(());
    }
    let find = |name: &str| copies::find_program(name);
    // The newest one that can be updated, whoever's it is.
    let way = found.iter().find_map(|copy| if copy.came == Came::Ours { Some(None) } else { way(agent, copy, &release.version, &find).map(Some) }).flatten();
    let mut why = format!("{} is updated by the app it came with.", agent.name());
    if let Some(way) = way {
        match in_place(agent, &way, asked).await {
            Ok(()) => {
                copies::forget_versions();
                if there(&copies_of(agent).await.unwrap_or_default()) {
                    return Ok(());
                }
                why = format!("What installed {} doesn't have version {} yet.", agent.name(), release.version);
            }
            // Codex has a way around both.
            Err(Not::Open(said) | Not::Failed(said)) if agent == Agent::Codex => why = said,
            Err(not) => return Err(not),
        }
    }
    if agent != Agent::Codex {
        return Err(Not::Failed(why));
    }
    is_doing(agent, Doing::Updating);
    own_codex::install(&places, &release).await.map_err(|own| Not::Failed(if own.starts_with("OpenAI has no") { why } else { own }))
}

/// Runs the updater while nothing else has the program open.
async fn in_place(agent: Agent, way: &Way, asked: bool) -> Result<(), Not> {
    // Codex and Claude Code can sit in one npm folder, and two installers in it stop each other.
    static ONE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _one = ONE.lock().await;
    let _hold = alone(agent, asked).await?;
    is_doing(agent, Doing::Updating);
    if let Some(files) = way.files.clone()
        && tokio::task::spawn_blocking(move || stays_open(&files)).await.unwrap_or(false) {
            return Err(Not::Open(format!("{} is open in another program. Close it there, then update.", agent.name())));
        }
    let mut command = Command::new(&way.program);
    let own = way.program.parent().filter(|dir| !dir.as_os_str().is_empty()).map(Path::to_path_buf);
    if let Ok(path) = std::env::join_paths(own.into_iter().chain(super::current_path_dirs())) {
        command.env("PATH", path);
    }
    for (name, _) in std::env::vars_os() {
        if name.to_str().is_some_and(crate::code::process::ours) {
            command.env_remove(name);
        }
    }
    command.args(&way.args).envs(way.env.iter().map(|(name, value)| (*name, value))).current_dir(std::env::temp_dir()).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let mut child = command.spawn().map_err(|error| Not::Failed(format!("The update of {} didn't start: {error}.", agent.name())))?;
    let (stdout, stderr) = (child.stdout.take(), child.stderr.take());
    let mut running = tokio::spawn(async move {
        let (said, complained) = tokio::join!(tail(stdout), tail(stderr));
        let well = child.wait().await.is_ok_and(|status| status.success());
        (well, format!("{said}\n{complained}"))
    });
    match tokio::time::timeout(LONGEST, &mut running).await {
        Ok(Ok((true, _))) => Ok(()),
        Ok(Ok((false, said))) => Err(why_not(agent, &said)),
        Ok(Err(_)) => Err(Not::Failed("Something went wrong on this computer.".into())),
        Err(_) => {
            is_doing(agent, Doing::Stuck);
            tokio::spawn(async move {
                let _ = running.await;
                copies::forget_versions();
                is_doing(agent, Doing::Nothing);
                standing::read_again(agent);
            });
            Err(Not::Failed(format!("The update of {} has been going for 15 minutes and isn't done.", agent.name())))
        }
    }
}

/// Holds the program once nothing works in it. Conversations nobody is in are closed; they go on where they were.
async fn alone(agent: Agent, asked: bool) -> Result<Hold, Not> {
    let until = tokio::time::Instant::now() + WAITS_FOR_WORK;
    loop {
        if asked || super::live_sessions() == 0 {
            crate::code::session::close_quiet(agent).await;
            if let Some(hold) = Hold::take(agent) {
                return Ok(hold);
            }
        }
        if !asked || tokio::time::Instant::now() >= until {
            return Err(Not::Working);
        }
        is_doing(agent, Doing::Waiting);
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
}

async fn tail(from: Option<impl AsyncRead + Unpin>) -> String {
    let Some(mut from) = from else { return String::new() };
    let (mut kept, mut part) = (Vec::new(), [0_u8; 4096]);
    while let Ok(read) = from.read(&mut part).await {
        if read == 0 {
            break;
        }
        kept.extend_from_slice(&part[..read]);
        if kept.len() > 2 * TAIL {
            kept.drain(..kept.len() - TAIL);
        }
    }
    String::from_utf8_lossy(&kept).into_owned()
}

/// What an updater's last words come to, in one plain line.
fn why_not(agent: Agent, said: &str) -> Not {
    let low = said.to_lowercase();
    let any = |words: &[&str]| words.iter().any(|word| low.contains(word));
    let name = agent.name();
    if any(&["ebusy", "eperm", "being used by another process", "text file busy", "etxtbsy"]) {
        return Not::Open(format!("{name} is open in another program. Close it there, then update."));
    }
    Not::Failed(if any(&["eacces", "permission denied", "access is denied", "administrator"]) {
        format!("This computer doesn't let Spectra change {name} where it is installed.")
    } else if any(&["enospc", "no space left", "not enough space"]) {
        "There isn't enough room on the disk.".into()
    } else if any(&["enotfound", "etimedout", "econnrefused", "econnreset", "eai_again", "could not resolve", "network"]) {
        format!("The new {name} couldn't be downloaded. Check the internet connection.")
    } else {
        // npm says where its log is last, and why it stopped before that.
        let useful = |line: &&str| !line.is_empty() && !line.contains("complete log of this run") && !line.contains("-debug-");
        let line = said.lines().map(str::trim).filter(useful).rfind(|line| line.to_lowercase().contains("error")).or_else(|| said.lines().map(str::trim).rfind(|line| useful(line)));
        match line.map(without_home) {
            Some(line) => format!("The update of {name} stopped: {line}"),
            None => format!("The update of {name} stopped and didn't say why."),
        }
    })
}

/// Paths hold the person's name on this computer.
fn without_home(line: &str) -> String {
    let home = std::env::var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).unwrap_or_default();
    let line = if home.len() > 3 { line.replace(&home, "~").replace(&home.replace('\\', "/"), "~") } else { line.into() };
    line.chars().filter(|letter| !letter.is_control()).take(240).collect()
}

/// Whether something runs from this folder that isn't just closing, as Spectra's own conversations are when an update begins.
fn stays_open(folder: &Path) -> bool {
    for _ in 0..20 {
        if !runs_from(folder) {
            return false;
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    true
}

/// Whether any program on this computer runs from this folder. Only Windows holds such files.
#[cfg(windows)]
fn runs_from(folder: &Path) -> bool {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS};
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW};
    let folder = folder.to_string_lossy().to_lowercase();
    let image = |id: u32| {
        let mut name = [0_u16; 1024];
        let mut length = name.len() as u32;
        // SAFETY: the handle is this call's own and closed; the buffer is as long as said.
        unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, id);
            if process.is_null() {
                return None;
            }
            let read = QueryFullProcessImageNameW(process, 0, name.as_mut_ptr(), &mut length);
            windows_sys::Win32::Foundation::CloseHandle(process);
            (read != 0).then(|| String::from_utf16_lossy(&name[..length as usize]).to_lowercase())
        }
    };
    let mut found = false;
    // SAFETY: a process snapshot read with a correctly sized entry, then closed.
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return false };
        let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut more = Process32FirstW(snapshot, &mut entry).is_ok();
        while more && !found {
            found = image(entry.th32ProcessID).is_some_and(|image| Path::new(&image).starts_with(&folder));
            more = Process32NextW(snapshot, &mut entry).is_ok();
        }
        let _ = CloseHandle(snapshot);
    }
    found
}

#[cfg(not(windows))]
fn runs_from(_: &Path) -> bool {
    false
}

/* ---------------------------------------------------------- Asked, and told */

/// The person pressed Update. It goes on by itself; how it goes is in what is told.
pub(crate) fn press(agent: Agent) {
    if may_change() && claim(agent) {
        tokio::spawn(update(agent, true));
    }
}

pub(super) fn going_on(agent: Agent) -> bool {
    matches!(doing(agent), Doing::Waiting | Doing::Updating)
}

/// The version here, the newest there is, and how the update goes.
pub(super) fn told(agent: Agent, here: Option<&Copy>) -> Value {
    let (known, doing) = (known(agent), doing(agent));
    let version = here.and_then(|copy| copy.version.as_ref());
    let behind = version.is_some_and(|version| known.newest.as_ref().is_some_and(|newest| newest > version));
    let tried = known.tried.as_ref().filter(|tried| behind && Some(&tried.version) == known.newest.as_ref());
    let is = match doing {
        Doing::Waiting => "waiting",
        Doing::Updating => "updating",
        _ if tried.is_some() => "failed",
        _ if behind => "behind",
        _ => "current",
    };
    json!({
        "is": is,
        "version": version.map(ToString::to_string),
        "newest": known.newest.as_ref().map(ToString::to_string),
        "came": here.map(|copy| copy.came.word()),
        "why": tried.map(|tried| tried.why.clone()),
        "can": may_change() && here.is_some() && doing == Doing::Nothing,
        "lookedAt": known.looked_at,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn version(text: &str) -> Version {
        Version::parse(text).unwrap()
    }
    fn release(text: &str, out: Option<i64>) -> Release {
        Release { version: version(text), out, package: None }
    }

    #[test]
    fn a_release_waits_a_day_unless_a_model_needs_it() {
        let (here, now) = (version("1.0.0"), 100 * DAY);
        let mut known = Known::default();
        assert!(!due(&known, &here, now));
        seen(&mut known, &release("1.1.0", Some(now - HOUR)), Some(&here), now);
        assert!(!due(&known, &here, now) && due(&known, &here, now + DAY));
        assert!(due(&Known { wanted: true, ..known.clone() }, &here, now));
        // Out for a while already: nothing to wait for.
        seen(&mut known, &release("1.2.0", Some(now - 2 * DAY)), Some(&here), now);
        assert!(due(&known, &here, now));
        // What is newer here than what is released stays.
        assert!(!due(&known, &version("1.3.0-alpha.1"), now));
    }

    #[test]
    fn a_maker_that_releases_every_day_doesnt_keep_it_old() {
        let (here, mut known) = (version("1.0.0"), Known::default());
        let start = 100 * DAY;
        let first = (0..10_u64).find(|day| {
            let now = start + *day as i64 * DAY;
            seen(&mut known, &release(&format!("1.{}.0", day + 1), Some(now - HOUR)), Some(&here), now);
            due(&known, &here, now)
        });
        assert_eq!(first, Some(3));
    }

    #[test]
    fn a_failure_is_tried_once_more_and_then_waits_for_another_release() {
        let (here, now) = (version("1.0.0"), 100 * DAY);
        let mut known = Known::default();
        seen(&mut known, &release("1.1.0", Some(now - 5 * DAY)), Some(&here), now);
        known.tried = Some(Tried { version: version("1.1.0"), times: 1, at: now, why: "no".into() });
        assert!(!due(&known, &here, now + HOUR) && due(&known, &here, now + AGAIN_AFTER));
        known.tried = Some(Tried { version: version("1.1.0"), times: 2, at: now, why: "no".into() });
        assert!(!due(&known, &here, now + 30 * DAY));
        // Seen again it is the same release, and still not tried.
        seen(&mut known, &release("1.1.0", None), Some(&here), now + DAY);
        assert!(known.tried.is_some());
        seen(&mut known, &release("1.2.0", Some(now)), Some(&here), now + 2 * DAY);
        assert!(known.tried.is_none() && due(&known, &here, now + 2 * DAY));
        // Updated some other way: nothing is said of it any more.
        known.tried = Some(Tried { version: version("1.2.0"), times: 2, at: now, why: "no".into() });
        is_here(&mut known, Some(&version("1.2.0")), now);
        assert!(known.tried.is_none() && known.behind_since == 0);
    }

    #[test]
    fn each_copy_is_updated_the_way_it_came() {
        let find = |name: &str| Some(PathBuf::from(format!("/found/{name}")));
        let how = |agent: Agent, came: Came| way(agent, &Copy { cli: "/there/codex".into(), came, version: None }, &version("1.2.3"), &find).map(|way| (way.program.to_string_lossy().into_owned(), way.args.join(" ")));
        let npm = how(Agent::Codex, Came::Npm { prefix: "/its/prefix".into() }).unwrap();
        assert_eq!(npm.0, "/found/npm");
        assert!(npm.1.contains("--prefix /its/prefix") && npm.1.ends_with("@openai/codex@1.2.3"));
        assert_eq!(how(Agent::Codex, Came::Maker).unwrap(), ("/there/codex".into(), "update".into()));
        assert_eq!(how(Agent::Claude, Came::Unknown).unwrap().1, "update");
        assert_eq!(how(Agent::Codex, Came::Pnpm).unwrap().1, "add -g @openai/codex@1.2.3");
        assert_eq!(how(Agent::Claude, Came::Homebrew { brew: "/brew/bin/brew".into(), name: "claude-code".into(), cask: true }).unwrap(), ("/brew/bin/brew".into(), "upgrade --cask claude-code".into()));
        assert!(how(Agent::Claude, Came::Winget).unwrap().1.contains("--id Anthropic.ClaudeCode"));
        // Its own app's, Spectra's own, and a Codex nobody knows where from: not from here.
        for came in [Came::App, Came::Ours, Came::Unknown] {
            assert_eq!(how(Agent::Codex, came), None);
        }
        // Without npm on this computer there is no way either.
        assert_eq!(way(Agent::Codex, &Copy { cli: "/there/codex".into(), came: Came::Npm { prefix: "/p".into() }, version: None }, &version("1.2.3"), &|_| None), None);
    }

    #[test]
    fn why_it_failed_is_said_plainly() {
        let failed = |said: &str| match why_not(Agent::Codex, said) {
            Not::Failed(why) => why,
            Not::Open(why) => format!("open: {why}"),
            Not::Working => "working".into(),
        };
        assert!(failed("npm error code EBUSY\nnpm error syscall rename").starts_with("open: Codex is open"));
        assert!(failed("npm error code EACCES").contains("doesn't let Spectra change Codex"));
        assert!(failed("npm error code ENOTFOUND").contains("internet"));
        assert_eq!(failed("one\nnpm error something odd\nnpm error A complete log of this run can be found in: x-debug-0.log"), "The update of Codex stopped: npm error something odd");
        assert!(failed("").contains("didn't say why"));
        let home = std::env::var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).unwrap();
        assert!(!failed(&format!("error in {home}/thing")).contains(&home));
    }

    #[test]
    fn nothing_starts_while_it_is_replaced_and_it_isnt_replaced_while_it_runs() {
        // Claude's side of the gate; no other test holds it.
        let up = Up::come(Agent::Claude);
        assert!(Hold::take(Agent::Claude).is_none());
        drop(up);
        let hold = Hold::take(Agent::Claude);
        assert!(hold.is_some() && held(Agent::Claude) && !held(Agent::Codex));
        let waiting = std::thread::spawn(|| {
            let _up = Up::come(Agent::Claude);
            std::time::Instant::now()
        });
        std::thread::sleep(Duration::from_millis(120));
        let freed = std::time::Instant::now();
        drop(hold);
        assert!(waiting.join().unwrap() >= freed);
    }

    /// `SPECTRA_TEST_PROGRAMS=<folder> TRY=codex cargo test … for_real -- --ignored --nocapture`, with an old copy
    /// put into `<folder>/path` before, for instance by `npm install -g --prefix <folder>/path @openai/codex@<old>`.
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "downloads and installs a program, in the folder of SPECTRA_TEST_PROGRAMS"]
    async fn an_update_for_real() {
        assert!(copies::test_folder().is_some(), "only in a folder made for it");
        let agent = if std::env::var("TRY").as_deref() == Ok("claude") { Agent::Claude } else { Agent::Codex };
        for copy in copies_of(agent).await.unwrap() {
            println!("before: {copy:?}");
        }
        assert!(claim(agent));
        let began = std::time::Instant::now();
        update(agent, true).await;
        let after = copies_of(agent).await.unwrap();
        for copy in &after {
            println!("after: {copy:?}");
        }
        println!("{:?}: {}", began.elapsed(), told(agent, copies::newest(&after)));
    }

    #[test]
    fn scoops_shim_says_which_app_it_is_of() {
        let folder = tempfile::tempdir().unwrap();
        std::fs::write(folder.path().join("codex.shim"), "path = \"C:\\Users\\a\\scoop\\apps\\codex-cli\\current\\codex.exe\"\n").unwrap();
        assert_eq!(scoop_name(Agent::Codex, &folder.path().join("codex.exe")).as_deref(), Some("codex-cli"));
        assert_eq!(scoop_name(Agent::Claude, &folder.path().join("claude.exe")), None);
    }
}
