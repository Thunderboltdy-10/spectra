//! The names of files and folders in the ordinary places on this computer.
//!
//! Spectra AI can ask what is here so it can offer to bring something in. It
//! gets names and whether each is a file or a folder, one level at a time or
//! by a word in the name, inside the person's own folders and their other
//! drives. Programs, system folders, hidden files and loose files in the home
//! folder stay out of sight. Nothing here opens a file, follows a link out of
//! those places, or changes anything.

use anyhow::{anyhow, bail};
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const MAX_ENTRIES: usize = 300;
const MAX_SCANNED: usize = 5_000;
/// Listed first, in this order; the rest of the home folder follows.
const PLACES: [&str; 3] = ["Documents", "Desktop", "Downloads"];
const FOUND_AT_MOST: usize = 60;
const SEARCH_FOR: Duration = Duration::from_secs(8);
const SEARCH_ENTRIES: usize = 200_000;
const SEARCH_DEPTH: usize = 10;
/// Folders of programs, not of a person, in a home folder or at the top of a drive.
const NOT_A_PLACE: [&str; 22] = [
    "windows",
    "windows.old",
    "program files",
    "program files (x86)",
    "programdata",
    "users",
    "perflogs",
    "recovery",
    "msocache",
    "intel",
    "amd",
    "nvidia",
    "drivers",
    "$windows.~bt",
    "$windows.~ws",
    "$winreagent",
    "application data",
    "local settings",
    "library",
    "applications",
    "scoop",
    "anaconda3",
];
const NEVER_LISTED: [&str; 8] = [
    "node_modules",
    "appdata",
    "$recycle.bin",
    "system volume information",
    "desktop.ini",
    "thumbs.db",
    "__pycache__",
    "ntuser.dat",
];

fn home() -> anyhow::Result<PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .ok_or_else(|| anyhow!("This computer's home folder can't be found."))
}

fn quiet_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    name.starts_with('.') || name.starts_with("~$") || NEVER_LISTED.contains(&lower.as_str())
}

#[cfg(windows)]
fn hidden_by_system(metadata: &std::fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    const HIDDEN_OR_SYSTEM: u32 = 0x2 | 0x4;
    metadata.file_attributes() & HIDDEN_OR_SYSTEM != 0
}

#[cfg(not(windows))]
fn hidden_by_system(_: &std::fs::Metadata) -> bool {
    false
}

/// Where this person's files are: each with the name it is asked for by.
fn places(home: &Path) -> Vec<(String, PathBuf)> {
    let mut found: Vec<(String, PathBuf)> = PLACES
        .iter()
        .map(|place| ((*place).to_string(), home.join(place)))
        .filter(|(_, path)| path.is_dir())
        .collect();
    let mut rest = Vec::new();
    if let Ok(entries) = std::fs::read_dir(home) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Ok(metadata) = entry.metadata() else {
                continue;
            };
            if !metadata.is_dir()
                || quiet_name(&name)
                || not_a_place(&name)
                || hidden_by_system(&metadata)
                || PLACES.contains(&name.as_str())
            {
                continue;
            }
            rest.push((name, entry.path()));
        }
    }
    rest.sort_by_key(|(name, _)| (!name.starts_with("OneDrive"), name.to_lowercase()));
    found.extend(rest);
    found
}

fn not_a_place(name: &str) -> bool {
    NOT_A_PLACE.contains(&name.to_ascii_lowercase().as_str())
}

/// This computer's own drives, as "Drive D". Network, optical and removable
/// ones are left alone: a listing must not wait on them.
#[cfg(windows)]
fn drives() -> Vec<(String, PathBuf)> {
    const FIXED: u32 = 3;
    ('C'..='Z')
        .filter_map(|letter| {
            let root = format!("{letter}:\\");
            let wide: Vec<u16> = root.encode_utf16().chain([0]).collect();
            // SAFETY: a null-terminated string that outlives the call.
            let kind =
                unsafe { windows_sys::Win32::Storage::FileSystem::GetDriveTypeW(wide.as_ptr()) };
            (kind == FIXED).then(|| (format!("Drive {letter}"), PathBuf::from(root)))
        })
        .collect()
}

#[cfg(not(windows))]
fn drives() -> Vec<(String, PathBuf)> {
    Vec::new()
}

pub(crate) fn is_drive(place: &str) -> bool {
    place.starts_with("Drive ")
}

/// Whether a name stays out of sight at this depth below its place.
pub(crate) fn out_of_sight(place: &str, depth: usize, name: &str, metadata: &std::fs::Metadata) -> bool {
    metadata.file_type().is_symlink()
        || quiet_name(name)
        || hidden_by_system(metadata)
        || (is_drive(place) && depth == 0 && (metadata.is_file() || not_a_place(name)))
}

fn segments(relative: &str) -> anyhow::Result<Vec<&str>> {
    if relative.starts_with('/') || relative.starts_with('\\') {
        bail!("That path isn't one Spectra can look at.");
    }
    relative
        .split(['/', '\\'])
        .filter(|segment| !segment.is_empty())
        .map(|segment| {
            if segment == "." || segment == ".." || segment.contains(':') {
                bail!("That path isn't one Spectra can look at.");
            }
            Ok(segment)
        })
        .collect()
}

/// A path someone named, checked step by step: it stays inside one of the
/// places, and no step is hidden or a link that leads somewhere else.
fn resolve_in(places: &[(String, PathBuf)], relative: &str) -> anyhow::Result<PathBuf> {
    let parts = segments(relative)?;
    let Some(place) = parts.first() else {
        bail!("Name a file or folder.");
    };
    let Some((_, root)) = places.iter().find(|(name, _)| name == place) else {
        bail!("{place} isn't one of the places Spectra can look in. List them with an empty path.");
    };
    let mut path = root.clone();
    for (depth, part) in parts[1..].iter().enumerate() {
        path.push(part);
        let metadata = std::fs::symlink_metadata(&path)
            .map_err(|_| anyhow!("{relative} isn't on this computer."))?;
        if out_of_sight(place, depth, part, &metadata) {
            bail!("That path isn't one Spectra can look at.");
        }
    }
    let inside = path
        .canonicalize()
        .map_err(|_| anyhow!("{relative} isn't on this computer."))?;
    let root = root.canonicalize()?;
    if !inside.starts_with(&root) {
        bail!("That path isn't one Spectra can look at.");
    }
    Ok(inside)
}

fn list_in(places: &[(String, PathBuf)], relative: &str) -> anyhow::Result<Value> {
    let parts = segments(relative)?;
    if parts.is_empty() {
        let entries: Vec<Value> = places
            .iter()
            .map(|(name, _)| json!({ "name": name, "kind": "folder" }))
            .collect();
        return Ok(json!({ "path": "", "entries": entries, "truncated": false }));
    }
    let folder = resolve_in(places, relative)?;
    if !folder.is_dir() {
        bail!("{relative} is a file, not a folder.");
    }
    let mut named: Vec<(bool, String)> = Vec::new();
    let mut truncated = false;
    for (index, entry) in std::fs::read_dir(&folder)?.enumerate() {
        if index >= MAX_SCANNED {
            truncated = true;
            break;
        }
        let Ok(entry) = entry else { continue };
        // DirEntry metadata does not follow links, so a link is seen as a link.
        let Ok(metadata) = entry.metadata() else { continue };
        let name = entry.file_name().to_string_lossy().into_owned();
        if out_of_sight(parts[0], parts.len() - 1, &name, &metadata) {
            continue;
        }
        named.push((metadata.is_dir(), name));
    }
    named.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| a.1.to_lowercase().cmp(&b.1.to_lowercase()))
    });
    if named.len() > MAX_ENTRIES {
        truncated = true;
        named.truncate(MAX_ENTRIES);
    }
    let entries: Vec<Value> = named
        .into_iter()
        .map(|(is_folder, name)| {
            json!({ "name": name, "kind": if is_folder { "folder" } else { "file" } })
        })
        .collect();
    Ok(json!({ "path": parts.join("/"), "entries": entries, "truncated": truncated }))
}

pub(crate) fn plain(text: &str) -> String {
    text.to_lowercase()
        .chars()
        .map(|letter| match letter {
            'á' | 'à' | 'â' | 'ä' | 'ã' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'í' | 'ì' | 'î' | 'ï' => 'i',
            'ó' | 'ò' | 'ô' | 'ö' | 'õ' => 'o',
            'ú' | 'ù' | 'û' | 'ü' => 'u',
            'ñ' => 'n',
            'ç' => 'c',
            '_' | '-' | '.' => ' ',
            other => other,
        })
        .collect()
}

/// Everything whose name holds every word asked for, what sits closest to the
/// top first. It stops at its limits, so a huge disk costs no more than a small one.
fn find_in(places: &[(String, PathBuf)], query: &str, until: Instant) -> anyhow::Result<Value> {
    let plain_query = plain(query);
    let words: Vec<&str> = plain_query.split_whitespace().collect();
    if words.is_empty() {
        bail!("Say a word from the name.");
    }
    let mut queue: VecDeque<(String, PathBuf, usize)> = places
        .iter()
        .map(|(name, path)| (name.clone(), path.clone(), 0))
        .collect();
    // A home folder sits on a drive too: what was walked once is not walked again.
    let homes: Vec<&PathBuf> = places
        .iter()
        .filter(|(name, _)| !is_drive(name))
        .map(|(_, path)| path)
        .collect();
    let mut found = Vec::new();
    let mut looked = 0;
    let mut truncated = false;
    'walk: while let Some((relative, folder, depth)) = queue.pop_front() {
        let place = relative.split('/').next().unwrap_or_default().to_string();
        let Ok(listing) = std::fs::read_dir(&folder) else {
            continue;
        };
        for entry in listing.flatten() {
            looked += 1;
            if looked > SEARCH_ENTRIES || found.len() >= FOUND_AT_MOST || Instant::now() > until {
                truncated = true;
                break 'walk;
            }
            let Ok(metadata) = entry.metadata() else {
                continue;
            };
            let name = entry.file_name().to_string_lossy().into_owned();
            if out_of_sight(&place, depth, &name, &metadata) {
                continue;
            }
            let path = entry.path();
            if is_drive(&place) && homes.iter().any(|home| path.starts_with(home)) {
                continue;
            }
            let here = format!("{relative}/{name}");
            let words_of = plain(&name);
            if words.iter().all(|word| words_of.contains(word)) {
                let kind = if metadata.is_dir() { "folder" } else { "file" };
                found.push(json!({ "path": here, "kind": kind }));
            }
            if metadata.is_dir() && depth < SEARCH_DEPTH {
                queue.push_back((here, path, depth + 1));
            }
        }
    }
    Ok(json!({ "query": query, "entries": found, "truncated": truncated }))
}

pub(crate) fn here() -> anyhow::Result<Vec<(String, PathBuf)>> {
    let mut here = places(&home()?);
    here.extend(drives());
    Ok(here)
}

/// Names one level down from `relative`; the places themselves when it is empty.
pub fn list(relative: &str) -> anyhow::Result<Value> {
    list_in(&here()?, relative)
}

/// Files and folders with these words in their names, anywhere in the places.
pub fn find(query: &str) -> anyhow::Result<Value> {
    find_in(&here()?, query, Instant::now() + SEARCH_FOR)
}

/// The real path of something named from `list` or `find`, once it is known to be allowed.
pub fn resolve(relative: &str) -> anyhow::Result<PathBuf> {
    resolve_in(&here()?, relative)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn computer() -> tempfile::TempDir {
        let home = tempfile::tempdir().unwrap();
        let documents = home.path().join("Documents");
        fs::create_dir_all(documents.join("IB").join("Physics")).unwrap();
        fs::create_dir_all(documents.join("node_modules")).unwrap();
        fs::create_dir_all(documents.join(".secret")).unwrap();
        fs::write(documents.join("IB").join("Lab report.docx"), "private words").unwrap();
        fs::write(documents.join("~$Lab report.docx"), "lock").unwrap();
        fs::write(documents.join("IB").join(".env"), "KEY=1").unwrap();
        fs::create_dir_all(home.path().join("Desktop")).unwrap();
        fs::create_dir_all(home.path().join("AppData").join("Local")).unwrap();
        fs::write(home.path().join("passwords.txt"), "x").unwrap();
        home
    }

    fn names(listing: &Value) -> Vec<String> {
        listing["entries"]
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| entry["name"].as_str().unwrap().to_string())
            .collect()
    }

    #[test]
    fn it_starts_from_the_ordinary_places_and_nothing_else() {
        let home = computer();
        fs::create_dir_all(home.path().join("Projects").join("Robot")).unwrap();
        fs::create_dir_all(home.path().join("OneDrive - School")).unwrap();
        let listing = list_in(&places(home.path()), "").unwrap();
        assert_eq!(names(&listing), vec!["Documents", "Desktop", "OneDrive - School", "Projects"]);
    }

    #[test]
    fn it_gives_names_and_kinds_without_what_should_stay_out_of_sight() {
        let home = computer();
        let here = places(home.path());
        let listing = list_in(&here, "Documents/IB").unwrap();
        assert_eq!(names(&listing), vec!["Physics", "Lab report.docx"]);
        assert_eq!(listing["entries"][0]["kind"], "folder");
        assert_eq!(listing["entries"][1]["kind"], "file");
        assert!(!listing.to_string().contains("private words"));
        let top = list_in(&here, "Documents").unwrap();
        assert_eq!(names(&top), vec!["IB"]);
    }

    #[test]
    fn it_refuses_every_way_out_of_the_places() {
        let home = computer();
        for path in [
            "..",
            "Documents/..",
            "Documents/../AppData",
            "AppData",
            "AppData/Local",
            "passwords.txt",
            "C:/Windows",
            "C:\\Windows",
            "/etc",
            "Documents/.secret",
            "Documents/node_modules",
            "Documents/IB/.env",
        ] {
            assert!(list_in(&places(home.path()), path).is_err(), "{path} should be refused");
            assert!(resolve_in(&places(home.path()), path).is_err(), "{path} should be refused");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_link_out_of_a_place_is_neither_listed_nor_followed() {
        let home = computer();
        std::os::unix::fs::symlink(
            home.path().join("AppData"),
            home.path().join("Documents/way-out"),
        )
        .unwrap();
        assert_eq!(names(&list_in(&places(home.path()), "Documents").unwrap()), vec!["IB"]);
        assert!(resolve_in(&places(home.path()), "Documents/way-out").is_err());
    }

    #[test]
    fn a_named_file_resolves_to_its_real_path() {
        let home = computer();
        let path = resolve_in(&places(home.path()), "Documents\\IB\\Lab report.docx").unwrap();
        assert!(path.is_file());
        assert!(resolve_in(&places(home.path()), "Documents/IB/missing.docx").is_err());
    }

    #[test]
    fn a_word_finds_a_name_wherever_it_is_but_nothing_out_of_sight() {
        let home = computer();
        let later = Instant::now() + Duration::from_secs(5);
        let found = find_in(&places(home.path()), "REPORT lab", later).unwrap();
        assert_eq!(
            found["entries"],
            json!([{ "path": "Documents/IB/Lab report.docx", "kind": "file" }])
        );
        for hidden in ["env", "secret", "passwords", "node_modules"] {
            let none = find_in(&places(home.path()), hidden, later).unwrap();
            assert_eq!(none["entries"], json!([]), "{hidden} should stay out of sight");
        }
    }

    #[test]
    fn a_drive_shows_its_own_folders_but_not_windows_or_other_people() {
        let drive = tempfile::tempdir().unwrap();
        for folder in ["School", "Windows", "Users", "Program Files"] {
            fs::create_dir_all(drive.path().join(folder).join("Inside")).unwrap();
        }
        fs::write(drive.path().join("loose.txt"), "x").unwrap();
        let here = vec![("Drive D".to_string(), drive.path().to_path_buf())];
        assert_eq!(names(&list_in(&here, "Drive D").unwrap()), vec!["School"]);
        assert!(resolve_in(&here, "Drive D/Users/Inside").is_err());
        assert!(resolve_in(&here, "Drive D/School/Inside").unwrap().is_dir());
    }
}
