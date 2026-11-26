//! Where a path sits inside a cloud drive (OneDrive, Dropbox, iCloud, Google
//! Drive), told without anything of this computer in it: the same folder on two
//! computers has the same place whatever the user name, disk or system.

use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use sha2::Digest;

/// A folder's or file's place in its drive.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CloudPlace {
    /// The drive, as its folder is named, and the place inside it.
    pub key: String,
    /// The account it belongs to, when this computer can tell. Two places with
    /// one key and different accounts are different folders.
    pub account: Option<String>,
}

/// A folder the OneDrive app keeps in step, as it registered it here.
#[derive(Debug, Clone)]
struct KnownDrive {
    root: PathBuf,
    account: String,
}

fn parts(path: &Path) -> Vec<String> {
    path.components()
        .filter_map(|component| match component {
            Component::Normal(part) => Some(part.to_string_lossy().trim().to_lowercase()),
            _ => None,
        })
        .collect()
}

fn digest(value: &str) -> String {
    hex::encode(sha2::Sha256::digest(value.as_bytes()))
}

/// The drive a folder name is the root of, named alike on Windows and on a Mac.
fn drive_named(name: &str, in_cloud_storage: bool) -> Option<String> {
    let after = |prefix: &str| {
        name.strip_prefix(prefix)
            .map(str::trim)
            .filter(|rest| !rest.is_empty())
    };
    if matches!(name, "onedrive" | "onedrive - personal")
        || (in_cloud_storage && name == "onedrive-personal")
    {
        return Some("onedrive/personal".into());
    }
    if let Some(tenant) = after("onedrive-sharedlibraries-") {
        return Some(format!("onedrive/shared/{tenant}"));
    }
    if let Some(tenant) = after("onedrive - ") {
        return Some(format!("onedrive/{tenant}"));
    }
    if in_cloud_storage && let Some(tenant) = after("onedrive-") {
        return Some(format!("onedrive/{tenant}"));
    }
    if matches!(name, "dropbox" | "dropbox (personal)")
        || (in_cloud_storage && name == "dropbox-personal")
    {
        return Some("dropbox/personal".into());
    }
    let team = after("dropbox - ").or_else(|| {
        name.strip_prefix("dropbox (")
            .and_then(|rest| rest.strip_suffix(')'))
    });
    if let Some(team) = team.or_else(|| in_cloud_storage.then(|| after("dropbox-")).flatten()) {
        return Some(format!("dropbox/{team}"));
    }
    if matches!(
        name,
        "icloud drive" | "iclouddrive" | "com~apple~clouddocs" | "icloud~com~apple~clouddocs"
    ) {
        return Some("icloud".into());
    }
    // Google names the drive's own folder in the person's language; the one
    // above it, where there is one, is the app's.
    if matches!(
        name,
        "my drive" | "mi unidad" | "mon drive" | "meine ablage" | "il mio drive" | "google drive"
    ) || name.starts_with("google drive - ")
        || (in_cloud_storage && name.starts_with("googledrive-"))
    {
        return Some("google".into());
    }
    None
}

/// The outermost drive a path is in, by its folders' names, and the rest of the path.
fn named_place(path: &Path) -> Option<(String, Vec<String>)> {
    let parts = parts(path);
    for (index, name) in parts.iter().enumerate() {
        let in_cloud_storage = index > 0 && parts[index - 1] == "cloudstorage";
        let Some(drive) = drive_named(name, in_cloud_storage) else {
            // Any other app's drive on a Mac keeps its files elsewhere too.
            if in_cloud_storage {
                return Some((name.clone(), parts[index + 1..].to_vec()));
            }
            continue;
        };
        let mut rest = &parts[index + 1..];
        if drive == "google"
            && rest
                .first()
                .is_some_and(|next| drive_named(next, false).as_deref() == Some("google"))
        {
            rest = &rest[1..];
        }
        return Some((drive, rest.to_vec()));
    }
    None
}

fn known_place<'a>(path: &Path, known: &'a [KnownDrive]) -> Option<(&'a KnownDrive, Vec<String>)> {
    if known.is_empty() {
        return None;
    }
    let parts = parts(path);
    known
        .iter()
        .filter_map(|drive| {
            let root = self::parts(&drive.root);
            (!root.is_empty() && parts.starts_with(&root))
                .then(|| (drive, parts[root.len()..].to_vec(), root.len()))
        })
        .max_by_key(|(_, _, depth)| *depth)
        .map(|(drive, rest, _)| (drive, rest))
}

fn place_among(path: &Path, known: &[KnownDrive]) -> Option<CloudPlace> {
    let path = plain(path);
    let registered = known_place(&path, known);
    let account = registered
        .as_ref()
        .map(|(drive, _)| digest(&format!("spectra-cloud-account:{}", drive.account.to_lowercase())));
    let (drive, rest) = match (named_place(&path), &registered) {
        (Some(named), _) => named,
        // A shared library, or a drive kept under another name: the two folders
        // it ends in name it ("School", "Biology - Documents").
        (None, Some((drive, rest))) => {
            let root = parts(&drive.root);
            let mut library = root[root.len().saturating_sub(2)..].to_vec();
            let tenant = library.remove(0);
            library.extend(rest.iter().cloned());
            (format!("onedrive/shared/{tenant}"), library)
        }
        (None, None) => return None,
    };
    Some(CloudPlace {
        key: digest(&format!("spectra-cloud-place:{drive}:{}", rest.join("/"))),
        account,
    })
}

fn plain(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    PathBuf::from(text.strip_prefix(r"\\?\").unwrap_or(&text))
}

/// Whether a path is kept on other computers too by a cloud drive.
pub fn in_cloud_drive(path: &Path) -> bool {
    named_place(path).is_some() || known_place(&plain(path), &known_drives()).is_some()
}

pub fn cloud_place(path: &Path) -> Option<CloudPlace> {
    place_among(path, &known_drives())
}

const KNOWN_FOR: Duration = Duration::from_secs(10 * 60);
type Known = Option<(Instant, Arc<Vec<KnownDrive>>)>;
static KNOWN: Mutex<Known> = Mutex::new(None);

fn known_drives() -> Arc<Vec<KnownDrive>> {
    let mut guard = KNOWN.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some((at, drives)) = guard.as_ref()
        && at.elapsed() < KNOWN_FOR
    {
        return drives.clone();
    }
    let drives = Arc::new(read_known_drives());
    *guard = Some((Instant::now(), drives.clone()));
    drives
}

/// OneDrive lists every folder it keeps in step with the address it comes from.
#[cfg(windows)]
fn read_known_drives() -> Vec<KnownDrive> {
    use winreg::{RegKey, enums::HKEY_CURRENT_USER};
    let Ok(providers) = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey("Software\\SyncEngines\\Providers\\OneDrive")
    else {
        return Vec::new();
    };
    providers
        .enum_keys()
        .flatten()
        .filter_map(|name| {
            let entry = providers.open_subkey(name).ok()?;
            let root: String = entry.get_value("MountPoint").ok()?;
            let account: String = entry.get_value("UrlNamespace").ok()?;
            (!root.trim().is_empty() && !account.trim().is_empty()).then(|| KnownDrive {
                root: PathBuf::from(root),
                account,
            })
        })
        .take(200)
        .collect()
}

#[cfg(not(windows))]
fn read_known_drives() -> Vec<KnownDrive> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn path(parts: &[&str]) -> PathBuf {
        PathBuf::from_iter(parts)
    }

    fn key(parts: &[&str]) -> String {
        place_among(&path(parts), &[]).expect("in a cloud drive").key
    }

    #[test]
    fn one_folder_has_one_place_whatever_the_user_name_or_system() {
        let here = key(&["Users", "pablo", "OneDrive - School", "Biology", "Unit 1"]);
        assert_eq!(here, key(&["Users", "ana", "OneDrive - School", "biology", "Unit 1"]));
        assert_eq!(here, key(&["Users", "ana", "Library", "CloudStorage", "OneDrive-School", "Biology", "Unit 1"]));
        assert_ne!(here, key(&["Users", "pablo", "OneDrive - Work", "Biology", "Unit 1"]));
        assert_ne!(here, key(&["Users", "pablo", "OneDrive", "Biology", "Unit 1"]));
        assert_ne!(here, key(&["Users", "pablo", "OneDrive - School", "Biology"]));
        assert_eq!(
            key(&["Users", "a", "OneDrive", "X"]),
            key(&["Users", "b", "Library", "CloudStorage", "OneDrive-Personal", "X"])
        );
        assert_eq!(
            key(&["Users", "a", "iCloudDrive", "X"]),
            key(&["Users", "b", "Library", "Mobile Documents", "com~apple~CloudDocs", "X"])
        );
        assert_eq!(
            key(&["My Drive", "X"]),
            key(&["Users", "b", "Library", "CloudStorage", "GoogleDrive-b@x.org", "My Drive", "X"])
        );
        assert_eq!(
            key(&["Users", "a", "Dropbox", "X"]),
            key(&["Users", "b", "Library", "CloudStorage", "Dropbox", "X"])
        );
    }

    #[test]
    fn an_ordinary_folder_has_none() {
        assert_eq!(place_among(&path(&["Users", "pablo", "Documents", "Biology"]), &[]), None);
        assert_eq!(place_among(&path(&["Users", "pablo", "onedrive-notes", "Biology"]), &[]), None);
    }

    #[test]
    fn an_account_tells_two_drives_of_one_name_apart() {
        let place = |account: &str| {
            let drive = KnownDrive { root: path(&["Users", "pablo", "OneDrive"]), account: account.into() };
            place_among(&path(&["Users", "pablo", "OneDrive", "X"]), &[drive]).unwrap()
        };
        assert_eq!(place("https://d.docs.live.net/AA"), place("https://d.docs.live.net/aa"));
        assert_eq!(place("https://d.docs.live.net/aa").key, place("https://d.docs.live.net/bb").key);
        assert_ne!(place("https://d.docs.live.net/aa").account, place("https://d.docs.live.net/bb").account);
    }

    #[test]
    fn a_shared_library_is_found_where_onedrive_says_it_is() {
        let known = [KnownDrive {
            root: path(&["Users", "pablo", "School", "Biology - Documents"]),
            account: "https://school.sharepoint.com/sites/bio".into(),
        }];
        let windows = place_among(&path(&["Users", "pablo", "School", "Biology - Documents", "Unit 1"]), &known).unwrap();
        let mac = key(&["Users", "ana", "Library", "CloudStorage", "OneDrive-SharedLibraries-School", "Biology - Documents", "Unit 1"]);
        assert_eq!(windows.key, mac);
        assert!(windows.account.is_some());
    }
}
