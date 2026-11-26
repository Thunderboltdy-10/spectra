//! Office files from before Office's own recent list, or that it has since
//! forgotten. Names and dates only: no file is opened, and a file kept online
//! is not downloaded to be listed.

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, UNIX_EPOCH};

/// How many older files each app keeps.
pub const OLDER_PER_APP: usize = 80;

/// How long a search stands before the next one.
const FRESH_FOR: Duration = Duration::from_secs(10 * 60);
/// A search is over, one way or the other, by then.
const SEARCH_FOR: Duration = Duration::from_secs(20);

/// The walk stops at any of these, so a huge disk costs no more than a small one.
#[cfg_attr(target_os = "macos", allow(dead_code))]
const WALK_FOR: Duration = Duration::from_secs(8);
#[cfg_attr(target_os = "macos", allow(dead_code))]
const WALK_ENTRIES: usize = 150_000;
#[cfg_attr(target_os = "macos", allow(dead_code))]
const WALK_DEPTH: usize = 8;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OlderFile {
    pub path: PathBuf,
    /// When it was last opened, where the system keeps that.
    pub opened_at: Option<u64>,
    pub changed_at: Option<u64>,
}

impl OlderFile {
    fn at(&self) -> u64 {
        self.opened_at.or(self.changed_at).unwrap_or(0)
    }
}

pub type OlderFiles = HashMap<&'static str, Vec<OlderFile>>;

/// The app a file's name belongs to. Only today's formats: the ones Spectra syncs.
pub fn app_of(path: &Path) -> Option<&'static str> {
    let name = path.file_name()?.to_str()?;
    // Office's own lock files.
    if name.starts_with("~$") || name.starts_with('.') {
        return None;
    }
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "docx" => Some("word"),
        "pptx" => Some("powerpoint"),
        "xlsx" => Some("excel"),
        _ => None,
    }
}

/// Folders that hold programs and caches, never someone's own documents.
fn skipped(name: &str) -> bool {
    name.starts_with('.')
        || name.starts_with('$')
        || matches!(
            name.to_ascii_lowercase().as_str(),
            "appdata" | "application data" | "node_modules" | "target" | "venv" | "site-packages" | "__pycache__"
                | "program files" | "program files (x86)" | "programdata" | "windows" | "scoop" | "miniconda3" | "anaconda3"
        )
}

/// Breadth first, so what sits close to the top is found before any limit.
pub fn walk(roots: &[PathBuf], entries: usize, depth: usize, until: Instant) -> Vec<OlderFile> {
    let mut found = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut queue: VecDeque<(PathBuf, usize)> = roots.iter().cloned().map(|root| (root, 0)).collect();
    let mut looked = 0;
    while let Some((folder, level)) = queue.pop_front() {
        if !seen.insert(folder.to_string_lossy().to_lowercase()) {
            continue;
        }
        let Ok(listing) = std::fs::read_dir(&folder) else { continue };
        for entry in listing.flatten() {
            looked += 1;
            if looked > entries || Instant::now() > until {
                return found;
            }
            // Links and junctions lead back to what is walked already.
            let Ok(kind) = entry.file_type() else { continue };
            if kind.is_symlink() {
                continue;
            }
            let path = entry.path();
            if kind.is_dir() {
                if level < depth && entry.file_name().to_str().is_some_and(|name| !skipped(name)) {
                    queue.push_back((path, level + 1));
                }
                continue;
            }
            if app_of(&path).is_none() {
                continue;
            }
            let changed_at = entry
                .metadata()
                .ok()
                .and_then(|meta| meta.modified().ok())
                .and_then(|at| at.duration_since(UNIX_EPOCH).ok())
                .map(|at| at.as_millis() as u64);
            found.push(OlderFile { path, opened_at: None, changed_at });
        }
    }
    found
}

/// The newest of each app's files.
pub fn newest(found: Vec<OlderFile>) -> OlderFiles {
    let mut files: OlderFiles = HashMap::new();
    for file in found {
        if let Some(app) = app_of(&file.path) {
            files.entry(app).or_default().push(file);
        }
    }
    for list in files.values_mut() {
        list.sort_by_key(|file| std::cmp::Reverse(file.at()));
        list.truncate(OLDER_PER_APP);
    }
    files
}

/// Spotlight's answer, one file a line: the path, then when it was last opened.
pub fn parse_mdfind(output: &str) -> Vec<OlderFile> {
    output
        .lines()
        .filter_map(|line| {
            let (path, date) = match line.split_once("   kMDItemLastUsedDate = ") {
                Some((path, date)) => (path, Some(date)),
                None => (line, None),
            };
            let path = path.trim();
            path.starts_with('/').then(|| OlderFile {
                path: PathBuf::from(path),
                opened_at: date.and_then(parse_mac_date),
                changed_at: None,
            })
        })
        .collect()
}

/// `2025-03-01 14:05:00 +0000` as Unix milliseconds.
fn parse_mac_date(text: &str) -> Option<u64> {
    let mut parts = text.split_whitespace();
    let number = |text: &str| text.parse::<i64>().ok();
    let mut date = parts.next()?.split('-');
    let (year, month, day) = (number(date.next()?)?, number(date.next()?)?, number(date.next()?)?);
    let mut time = parts.next()?.split(':');
    let (hour, minute, second) = (number(time.next()?)?, number(time.next()?)?, number(time.next()?)?);
    let offset = match parts.next() {
        Some(zone) if zone.len() == 5 => {
            let minutes = number(&zone[1..3])? * 60 + number(&zone[3..5])?;
            if zone.starts_with('-') { -minutes } else { minutes }
        }
        _ => 0,
    };
    // Days since 1970 (Howard Hinnant's civil calendar).
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let of_era = year - era * 400;
    let of_year = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let days = era * 146_097 + of_era * 365 + of_era / 4 - of_era / 100 + of_year - 719_468;
    let seconds = days * 86_400 + hour * 3_600 + (minute - offset) * 60 + second;
    u64::try_from(seconds * 1_000).ok()
}

/// Reading Documents on a Mac asks the person for permission; Spotlight's
/// index of it does not.
#[cfg(target_os = "macos")]
fn search(home: &Path) -> Vec<OlderFile> {
    use std::process::{Command, Stdio};
    let Ok(output) = Command::new("/usr/bin/mdfind")
        .arg("-onlyin")
        .arg(home)
        .args(["-attr", "kMDItemLastUsedDate"])
        .arg("kMDItemFSName == \"*.docx\"c || kMDItemFSName == \"*.pptx\"c || kMDItemFSName == \"*.xlsx\"c")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
    else {
        return Vec::new();
    };
    let library = home.join("Library");
    // iCloud Drive and the cloud folders live under Library; the rest of it is not anyone's documents.
    let clouds = [library.join("CloudStorage"), library.join("Mobile Documents").join("com~apple~CloudDocs")];
    parse_mdfind(&String::from_utf8_lossy(&output.stdout))
        .into_iter()
        .filter(|file| !file.path.starts_with(&library) || clouds.iter().any(|cloud| file.path.starts_with(cloud)))
        .map(|mut file| {
            file.changed_at = std::fs::metadata(&file.path)
                .ok()
                .and_then(|meta| meta.modified().ok())
                .and_then(|at| at.duration_since(UNIX_EPOCH).ok())
                .map(|at| at.as_millis() as u64);
            file
        })
        .collect()
}

#[cfg(not(target_os = "macos"))]
fn search(home: &Path) -> Vec<OlderFile> {
    let mut roots: Vec<PathBuf> = ["Documents", "Desktop", "Downloads"].iter().map(|name| home.join(name)).collect();
    // A work or school OneDrive can be anywhere.
    for name in ["OneDrive", "OneDriveCommercial", "OneDriveConsumer"] {
        roots.extend(std::env::var_os(name).map(PathBuf::from).filter(|path| path.is_absolute()));
    }
    roots.push(home.to_owned());
    walk(&roots, WALK_ENTRIES, WALK_DEPTH, Instant::now() + WALK_FOR)
}

#[derive(Default)]
struct Known {
    files: OlderFiles,
    found_at: Option<Instant>,
    searching_since: Option<Instant>,
}

static KNOWN: Mutex<Option<Known>> = Mutex::new(None);

/// What is known now, and whether a search is under way that may add to it.
/// Never waits for the search: the page asks again.
pub fn older_files(home: Option<PathBuf>) -> (OlderFiles, bool) {
    let mut guard = KNOWN.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let known = guard.get_or_insert_with(Known::default);
    let searching = known.searching_since.is_some_and(|at| at.elapsed() < SEARCH_FOR);
    let stale = known.found_at.is_none_or(|at| at.elapsed() >= FRESH_FOR);
    let mut started = false;
    if let (true, false, Some(home)) = (stale, searching, home) {
        known.searching_since = Some(Instant::now());
        started = std::thread::Builder::new()
            .name("office-files".into())
            .spawn(move || {
                let files = newest(search(&home));
                let mut guard = KNOWN.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
                let known = guard.get_or_insert_with(Known::default);
                known.files = files;
                known.found_at = Some(Instant::now());
                known.searching_since = None;
            })
            .is_ok();
        if !started {
            known.searching_since = None;
        }
    }
    (known.files.clone(), searching || started)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_office_files_and_skips_what_is_not_someones_own() {
        let root = tempfile::tempdir().unwrap();
        let write = |path: &str| {
            let path = root.path().join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, b"x").unwrap();
        };
        for path in [
            "Essay.docx", "~$Essay.docx", "notes.txt", "Biology/Labs/Data.XLSX", "Biology/Talk.pptx",
            "node_modules/a/Template.docx", "AppData/Roaming/Old.docx", ".hidden/Secret.docx",
        ] {
            write(path);
        }
        let until = Instant::now() + Duration::from_secs(10);
        let files = newest(walk(&[root.path().to_owned(), root.path().to_owned()], 10_000, 8, until));
        let names = |app: &str| files[app].iter().map(|file| file.path.file_name().unwrap().to_str().unwrap().to_owned()).collect::<Vec<_>>();
        assert_eq!(names("word"), ["Essay.docx"]);
        assert_eq!(names("excel"), ["Data.XLSX"]);
        assert_eq!(names("powerpoint"), ["Talk.pptx"]);
        assert!(files["word"][0].changed_at.is_some());
        assert!(walk(&[root.path().to_owned()], 2, 8, until).len() <= 2, "the walk stops at its limit");
        assert!(walk(&[root.path().to_owned()], 10_000, 0, until).iter().all(|file| file.path.parent() == Some(root.path())));
    }

    #[test]
    fn reads_spotlights_answer() {
        let files = parse_mdfind(
            "/Users/ana/Documents/Essay final.docx   kMDItemLastUsedDate = 2025-03-01 14:05:00 +0000\n/Users/ana/Talk.pptx   kMDItemLastUsedDate = (null)\n\n",
        );
        assert_eq!(files.len(), 2);
        assert_eq!(files[0].path, PathBuf::from("/Users/ana/Documents/Essay final.docx"));
        assert_eq!(files[0].opened_at, Some(1_740_837_900_000));
        assert_eq!(files[1].opened_at, None);
        assert_eq!(parse_mac_date("2024-02-29 23:30:00 -0100"), parse_mac_date("2024-03-01 00:30:00 +0000"));
    }

    #[test]
    fn keeps_the_newest_of_each_app() {
        let file = |name: &str, at: u64| OlderFile { path: PathBuf::from(format!("/x/{name}")), opened_at: None, changed_at: Some(at) };
        let many: Vec<_> = (0..OLDER_PER_APP as u64 + 5).map(|at| file(&format!("{at}.docx"), at)).collect();
        let kept = newest(many);
        assert_eq!(kept["word"].len(), OLDER_PER_APP);
        assert_eq!(kept["word"][0].changed_at, Some(OLDER_PER_APP as u64 + 4));
    }
}
