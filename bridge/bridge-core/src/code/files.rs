//! The project's own files, for the page to show and the person to change. A
//! path from the page is a name inside the project and nothing else: where it
//! really leads is looked up on every read and write, links and junctions
//! included, and once more on the file after it is opened.

use std::cmp::Reverse;
use std::fs::{File, OpenOptions};
use std::io::{Read as _, Seek as _, SeekFrom, Write as _};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, UNIX_EPOCH};

use serde::Serialize;
use sha2::{Digest as _, Sha256};

use super::folder::plain;
use super::git;
use crate::locks::Locked as _;

/// A bigger file isn't read into the page.
const OPENED: u64 = 4 * 1024 * 1024;
const FOUND: usize = 60;
/// A search by name looks at this many files and folders where git can't list them.
const WALKED: usize = 200_000;
const MARK: &[u8] = b"\xEF\xBB\xBF";

const OUTSIDE: &str = "That isn't in this project.";
const GONE: &str = "That isn't there any more.";

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub folder: bool,
    /// Git leaves it out.
    pub ignored: bool,
    /// A link that leads out of the project: shown, and not followed.
    pub away: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    pub entries: Vec<Entry>,
    /// How many were left out because git leaves them out.
    pub left_out: usize,
    pub stamp: String,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "is", rename_all = "kebab-case", rename_all_fields = "camelCase")]
pub enum Opened {
    Text { text: String, version: String, stamp: String },
    Binary { size: u64, stamp: String },
    Large { size: u64, stamp: String },
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "is", rename_all = "kebab-case", rename_all_fields = "camelCase")]
pub enum Saved {
    Done { version: String, stamp: String },
    /// Something else wrote it since it was read. Nothing was saved.
    Changed { now: Opened },
    /// It was deleted since. Nothing was saved.
    Gone,
}

/// One part of a path, as a name and nothing cleverer.
fn is_name(part: &str) -> bool {
    if part.is_empty() || part == "." || part == ".." || part.contains(['\0', '/']) {
        return false;
    }
    if !cfg!(windows) {
        return true;
    }
    // `a.txt:hidden`, `\\server`, `NUL` and `name. ` all mean something else to Windows.
    let device = part.split('.').next().unwrap_or_default().trim_end().to_ascii_lowercase();
    let numbered = |kind: &str| device.strip_prefix(kind).is_some_and(|n| n.chars().count() == 1 && n.chars().all(|c| c.is_ascii_digit() || "¹²³".contains(c)));
    !(part.contains(['\\', ':', '<', '>', '"', '|', '?', '*'])
        || part.chars().any(|c| (c as u32) < 32)
        || part.ends_with(['.', ' '])
        || matches!(device.as_str(), "con" | "prn" | "aux" | "nul" | "conin$" | "conout$")
        || numbered("com")
        || numbered("lpt"))
}

fn real(path: &Path) -> std::io::Result<PathBuf> {
    std::fs::canonicalize(path).map(plain)
}

/// Git's own folder is git's: a hook written there would run by itself.
fn allowed(root: &Path, real: &Path) -> bool {
    real.strip_prefix(root).is_ok_and(|inside| !inside.components().any(|part| part.as_os_str().eq_ignore_ascii_case(".git")))
}

fn named(root: &Path, path: &str) -> Result<PathBuf, String> {
    let mut at = root.to_path_buf();
    if !path.is_empty() {
        for part in path.split('/') {
            if !is_name(part) {
                return Err(OUTSIDE.into());
            }
            at.push(part);
        }
    }
    Ok(at)
}

/// A path that names a place in a project, for a file that isn't there yet.
pub fn fits(path: &str) -> bool {
    !path.is_empty() && path.split('/').all(|part| is_name(part) && !part.eq_ignore_ascii_case(".git"))
}

/// Where a path in the project really is. Links are followed first and judged by where they end.
pub fn inside(root: &Path, path: &str) -> Result<PathBuf, String> {
    let at = named(root, path)?;
    let root = real(root).map_err(|_| GONE.to_string())?;
    let real = real(&at).map_err(|_| GONE.to_string())?;
    if allowed(&root, &real) { Ok(real) } else { Err(OUTSIDE.into()) }
}

/// Where an open file is, asked of the file itself: a folder may have been
/// swapped for a link between looking and opening.
#[cfg(windows)]
fn still_inside(root: &Path, file: &File, _path: &Path) -> bool {
    use std::os::windows::{ffi::OsStringExt as _, io::AsRawHandle as _};
    use windows_sys::Win32::Storage::FileSystem::GetFinalPathNameByHandleW;
    let mut name = vec![0_u16; 32 * 1024];
    // SAFETY: the handle is open for as long as `file` is borrowed; the buffer's own length is given.
    let length = unsafe { GetFinalPathNameByHandleW(file.as_raw_handle(), name.as_mut_ptr(), name.len() as u32, 0) } as usize;
    if length == 0 || length >= name.len() {
        return false;
    }
    let at = plain(PathBuf::from(std::ffi::OsString::from_wide(&name[..length])));
    real(root).is_ok_and(|root| allowed(&root, &at))
}

#[cfg(unix)]
fn still_inside(root: &Path, file: &File, path: &Path) -> bool {
    use std::os::unix::fs::MetadataExt as _;
    let (Ok(root), Ok(at), Ok(open)) = (real(root), real(path), file.metadata()) else { return false };
    allowed(&root, &at) && std::fs::metadata(&at).is_ok_and(|there| (there.dev(), there.ino()) == (open.dev(), open.ino()))
}

fn why(error: &std::io::Error) -> String {
    match error.kind() {
        std::io::ErrorKind::NotFound => GONE.into(),
        std::io::ErrorKind::PermissionDenied => "This computer doesn't allow that for this file.".into(),
        _ if error.raw_os_error() == Some(32) && cfg!(windows) => "Another program is using this file. Try again in a moment.".into(),
        _ => error.to_string(),
    }
}

fn open(root: &Path, path: &str, write: bool) -> Result<File, String> {
    let at = inside(root, path)?;
    if !std::fs::metadata(&at).map_err(|error| why(&error))?.is_file() {
        return Err("That isn't a file.".into());
    }
    let mut options = OpenOptions::new();
    options.read(true).write(write);
    #[cfg(windows)]
    if write {
        use std::os::windows::fs::OpenOptionsExt as _;
        options.share_mode(1); // Others may read it meanwhile, not write.
    }
    let file = options.open(&at).map_err(|error| why(&error))?;
    if still_inside(root, &file, &at) { Ok(file) } else { Err(OUTSIDE.into()) }
}

fn stamp_of(about: &std::fs::Metadata) -> String {
    let at = about.modified().ok().and_then(|at| at.duration_since(UNIX_EPOCH).ok()).map_or(0, |at| at.as_nanos());
    format!("{at}:{}", if about.is_dir() { 0 } else { about.len() })
}

/// Changes when the file does, or when something comes or goes in the folder.
pub fn stamp(root: &Path, path: &str) -> String {
    inside(root, path).ok().and_then(|at| std::fs::metadata(at).ok()).map_or_else(|| "gone".into(), |about| stamp_of(&about))
}

fn version(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

fn take_in(file: &mut File) -> Result<(Opened, Vec<u8>), String> {
    let about = file.metadata().map_err(|error| why(&error))?;
    let (size, stamp) = (about.len(), stamp_of(&about));
    if size > OPENED {
        return Ok((Opened::Large { size, stamp }, Vec::new()));
    }
    let mut bytes = Vec::with_capacity(size as usize);
    file.take(OPENED + 1).read_to_end(&mut bytes).map_err(|error| why(&error))?;
    if bytes.len() as u64 > OPENED {
        return Ok((Opened::Large { size: bytes.len() as u64, stamp }, Vec::new()));
    }
    let words = bytes.strip_prefix(MARK).unwrap_or(&bytes);
    let opened = match std::str::from_utf8(words) {
        Ok(text) if !words.contains(&0) => Opened::Text { text: text.into(), version: version(&bytes), stamp },
        _ => Opened::Binary { size, stamp },
    };
    Ok((opened, bytes))
}

/// A whole file as it is. None when it is larger than `most`.
pub fn bytes(root: &Path, path: &str, most: u64) -> Result<Option<Vec<u8>>, String> {
    let mut bytes = Vec::new();
    open(root, path, false)?.take(most + 1).read_to_end(&mut bytes).map_err(|error| why(&error))?;
    Ok((bytes.len() as u64 <= most).then_some(bytes))
}

pub fn read(root: &Path, path: &str) -> Result<Opened, String> {
    take_in(&mut open(root, path, false)?).map(|(opened, _)| opened)
}

/// The file's new words, over its old ones. It stays the same file, with its
/// owner and rights; when the drive is full it gets its old words back.
fn write_over(file: &mut File, old: &[u8], new: &[u8]) -> std::io::Result<()> {
    let put = |file: &mut File, bytes: &[u8]| {
        if bytes.len() > old.len() {
            file.set_len(bytes.len() as u64)?;
        }
        file.seek(SeekFrom::Start(0))?;
        file.write_all(bytes)?;
        file.set_len(bytes.len() as u64)?;
        file.sync_data()
    };
    put(file, new).inspect_err(|_| {
        let _ = put(file, old);
    })
}

/// Saves over the version the page read, and over no other. Without a version
/// the file must not be there yet.
pub fn save(root: &Path, path: &str, read_at: Option<&str>, text: &str) -> Result<Saved, String> {
    let done = |file: &File, bytes: &[u8]| {
        let about = file.metadata().map_err(|error| why(&error))?;
        Ok(Saved::Done { version: version(bytes), stamp: stamp_of(&about) })
    };
    let Some(read_at) = read_at else {
        let (folder, name) = path.rsplit_once('/').unwrap_or(("", path));
        if !is_name(name) || name.eq_ignore_ascii_case(".git") {
            return Err(OUTSIDE.into());
        }
        let at = inside(root, folder)?.join(name);
        let mut file = match OpenOptions::new().read(true).write(true).create_new(true).open(&at) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => return Ok(Saved::Changed { now: read(root, path)? }),
            Err(error) => return Err(why(&error)),
        };
        if !still_inside(root, &file, &at) {
            return Err(OUTSIDE.into());
        }
        write_over(&mut file, b"", text.as_bytes()).map_err(|error| why(&error))?;
        return done(&file, text.as_bytes());
    };
    let mut file = match open(root, path, true) {
        Err(said) if said == GONE => return Ok(Saved::Gone),
        opened => opened?,
    };
    let (now, old) = take_in(&mut file)?;
    if !matches!(&now, Opened::Text { version, .. } if version == read_at) {
        return Ok(Saved::Changed { now });
    }
    let mut new = if old.starts_with(MARK) { MARK.to_vec() } else { Vec::new() };
    new.extend(text.as_bytes());
    write_over(&mut file, &old, &new).map_err(|error| why(&error))?;
    done(&file, &new)
}

pub fn list(root: &Path, path: &str, all: bool) -> Result<Listing, String> {
    let at = inside(root, path)?;
    let top = real(root).map_err(|error| why(&error))?;
    let stamp = stamp(root, path);
    let mut entries = Vec::new();
    for entry in std::fs::read_dir(&at).map_err(|error| why(&error))?.flatten() {
        let Ok(name) = entry.file_name().into_string() else { continue };
        if name.eq_ignore_ascii_case(".git") {
            continue;
        }
        let Ok(kind) = entry.file_type() else { continue };
        let (folder, away) = if kind.is_symlink() {
            match real(&entry.path()) {
                Ok(ends) => (ends.is_dir(), !allowed(&top, &ends)),
                Err(_) => (false, true),
            }
        } else {
            (kind.is_dir(), false)
        };
        entries.push(Entry { name, folder, ignored: false, away });
    }
    let ignored = git::ignored(&at, entries.iter().map(|entry| entry.name.as_str()));
    for entry in &mut entries {
        entry.ignored = ignored.contains(&entry.name);
    }
    let before = entries.len();
    entries.retain(|entry| all || !entry.ignored);
    entries.sort_by_cached_key(|entry| (!entry.folder, entry.name.to_lowercase()));
    Ok(Listing { left_out: before - entries.len(), entries, stamp })
}

/// The names in the project a moment ago: a search asks again with every letter.
#[derive(Default)]
pub struct Names(Mutex<Option<(Instant, PathBuf, bool, std::sync::Arc<Vec<String>>)>>);

impl Names {
    fn of(&self, root: &Path, all: bool) -> std::sync::Arc<Vec<String>> {
        if let Some((at, of, with, names)) = &*self.0.locked()
            && of == root && *with == all && at.elapsed() < Duration::from_secs(4)
        {
            return names.clone();
        }
        let listed = if all { None } else { git::files(root) };
        let names = std::sync::Arc::new(listed.unwrap_or_else(|| {
            walkdir::WalkDir::new(root)
                .into_iter()
                .filter_entry(|entry| !entry.file_name().eq_ignore_ascii_case(".git"))
                .take(WALKED)
                .flatten()
                .filter(|entry| entry.file_type().is_file())
                .filter_map(|entry| Some(entry.path().strip_prefix(root).ok()?.to_str()?.replace('\\', "/")))
                .collect()
        }));
        *self.0.locked() = Some((Instant::now(), root.to_path_buf(), all, names.clone()));
        names
    }

    /// Files by name, the likeliest first.
    pub fn find(&self, root: &Path, query: &str, all: bool) -> Vec<String> {
        let query = query.trim().to_lowercase().replace('\\', "/");
        if query.is_empty() {
            return Vec::new();
        }
        let names = self.of(root, all);
        let mut found: Vec<_> = names.iter().filter_map(|path| Some((likeness(path, &query)?, path))).collect();
        found.sort_by_key(|(like, path)| (Reverse(*like), path.len(), path.as_str()));
        found.into_iter().map(|(_, path)| path).filter(|path| inside(root, path).is_ok()).take(FOUND).cloned().collect()
    }
}

/// How well a path answers to what was typed: its name before its folders, whole words before scattered letters.
fn likeness(path: &str, query: &str) -> Option<u8> {
    let path = path.to_lowercase();
    let name = path.rsplit('/').next().unwrap_or(&path);
    if name == query {
        return Some(5);
    }
    if name.starts_with(query) {
        return Some(4);
    }
    if name.contains(query) {
        return Some(3);
    }
    if query.split_whitespace().all(|word| path.contains(word)) {
        return Some(2);
    }
    let mut letters = path.chars();
    query.chars().filter(|c| !c.is_whitespace()).all(|wanted| letters.any(|letter| letter == wanted)).then_some(1)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(opened: Opened) -> (String, String) {
        let Opened::Text { text, version, .. } = opened else { panic!("{opened:?}") };
        (text, version)
    }

    /// A link to a folder: a junction on Windows, which needs no special rights.
    fn link(to: &Path, at: &Path) {
        #[cfg(windows)]
        assert!(std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).arg(at).arg(to).output().unwrap().status.success());
        #[cfg(unix)]
        std::os::unix::fs::symlink(to, at).unwrap();
    }

    #[test]
    fn a_path_never_leads_out_of_the_project() {
        let (folder, elsewhere) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let root = real(folder.path()).unwrap();
        std::fs::write(elsewhere.path().join("secret.txt"), "secret").unwrap();
        std::fs::create_dir_all(root.join(".git/hooks")).unwrap();
        std::fs::write(root.join(".git/config"), "x").unwrap();
        std::fs::write(root.join("a.txt"), "a").unwrap();
        std::fs::create_dir(root.join("in")).unwrap();
        link(elsewhere.path(), &root.join("out"));
        link(&root.join("in"), &root.join("also-in"));
        std::fs::write(root.join("in/b.txt"), "b").unwrap();

        let absolute = elsewhere.path().join("secret.txt").to_string_lossy().into_owned();
        for path in ["../x", "in/../../x", "in/..", "./a.txt", "in//b.txt", "/etc/passwd", "out/secret.txt", ".git/config", ".GIT/config", "a.txt\0", &absolute] {
            assert!(read(&root, path).is_err(), "read {path}");
            assert!(save(&root, path, Some("x"), "y").is_err() || save(&root, path, Some("x"), "y") == Ok(Saved::Gone), "save {path}");
            assert!(save(&root, path, None, "y").is_err(), "create {path}");
        }
        assert!(save(&root, ".git/hooks/pre-commit", None, "y").is_err());
        assert!(save(&root, "out/new.txt", None, "y").is_err());
        assert!(list(&root, "out", true).is_err() && list(&root, "..", true).is_err() && list(&root, ".git", true).is_err());
        assert_eq!(stamp(&root, "out/secret.txt"), "gone");
        if cfg!(windows) {
            for path in ["a.txt:stream", "a.txt::$DATA", "NUL", "com1.txt", "a.txt.", "a.txt ", r"in\b.txt", r"\\?\C:\Windows\win.ini", "C:/Windows/win.ini", "GIT~1/config"] {
                assert!(read(&root, path).is_err(), "{path}");
                assert!(save(&root, path, None, "y").is_err(), "{path}");
            }
        }
        assert_eq!(std::fs::read_to_string(elsewhere.path().join("secret.txt")).unwrap(), "secret");
        assert_eq!(std::fs::read_dir(elsewhere.path()).unwrap().count(), 1);

        // A link that stays in the project is the project's.
        assert_eq!(text(read(&root, "also-in/b.txt").unwrap()).0, "b");
        let listed = list(&root, "", false).unwrap().entries;
        assert_eq!(listed.iter().map(|entry| (entry.name.as_str(), entry.folder, entry.away)).collect::<Vec<_>>(), [
            ("also-in", true, false), ("in", true, false), ("out", true, true), ("a.txt", false, false),
        ]);
    }

    #[test]
    fn a_file_opened_through_a_swapped_folder_is_noticed() {
        let (folder, elsewhere) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let root = real(folder.path()).unwrap();
        std::fs::write(elsewhere.path().join("a.txt"), "theirs").unwrap();
        // As when the folder became a link just after it was looked at.
        link(elsewhere.path(), &root.join("sub"));
        let at = root.join("sub/a.txt");
        assert!(!still_inside(&root, &File::open(&at).unwrap(), &at));
        std::fs::write(root.join("mine.txt"), "mine").unwrap();
        let at = root.join("mine.txt");
        assert!(still_inside(&root, &File::open(&at).unwrap(), &at));
    }

    #[test]
    fn a_save_never_goes_over_what_someone_else_wrote() {
        let folder = tempfile::tempdir().unwrap();
        let (root, file) = (folder.path(), folder.path().join("a.txt"));
        std::fs::write(&file, "one\r\n").unwrap();
        let (_, first) = text(read(root, "a.txt").unwrap());
        std::fs::write(&file, "the agent's\n").unwrap();
        let Saved::Changed { now } = save(root, "a.txt", Some(&first), "mine\n").unwrap() else { panic!() };
        let (words, second) = text(now);
        assert_eq!(words, "the agent's\n");
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "the agent's\n");

        // Knowing of the other's words, the person may put theirs over them. Shorter and longer both end right.
        let mut at = second;
        for words in ["x", "a longer one than before\n", ""] {
            let Saved::Done { version, .. } = save(root, "a.txt", Some(&at), words).unwrap() else { panic!() };
            assert_eq!(std::fs::read_to_string(&file).unwrap(), words);
            assert_eq!(text(read(root, "a.txt").unwrap()).1, version);
            at = version;
        }
        std::fs::remove_file(&file).unwrap();
        assert_eq!(save(root, "a.txt", Some(&at), "x").unwrap(), Saved::Gone);
        assert!(!file.exists());
        assert!(matches!(save(root, "a.txt", None, "new").unwrap(), Saved::Done { .. }));
        assert!(matches!(save(root, "a.txt", None, "newer").unwrap(), Saved::Changed { .. }));
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "new");
    }

    #[test]
    fn a_mark_at_the_start_stays_and_what_is_not_text_is_not_opened() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        std::fs::write(root.join("marked.cs"), b"\xEF\xBB\xBFhi").unwrap();
        let (words, at) = text(read(root, "marked.cs").unwrap());
        assert_eq!(words, "hi");
        save(root, "marked.cs", Some(&at), "ho").unwrap();
        assert_eq!(std::fs::read(root.join("marked.cs")).unwrap(), b"\xEF\xBB\xBFho");

        std::fs::write(root.join("a.png"), b"\x89PNG\0\x01").unwrap();
        std::fs::write(root.join("latin.txt"), b"caf\xE9").unwrap();
        assert!(matches!(read(root, "a.png").unwrap(), Opened::Binary { size: 6, .. }));
        assert!(matches!(read(root, "latin.txt").unwrap(), Opened::Binary { .. }));
        File::create(root.join("big.txt")).unwrap().set_len(OPENED + 1).unwrap();
        assert!(matches!(read(root, "big.txt").unwrap(), Opened::Large { .. }));
        assert!(matches!(save(root, "big.txt", Some("x"), "small").unwrap(), Saved::Changed { .. }));
        assert_eq!(std::fs::metadata(root.join("big.txt")).unwrap().len(), OPENED + 1);
    }

    #[test]
    fn what_git_leaves_out_is_left_out_until_asked_for() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        std::process::Command::new("git").args(["init", "-q"]).current_dir(root).status().unwrap();
        std::fs::write(root.join(".gitignore"), "node_modules/\n*.log\n").unwrap();
        std::fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        std::fs::create_dir_all(root.join("src/pages")).unwrap();
        for file in ["node_modules/pkg/index.js", "a.log", "src/index.ts", "src/pages/home.tsx", "ñandú.txt"] {
            std::fs::write(root.join(file), "x").unwrap();
        }
        let names = |all| list(root, "", all).unwrap().entries.into_iter().map(|entry| entry.name).collect::<Vec<_>>();
        assert_eq!(names(false), ["src", ".gitignore", "ñandú.txt"]);
        assert_eq!(names(true), ["node_modules", "src", ".gitignore", "a.log", "ñandú.txt"]);
        assert_eq!(list(root, "", false).unwrap().left_out, 2);

        let known = Names::default();
        assert_eq!(known.find(root, "index", false), ["src/index.ts"]);
        assert_eq!(known.find(root, "index", true).len(), 2);
        assert_eq!(known.find(root, "pages home", false), ["src/pages/home.tsx"]);
        assert_eq!(known.find(root, "sphm", false), ["src/pages/home.tsx"]);
        assert_eq!(known.find(root, "ñan", false), ["ñandú.txt"]);
        assert!(known.find(root, "  ", false).is_empty());
    }
}
