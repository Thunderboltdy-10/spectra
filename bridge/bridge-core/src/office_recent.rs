//! The Office files opened lately on this computer, as Word, PowerPoint and
//! Excel keep them in their recent lists (on Windows, the registry's "File
//! MRU"). Parsing lives here so it is tested on every platform; reading the
//! registry is the app's job. Paths never leave this computer: the Devices
//! page gets a name, a plain place and an opaque handle.

use std::path::Path;

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use windows::open_targets;

/// Windows FILETIME (100 ns ticks since 1601) to Unix milliseconds.
pub fn filetime_ms(ticks: u64) -> Option<u64> {
    const UNIX_EPOCH_MS: u64 = 11_644_473_600_000;
    (ticks / 10_000).checked_sub(UNIX_EPOCH_MS).filter(|ms| *ms > 0)
}

/// One line of a recent list: where the file is and when it was last opened.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecentItem {
    /// A path on this computer, or a web address for a file kept online only.
    pub target: String,
    pub opened_at: Option<u64>,
}

/// Reads one value of Office's recent list:
/// `[F00000000][T01DA2B3C4D5E6F70][O00000000]*C:\Users\me\Essay.docx`.
pub fn parse_mru_item(value: &str) -> Option<RecentItem> {
    let (meta, target) = value.split_once('*')?;
    let target = target.trim();
    if target.is_empty() {
        return None;
    }
    let opened_at = meta
        .split('[')
        .filter_map(|part| part.strip_suffix(']'))
        .find_map(|part| part.strip_prefix('T'))
        .and_then(|hex| u64::from_str_radix(hex, 16).ok())
        .and_then(filetime_ms);
    Some(RecentItem { target: target.to_owned(), opened_at })
}

/// An address Office opened from OneDrive or SharePoint, not a local path.
pub fn is_web_target(target: &str) -> bool {
    let lower = target.to_ascii_lowercase();
    lower.starts_with("https://") || lower.starts_with("http://")
}

/// The file's own name from a web address, decoded: `Lab%20report.docx` reads as it shows in Office.
pub fn web_name(target: &str) -> Option<String> {
    let path = target.split(['?', '#']).next()?;
    let last = path.trim_end_matches('/').rsplit('/').next()?;
    let mut bytes = Vec::with_capacity(last.len());
    let raw = last.as_bytes();
    let mut index = 0;
    while index < raw.len() {
        if raw[index] == b'%' && index + 2 < raw.len()
            && let Ok(byte) = u8::from_str_radix(&last[index + 1..index + 3], 16) {
                bytes.push(byte);
                index += 3;
                continue;
            }
        bytes.push(raw[index]);
        index += 1;
    }
    let name = String::from_utf8(bytes).ok()?;
    (!name.is_empty()).then_some(name)
}

/// Where a file is, said plainly: the folder it sits in, and the one above
/// when that folder alone says little ("OneDrive › Biology").
pub fn plain_place(path: &Path, home: Option<&Path>) -> String {
    let Some(parent) = path.parent() else { return String::new() };
    let name = |path: &Path| path.file_name().and_then(|name| name.to_str()).map(str::to_owned);
    let Some(folder) = name(parent) else { return parent.display().to_string() };
    let above = parent.parent();
    match above {
        Some(above) if Some(above) != home && above.parent().is_some() && home.is_none_or(|home| above.starts_with(home)) => {
            match name(above) {
                Some(upper) => format!("{upper} \u{203a} {folder}"),
                None => folder,
            }
        }
        _ => folder,
    }
}

/// Same file, whatever the case of its letters (Windows paths ignore it).
pub fn same_path(left: &Path, right: &Path) -> bool {
    if cfg!(windows) {
        left.to_string_lossy().to_lowercase() == right.to_string_lossy().to_lowercase()
    } else {
        left == right
    }
}

/// The path inside `root`, with forward slashes, when it is inside it.
pub fn inside(root: &Path, path: &Path) -> Option<String> {
    if cfg!(windows) {
        let root = root.to_string_lossy().to_lowercase().trim_end_matches(['\\', '/']).to_owned();
        let full = path.to_string_lossy();
        let lower = full.to_lowercase();
        let rest = lower.strip_prefix(&root)?;
        if !rest.starts_with(['\\', '/']) {
            return None;
        }
        Some(full[full.len() - rest.len() + 1..].replace('\\', "/"))
    } else {
        path.strip_prefix(root).ok().map(|rest| rest.to_string_lossy().replace('\\', "/"))
    }
}

/// The apps whose lists are read, as the page names them and as Office's keys do.
pub const OFFICE_APPS: [(&str, &str); 3] = [("word", "Word"), ("powerpoint", "PowerPoint"), ("excel", "Excel")];

/// How many files each app shows.
pub const RECENT_PER_APP: usize = 12;

/// Keeps one line per file (its latest opening), newest first, at most `RECENT_PER_APP`.
pub fn newest_unique(mut items: Vec<RecentItem>) -> Vec<RecentItem> {
    items.sort_by(|left, right| right.opened_at.cmp(&left.opened_at));
    let mut seen = std::collections::HashSet::new();
    items.retain(|item| seen.insert(item.target.to_lowercase()));
    items.truncate(RECENT_PER_APP);
    items
}

/// A handle that names a file without saying where it is.
pub fn new_handle() -> String {
    use rand::RngCore;
    let mut bytes = [0u8; 12];
    rand::rng().fill_bytes(&mut bytes);
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_an_office_recent_line() {
        let item = parse_mru_item("[F00000000][T01DA1F2E3D4C5B60][O00000000]*C:\\Users\\Ana\\Documents\\Essay.docx").unwrap();
        assert_eq!(item.target, "C:\\Users\\Ana\\Documents\\Essay.docx");
        let at = item.opened_at.unwrap();
        // Early 2024.
        assert!(at > 1_700_000_000_000 && at < 1_800_000_000_000, "{at}");
        assert!(parse_mru_item("no star here").is_none());
        assert_eq!(parse_mru_item("[F0]*D:\\a.xlsx").unwrap().opened_at, None);
    }

    #[test]
    fn names_web_files_as_office_shows_them() {
        assert!(is_web_target("https://d.docs.live.net/abc/Lab%20report.docx"));
        assert_eq!(web_name("https://d.docs.live.net/abc/Lab%20report.docx").as_deref(), Some("Lab report.docx"));
        assert_eq!(web_name("https://x/y/100%.docx").as_deref(), Some("100%.docx"));
    }

    #[test]
    fn keeps_the_latest_opening_once() {
        let items = newest_unique(vec![
            RecentItem { target: "C:\\a.docx".into(), opened_at: Some(1) },
            RecentItem { target: "C:\\A.docx".into(), opened_at: Some(5) },
            RecentItem { target: "C:\\b.docx".into(), opened_at: Some(3) },
        ]);
        assert_eq!(items.iter().map(|item| item.opened_at).collect::<Vec<_>>(), vec![Some(5), Some(3)]);
    }

    #[test]
    fn says_where_a_file_is_plainly() {
        let home = Path::new("/home/ana");
        assert_eq!(plain_place(Path::new("/home/ana/Documents/Essay.docx"), Some(home)), "Documents");
        assert_eq!(plain_place(Path::new("/home/ana/OneDrive/Biology/Cells.docx"), Some(home)), "OneDrive \u{203a} Biology");
    }

    #[test]
    fn finds_a_path_inside_a_folder() {
        assert_eq!(inside(Path::new("/home/ana/Biology"), Path::new("/home/ana/Biology/Labs/One.docx")).as_deref(), Some("Labs/One.docx"));
        assert_eq!(inside(Path::new("/home/ana/Bio"), Path::new("/home/ana/Biology/One.docx")), None);
    }
}
