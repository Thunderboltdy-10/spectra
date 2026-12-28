//! An index of what this computer keeps that Spectra can take, by name.
//!
//! Adding something starts from its name, not from where it is kept, so a
//! search has to answer while the person types: the names are read once, in
//! the background, and kept in memory. Names, dates and sizes only; no file is
//! opened, nothing online is downloaded and nothing leaves this computer but
//! the matches of a search the person makes.
//!
//! It looks where `computer_names` does. Code projects are one folder here,
//! whatever is in them. A folder kept by OneDrive or Google Drive is marked,
//! so a search leaves out what a connected account already answers for.

use std::cmp::Reverse;
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, UNIX_EPOCH};

use crate::computer_names::{here, is_drive, out_of_sight, plain};
use crate::folder_rules::{looks_like_code_project, skips_folder_by_name};
use crate::native_formats::{carries_native_payload, travels_to_spectra};

/// How long the names stand before they are read again.
const FRESH_FOR: Duration = Duration::from_secs(10 * 60);
/// A reading ends by then, whatever the disk is like.
const READ_FOR: Duration = Duration::from_secs(120);
const DEPTH: usize = 14;
/// A cloud drive's own folder sits this close to the top of its place.
const DRIVES_WITHIN: usize = 3;

/// What comes in as a copy, besides what syncs.
const COPIED: &[&str] = &["txt", "md", "markdown", "csv", "tsv", "rtf", "doc", "xls", "ppt", "odt", "ods", "odp"];

fn extension(name: &str) -> &str {
    name.rsplit_once('.').map_or("", |(stem, extension)| if stem.is_empty() { "" } else { extension })
}

/// Whether Spectra can take a file with this name at all.
pub fn takes(name: &str) -> bool {
    let extension = extension(name);
    travels_to_spectra(extension) || COPIED.iter().any(|kind| extension.eq_ignore_ascii_case(kind))
}

fn is_document(name: &str) -> bool {
    carries_native_payload(extension(name)) || extension(name).eq_ignore_ascii_case("pdf")
}

struct Folder {
    /// The folder it is in; its own number for a place.
    parent: u32,
    name: Box<str>,
    plain: Box<str>,
    /// The drive that keeps it, as `cloud_drive::drive_of` names it.
    drive: Option<u8>,
    /// Where a place starts on this computer.
    root: Option<Box<Path>>,
    depth: u8,
    changed_at: u64,
}

struct File {
    folder: u32,
    name: Box<str>,
    plain: Box<str>,
    changed_at: u64,
    size: u64,
}

#[derive(Default)]
struct Index {
    folders: Vec<Folder>,
    files: Vec<File>,
    drives: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hit {
    pub path: PathBuf,
    pub name: String,
    /// The folders it is in, nearest last: "Documents", "IB", "Physics".
    pub within: Vec<String>,
    pub folder: bool,
    pub changed_at: Option<u64>,
    pub size: u64,
}

impl Index {
    fn drive(&mut self, name: Option<String>) -> Option<u8> {
        let name = name?;
        let at = self.drives.iter().position(|known| *known == name).unwrap_or_else(|| {
            self.drives.push(name);
            self.drives.len() - 1
        });
        u8::try_from(at).ok()
    }

    /// From the place down to this folder.
    fn chain(&self, folder: u32) -> Vec<&Folder> {
        let mut chain = Vec::new();
        let mut at = folder;
        loop {
            let folder = &self.folders[at as usize];
            chain.push(folder);
            if folder.parent == at {
                break;
            }
            at = folder.parent;
        }
        chain.reverse();
        chain
    }

    fn path(&self, folder: u32) -> PathBuf {
        let mut path = PathBuf::new();
        for part in self.chain(folder) {
            match &part.root {
                Some(root) => path.push(root),
                None => path.push(&*part.name),
            }
        }
        path
    }

    fn search(&self, query: &str, covered: &[String], at_most: usize) -> Vec<Hit> {
        let query = plain(query);
        let words: Vec<&str> = query.split_whitespace().collect();
        let left_out: Vec<bool> = self.drives.iter().map(|drive| is_covered(drive, covered)).collect();
        let hidden = |folder: &Folder| folder.drive.is_some_and(|drive| left_out[drive as usize]);
        // Best first: the name is what was typed, starts with it, has a word that does, or only holds it.
        let rank = |name: &str, within: u32| -> Option<u8> {
            let (inside, outside): (Vec<&str>, Vec<&str>) = words.iter().partition(|word| name.contains(**word));
            if inside.is_empty() {
                return None;
            }
            if !outside.is_empty() {
                // "biology lab report": the report is in a folder called Biology.
                let chain = self.chain(within);
                return outside.iter().all(|word| chain.iter().any(|folder| folder.plain.contains(word))).then_some(4);
            }
            let query = query.trim();
            Some(if name == query || name.strip_prefix(query).is_some_and(|rest| rest.starts_with(' ') && !rest[1..].contains(' ')) {
                0
            } else if name.starts_with(query) {
                1
            } else if words.iter().all(|word| name.split(' ').any(|part| part.starts_with(word))) {
                2
            } else {
                3
            })
        };
        let mut found: Vec<(u8, bool, Reverse<u64>, u32)> = Vec::new();
        for (at, folder) in self.folders.iter().enumerate() {
            if words.is_empty() || folder.root.is_some() || hidden(folder) {
                continue;
            }
            if let Some(rank) = rank(&folder.plain, folder.parent) {
                found.push((rank, false, Reverse(folder.changed_at), at as u32));
            }
        }
        for (at, file) in self.files.iter().enumerate() {
            if hidden(&self.folders[file.folder as usize]) {
                continue;
            }
            // Nothing typed yet: the documents changed last, which is often what someone came to add.
            let rank = if words.is_empty() { is_document(&file.name).then_some(0) } else { rank(&file.plain, file.folder) };
            if let Some(rank) = rank {
                found.push((rank, true, Reverse(file.changed_at), at as u32));
            }
        }
        if found.len() > at_most {
            found.select_nth_unstable(at_most);
            found.truncate(at_most);
        }
        found.sort_unstable();
        found
            .into_iter()
            .map(|(_, is_file, Reverse(changed_at), at)| {
                let (name, within, size) = if is_file {
                    let file = &self.files[at as usize];
                    (&file.name, file.folder, file.size)
                } else {
                    let folder = &self.folders[at as usize];
                    (&folder.name, folder.parent, 0)
                };
                Hit {
                    path: self.path(within).join(&**name),
                    name: name.to_string(),
                    within: self.chain(within).into_iter().map(|folder| folder.name.to_string()).collect(),
                    folder: !is_file,
                    changed_at: (changed_at > 0).then_some(changed_at),
                    size,
                }
            })
            .collect()
    }
}

/// `covered` names drives as `cloud_drive::drive_of` does; "onedrive/work"
/// stands for every work or school one.
fn is_covered(drive: &str, covered: &[String]) -> bool {
    covered.iter().any(|it| it == drive || (it == "onedrive/work" && drive.starts_with("onedrive/") && drive != "onedrive/personal"))
}

fn changed(metadata: &std::fs::Metadata) -> u64 {
    metadata
        .modified()
        .ok()
        .and_then(|at| at.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |at| at.as_millis() as u64)
}

/// Reads every name, nearest the top first, giving each folder's to `with` as
/// it is read, so a first search has something to answer from at once.
fn read(places: &[(String, PathBuf)], until: Instant, mut with: impl FnMut(&mut dyn FnMut(&mut Index))) {
    let homes: Vec<&PathBuf> = places.iter().filter(|(name, _)| !is_drive(name)).map(|(_, path)| path).collect();
    let mut queue: VecDeque<(u32, PathBuf, &str)> = VecDeque::new();
    with(&mut |index| {
        for (name, path) in places {
            let at = index.folders.len() as u32;
            let drive = index.drive(crate::cloud_drive::drive_of(path));
            index.folders.push(Folder {
                parent: at,
                name: name.as_str().into(),
                plain: plain(name).into(),
                drive,
                root: Some(path.clone().into_boxed_path()),
                depth: 0,
                changed_at: 0,
            });
            queue.push_back((at, path.clone(), name));
        }
    });
    while let Some((at, folder, place)) = queue.pop_front() {
        if Instant::now() > until {
            return;
        }
        let Ok(listing) = std::fs::read_dir(&folder) else { continue };
        // DirEntry metadata does not follow links, so a link is seen as a link.
        let entries: Vec<(String, std::fs::Metadata)> = listing
            .flatten()
            .filter_map(|entry| Some((entry.file_name().to_string_lossy().into_owned(), entry.metadata().ok()?)))
            .collect();
        if looks_like_code_project(entries.iter().map(|(name, metadata)| (name.as_str(), metadata.is_dir()))) {
            continue;
        }
        let mut below: Vec<(u32, PathBuf)> = Vec::new();
        with(&mut |index| {
            let (depth, drive) = {
                let own = &index.folders[at as usize];
                (own.depth, own.drive)
            };
            for (name, metadata) in &entries {
                if out_of_sight(place, usize::from(depth), name, metadata) {
                    continue;
                }
                if metadata.is_dir() {
                    let path = folder.join(name);
                    if skips_folder_by_name(name) || (is_drive(place) && homes.iter().any(|home| path.starts_with(home) || home.starts_with(&path))) {
                        continue;
                    }
                    let number = index.folders.len() as u32;
                    let drive = match drive {
                        Some(drive) => Some(drive),
                        None if usize::from(depth) < DRIVES_WITHIN => index.drive(crate::cloud_drive::drive_of(&path)),
                        None => None,
                    };
                    index.folders.push(Folder {
                        parent: at,
                        name: name.as_str().into(),
                        plain: plain(name).into(),
                        drive,
                        root: None,
                        depth: depth + 1,
                        changed_at: changed(metadata),
                    });
                    if usize::from(depth) + 1 < DEPTH {
                        below.push((number, path));
                    }
                } else if takes(name) {
                    index.files.push(File {
                        folder: at,
                        name: name.as_str().into(),
                        plain: plain(name).into(),
                        changed_at: changed(metadata),
                        size: metadata.len(),
                    });
                }
            }
        });
        queue.extend(below.into_iter().map(|(number, path)| (number, path, place)));
    }
}

#[derive(Default)]
struct Known {
    index: Index,
    read_at: Option<Instant>,
    reading_since: Option<Instant>,
}

static KNOWN: Mutex<Option<Known>> = Mutex::new(None);

fn with_known<T>(use_it: impl FnOnce(&mut Known) -> T) -> T {
    let mut guard = KNOWN.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    use_it(guard.get_or_insert_with(Known::default))
}

/// Starts reading when the names are missing or old. Whether a reading is under way.
pub fn warm() -> bool {
    let (start, first) = with_known(|known| {
        let reading = known.reading_since.is_some_and(|since| since.elapsed() < READ_FOR + Duration::from_secs(30));
        let stale = known.read_at.is_none_or(|at| at.elapsed() >= FRESH_FOR);
        if reading || !stale {
            return (false, false);
        }
        known.reading_since = Some(Instant::now());
        (true, known.read_at.is_none())
    });
    if start {
        let reader = std::thread::Builder::new().name("computer-index".into()).spawn(move || {
            let until = Instant::now() + READ_FOR;
            if let Ok(places) = here() {
                if first {
                    with_known(|known| known.index = Index::default());
                    read(&places, until, |add| with_known(|known| add(&mut known.index)));
                } else {
                    let mut next = Index::default();
                    read(&places, until, |add| add(&mut next));
                    with_known(|known| known.index = next);
                }
            }
            with_known(|known| {
                known.read_at = Some(Instant::now());
                known.reading_since = None;
            });
        });
        if reader.is_err() {
            with_known(|known| known.reading_since = None);
        }
    }
    with_known(|known| known.reading_since.is_some())
}

/// What is called that, best first, and whether more may still turn up.
pub fn search(query: &str, covered: &[String], at_most: usize) -> (Vec<Hit>, bool) {
    let reading = warm();
    // The first look must not wait for the whole disk: only refreshing keeps the old names standing.
    (with_known(|known| known.index.search(query, covered, at_most)), reading && with_known(|known| known.read_at.is_none()))
}

/// Forgets every name: the person took the permission back, or the computer was disconnected.
pub fn forget() {
    with_known(|known| *known = Known { reading_since: known.reading_since, ..Known::default() });
}

/// The files of a folder that Spectra can take, by their path in it with
/// forward slashes, and whether there were more than `at_most`.
pub fn files_in(folder: &Path, at_most: usize) -> (Vec<(String, PathBuf, u64)>, bool) {
    let mut files = Vec::new();
    let mut queue = VecDeque::from([(String::new(), folder.to_path_buf(), 0usize)]);
    while let Some((within, folder, depth)) = queue.pop_front() {
        let Ok(listing) = std::fs::read_dir(&folder) else { continue };
        let mut entries: Vec<_> = listing
            .flatten()
            .filter_map(|entry| Some((entry.file_name().to_string_lossy().into_owned(), entry.path(), entry.metadata().ok()?)))
            .collect();
        entries.sort_by_key(|(name, _, _)| name.to_lowercase());
        if depth > 0 && looks_like_code_project(entries.iter().map(|(name, _, metadata)| (name.as_str(), metadata.is_dir()))) {
            continue;
        }
        for (name, path, metadata) in entries {
            if out_of_sight("", 1, &name, &metadata) {
                continue;
            }
            let here = if within.is_empty() { name.clone() } else { format!("{within}/{name}") };
            if metadata.is_dir() {
                if !skips_folder_by_name(&name) && depth < DEPTH {
                    queue.push_back((here, path, depth + 1));
                }
            } else if takes(&name) {
                if files.len() == at_most {
                    return (files, true);
                }
                files.push((here, path, metadata.len()));
            }
        }
    }
    (files, false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn computer() -> (tempfile::TempDir, Vec<(String, PathBuf)>) {
        let home = tempfile::tempdir().unwrap();
        for path in [
            "Documents/IB/Physics/Lab report.docx",
            "Documents/IB/Biology/Lab report.docx",
            "Documents/IB/Biology/Enzymes.pdf",
            "Documents/Laboratory rules.pdf",
            "Documents/setup.exe",
            "Documents/Robot/package.json",
            "Documents/Robot/Lab notes.md",
            "Documents/node_modules/Lab.docx",
            "OneDrive/School/Lab summary.docx",
            "OneDrive - Colegio/Lab plan.docx",
        ] {
            let path = home.path().join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, b"x").unwrap();
        }
        let places = ["Documents", "OneDrive", "OneDrive - Colegio"].map(|name| (name.to_string(), home.path().join(name))).to_vec();
        (home, places)
    }

    fn index(places: &[(String, PathBuf)]) -> Index {
        let mut index = Index::default();
        read(places, Instant::now() + Duration::from_secs(20), |add| add(&mut index));
        index
    }

    fn names(hits: &[Hit]) -> Vec<String> {
        hits.iter().map(|hit| format!("{}/{}", hit.within.join("/"), hit.name)).collect()
    }

    #[test]
    fn it_finds_what_spectra_can_take_and_leaves_projects_and_programs() {
        let (_home, places) = computer();
        let found = names(&index(&places).search("lab", &[], 50));
        assert_eq!(found.len(), 5, "{found:?}");
        assert!(!found.iter().any(|name| name.contains("Robot/") || name.contains("node_modules")));
        // The project itself can still be brought in whole.
        assert_eq!(names(&index(&places).search("robot", &[], 50)), ["Documents/Robot"]);
        assert!(index(&places).search("setup", &[], 50).is_empty());
    }

    #[test]
    fn with_no_words_it_gives_the_documents_changed_last() {
        let (home, places) = computer();
        let newest = home.path().join("Documents/IB/Biology/Enzymes.pdf");
        std::fs::File::options().write(true).open(&newest).unwrap().set_modified(std::time::SystemTime::now() + Duration::from_secs(60)).unwrap();
        let hits = index(&places).search("", &[], 3);
        assert_eq!((hits.len(), hits[0].path.clone()), (3, newest));
        assert!(hits.iter().all(|hit| !hit.folder));
    }

    #[test]
    fn words_can_name_the_folder_it_is_in() {
        let (home, places) = computer();
        let hits = index(&places).search("biology lab", &[], 50);
        assert_eq!(names(&hits), ["Documents/IB/Biology/Lab report.docx"]);
        assert_eq!(hits[0].path, home.path().join("Documents/IB/Biology/Lab report.docx"));
    }

    #[test]
    fn a_connected_account_answers_for_its_own_drive() {
        let (_home, places) = computer();
        let index = index(&places);
        let found = |covered: &[&str]| names(&index.search("lab", &covered.iter().map(|it| it.to_string()).collect::<Vec<_>>(), 50));
        assert!(!found(&["onedrive/personal"]).iter().any(|name| name.starts_with("OneDrive/")));
        assert!(found(&["onedrive/personal"]).iter().any(|name| name.starts_with("OneDrive - Colegio/")));
        assert!(!found(&["onedrive/work"]).iter().any(|name| name.starts_with("OneDrive - Colegio/")));
    }

    #[test]
    fn a_folder_gives_its_files_by_their_place_in_it() {
        let (home, _) = computer();
        let (files, more) = files_in(&home.path().join("Documents/IB"), 100);
        assert_eq!(files.iter().map(|file| file.0.as_str()).collect::<Vec<_>>(), ["Biology/Enzymes.pdf", "Biology/Lab report.docx", "Physics/Lab report.docx"]);
        assert!(!more);
        assert!(files_in(&home.path().join("Documents/IB"), 1).1);
    }
}
