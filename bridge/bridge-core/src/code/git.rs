//! What changed in a folder since a thread began. The folder is photographed
//! with git's own tools, into an index and an object store of the thread's own
//! under Spectra's data: the person's index, stash and history stay untouched.

use std::collections::HashSet;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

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

fn command(folder: &Path) -> Command {
    let mut command = Command::new(program());
    command.current_dir(folder).args([
        // Nothing the folder names is run just to look at it.
        "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "core.safecrlf=false", "-c", "core.longpaths=true", "-c", "core.quotepath=false",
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

fn output(command: &mut Command, input: Option<&[u8]>) -> Result<Vec<u8>, String> {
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
    let said = String::from_utf8_lossy(&done.stderr);
    Err(said.lines().rev().find(|line| !line.trim().is_empty()).unwrap_or("Git stopped.").trim_start_matches("fatal: ").to_string())
}

fn line(folder: &Path, args: &[&str]) -> Result<String, String> {
    output(command(folder).args(args), None).map(|out| String::from_utf8_lossy(&out).trim().to_string())
}

pub fn look(folder: &Path) -> Look {
    let git = line(folder, &["rev-parse", "--is-inside-work-tree"]).is_ok_and(|said| said == "true");
    Look {
        git,
        branch: line(folder, &["symbolic-ref", "--short", "-q", "HEAD"]).ok().filter(|name| git && !name.is_empty()),
        copies: git && line(folder, &["rev-parse", "--verify", "-q", "HEAD"]).is_ok(),
    }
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
}

impl Photos<'_> {
    fn command(&self) -> Result<Command, String> {
        let objects = line(self.folder, &["rev-parse", "--path-format=absolute", "--git-path", "objects"])?;
        let own = self.kept_in.join("objects");
        std::fs::create_dir_all(&own).map_err(|error| error.to_string())?;
        let mut command = command(self.folder);
        command
            .env("GIT_INDEX_FILE", self.kept_in.join("index"))
            .env("GIT_OBJECT_DIRECTORY", own)
            .env("GIT_ALTERNATE_OBJECT_DIRECTORIES", objects);
        Ok(command)
    }

    /// The folder as it is now, as a tree git can compare.
    pub fn take(&self) -> Result<String, String> {
        let index = self.kept_in.join("index");
        let mut first = self.command()?;
        if !index.exists() {
            // The person's own index knows which files are unchanged, which saves reading them all.
            let theirs = line(self.folder, &["rev-parse", "--path-format=absolute", "--git-path", "index"])?;
            if Path::new(&theirs).exists() {
                std::fs::copy(theirs, &index).map_err(|error| error.to_string())?;
            }
        }
        let new = output(first.args(["ls-files", "--others", "--exclude-standard", "-z"]), None)?;
        let mut paths = b".\0".to_vec();
        for name in new.split(|byte| *byte == 0).filter(|name| !name.is_empty()) {
            let name = String::from_utf8_lossy(name);
            if std::fs::metadata(self.folder.join(&*name)).is_ok_and(|file| file.len() > LARGE_FILE) {
                paths.extend(format!(":(exclude,literal){name}\0").into_bytes());
            }
        }
        output(self.command()?.args(["add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"]), Some(&paths))?;
        output(self.command()?.arg("write-tree"), None).map(|tree| String::from_utf8_lossy(&tree).trim().to_string())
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
    output(command(folder).args(["worktree", "add", "-b", branch]).arg(to).arg("HEAD"), None).map_err(|said| kept(format!("The copy couldn't be made: {said}")))?;
    let work = to.join(inside);
    if work.is_dir() { Ok(work) } else { Err("The project's folder isn't in git yet, so it can't be copied.".into()) }
}

/// Takes a copy away when nothing in it would be lost; otherwise it stays.
pub fn remove_copy(folder: &Path, copy: &Path, branch: &str) -> Result<(), String> {
    output(command(folder).args(["worktree", "remove"]).arg(copy), None)?;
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
        let run = |args: &[&str]| output(command(folder.path()).args(["-c", "user.name=t", "-c", "user.email=t@t"]).args(args), None).unwrap();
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
        let photos = Photos { folder: folder.path(), kept_in: kept_in.path() };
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
    fn a_folder_without_git_says_so() {
        let folder = tempfile::tempdir().unwrap();
        assert_eq!(look(folder.path()), Look { git: false, branch: None, copies: false });
    }
}
