//! What is done with a project's git (docs/workspace/12-code.md, "GitHub"):
//! what changed since the last commit, branches, commits, and GitHub. Also the
//! separate copies helpers work in, and taking back what one message changed.
//!
//! The key for GitHub comes with one request and is given to git when it asks
//! for a password. It is in no address, no file, no log and no error.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::git::{self, Changed, Photos, command, last_line, line, output, over_files, plain, whole};
use super::model::kept;

const HOST: &str = "https://github.com/";
/// The line under a commit made here, unless the person or the project doesn't want it.
const TOGETHER: &str = "Co-authored-by: Spectra <374929517+spectra-for-github[bot]@users.noreply.github.com>";

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Repo {
    pub git: bool,
    pub branch: Option<String>,
    pub branches: Vec<String>,
    /// There is a commit.
    pub begun: bool,
    /// `owner/name` on GitHub.
    pub remote: Option<String>,
    /// Commits here that GitHub doesn't have as far as is known here, and the other way round. None before the branch is there.
    pub ahead: Option<u32>,
    pub behind: Option<u32>,
    /// Files that differ from the last commit.
    pub changed: usize,
    /// How many of them hold passwords or keys: another device isn't told of those.
    #[serde(skip)]
    pub keys: usize,
    /// Its own rules leave out a co-author.
    pub alone: bool,
}

/// The name on GitHub an address leads to, whichever of its forms it has.
fn github_name(address: &str) -> Option<String> {
    let rest = [HOST, "git@github.com:", "ssh://git@github.com/", "http://github.com/", "https://www.github.com/"].iter().find_map(|start| address.strip_prefix(start))?;
    let name = rest.trim_end_matches('/').trim_end_matches(".git");
    named(name).then(|| name.to_string())
}

fn named(name: &str) -> bool {
    let part = |part: &str| (1..=100).contains(&part.len()) && !matches!(part, "." | "..") && part.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'));
    matches!(name.split_once('/'), Some((owner, name)) if part(owner) && part(name))
}

pub fn repo(folder: &Path) -> Repo {
    let look = git::look(folder);
    if !look.git {
        return Repo { git: false, branch: None, branches: Vec::new(), begun: false, remote: None, ahead: None, behind: None, changed: 0, keys: 0, alone: false };
    }
    let counts = line(folder, &["rev-list", "--left-right", "--count", "@{upstream}...HEAD"]).ok();
    let mut counts = counts.iter().flat_map(|said| said.split_whitespace()).filter_map(|count| count.parse().ok());
    let (behind, ahead) = (counts.next(), counts.next());
    let changed = over_files(folder).and_then(|mut git| output(git.args(["status", "--porcelain", "-z", "--untracked-files=all", "--no-renames", "--ignore-submodules=dirty", "--", "."]), None)).unwrap_or_default();
    let entries = changed.split(|byte| *byte == 0).filter(|entry| !entry.is_empty());
    Repo {
        git: true,
        branches: line(folder, &["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads"])
            .map(|said| said.lines().filter(|name| !name.starts_with("spectra-copy/")).take(200).map(str::to_owned).collect())
            .unwrap_or_default(),
        branch: look.branch,
        begun: look.copies,
        remote: line(folder, &["remote", "get-url", "origin"]).ok().and_then(|address| github_name(&address)),
        ahead,
        behind,
        changed: entries.clone().count(),
        keys: entries.filter(|entry| entry.get(3..).is_some_and(|path| super::backup::is_key(&String::from_utf8_lossy(path)))).count(),
        alone: alone(folder),
    }
}

/// Whether the project's own rules, or the person's for their agents, leave out lines like ours.
fn alone(folder: &Path) -> bool {
    let top = git::copy_root(folder).unwrap_or_else(|| folder.to_path_buf());
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from);
    let own = ["CLAUDE.md", "AGENTS.md", "CONTRIBUTING.md", ".github/CONTRIBUTING.md", ".claude/CLAUDE.md"];
    let files = own.iter().map(|name| top.join(name)).chain(home.iter().flat_map(|home| [home.join(".claude/CLAUDE.md"), home.join(".codex/AGENTS.md")]));
    files.filter(|file| std::fs::metadata(file).is_ok_and(|about| about.len() < 512 * 1024)).filter_map(|file| std::fs::read_to_string(file).ok()).any(|words| forbids(&words))
}

/// "Never add a co-author", "No Co-Authored-By trailers", "don't add AI attribution", in one line of someone's rules.
fn forbids(words: &str) -> bool {
    words.lines().any(|line| {
        let line = line.to_lowercase().replace('’', "'");
        let about = ["co-author", "coauthor", "ai attribution", "attribution to ai", "attribution line"].iter().any(|word| line.contains(word));
        let no = line.split(|c: char| !c.is_alphanumeric() && c != '\'').any(|word| matches!(word, "no" | "not" | "never" | "don't" | "without" | "omit" | "forbidden" | "avoid"));
        about && no
    })
}

/* ------------------------------------------------------- Since the last commit */

/// The last commit's tree, or the tree of nothing before there is one.
fn last(folder: &Path) -> Result<String, String> {
    line(folder, &["rev-parse", "--verify", "-q", "HEAD^{tree}"]).or_else(|_| output(command(folder).args(["hash-object", "-t", "tree", "-w", "--stdin"]), Some(b"")).map(|tree| String::from_utf8_lossy(&tree).trim().to_string()))
}

/// The last commit and the folder as it is now, read side by side.
fn since_last(photos: &Photos<'_>) -> Result<(String, String), String> {
    std::thread::scope(|both| {
        let from = both.spawn(|| last(photos.folder));
        let now = photos.take()?;
        Ok((from.join().map_err(|_| "Git stopped.".to_string())??, now))
    })
}

pub fn changes(photos: &Photos<'_>) -> Result<Vec<Changed>, String> {
    let (from, now) = since_last(photos)?;
    photos.changed(&from, &now)
}

pub fn patch(photos: &Photos<'_>, path: &str) -> Result<String, String> {
    let (from, now) = since_last(photos)?;
    photos.patch(&from, &now, path)
}

#[derive(Debug, Clone, Deserialize)]
pub struct Author {
    pub name: String,
    pub email: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Committed {
    pub hash: String,
    /// The line for Spectra is under it.
    pub together: bool,
}

/// Commits everything, or only these files. The project's own hooks run, as they would for the person.
pub fn commit(folder: &Path, message: &str, paths: Option<&[String]>, author: Option<&Author>, together: bool) -> Result<Committed, String> {
    let message = message.trim();
    if message.is_empty() {
        return Err("A commit needs a few words about it.".into());
    }
    let together = together && !alone(folder);
    let message = if together && !message.contains(TOGETHER) { format!("{message}\n\n{TOGETHER}\n") } else { format!("{message}\n") };
    let list = paths.map(|paths| paths.iter().flat_map(|path| format!(":(literal){path}\0").into_bytes()).collect::<Vec<u8>>()).unwrap_or_else(|| b".\0".to_vec());
    let from_list = ["--pathspec-from-file=-", "--pathspec-file-nul"];
    output(plain(folder).args(["add", "-A"]).args(from_list), Some(&list))?;
    if output(command(folder).args(["diff", "--cached", "--name-only", "-z", "--relative"]), None)?.is_empty() {
        return Err("There is nothing new to commit.".into());
    }
    let mut making = own_hooks(folder);
    if let Some(author) = author {
        let bare = |text: &str| text.chars().filter(|c| !c.is_control() && !matches!(c, '<' | '>')).collect::<String>();
        let (name, email) = (bare(&author.name), bare(&author.email));
        making.env("GIT_AUTHOR_NAME", &name).env("GIT_AUTHOR_EMAIL", &email).env("GIT_COMMITTER_NAME", name).env("GIT_COMMITTER_EMAIL", email);
    }
    // The message goes by a file of its own: the list of files has the other way in.
    let words = std::env::temp_dir().join(format!("spectra-commit-{}", super::model::new_id()));
    std::fs::write(&words, message).map_err(|error| error.to_string())?;
    let made = whole(making.args(["commit", "-q", "--only", "-F"]).arg(&words).args(from_list), Some(&list));
    let _ = std::fs::remove_file(&words);
    made.map_err(|said| {
        if said.trim().is_empty() {
            "There is nothing new to commit in these files.".to_string()
        } else if said.contains("tell me who you are") || said.contains("empty ident") || said.contains("auto-detect email") {
            "Git doesn't know who you are on this computer yet. Connect GitHub on the Connections page and it does.".into()
        } else {
            // What the project's own check said is for the person to read.
            kept(said.trim().chars().take(2_000).collect())
        }
    })?;
    Ok(Committed { hash: line(folder, &["rev-parse", "HEAD"])?, together })
}

/// Git with the hooks the project has, for what the person would do there themselves.
fn own_hooks(folder: &Path) -> std::process::Command {
    let mut command = plain(folder);
    let hooks = std::process::Command::new(command.get_program()).current_dir(folder).args(["rev-parse", "--path-format=absolute", "--git-path", "hooks"]).output();
    if let Some(hooks) = hooks.ok().filter(|said| said.status.success()) {
        command.arg("-c").arg(format!("core.hooksPath={}", String::from_utf8_lossy(&hooks.stdout).trim()));
    }
    command
}

/// Goes to a branch, made from here when `new`. Work that isn't committed comes along, or git says why it can't.
pub fn branch(folder: &Path, name: &str, new: bool) -> Result<(), String> {
    if name.starts_with('-') || line(folder, &["check-ref-format", "--branch", name]).is_err() {
        return Err("A branch can't have that name.".into());
    }
    let args: &[&str] = if new { &["switch", "-q", "-c", name] } else { &["switch", "-q", name] };
    whole(plain(folder).args(args), None).map(|_| ()).map_err(|said| if said.contains("overwritten") { "Some files here changed and would be written over. Commit them first.".into() } else { kept(last_line(&said)) })
}

/* -------------------------------------------------------------------- GitHub */

/// Git for one trip to GitHub. The key is only in this program's surroundings, and git asks for it by name.
fn travelling(folder: &Path, token: &str, host: &str) -> std::process::Command {
    let mut command = plain(folder);
    command.args([
        // Nobody else's saved sign-ins, and no window that asks for one.
        "-c", "credential.helper=", "-c", "credential.interactive=false", "-c", "core.askPass=", "-c", "http.sslVerify=true",
        "-c", "url.https://github.com/.insteadOf=git@github.com:", "-c", "url.https://github.com/.insteadOf=ssh://git@github.com/",
        "-c", "url.https://github.com/.insteadOf=http://github.com/",
        "-c", r#"credential.https://github.com.helper=!f() { test "$1" = get && echo username=x-access-token && echo "password=$SPECTRA_GIT_KEY"; }; f"#,
    ]);
    if host != HOST {
        command.args(["-c", "protocol.file.allow=always"]);
    }
    command.env("SPECTRA_GIT_KEY", token).env("GCM_INTERACTIVE", "never").env_remove("GIT_ASKPASS").env_remove("SSH_ASKPASS").env_remove("GIT_TRACE").env_remove("GIT_TRACE_CURL").env_remove("GIT_CURL_VERBOSE");
    command
}

fn trip(said: String) -> String {
    let low = said.to_lowercase();
    if low.contains("non-fast-forward") || low.contains("fetch first") || low.contains("failed to push some refs") || low.contains("not possible to fast-forward") || low.contains("diverging") {
        "GitHub has changes on this branch that aren't here yet. Bring them in first.".into()
    } else if low.contains("authentication failed") || low.contains("could not read username") || low.contains("403") || low.contains("401") {
        "GitHub didn't let Spectra in. Check on the Connections page that it may use this repository.".into()
    } else if low.contains("not found") {
        "GitHub doesn't show that repository to Spectra. Check on the Connections page that it may use it.".into()
    } else if low.contains("resolve host") || low.contains("could not connect") || low.contains("timed out") {
        "GitHub can't be reached from this computer right now.".into()
    } else {
        kept(last_line(&said))
    }
}

/// How a project's own settings may shape the way to GitHub: how much at once, and how long to wait.
const HARMLESS: [&str; 4] = ["postbuffer", "lowspeedlimit", "lowspeedtime", "version"];

/// The address the project's own `origin` leads to. A key goes to GitHub and nowhere else: not by a
/// proxy the project names, and not without looking whether it really is GitHub (`http.<address>.sslVerify`).
fn origin(folder: &Path, token: &str, host: &str) -> Result<(), String> {
    let bent = git::own_settings(folder, r"^(http\.|remote\..*\.(proxy|proxyauthmethod|vcs)$)")?;
    if bent.iter().any(|(name, _)| !name.starts_with("http.") || !HARMLESS.contains(&name.rsplit('.').next().unwrap_or_default().to_lowercase().as_str())) {
        return Err("This project's own git settings change the way to GitHub, so Spectra didn't use your sign-in there. Take the http and proxy lines out of its .git/config first.".into());
    }
    for push in [&["remote", "get-url", "origin"][..], &["remote", "get-url", "--push", "origin"]] {
        let address = output(travelling(folder, token, host).args(push), None).map_err(|_| "This project isn't on GitHub yet.".to_string())?;
        if !String::from_utf8_lossy(&address).trim().starts_with(host) {
            return Err("This project is kept somewhere other than GitHub.".into());
        }
    }
    Ok(())
}

/// Brings a repository in, to a folder that isn't there yet.
pub fn clone(repository: &str, to: &Path, token: &str, host: &str) -> Result<(), String> {
    if !named(repository) {
        return Err("That isn't the name of a repository.".into());
    }
    let parent = to.parent().ok_or("That folder isn't there any more.")?;
    std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let done = whole(travelling(parent, token, host).args(["clone", "-q", "--", &format!("{host}{repository}.git")]).arg(to), None);
    if done.is_err() {
        // Git takes away what it began; a folder it leaves is empty, and only that is taken away here.
        let _ = std::fs::remove_dir(to);
    }
    done.map(|_| ()).map_err(trip)
}

/// Says where the project is on GitHub, the first time.
pub fn connect(folder: &Path, repository: &str, host: &str) -> Result<(), String> {
    if !named(repository) {
        return Err("That isn't the name of a repository.".into());
    }
    if line(folder, &["remote", "get-url", "origin"]).is_ok() {
        return Err("This project is on GitHub already.".into());
    }
    line(folder, &["remote", "add", "origin", &format!("{host}{repository}.git")]).map(|_| ())
}

/// Sends this branch. Over what GitHub has and this computer hasn't only when `over`, and then
/// only over what this computer last saw there.
pub fn push(folder: &Path, token: &str, host: &str, over: bool) -> Result<String, String> {
    origin(folder, token, host)?;
    let branch = git::look(folder).branch.ok_or("This project isn't on a branch. Go to one first.")?;
    let head = line(folder, &["rev-parse", "--verify", "-q", "HEAD"]).map_err(|_| "There is nothing to send yet. Commit first.".to_string())?;
    // The project's own check before a push has its say, without the key in its reach.
    let place = format!("refs/heads/{branch}");
    let there = line(folder, &["rev-parse", "--verify", "-q", &format!("refs/remotes/origin/{branch}")]).unwrap_or_else(|_| "0".repeat(head.len()));
    let list = std::env::temp_dir().join(format!("spectra-push-{}", super::model::new_id()));
    std::fs::write(&list, format!("{place} {head} {place} {there}\n")).map_err(|error| error.to_string())?;
    let mut hook = own_hooks(folder);
    let agreed = output(hook.args(["hook", "run", "--ignore-missing"]).arg(format!("--to-stdin={}", list.display())).args(["pre-push", "--", "origin", host]), None);
    let _ = std::fs::remove_file(&list);
    agreed.map_err(|said| kept(format!("The project's own check stopped it: {said}")))?;
    let mut sending = travelling(folder, token, host);
    sending.args(["push", "-q", "-u", "--recurse-submodules=no"]);
    if over {
        sending.arg(format!("--force-with-lease={place}:{there}"));
    }
    whole(sending.args(["origin", &format!("{place}:{place}")]), None).map_err(trip)?;
    Ok(branch)
}

/// What GitHub has now, and this branch brought up to it when nothing here stands in the way.
pub fn pull(folder: &Path, token: &str, host: &str) -> Result<(), String> {
    origin(folder, token, host)?;
    whole(travelling(folder, token, host).args(["fetch", "-q", "--prune", "--recurse-submodules=no", "origin"]), None).map_err(trip)?;
    if line(folder, &["rev-parse", "--verify", "-q", "@{upstream}"]).is_err() {
        return Ok(());
    }
    whole(plain(folder).args(["merge", "-q", "--ff-only", "@{upstream}"]), None).map(|_| ()).map_err(|said| {
        if said.contains("fast-forward") || said.contains("iverging") { "This branch went on both here and on GitHub. They have to be put together.".into() } else if said.contains("overwritten") { "Some files here changed and would be written over. Commit them first.".into() } else { kept(last_line(&said)) }
    })
}

/* ------------------------------------------------------------ Separate copies */

/// An index of its own over the project's objects, so that nothing the person has set aside for a commit changes.
struct Beside {
    folder: PathBuf,
    index: PathBuf,
}

impl Beside {
    fn of(folder: &Path) -> Result<Self, String> {
        let index = std::env::temp_dir().join(format!("spectra-index-{}", super::model::new_id()));
        let theirs = line(folder, &["rev-parse", "--path-format=absolute", "--git-path", "index"])?;
        if Path::new(&theirs).exists() {
            std::fs::copy(theirs, &index).map_err(|error| error.to_string())?;
        }
        Ok(Self { folder: folder.to_path_buf(), index })
    }
    fn git(&self) -> Result<std::process::Command, String> {
        let mut command = over_files(&self.folder)?;
        command.env("GIT_INDEX_FILE", &self.index);
        Ok(command)
    }
    /// Everything in the folder as it is now, but what git leaves out, as a tree.
    fn tree(&self) -> Result<String, String> {
        let mut paths = b".\0".to_vec();
        paths.extend(git::but_repositories(&output(self.git()?.args(["ls-files", "-s", "-z"]), None)?));
        output(self.git()?.args(["add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"]), Some(&paths))?;
        output(self.git()?.arg("write-tree"), None).map(text)
    }
    /// Puts files as they are in `tree`, and takes away those that aren't in it.
    fn put(&self, tree: &str, paths: &[String]) -> Result<(), String> {
        if paths.is_empty() {
            return Ok(());
        }
        let list: Vec<u8> = paths.iter().flat_map(|path| format!(":(top,literal){path}\0").into_bytes()).collect();
        output(self.git()?.args(["restore", "--worktree", &format!("--source={tree}"), "--pathspec-from-file=-", "--pathspec-file-nul"]), Some(&list)).map(|_| ())
    }
}

impl Drop for Beside {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.index);
    }
}

fn text(out: Vec<u8>) -> String {
    String::from_utf8_lossy(&out).trim().to_string()
}

/// A tree as a commit of Spectra's own, which is on no branch the person has.
fn as_commit(folder: &Path, tree: &str, parent: Option<&str>) -> Result<String, String> {
    let mut making = command(folder);
    for (name, value) in [("GIT_AUTHOR_NAME", "Spectra"), ("GIT_AUTHOR_EMAIL", "spectra@localhost"), ("GIT_COMMITTER_NAME", "Spectra"), ("GIT_COMMITTER_EMAIL", "spectra@localhost")] {
        making.env(name, value);
    }
    making.args(["commit-tree", tree, "-m", "A separate copy"]);
    if let Some(parent) = parent {
        making.args(["-p", parent]);
    }
    output(&mut making, None).map(text)
}

/// A copy of the project as it is now, with what isn't committed yet too. Returns what it began from.
pub fn copy(folder: &Path, to: &Path, id: &str) -> Result<String, String> {
    let begun = line(folder, &["rev-parse", "--verify", "-q", "HEAD"]).ok();
    let tree = Beside::of(folder).map_err(|_| "This project has no git, so it can't have a separate copy.".to_string())?.tree()?;
    let from = as_commit(folder, &tree, begun.as_deref())?;
    let on = format!("spectra-copy/{id}");
    if to.is_dir() {
        // Its work was brought in and it is asked for more: the same copy, from the project as it is now.
        output(over_files(to)?.args(["reset", "-q", "--hard", &from]), None)?;
        line(to, &["clean", "-q", "-fd"])?;
        return Ok(from);
    }
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let _ = line(folder, &["worktree", "prune"]);
    output(over_files(folder)?.args(["worktree", "add", "-q", "-B", &on]).arg(to).arg(&from), None).map_err(|said| kept(format!("The copy couldn't be made: {said}")))?;
    Ok(from)
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Brought {
    pub files: Vec<String>,
    /// Both changed the same lines: the file has the two versions, marked the way git does.
    pub both: Vec<String>,
}

/// Puts what was done in a copy into the project. What changed in the project meanwhile stays.
pub fn bring_in(folder: &Path, copy: &Path, from: &str) -> Result<Brought, String> {
    let here = Beside::of(folder)?;
    let ours = as_commit(folder, &here.tree()?, Some(from))?;
    let theirs = as_commit(folder, &Beside::of(copy)?.tree()?, Some(from))?;
    let mut merging = command(folder);
    merging.args(["-c", "merge.conflictStyle=merge", "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", &ours, &theirs]);
    let done = merging.output().map_err(|_| "Git isn't on this computer.".to_string())?;
    if !matches!(done.status.code(), Some(0 | 1)) {
        return Err(kept(String::from_utf8_lossy(&done.stderr).lines().last().unwrap_or("Git stopped.").to_string()));
    }
    let said = String::from_utf8_lossy(&done.stdout).into_owned();
    let mut parts = said.split('\0').filter(|part| !part.is_empty()).map(str::to_owned);
    let tree = parts.next().ok_or("Git stopped.")?;
    let mut both: Vec<String> = parts.collect();
    both.dedup();
    let files = output(command(folder).args(["diff-tree", "-r", "--no-renames", "--name-only", "-z", &ours, &tree]), None)?;
    let files: Vec<String> = String::from_utf8_lossy(&files).split('\0').filter(|path| !path.is_empty()).map(str::to_owned).collect();
    here.put(&tree, &files)?;
    Ok(Brought { files, both })
}

/// Takes a copy away once its work is in the project. Whatever still works in it keeps the folder until later.
pub fn drop_copy(folder: &Path, copy: &Path, id: &str) -> bool {
    if copy.is_dir() && over_files(folder).and_then(|mut git| output(git.args(["worktree", "remove", "--force"]).arg(copy), None)).is_err() {
        return false;
    }
    let _ = line(folder, &["branch", "-q", "-D", &format!("spectra-copy/{id}")]);
    true
}

/* -------------------------------------------------- What one message changed */

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Back {
    /// Files that are as they were before the message.
    pub back: Vec<String>,
    /// Files that changed again since, and were left.
    pub left: Vec<String>,
}

/// Takes back what changed between two pictures. A file that is no longer as the second one shows it was
/// changed by someone since: it is named and left. `look` leaves everything where it is.
pub fn take_back(photos: &Photos<'_>, before: &str, after: &str, look: bool) -> Result<Back, String> {
    let now = photos.take()?;
    let since: std::collections::HashSet<String> = photos.changed(after, &now)?.into_iter().map(|file| file.path).collect();
    // One that is already as it was needs nothing.
    let differs: std::collections::HashSet<String> = photos.changed(before, &now)?.into_iter().map(|file| file.path).collect();
    let changed = photos.changed(before, after)?.into_iter().map(|file| file.path).filter(|path| differs.contains(path));
    let (left, back): (Vec<_>, Vec<_>) = changed.partition(|path| since.contains(path));
    if !back.is_empty() && !look {
        // Git may write every line's end in Windows' way. A file that doesn't have them so keeps its own.
        let (plain, theirs): (Vec<_>, Vec<_>) = back.iter().partition(|path| std::fs::read(photos.folder.join(path)).is_ok_and(|now| !now.windows(2).any(|pair| pair == b"\r\n")));
        for (paths, ends) in [(plain, &["-c", "core.autocrlf=false", "-c", "core.eol=lf"][..]), (theirs, &[][..])] {
            if paths.is_empty() {
                continue;
            }
            let list: Vec<u8> = paths.iter().flat_map(|path| format!(":(literal){path}\0").into_bytes()).collect();
            output(photos.over_files()?.args(ends).args(["restore", "--worktree", &format!("--source={before}"), "--pathspec-from-file=-", "--pathspec-file-nul"]), Some(&list))?;
        }
    }
    Ok(Back { back, left })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(folder: &Path, path: &str, words: &str) {
        std::fs::create_dir_all(folder.join(path).parent().unwrap()).unwrap();
        std::fs::write(folder.join(path), words).unwrap();
    }
    fn read(folder: &Path, path: &str) -> String {
        std::fs::read_to_string(folder.join(path)).unwrap_or_default().replace('\r', "")
    }
    fn started() -> tempfile::TempDir {
        let folder = tempfile::tempdir().unwrap();
        line(folder.path(), &["init", "-q", "-b", "main"]).unwrap();
        folder
    }
    fn me() -> Author {
        Author { name: "Ana <x>".into(), email: "1+ana@users.noreply.github.com".into() }
    }

    #[test]
    fn a_name_on_github_is_read_from_every_form_and_nothing_else() {
        for address in ["https://github.com/ana/snake.git", "git@github.com:ana/snake.git", "ssh://git@github.com/ana/snake", "https://github.com/ana/snake/"] {
            assert_eq!(github_name(address).as_deref(), Some("ana/snake"));
        }
        for address in ["https://github.com.evil.example/ana/snake", "https://gitlab.com/ana/snake", "https://github.com/ana", "https://github.com/ana/snake/tree/x", "https://github.com/../x"] {
            assert_eq!(github_name(address), None, "{address}");
        }
    }

    #[test]
    fn rules_against_a_co_author_are_heard() {
        assert!(forbids("- NEVER add a co-author to anything"));
        assert!(forbids("No `Co-Authored-By` trailers, please"));
        assert!(forbids("Don’t add AI attribution."));
        assert!(!forbids("Add a co-author when two people worked on it.\nNever push to main."));
    }

    #[test]
    fn a_commit_is_the_persons_with_spectra_beside_them_unless_the_project_says_no() {
        let folder = started();
        let at = folder.path();
        write(at, "a.txt", "one\n");
        write(at, "b.txt", "two\n");
        let first = commit(at, "Start", Some(&["a.txt".into()]), Some(&me()), true).unwrap();
        let said = line(at, &["log", "-1", "--format=%an|%ae|%cn|%B"]).unwrap();
        assert!(said.starts_with("Ana x|1+ana@users.noreply.github.com|Ana x|Start"));
        // The person's own rules on this computer may say no as well.
        assert_eq!(said.contains(TOGETHER), first.together);
        assert_eq!(line(at, &["ls-files"]).unwrap(), "a.txt");
        assert_eq!((repo(at).changed, repo(at).keys), (1, 0));
        write(at, "app/.env", "K=1\n");
        assert_eq!((repo(at).changed, repo(at).keys), (2, 1));
        std::fs::remove_dir_all(at.join("app")).unwrap();
        write(at, "AGENTS.md", "Never add co-author lines.\n");
        assert!(!commit(at, "More", None, Some(&me()), true).unwrap().together);
        assert!(!line(at, &["log", "-1", "--format=%B"]).unwrap().contains("Co-authored"));
        assert_eq!(commit(at, "Again", None, Some(&me()), true).unwrap_err(), "There is nothing new to commit.");
        assert!(commit(at, " ", None, None, true).is_err());
        assert!(repo(at).alone);
    }

    #[test]
    fn changes_are_told_against_the_last_commit_and_before_the_first() {
        let folder = started();
        let kept_in = tempfile::tempdir().unwrap();
        let photos = Photos::of(folder.path(), kept_in.path());
        write(folder.path(), "a.txt", "one\n");
        assert_eq!(changes(&photos).unwrap().iter().map(|file| (file.path.as_str(), file.kind)).collect::<Vec<_>>(), [("a.txt", "added")]);
        commit(folder.path(), "Start", None, Some(&me()), false).unwrap();
        assert!(changes(&photos).unwrap().is_empty());
        write(folder.path(), "a.txt", "two\n");
        assert!(patch(&photos, "a.txt").unwrap().contains("+two"));
    }

    #[test]
    fn a_branch_goes_to_github_and_comes_back_and_never_writes_over_it() {
        // A folder stands in for GitHub; the way there is the same.
        let github = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(github.path().join("ana")).unwrap();
        line(github.path(), &["init", "-q", "--bare", "-b", "main", "ana/snake.git"]).unwrap();
        let host = format!("file:///{}/", github.path().to_string_lossy().replace('\\', "/").trim_start_matches('/'));
        let mine = started();
        write(mine.path(), "a.txt", "one\n");
        assert_eq!(push(mine.path(), "key", &host, false).unwrap_err(), "This project isn't on GitHub yet.");
        connect(mine.path(), "ana/snake", &host).unwrap();
        // The person's key takes no way the project's own settings chose.
        for name in ["http.proxy", "http.https://github.com/.sslVerify", "remote.origin.proxy"] {
            line(mine.path(), &["config", name, "x"]).unwrap();
            assert!(pull(mine.path(), "key", &host).unwrap_err().contains("change the way to GitHub"), "{name}");
            line(mine.path(), &["config", "--unset", name]).unwrap();
        }
        line(mine.path(), &["config", "http.postBuffer", "1000000"]).unwrap();
        assert!(push(mine.path(), "key", &host, false).unwrap_err().contains("Commit first"));
        commit(mine.path(), "Start", None, Some(&me()), false).unwrap();
        assert_eq!(push(mine.path(), "key", &host, false).unwrap(), "main");

        let all = tempfile::tempdir().unwrap();
        let theirs = all.path().join("snake");
        clone("ana/snake", &theirs, "key", &host).unwrap();
        assert_eq!(read(&theirs, "a.txt"), "one\n");
        assert!(clone("ana/none", &all.path().join("none"), "key", &host).is_err());
        assert!(clone("--upload-pack=x/y z", &all.path().join("none"), "key", &host).is_err());
        write(&theirs, "a.txt", "two\n");
        commit(&theirs, "Two", None, Some(&me()), false).unwrap();
        push(&theirs, "key", &host, false).unwrap();

        write(mine.path(), "b.txt", "mine\n");
        commit(mine.path(), "Mine", None, Some(&me()), false).unwrap();
        assert!(push(mine.path(), "key", &host, false).unwrap_err().contains("aren't here yet"));
        assert!(pull(mine.path(), "key", &host).unwrap_err().contains("both here and on GitHub"));
        assert_eq!((repo(mine.path()).ahead, repo(mine.path()).behind), (Some(1), Some(1)));
        // On a branch of its own it goes.
        branch(mine.path(), "mine/two", true).unwrap();
        assert_eq!(push(mine.path(), "key", &host, false).unwrap(), "mine/two");
        assert!(branch(mine.path(), "-f", true).is_err() && branch(mine.path(), "a b", true).is_err());
        // Over what is there only when that was said, and only over what this computer has seen there.
        branch(mine.path(), "main", false).unwrap();
        write(&theirs, "a.txt", "three\n");
        commit(&theirs, "Three", None, Some(&me()), false).unwrap();
        push(&theirs, "key", &host, false).unwrap();
        assert!(push(mine.path(), "key", &host, true).unwrap_err().contains("aren't here yet"));
        let _ = pull(mine.path(), "key", &host);
        assert_eq!(push(mine.path(), "key", &host, true).unwrap(), "main");
        assert_eq!((repo(mine.path()).ahead, repo(mine.path()).behind), (Some(0), Some(0)));
        // The key is in nothing git keeps.
        assert!(!std::fs::read_to_string(mine.path().join(".git/config")).unwrap().contains("key"));
        // Somewhere else than GitHub never gets it.
        assert_eq!(push(mine.path(), "key", HOST, false).unwrap_err(), "This project is kept somewhere other than GitHub.");
    }

    #[test]
    fn git_gets_the_key_by_asking_and_only_for_github() {
        let folder = started();
        let asked = |host: &str| output(travelling(folder.path(), "the-key", HOST).args(["credential", "fill"]), Some(format!("protocol=https\nhost={host}\n\n").as_bytes())).map(text);
        assert!(asked("github.com").unwrap().contains("password=the-key"));
        assert!(!asked("github.com.evil.example").unwrap_or_default().contains("the-key"));
        // Nor is it in what git is started with, which other programs can read.
        let command = travelling(folder.path(), "the-key", HOST);
        assert!(command.get_args().all(|arg| !arg.to_string_lossy().contains("the-key")));
    }

    #[test]
    fn the_work_of_copies_all_ends_in_the_project() {
        let folder = started();
        let at = folder.path();
        let copies = tempfile::tempdir().unwrap();
        let (one, two) = (copies.path().join("one"), copies.path().join("two"));
        // No commit yet, and work that isn't committed.
        write(at, "a.txt", "1\n2\n3\n4\n5\n6\n7\n8\n");
        write(at, "old.txt", "x\n");
        let (from_one, from_two) = (copy(at, &one, "one").unwrap(), copy(at, &two, "two").unwrap());
        assert_eq!(read(&one, "old.txt"), "x\n");
        write(&one, "a.txt", "one\n2\n3\n4\n5\n6\n7\n8\n");
        write(&one, "new/one.txt", "new\n");
        std::fs::remove_file(one.join("old.txt")).unwrap();
        write(&two, "a.txt", "1\n2\n3\n4\n5\n6\n7\ntwo\n");
        // Meanwhile the person writes too.
        write(at, "mine.txt", "mine\n");
        let brought = bring_in(at, &one, &from_one).unwrap();
        assert_eq!(brought, Brought { files: vec!["a.txt".into(), "new/one.txt".into(), "old.txt".into()], both: vec![] });
        assert_eq!(bring_in(at, &two, &from_two).unwrap().files, ["a.txt"]);
        assert_eq!(read(at, "a.txt"), "one\n2\n3\n4\n5\n6\n7\ntwo\n");
        assert_eq!((read(at, "mine.txt"), read(at, "new/one.txt"), at.join("old.txt").exists()), ("mine\n".into(), "new\n".into(), false));
        assert!(drop_copy(at, &one, "one") && !one.exists());
        // Nothing of it is among the person's branches, nor set aside for a commit.
        assert!(repo(at).branches.is_empty());
        assert_eq!(line(at, &["diff", "--cached", "--name-only"]).unwrap(), "");

        // Asked for more, the second begins from the project as it is now. Both change one line: both are there, marked.
        let again = copy(at, &two, "two").unwrap();
        assert_eq!(read(&two, "new/one.txt"), "new\n");
        write(&two, "a.txt", "theirs\n2\n3\n4\n5\n6\n7\ntwo\n");
        write(at, "a.txt", "ours\n2\n3\n4\n5\n6\n7\ntwo\n");
        let brought = bring_in(at, &two, &again).unwrap();
        assert_eq!(brought.both, ["a.txt"]);
        let both = read(at, "a.txt");
        assert!(both.contains("<<<<<<<") && both.contains("ours") && both.contains("theirs"));
    }

    #[test]
    fn what_goes_back_keeps_the_ends_of_its_lines() {
        let folder = started();
        let at = folder.path();
        line(at, &["config", "core.autocrlf", "true"]).unwrap();
        let kept_in = tempfile::tempdir().unwrap();
        let photos = Photos::of(at, kept_in.path());
        write(at, "plain.js", "1\n2\n");
        write(at, "windows.js", "1\r\n2\r\n");
        let before = photos.take().unwrap();
        write(at, "plain.js", "1\n3\n");
        write(at, "windows.js", "1\r\n3\r\n");
        let after = photos.take().unwrap();
        assert_eq!(take_back(&photos, &before, &after, false).unwrap().back.len(), 2);
        let bytes = |path: &str| std::fs::read(at.join(path)).unwrap();
        assert_eq!((bytes("plain.js"), bytes("windows.js")), (b"1\n2\n".to_vec(), b"1\r\n2\r\n".to_vec()));
    }

    #[test]
    fn one_messages_changes_go_back_and_the_persons_stay() {
        let folder = started();
        let at = folder.path();
        let kept_in = tempfile::tempdir().unwrap();
        let photos = Photos::of(at, kept_in.path());
        write(at, "a.txt", "1\n");
        write(at, "b.txt", "1\n");
        write(at, "gone.txt", "1\n");
        let before = photos.take().unwrap();
        write(at, "a.txt", "2\n");
        write(at, "b.txt", "2\n");
        write(at, "new.txt", "2\n");
        std::fs::remove_file(at.join("gone.txt")).unwrap();
        let after = photos.take().unwrap();
        write(at, "b.txt", "mine\n");
        write(at, "own.txt", "mine\n");
        assert_eq!(take_back(&photos, &before, &after, true).unwrap().back.len(), 3);
        assert_eq!(read(at, "a.txt"), "2\n");
        let took = take_back(&photos, &before, &after, false).unwrap();
        assert_eq!(took, Back { back: vec!["a.txt".into(), "gone.txt".into(), "new.txt".into()], left: vec!["b.txt".into()] });
        assert_eq!((read(at, "a.txt"), read(at, "b.txt"), read(at, "gone.txt"), read(at, "own.txt")), ("1\n".into(), "mine\n".into(), "1\n".into(), "mine\n".into()));
        assert!(!at.join("new.txt").exists());
        // A second time there is nothing left to take back but what the person has.
        assert_eq!(take_back(&photos, &before, &after, false).unwrap(), Back { back: vec![], left: vec!["b.txt".into()] });
    }
}
