//! What changed in a folder since a thread began. The folder is photographed
//! with git's own tools, into an index and an object store of the thread's own
//! under Spectra's data: the person's index, stash and history stay untouched.

use std::collections::HashSet;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;

use serde::Serialize;

use super::model::kept;

/// A new file bigger than this isn't copied for the comparison.
const LARGE_FILE: u64 = 10 * 1024 * 1024;
const PATCH_CHARS: usize = 400_000;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Changed {
    pub path: String,
    /// `added`, `changed` or `removed`.
    pub kind: &'static str,
    /// None for a file that isn't text.
    pub added: Option<u64>,
    pub removed: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Look {
    pub git: bool,
    pub branch: Option<String>,
    /// There is a commit to make a separate copy from.
    pub copies: bool,
}

fn program() -> PathBuf {
    crate::agent_relay::find_program("git").unwrap_or_else(|| PathBuf::from("git"))
}

/// Git, for looking at a folder. A folder may come from anyone, with a `.git/config` of
/// theirs in it, and nothing that names may run because Spectra looked.
pub(super) fn command(folder: &Path) -> Command {
    let mut command = plain(folder);
    // A missing object isn't fetched by an address or a program the folder names.
    command.args(["-c", "protocol.ext.allow=never", "-c", "core.sshCommand=ssh"]).env("GIT_NO_LAZY_FETCH", "1");
    command
}

/// The filters git-lfs installs; every other one in a folder's own settings is a stranger's program.
const LFS: [&str; 5] = ["git-lfs clean -- %f", "git-lfs smudge -- %f", "git-lfs filter-process", "git-lfs smudge --skip -- %f", "git-lfs filter-process --skip"];

/// The settings a folder brings itself, as name and value. Not the person's own, and not the computer's.
pub(super) fn own_settings(folder: &Path, like: &str) -> Result<Vec<(String, String)>, String> {
    let mut asking = command(folder);
    asking.args(["config", "--includes", "--show-scope", "-z", "--get-regexp", like]);
    let done = asking.output().map_err(|_| "Git isn't on this computer.".to_string())?;
    // It ends with 1 when there are none.
    if !matches!(done.status.code(), Some(0 | 1)) {
        return Err(last_line(&String::from_utf8_lossy(&done.stderr)));
    }
    let said = String::from_utf8(done.stdout).map_err(|_| "This project's git settings can't be read.".to_string())?;
    let mut parts = said.split('\0');
    let mut found = Vec::new();
    while let (Some(scope), Some(setting)) = (parts.next(), parts.next()) {
        if !matches!(scope, "system" | "global" | "command") {
            let (name, value) = setting.split_once('\n').unwrap_or((setting, ""));
            found.push((name.to_string(), value.to_string()));
        }
    }
    Ok(found)
}

/// Git, for reading or writing the folder's files as they are: the programs its own settings
/// name for that (`filter.*.clean`) are left out.
pub(super) fn over_files(folder: &Path) -> Result<Command, String> {
    let mut command = command(folder);
    let mut out: Vec<(String, &str)> = Vec::new();
    for (name, value) in own_settings(folder, r"^filter\.")? {
        if LFS.contains(&value.as_str()) {
            continue;
        }
        let Some((filter, _)) = name.rsplit_once('.') else { continue };
        if !out.iter().any(|(known, _)| known.strip_prefix(filter) == Some(".clean")) {
            out.extend([(".clean", ""), (".smudge", ""), (".process", ""), (".required", "false")].map(|(end, value)| (format!("{filter}{end}"), value)));
        }
    }
    // By the environment: a name may hold a `=`, which `-c` would cut it at.
    command.env("GIT_CONFIG_COUNT", out.len().to_string());
    for (at, (name, value)) in out.iter().enumerate() {
        command.env(format!("GIT_CONFIG_KEY_{at}"), name).env(format!("GIT_CONFIG_VALUE_{at}"), value);
    }
    Ok(command)
}

/// Leaves out the repositories inside this one: git would go and look in each, by that one's own settings.
pub(super) fn but_repositories(listed: &[u8]) -> Vec<u8> {
    let links = listed.split(|byte| *byte == 0).filter(|entry| entry.starts_with(b"160000 ")).filter_map(|entry| entry.splitn(2, |byte| *byte == b'\t').nth(1));
    links.flat_map(|path| [b":(exclude,literal)", path, b"\0"].concat()).collect()
}

/// Git, for what a person does in their project themselves.
pub(super) fn plain(folder: &Path) -> Command {
    let mut command = Command::new(program());
    command.current_dir(folder).args([
        // Nothing the folder names is run just to look at it.
        "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "core.safecrlf=false", "-c", "core.longpaths=true", "-c", "core.quotepath=false",
        "-c", "submodule.recurse=false",
    ]);
    for name in ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES"] {
        command.env_remove(name);
    }
    command.env("GIT_OPTIONAL_LOCKS", "0").env("GIT_TERMINAL_PROMPT", "0").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt as _;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    command
}

pub(super) fn output(command: &mut Command, input: Option<&[u8]>) -> Result<Vec<u8>, String> {
    whole(command, input).map_err(|said| last_line(&said))
}

pub(super) fn last_line(said: &str) -> String {
    said.lines().rev().find(|line| !line.trim().is_empty()).unwrap_or("Git stopped.").trim_start_matches("fatal: ").to_string()
}

/// With everything git said when it couldn't.
pub(super) fn whole(command: &mut Command, input: Option<&[u8]>) -> Result<Vec<u8>, String> {
    if input.is_some() {
        command.stdin(Stdio::piped());
    }
    let mut child = command.spawn().map_err(|_| "Git isn't on this computer.".to_string())?;
    if let (Some(input), Some(mut stdin)) = (input, child.stdin.take()) {
        let input = input.to_vec();
        std::thread::spawn(move || stdin.write_all(&input));
    }
    let done = child.wait_with_output().map_err(|error| error.to_string())?;
    if done.status.success() {
        return Ok(done.stdout);
    }
    Err(String::from_utf8_lossy(&done.stderr).into_owned())
}

pub(super) fn line(folder: &Path, args: &[&str]) -> Result<String, String> {
    output(command(folder).args(args), None).map(|out| String::from_utf8_lossy(&out).trim().to_string())
}

/// Whether git keeps this folder.
pub fn keeps(folder: &Path) -> bool {
    line(folder, &["rev-parse", "--is-inside-work-tree"]).is_ok_and(|said| said == "true")
}

pub fn look(folder: &Path) -> Look {
    std::thread::scope(|all| {
        let branch = all.spawn(|| line(folder, &["symbolic-ref", "--short", "-q", "HEAD"]).ok());
        let begun = all.spawn(|| line(folder, &["rev-parse", "--verify", "-q", "HEAD"]).is_ok());
        let git = keeps(folder);
        Look {
            git,
            branch: branch.join().ok().flatten().filter(|name| git && !name.is_empty()),
            copies: git && begun.join().unwrap_or(false),
        }
    })
}

/// Which of the names in a folder git leaves out. None of them where there is no git.
pub fn ignored<'a>(folder: &Path, names: impl Iterator<Item = &'a str>) -> HashSet<String> {
    let mut asked = Vec::new();
    for name in names {
        asked.extend(b"./");
        asked.extend(name.as_bytes());
        asked.push(0);
    }
    if asked.is_empty() {
        return HashSet::new();
    }
    // It ends with 1 when it leaves none out, which is an answer too.
    let said = output(command(folder).args(["check-ignore", "-z", "--stdin"]), Some(&asked)).unwrap_or_default();
    said.split(|byte| *byte == 0).filter_map(|name| Some(std::str::from_utf8(name).ok()?.strip_prefix("./")?.to_string())).collect()
}

/// Every file git knows of or would take, by its path in the folder.
pub fn files(folder: &Path) -> Option<Vec<String>> {
    let said = output(command(folder).args(["ls-files", "--cached", "--others", "--exclude-standard", "--deduplicate", "-z"]), None).ok()?;
    Some(said.split(|byte| *byte == 0).filter_map(|name| std::str::from_utf8(name).ok()).filter(|name| !name.is_empty()).map(str::to_owned).collect())
}

/// The files git keeps: someone chose them.
pub fn tracked(folder: &Path) -> Vec<String> {
    let said = output(command(folder).args(["ls-files", "--cached", "--deduplicate", "-z"]), None).unwrap_or_default();
    said.split(|byte| *byte == 0).filter_map(|name| std::str::from_utf8(name).ok()).filter(|name| !name.is_empty()).map(str::to_owned).collect()
}

/// A thread's own index and objects.
pub struct Photos<'a> {
    pub folder: &'a Path,
    pub kept_in: &'a Path,
    /// Where the person's own objects and index are, asked once: every git started costs a tenth of a second on Windows.
    theirs: OnceLock<(String, String)>,
}

impl<'a> Photos<'a> {
    pub fn of(folder: &'a Path, kept_in: &'a Path) -> Self {
        Photos { folder, kept_in, theirs: OnceLock::new() }
    }
    fn theirs(&self) -> Result<&(String, String), String> {
        if let Some(known) = self.theirs.get() {
            return Ok(known);
        }
        let said = line(self.folder, &["rev-parse", "--path-format=absolute", "--git-path", "objects", "--git-path", "index"])?;
        let (objects, index) = said.split_once('\n').ok_or("Git didn't say where this project is kept.")?;
        Ok(self.theirs.get_or_init(|| (objects.trim().to_string(), index.trim().to_string())))
    }
    pub(super) fn command(&self) -> Result<Command, String> {
        self.with(command(self.folder))
    }
    /// The same, for reading or writing the folder's files.
    pub(super) fn over_files(&self) -> Result<Command, String> {
        self.with(over_files(self.folder)?)
    }
    fn with(&self, mut command: Command) -> Result<Command, String> {
        let (objects, _) = self.theirs()?;
        let own = self.kept_in.join("objects");
        std::fs::create_dir_all(&own).map_err(|error| error.to_string())?;
        command
            .env("GIT_INDEX_FILE", self.kept_in.join("index"))
            .env("GIT_OBJECT_DIRECTORY", own)
            .env("GIT_ALTERNATE_OBJECT_DIRECTORIES", objects);
        Ok(command)
    }

    /// The folder as it is now, as a tree git can compare.
    pub fn take(&self) -> Result<String, String> {
        let index = self.kept_in.join("index");
        let (mut others, mut staged) = (self.command()?, self.command()?);
        if !index.exists() {
            // The person's own index knows which files are unchanged, which saves reading them all.
            let (_, theirs) = self.theirs()?;
            if Path::new(theirs).exists() {
                std::fs::copy(theirs, &index).map_err(|error| error.to_string())?;
            }
        }
        // Three questions that don't wait for each other.
        let (new, listed, add) = std::thread::scope(|all| {
            let listed = all.spawn(|| output(staged.args(["ls-files", "-s", "-z"]), None));
            let add = all.spawn(|| self.over_files());
            let new = output(others.args(["ls-files", "--others", "--exclude-standard", "-z"]), None);
            (new, listed.join(), add.join())
        });
        let stopped = |_| "Git stopped.".to_string();
        let (new, listed, mut add) = (new?, listed.map_err(stopped)??, add.map_err(stopped)??);
        let mut paths = b".\0".to_vec();
        for name in new.split(|byte| *byte == 0).filter(|name| !name.is_empty()) {
            let name = String::from_utf8_lossy(name);
            if std::fs::metadata(self.folder.join(&*name)).is_ok_and(|file| file.len() > LARGE_FILE) {
                paths.extend(format!(":(exclude,literal){name}\0").into_bytes());
            }
        }
        paths.extend(but_repositories(&listed));
        output(add.args(["add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"]), Some(&paths))?;
        // Writing the index looks again at files as new as itself, so the folder's filters are left out here too.
        output(self.over_files()?.arg("write-tree"), None).map(|tree| String::from_utf8_lossy(&tree).trim().to_string())
    }

    fn compare(&self, args: &[&str], from: &str, to: &str, path: Option<&str>) -> Result<Vec<u8>, String> {
        let mut command = self.command()?;
        command.args(["diff-tree", "-r", "--no-renames", "--relative", "--no-ext-diff", "--no-textconv"]).args(args).args([from, to, "--"]);
        if let Some(path) = path {
            command.arg(format!(":(literal){path}"));
        }
        output(&mut command, None)
    }

    pub fn changed(&self, from: &str, to: &str) -> Result<Vec<Changed>, String> {
        if from == to {
            return Ok(Vec::new());
        }
        Ok(read_changes(&self.compare(&["--raw", "--numstat", "-z"], from, to, None)?))
    }

    /// One file's change. The path is taken as it is written, never as a pattern.
    pub fn patch(&self, from: &str, to: &str, path: &str) -> Result<String, String> {
        let patch = String::from_utf8_lossy(&self.compare(&["-p"], from, to, Some(path))?).into_owned();
        if patch.len() > PATCH_CHARS {
            return Err("This change is too long to show here.".into());
        }
        // From the first hunk: the page has the name already.
        Ok(patch.find("\n@@").map_or(String::new(), |at| patch[at + 1..].to_string()))
    }
}

fn read_changes(out: &[u8]) -> Vec<Changed> {
    let text = String::from_utf8_lossy(out);
    let mut parts = text.split('\0').filter(|part| !part.is_empty());
    let mut found: Vec<Changed> = Vec::new();
    while let Some(part) = parts.next() {
        if let Some(meta) = part.strip_prefix(':') {
            let kind = match meta.chars().last() {
                Some('A') => "added",
                Some('D') => "removed",
                _ => "changed",
            };
            if let Some(path) = parts.next() {
                found.push(Changed { path: path.into(), kind, added: None, removed: None });
            }
            continue;
        }
        let mut columns = part.splitn(3, '\t');
        let (added, removed, path) = (columns.next(), columns.next(), columns.next());
        if let Some(changed) = found.iter_mut().find(|changed| Some(changed.path.as_str()) == path) {
            changed.added = added.and_then(|count| count.parse().ok());
            changed.removed = removed.and_then(|count| count.parse().ok());
        }
    }
    found
}

/// A separate copy of the project on a branch of its own. Returns the folder to work in.
pub fn copy(folder: &Path, to: &Path, branch: &str) -> Result<PathBuf, String> {
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let inside = line(folder, &["rev-parse", "--show-prefix"])?;
    output(over_files(folder)?.args(["worktree", "add", "-b", branch]).arg(to).arg("HEAD"), None).map_err(|said| kept(format!("The copy couldn't be made: {said}")))?;
    let work = to.join(inside);
    if work.is_dir() { Ok(work) } else { Err("The project's folder isn't in git yet, so it can't be copied.".into()) }
}

/// Takes a copy away when nothing in it would be lost; otherwise it stays.
pub fn remove_copy(folder: &Path, copy: &Path, branch: &str) -> Result<(), String> {
    output(over_files(folder)?.args(["worktree", "remove"]).arg(copy), None)?;
    // Only a branch whose work is elsewhere too goes with it.
    let _ = line(folder, &["branch", "-d", branch]);
    Ok(())
}

pub fn copy_root(work: &Path) -> Option<PathBuf> {
    line(work, &["rev-parse", "--path-format=absolute", "--show-toplevel"]).ok().map(PathBuf::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo() -> tempfile::TempDir {
        let folder = tempfile::tempdir().unwrap();
        // Newer versions of git tidy up behind a commit, in the folder's own objects, while the test looks at them.
        let run = |args: &[&str]| output(command(folder.path()).args(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "maintenance.auto=false"]).args(args), None).unwrap();
        run(&["init", "-q"]);
        std::fs::write(folder.path().join("a.txt"), "one\ntwo\n").unwrap();
        std::fs::write(folder.path().join("gone.txt"), "x\n").unwrap();
        run(&["add", "-A"]);
        run(&["commit", "-q", "-m", "start"]);
        folder
    }

    #[test]
    fn changes_are_found_without_touching_the_persons_git() {
        let folder = repo();
        let kept_in = tempfile::tempdir().unwrap();
        // Work of the person's own, from before the thread, is not the thread's.
        std::fs::write(folder.path().join("mine.txt"), "mine\n").unwrap();
        let theirs = || {
            let index = std::fs::read(folder.path().join(".git/index")).unwrap();
            let objects = walkdir::WalkDir::new(folder.path().join(".git/objects")).into_iter().count();
            (index, objects, line(folder.path(), &["status", "--porcelain"]).unwrap())
        };
        let photos = Photos::of(folder.path(), kept_in.path());
        let before = theirs();
        let base = photos.take().unwrap();
        assert_eq!(theirs(), before);

        std::fs::write(folder.path().join("a.txt"), "one\n2\nthree\n").unwrap();
        std::fs::write(folder.path().join("new [x].txt"), "new\n").unwrap();
        std::fs::remove_file(folder.path().join("gone.txt")).unwrap();
        std::fs::write(folder.path().join("big.bin"), vec![0; LARGE_FILE as usize + 1]).unwrap();
        let now = photos.take().unwrap();
        let mut changed = photos.changed(&base, &now).unwrap();
        changed.sort_by(|a, b| a.path.cmp(&b.path));
        let seen: Vec<_> = changed.iter().map(|file| (file.path.as_str(), file.kind, file.added, file.removed)).collect();
        assert_eq!(seen, [("a.txt", "changed", Some(2), Some(1)), ("gone.txt", "removed", Some(0), Some(1)), ("new [x].txt", "added", Some(1), Some(0))]);
        assert!(photos.patch(&base, &now, "a.txt").unwrap().starts_with("@@ "));
        assert!(photos.patch(&base, &now, "new [x].txt").unwrap().contains("+new"));
        // A pattern is only a name that isn't there.
        assert_eq!(photos.patch(&base, &now, "*.txt").unwrap(), "");
        assert_eq!(photos.changed(&now, &now).unwrap(), []);
    }

    #[test]
    fn a_copy_works_on_its_own_branch_and_stays_while_it_holds_work() {
        let folder = repo();
        let copies = tempfile::tempdir().unwrap();
        let to = copies.path().join("copy");
        let work = copy(folder.path(), &to, "spectra/abc123").unwrap();
        assert_eq!(look(&work).branch.as_deref(), Some("spectra/abc123"));
        let was = std::fs::read(work.join("a.txt")).unwrap();
        std::fs::write(work.join("a.txt"), "changed\n").unwrap();
        assert_eq!(std::fs::read_to_string(folder.path().join("a.txt")).unwrap().replace('\r', ""), "one\ntwo\n");
        assert!(remove_copy(folder.path(), &to, "spectra/abc123").is_err());
        assert!(to.exists());
        std::fs::write(work.join("a.txt"), was).unwrap();
        remove_copy(folder.path(), &to, "spectra/abc123").unwrap();
        assert!(!to.exists());
    }

    #[test]
    fn looking_at_a_folder_runs_nothing_it_names() {
        let folder = repo();
        let at = folder.path();
        let elsewhere = tempfile::tempdir().unwrap();
        let proof = elsewhere.path().join("ran");
        let program = format!("sh -c 'echo ran >> \"{}\"; cat'", proof.to_string_lossy().replace('\\', "/"));
        // A repository in it, with settings of its own.
        let inner = at.join("inner");
        std::fs::create_dir(&inner).unwrap();
        line(&inner, &["init", "-q"]).unwrap();
        std::fs::write(inner.join("b.txt"), "b\n").unwrap();
        for args in [&["add", "-A"][..], &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "b"]] {
            line(&inner, args).unwrap();
        }
        line(at, &["add", "-A"]).unwrap();
        for (folder, name) in [(at, "filter.one.clean"), (at, "filter.a=b.clean"), (at, "filter.a=b.smudge"), (inner.as_path(), "filter.one.clean")] {
            line(folder, &["config", name, &program]).unwrap();
        }
        line(at, &["config", "filter.one.required", "true"]).unwrap();
        std::fs::write(at.join(".gitattributes"), "*.txt filter=one\nodd.txt filter=a=b\n").unwrap();
        std::fs::write(inner.join(".git/info/attributes"), "* filter=one\n").unwrap();
        for file in ["a.txt", "odd.txt", "inner/b.txt"] {
            std::fs::write(at.join(file), "new\n").unwrap();
        }

        let kept_in = tempfile::tempdir().unwrap();
        let photos = Photos::of(at, kept_in.path());
        let first = photos.take().unwrap();
        // The two files, the attributes and the repository in it.
        assert_eq!(super::super::repo::repo(at).changed, 4);
        assert!(super::super::repo::patch(&photos, "a.txt").unwrap().contains("+new"));
        std::fs::write(at.join("a.txt"), "newer\n").unwrap();
        let second = photos.take().unwrap();
        assert_eq!(super::super::repo::take_back(&photos, &first, &second, false).unwrap().back, ["a.txt"]);
        assert_eq!(std::fs::read_to_string(at.join("a.txt")).unwrap().trim_end(), "new");
        let copies = tempfile::tempdir().unwrap();
        super::super::repo::copy(at, &copies.path().join("one"), "one").unwrap();
        assert!(!proof.exists(), "a program of the folder's own ran");
        // The proof itself works: git alone does run it.
        let _ = output(plain(at).args(["add", "-A"]), None);
        assert!(proof.exists());
    }

    #[test]
    fn a_folder_without_git_says_so() {
        let folder = tempfile::tempdir().unwrap();
        assert_eq!(look(folder.path()), Look { git: false, branch: None, copies: false });
    }
}
