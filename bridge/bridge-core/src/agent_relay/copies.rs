//! Every copy of Codex and Claude Code on this computer, how each one came to
//! be here, and which is the newest that answers. A person can have several
//! (their terminal's, their app's, one from npm), and the models a run can pick
//! are the ones its copy lists, so an old copy found first meant old models.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime};

use semver::Version;

use crate::code::model::Agent;
use crate::locks::Locked as _;

/// Where the copies are looked for. The person's own computer, or a folder made for a test.
#[derive(Debug, Clone, Default)]
pub(crate) struct Places {
    pub home: Option<PathBuf>,
    pub local: Option<PathBuf>,
    pub roaming: Option<PathBuf>,
    pub path: Vec<PathBuf>,
    /// Spectra's own folder.
    pub own: Option<PathBuf>,
    /// Also where the whole computer keeps programs.
    pub shared: bool,
}

impl Places {
    pub fn here() -> Self {
        if let Some(folder) = test_folder() {
            return Self::inside(&folder);
        }
        let var = |name: &str| std::env::var_os(name).map(PathBuf::from);
        Self {
            home: var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }),
            local: var("LOCALAPPDATA"),
            roaming: var("APPDATA"),
            path: super::current_path_dirs(),
            own: super::relay_root(),
            shared: true,
        }
    }

    /// The same places under one folder, and nothing outside it.
    pub fn inside(folder: &Path) -> Self {
        let home = folder.join("home");
        Self {
            local: Some(home.join("AppData").join("Local")),
            roaming: Some(home.join("AppData").join("Roaming")),
            path: vec![folder.join("path")],
            own: Some(folder.join("own")),
            home: Some(home),
            shared: false,
        }
    }
}

/// Where a development build may try installs and updates. Without it, such a
/// build only reads the person's own copies; an installed Spectra never looks.
pub(crate) fn test_folder() -> Option<PathBuf> {
    if !crate::edition::DEVELOPMENT {
        return None;
    }
    std::env::var_os("SPECTRA_TEST_PROGRAMS").filter(|folder| !folder.is_empty()).map(PathBuf::from)
}

/// How a copy came to be here, which says how it is updated.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Came {
    /// Its maker's own installer.
    Maker,
    Npm { prefix: PathBuf },
    Pnpm,
    Bun { root: PathBuf },
    Volta,
    Yarn,
    Winget,
    Scoop,
    Homebrew { brew: PathBuf, name: String, cask: bool },
    /// Inside its maker's desktop app, which looks after it.
    App,
    /// Spectra's own, kept beside Spectra.
    Ours,
    Unknown,
}

impl Came {
    pub fn word(&self) -> &'static str {
        match self {
            Self::Maker => "maker",
            Self::Npm { .. } => "npm",
            Self::Pnpm => "pnpm",
            Self::Bun { .. } => "bun",
            Self::Volta => "volta",
            Self::Yarn => "yarn",
            Self::Winget => "winget",
            Self::Scoop => "scoop",
            Self::Homebrew { .. } => "homebrew",
            Self::App => "app",
            Self::Ours => "spectra",
            Self::Unknown => "unknown",
        }
    }
    /// The file found is the program itself, so it changes when the program does.
    fn is_the_program(&self) -> bool {
        matches!(self, Self::Maker | Self::App | Self::Ours | Self::Winget | Self::Homebrew { .. })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Copy {
    pub cli: PathBuf,
    pub came: Came,
    /// None: it didn't answer, so it can't be used.
    pub version: Option<Version>,
}

pub(crate) fn package(agent: Agent) -> &'static str {
    match agent {
        Agent::Codex => "@openai/codex",
        Agent::Claude => "@anthropic-ai/claude-code",
    }
}

/// Where the official installers and the usual package managers put each program,
/// for a Spectra that started before the install.
pub(super) fn installed_dirs(program: &str, places: &Places) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(home) = &places.home {
        dirs.push(home.join(".local").join("bin"));
        dirs.push(home.join(".bun").join("bin"));
        dirs.push(home.join(".volta").join("bin"));
    }
    if cfg!(windows) {
        if let Some(local) = &places.local {
            if program == "codex" {
                dirs.push(local.join("Programs").join("OpenAI").join("Codex").join("bin"));
            }
            dirs.push(local.join("Microsoft").join("WinGet").join("Links"));
            dirs.push(local.join("pnpm"));
            // The Codex app keeps the runtimes it downloads here, each in a folder of its own.
            if program == "codex" {
                dirs.extend(newest_first(&local.join("OpenAI").join("Codex").join("bin")));
            }
        }
        if let Some(roaming) = &places.roaming {
            dirs.push(roaming.join("npm"));
        }
        if let Some(home) = &places.home {
            dirs.push(home.join("scoop").join("shims"));
        }
        return dirs;
    }
    if places.shared {
        dirs.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
    }
    if program == "codex" {
        let shared = places.shared.then(|| PathBuf::from("/Applications"));
        for apps in shared.into_iter().chain(places.home.as_ref().map(|home| home.join("Applications"))) {
            for app in ["Codex.app", "ChatGPT.app"] {
                let resources = apps.join(app).join("Contents").join("Resources");
                dirs.push(resources.join("bin"));
                dirs.push(resources);
            }
        }
    }
    if let Some(home) = &places.home {
        dirs.push(home.join(".npm-global").join("bin"));
        dirs.push(home.join("Library").join("pnpm"));
        // nvm keeps one folder per Node version; the newest is the likeliest.
        dirs.extend(newest_first(&home.join(".nvm").join("versions").join("node")).into_iter().map(|dir| dir.join("bin")));
    }
    dirs
}

/// The folders inside `dir`, most recently changed first.
fn newest_first(dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut found: Vec<(SystemTime, PathBuf)> = entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .map(|entry| (entry.metadata().and_then(|meta| meta.modified()).unwrap_or(std::time::UNIX_EPOCH), entry.path()))
        .collect();
    found.sort_by(|a, b| b.0.cmp(&a.0));
    found.into_iter().map(|(_, path)| path).collect()
}

/// Claude's desktop app carries Claude Code (`claude-code/<version>/[<build>/]claude`)
/// beside its own data. From the Microsoft Store that data is in the package's folder.
fn claude_desktop_cli(places: &Places) -> Option<PathBuf> {
    let mut roots = Vec::new();
    if cfg!(windows) {
        roots.extend(places.roaming.iter().map(|roaming| roaming.join("Claude")));
        let packages = places.local.as_ref().and_then(|local| std::fs::read_dir(local.join("Packages")).ok());
        roots.extend(packages.into_iter().flatten().flatten().filter(|entry| entry.file_name().to_string_lossy().starts_with("Claude_")).map(|entry| entry.path().join("LocalCache").join("Roaming").join("Claude")));
    } else {
        roots.extend(places.home.iter().map(|home| home.join("Library").join("Application Support").join("Claude")));
    }
    let file = if cfg!(windows) { "claude.exe" } else { "claude" };
    roots.iter().flat_map(|root| newest_first(&root.join("claude-code"))).find_map(|version| {
        std::iter::once(version.join(file)).chain(newest_first(&version).into_iter().map(|build| build.join(file))).find(|candidate| candidate.is_file())
    })
}

/// The names a program goes by in a folder: the program itself first, then (Windows)
/// the `.cmd` shim npm, pnpm and others make.
fn program_files(program: &str) -> Vec<String> {
    if cfg!(windows) { vec![format!("{program}.exe"), format!("{program}.cmd")] } else { vec![program.to_string()] }
}

/// Every copy of `program` in `path` then `installed`, real executables before shims, once each.
fn all_in(program: &str, path: &[PathBuf], installed: &[PathBuf]) -> Vec<PathBuf> {
    let mut found: Vec<PathBuf> = Vec::new();
    for file in program_files(program) {
        for candidate in path.iter().chain(installed).map(|dir| dir.join(&file)) {
            if candidate.is_file() && !found.contains(&candidate) {
                found.push(candidate);
            }
        }
    }
    found
}

pub(super) fn resolve_in(program: &str, path: &[PathBuf], installed: &[PathBuf]) -> Option<PathBuf> {
    // A real executable anywhere beats a shim, which needs a shell and Node behind it.
    all_in(program, path, installed).into_iter().next()
}

/// Lowercase with forward slashes, as it is found and where that leads.
fn both_ways(cli: &Path) -> (String, PathBuf) {
    let real = std::fs::canonicalize(cli).unwrap_or_else(|_| cli.to_path_buf());
    (format!("{}\n{}", cli.display(), real.display()).replace('\\', "/").to_lowercase(), real)
}

/// How `cli` came here, from where it is.
pub(crate) fn came(agent: Agent, cli: &Path, places: &Places) -> Came {
    if places.own.as_ref().is_some_and(|own| cli.starts_with(own)) {
        return Came::Ours;
    }
    let (text, real) = both_ways(cli);
    let has = |parts: &[&str]| parts.iter().any(|part| text.contains(part));
    let theirs = match agent {
        Agent::Codex => has(&[".app/contents/resources", "/windowsapps/"]) || (has(&["/openai/codex/bin/"]) && !has(&["/programs/openai/codex/bin/"])),
        Agent::Claude => has(&["/claude/claude-code/"]),
    };
    if theirs {
        return Came::App;
    }
    if has(&["/winget/"]) {
        return Came::Winget;
    }
    if has(&["/scoop/"]) {
        return Came::Scoop;
    }
    if let Some(brewed) = homebrew(&real) {
        return brewed;
    }
    if has(&["/.volta/"]) {
        return Came::Volta;
    }
    if has(&["/.bun/"]) {
        let root = cli.ancestors().chain(real.ancestors()).find(|dir| dir.file_name().is_some_and(|name| name == ".bun"));
        return root.map_or(Came::Unknown, |root| Came::Bun { root: root.to_path_buf() });
    }
    if has(&["/pnpm/"]) {
        return Came::Pnpm;
    }
    if has(&["/yarn/"]) {
        return Came::Yarn;
    }
    if let Some(prefix) = npm_prefix(cli, &real, package(agent)) {
        return Came::Npm { prefix };
    }
    let maker = match agent {
        Agent::Codex => has(&["/programs/openai/codex/bin/", "/packages/standalone/"]),
        Agent::Claude => has(&["/.local/bin/claude", "/.local/share/claude/"]),
    };
    if maker { Came::Maker } else { Came::Unknown }
}

/// `<prefix>/Cellar/<name>/…` or `<prefix>/Caskroom/<name>/…`, with `brew` beside them.
fn homebrew(real: &Path) -> Option<Came> {
    let parts: Vec<&Path> = real.ancestors().collect();
    parts.windows(2).find_map(|pair| {
        let kept = pair[1].file_name()?.to_str()?;
        let cask = match kept {
            "Cellar" => false,
            "Caskroom" => true,
            _ => return None,
        };
        let name = pair[0].file_name()?.to_str()?.to_string();
        Some(Came::Homebrew { brew: pair[1].parent()?.join("bin").join("brew"), name, cask })
    })
}

/// The prefix of npm's global copy: a shim beside the global `node_modules`
/// (Windows), a bin beside `lib/node_modules`, or a link into it.
fn npm_prefix(cli: &Path, real: &Path, package: &str) -> Option<PathBuf> {
    let holds = |root: &Path| root.join("node_modules").join(package).is_dir();
    let dir = cli.parent()?;
    if holds(dir) {
        return Some(dir.to_path_buf());
    }
    if let Some(prefix) = dir.parent().filter(|prefix| holds(&prefix.join("lib"))) {
        return Some(prefix.to_path_buf());
    }
    let modules = real.ancestors().filter(|dir| dir.file_name().is_some_and(|name| name == "node_modules")).last()?;
    real.starts_with(modules.join(package)).then_some(())?;
    let above = modules.parent()?;
    Some(if above.file_name().is_some_and(|name| name == "lib") { above.parent()?.to_path_buf() } else { above.to_path_buf() })
}

/// The first version in what `--version` prints, "codex-cli 0.173.0" and the like.
pub(crate) fn parse_version(text: &str) -> Option<Version> {
    text.split_whitespace().find_map(|word| Version::parse(word.trim_start_matches('v')).ok())
}

const ANSWERS_WITHIN: Duration = Duration::from_secs(8);

/// One copy's version, asked with a short leash so a stuck shim can't hold a session up.
pub(crate) fn ask_version(path: &Path) -> Option<Version> {
    let mut command = std::process::Command::new(path);
    command.arg("--version").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    // A shim needs the Node beside it, or on the PATH as it is now.
    let dirs = path.parent().map(Path::to_path_buf).into_iter().chain(super::current_path_dirs());
    if let Ok(dirs) = std::env::join_paths(dirs) {
        command.env("PATH", dirs);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = command.spawn().ok()?;
    let deadline = Instant::now() + ANSWERS_WITHIN;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(25)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    let mut out = String::new();
    std::io::Read::read_to_string(&mut child.stdout.take()?, &mut out).ok()?;
    parse_version(&out)
}

/// How long a shim's version stands, whose file says nothing of what is behind it, and how
/// long a copy that didn't answer is left alone.
const STANDS: Duration = Duration::from_secs(300);

struct Told {
    /// Size and time of the file, which change when the program does.
    file: Option<(u64, SystemTime)>,
    version: Option<Version>,
    for_good: bool,
    at: Instant,
}

fn told() -> &'static Mutex<HashMap<PathBuf, Told>> {
    static TOLD: OnceLock<Mutex<HashMap<PathBuf, Told>>> = OnceLock::new();
    TOLD.get_or_init(Mutex::default)
}

/// The copies are asked again: one of them was just updated.
pub(crate) fn forget_versions() {
    told().locked().clear();
}

fn version_of(copy: &Path, came: &Came) -> Option<Version> {
    let file = std::fs::metadata(copy).ok().and_then(|meta| Some((meta.len(), meta.modified().ok()?)));
    if let Some(told) = told().locked().get(copy)
        && told.file == file && ((told.for_good && told.version.is_some()) || told.at.elapsed() < STANDS) {
            return told.version.clone();
        }
    let version = ask_version(copy);
    told().locked().insert(copy.to_path_buf(), Told { file, version: version.clone(), for_good: came.is_the_program(), at: Instant::now() });
    version
}

/// Every copy, each once, in the order they are found: the PATH, the installers' folders, the
/// desktop app's, Spectra's own last, so that of two alike the person's own is used.
pub(crate) fn copies(agent: Agent, places: &Places) -> Vec<Copy> {
    let program = agent.program();
    let mut found = all_in(program, &places.path, &installed_dirs(program, places));
    match agent {
        Agent::Claude => found.extend(claude_desktop_cli(places)),
        Agent::Codex => found.extend(super::own_codex::current(places)),
    }
    let mut seen = Vec::new();
    found.retain(|cli| {
        let real = std::fs::canonicalize(cli).unwrap_or_else(|_| cli.clone());
        let new = !seen.contains(&real);
        seen.push(real);
        new
    });
    // Side by side: a copy that doesn't answer costs its wait once, not once for each.
    std::thread::scope(|scope| {
        let asked: Vec<_> = found
            .into_iter()
            .map(|cli| {
                scope.spawn(move || {
                    let came = came(agent, &cli, places);
                    let version = version_of(&cli, &came);
                    Copy { cli, came, version }
                })
            })
            .collect();
        asked.into_iter().filter_map(|copy| copy.join().ok()).collect()
    })
}

/// The newest that answers; of two alike, or when none does, the first.
pub(crate) fn newest(copies: &[Copy]) -> Option<&Copy> {
    copies.iter().reduce(|best, copy| if copy.version > best.version { copy } else { best })
}

/// The copy to run, else its bare name (which then reports "not-installed").
pub(crate) fn resolve_program(program: &str) -> PathBuf {
    let places = Places::here();
    let agent = match program {
        "codex" => Agent::Codex,
        "claude" => Agent::Claude,
        _ => return resolve_in(program, &places.path, &[]).unwrap_or_else(|| PathBuf::from(program)),
    };
    newest(&copies(agent, &places)).map_or_else(|| PathBuf::from(program), |copy| copy.cli.clone())
}

/// Another program on the PATH as it is now, such as git.
pub(crate) fn find_program(program: &str) -> Option<PathBuf> {
    resolve_in(program, &super::current_path_dirs(), &[])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: &Path) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, b"").unwrap();
    }

    #[test]
    fn a_program_is_looked_for_where_its_installer_puts_it() {
        let dirs = installed_dirs("codex", &Places::inside(Path::new("somewhere")));
        assert!(dirs.iter().any(|dir| dir.ends_with(Path::new(".local").join("bin"))));
        if cfg!(windows) {
            assert!(dirs.iter().any(|dir| dir.ends_with("npm")), "npm's global folder is looked in");
            assert!(dirs.iter().any(|dir| dir.ends_with(Path::new("WinGet").join("Links"))));
        }
        assert!(dirs.iter().all(|dir| dir.starts_with("somewhere")), "a test folder never leads out of itself");
        assert_eq!(resolve_program("spectra-no-such-cli"), PathBuf::from("spectra-no-such-cli"));
    }

    #[test]
    fn a_real_executable_beats_a_shim_and_installed_folders_follow_the_path() {
        let root = tempfile::tempdir().unwrap();
        let (path_dir, npm_dir, local_dir) = (root.path().join("path"), root.path().join("npm"), root.path().join("local"));
        for dir in [&path_dir, &npm_dir, &local_dir] {
            std::fs::create_dir_all(dir).unwrap();
        }
        let exe = if cfg!(windows) { "fake.exe" } else { "fake" };
        // Only a shim on the PATH: found, so an npm install is seen.
        if cfg!(windows) {
            std::fs::write(npm_dir.join("fake.cmd"), "").unwrap();
            assert_eq!(resolve_in("fake", std::slice::from_ref(&path_dir), std::slice::from_ref(&npm_dir)), Some(npm_dir.join("fake.cmd")));
        }
        // An installed executable wins over the shim, wherever each is.
        std::fs::write(local_dir.join(exe), "").unwrap();
        assert_eq!(resolve_in("fake", std::slice::from_ref(&path_dir), &[npm_dir.clone(), local_dir.clone()]), Some(local_dir.join(exe)));
        // The PATH comes first among real executables.
        std::fs::write(path_dir.join(exe), "").unwrap();
        assert_eq!(resolve_in("fake", std::slice::from_ref(&path_dir), std::slice::from_ref(&local_dir)), Some(path_dir.join(exe)));
        assert_eq!(resolve_in("missing", &[path_dir], &[local_dir]), None);
    }

    #[test]
    fn versions_are_read_and_a_test_release_is_older_than_the_release() {
        assert_eq!(parse_version("codex-cli 0.173.0\n"), Some(Version::new(0, 173, 0)));
        assert_eq!(parse_version("2.1.358 (Claude Code)"), Some(Version::new(2, 1, 358)));
        assert_eq!(parse_version("nothing here"), None);
        let early = parse_version("codex-cli 0.173.0-alpha.4.1").unwrap();
        assert!(early < Version::new(0, 173, 0) && early > Version::new(0, 172, 9));
    }

    #[test]
    fn the_newest_that_answers_is_used() {
        let copy = |name: &str, version: Option<&str>| Copy { cli: name.into(), came: Came::Unknown, version: version.map(|version| Version::parse(version).unwrap()) };
        let (old, new, twin, quiet) = (copy("old", Some("0.165.0")), copy("new", Some("0.173.0")), copy("twin", Some("0.173.0")), copy("quiet", None));
        assert_eq!(newest(&[old.clone(), new.clone(), twin.clone()]), Some(&new));
        assert_eq!(newest(&[twin.clone(), new.clone()]), Some(&twin));
        assert_eq!(newest(&[quiet.clone(), old.clone()]), Some(&old));
        assert_eq!(newest(std::slice::from_ref(&quiet)), Some(&quiet));
        assert_eq!(newest(&[]), None);
    }

    #[test]
    fn where_a_copy_is_says_how_it_came() {
        let root = tempfile::tempdir().unwrap();
        let places = Places::inside(root.path());
        let home = places.home.clone().unwrap();
        let is = |agent: Agent, path: PathBuf| {
            write(&path);
            came(agent, &path, &places).word()
        };
        assert_eq!(is(Agent::Codex, home.join("AppData/Local/Programs/OpenAI/Codex/bin/codex.exe")), "maker");
        assert_eq!(is(Agent::Codex, home.join("AppData/Local/OpenAI/Codex/bin/ab12/codex.exe")), "app");
        assert_eq!(is(Agent::Codex, home.join("Applications/ChatGPT.app/Contents/Resources/codex")), "app");
        assert_eq!(is(Agent::Codex, home.join(".codex/packages/standalone/current/bin/codex")), "maker");
        assert_eq!(is(Agent::Codex, home.join("AppData/Local/Microsoft/WinGet/Links/codex.exe")), "winget");
        assert_eq!(is(Agent::Codex, home.join("scoop/shims/codex.exe")), "scoop");
        assert_eq!(is(Agent::Codex, home.join(".volta/bin/codex")), "volta");
        assert_eq!(is(Agent::Codex, home.join(".bun/bin/codex")), "bun");
        assert_eq!(is(Agent::Codex, home.join("AppData/Local/pnpm/codex.cmd")), "pnpm");
        assert_eq!(is(Agent::Codex, places.own.clone().unwrap().join("codex/1.0.0/bin/codex")), "spectra");
        assert_eq!(is(Agent::Codex, home.join("tools/codex")), "unknown");
        assert_eq!(is(Agent::Claude, home.join(".local/bin/claude")), "maker");
        assert_eq!(is(Agent::Claude, home.join("AppData/Roaming/Claude/claude-code/2.1.0/claude.exe")), "app");
        let brewed = home.join("brew/Caskroom/claude-code@latest/2.1.0/claude");
        write(&brewed);
        let Came::Homebrew { brew, name, cask } = came(Agent::Claude, &brewed, &places) else { panic!("Homebrew's") };
        assert!(cask && name == "claude-code@latest" && brew.ends_with("brew/bin/brew"));
    }

    #[test]
    fn npms_copy_is_found_with_the_folder_it_is_in() {
        let root = tempfile::tempdir().unwrap();
        let places = Places::inside(root.path());
        // Windows: the shim beside node_modules.
        let shims = root.path().join("npm");
        std::fs::create_dir_all(shims.join("node_modules").join("@openai").join("codex")).unwrap();
        write(&shims.join("codex.cmd"));
        assert_eq!(came(Agent::Codex, &shims.join("codex.cmd"), &places), Came::Npm { prefix: shims.clone() });
        assert_eq!(came(Agent::Claude, &shims.join("codex.cmd"), &places), Came::Unknown);
        // Elsewhere: prefix/bin beside prefix/lib/node_modules.
        let prefix = root.path().join("prefix");
        std::fs::create_dir_all(prefix.join("lib").join("node_modules").join("@openai").join("codex")).unwrap();
        write(&prefix.join("bin").join("codex"));
        assert_eq!(came(Agent::Codex, &prefix.join("bin").join("codex"), &places), Came::Npm { prefix });
    }
}
