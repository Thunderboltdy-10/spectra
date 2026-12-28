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
    /// The drive itself (a personal OneDrive's account number, a work or
    /// school drive's address) and the place inside it, hashed the way Spectra
    /// hashes the same folder reached online (src/lib/connectors/microsoft/api.ts
    /// `oneDriveDriveKey`), so a folder synced here and the same folder synced
    /// through Microsoft are one source. Only for a drive OneDrive registered here.
    pub drive_key: Option<String>,
}

/// A folder the OneDrive app keeps in step, as it registered it here.
#[derive(Debug, Clone)]
struct KnownDrive {
    root: PathBuf,
    account: String,
    /// What names the drive itself online: see `drive_identity`.
    identity: Option<String>,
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

/// `%20` and the like, decoded, so an address OneDrive wrote here reads as
/// the one Microsoft gives online.
fn percent_decoded(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%'
            && index + 2 < bytes.len()
            && let Ok(byte) = u8::from_str_radix(&value[index + 1..index + 3], 16)
        {
            out.push(byte);
            index += 3;
            continue;
        }
        out.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// A drive's web address without its scheme, case or trailing slash.
fn plain_address(url: &str) -> Option<String> {
    let lower = percent_decoded(url.trim()).to_lowercase();
    let rest = lower.split_once("://").map_or(lower.as_str(), |(_, rest)| rest);
    let rest = rest.trim_end_matches('/');
    (!rest.is_empty()).then(|| rest.to_string())
}

/// A personal OneDrive's account number as Microsoft gives it online: lower
/// case, without the leading zeros some places drop.
fn plain_cid(cid: &str) -> Option<String> {
    let lower = cid.trim().to_lowercase();
    let trimmed = lower.trim_start_matches('0');
    (!trimmed.is_empty() && trimmed.len() <= 32 && trimmed.chars().all(|ch| ch.is_ascii_hexdigit()))
        .then(|| trimmed.to_string())
}

/// What names a drive OneDrive keeps here, alike on this computer and online:
/// a personal drive by its account number (its address names no account),
/// a work or school drive by its address.
fn drive_identity(url: &str, personal_cid: Option<&str>) -> Option<String> {
    let address = plain_address(url)?;
    if let Some(rest) = address.strip_prefix("d.docs.live.net") {
        let cid = rest
            .trim_matches('/')
            .split('/')
            .next()
            .filter(|part| !part.is_empty())
            .or(personal_cid)?;
        return plain_cid(cid).map(|cid| format!("onedrive-personal/{cid}"));
    }
    Some(format!("url/{address}"))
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
    let drive_key = registered.as_ref().and_then(|(drive, below)| {
        drive
            .identity
            .as_ref()
            .map(|identity| digest(&format!("spectra-drive-place:{identity}:{}", below.join("/"))))
    });
    Some(CloudPlace {
        key: digest(&format!("spectra-cloud-place:{drive}:{}", rest.join("/"))),
        account,
        drive_key,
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

/// Which drive keeps a folder here, said the same way everywhere:
/// "onedrive/personal", "onedrive/colegio", "google", "dropbox/personal".
pub fn drive_of(path: &Path) -> Option<String> {
    let path = plain(path);
    if let Some((drive, _)) = known_place(&path, &known_drives()) {
        let personal = drive.account.to_lowercase().contains("docs.live.net");
        return Some(if personal { "onedrive/personal".into() } else { "onedrive/work".into() });
    }
    named_place(&path).map(|(drive, _)| drive)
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

/// OneDrive lists every folder it keeps in step with the address it comes
/// from; a personal drive's account number is kept with the account.
#[cfg(windows)]
fn read_known_drives() -> Vec<KnownDrive> {
    use winreg::{RegKey, enums::HKEY_CURRENT_USER};
    let user = RegKey::predef(HKEY_CURRENT_USER);
    let Ok(providers) = user.open_subkey("Software\\SyncEngines\\Providers\\OneDrive") else {
        return Vec::new();
    };
    let personal = user
        .open_subkey("Software\\Microsoft\\OneDrive\\Accounts\\Personal")
        .ok()
        .and_then(|account| {
            let cid: String = account.get_value("cid").ok()?;
            let folder: Option<String> = account.get_value("UserFolder").ok();
            Some((cid, folder))
        });
    providers
        .enum_keys()
        .flatten()
        .filter_map(|name| {
            let entry = providers.open_subkey(name).ok()?;
            let root: String = entry.get_value("MountPoint").ok()?;
            let account: String = entry.get_value("UrlNamespace").ok()?;
            if root.trim().is_empty() || account.trim().is_empty() {
                return None;
            }
            // The personal account's number, for the folder that account keeps.
            let cid = personal.as_ref().and_then(|(cid, folder)| {
                let same_folder = folder
                    .as_ref()
                    .is_none_or(|folder| parts(Path::new(&root)).starts_with(&parts(Path::new(folder))));
                same_folder.then_some(cid.as_str())
            });
            Some(KnownDrive {
                identity: drive_identity(&account, cid),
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
            let drive = KnownDrive { root: path(&["Users", "pablo", "OneDrive"]), account: account.into(), identity: None };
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
            identity: None,
        }];
        let windows = place_among(&path(&["Users", "pablo", "School", "Biology - Documents", "Unit 1"]), &known).unwrap();
        let mac = key(&["Users", "ana", "Library", "CloudStorage", "OneDrive-SharedLibraries-School", "Biology - Documents", "Unit 1"]);
        assert_eq!(windows.key, mac);
        assert!(windows.account.is_some());
    }

    #[test]
    fn a_drive_is_named_by_its_account_number_or_its_address() {
        assert_eq!(
            drive_identity("https://d.docs.live.net", Some("00B2F3A4C5D6E7F8")),
            Some("onedrive-personal/b2f3a4c5d6e7f8".into())
        );
        assert_eq!(
            drive_identity("https://d.docs.live.net/B2F3A4C5D6E7F8/", None),
            Some("onedrive-personal/b2f3a4c5d6e7f8".into())
        );
        assert_eq!(drive_identity("https://d.docs.live.net", None), None);
        assert_eq!(drive_identity("https://d.docs.live.net", Some("not hex")), None);
        assert_eq!(
            drive_identity("https://Contoso-my.sharepoint.com/personal/ana_contoso_com/Documents/", None),
            Some("url/contoso-my.sharepoint.com/personal/ana_contoso_com/documents".into())
        );
        assert_eq!(
            drive_identity("https://school.sharepoint.com/sites/Bio/Shared%20Documents", None),
            Some("url/school.sharepoint.com/sites/bio/shared documents".into())
        );
        assert_eq!(percent_decoded("a%2"), "a%2");
        assert_eq!(percent_decoded("%C3%A9t%C3%A9"), "été");
    }

    #[test]
    fn two_personal_drives_are_told_apart_by_their_account() {
        let place = |identity: Option<&str>, at: &[&str]| {
            let drive = KnownDrive {
                root: path(&["Users", "pablo", "OneDrive"]),
                account: "https://d.docs.live.net".into(),
                identity: identity.map(str::to_string),
            };
            place_among(&path(at), &[drive]).unwrap()
        };
        let here = place(Some("onedrive-personal/aa"), &["Users", "pablo", "OneDrive", "Biology", "Unit 1"]);
        let other = place(Some("onedrive-personal/bb"), &["Users", "pablo", "OneDrive", "Biology", "Unit 1"]);
        assert_eq!(here.key, other.key);
        assert_ne!(here.drive_key, other.drive_key);
        assert!(here.drive_key.is_some());
        // The same as Spectra hashes it online: the drive, then the path below its top.
        assert_eq!(
            here.drive_key.as_deref(),
            Some(digest("spectra-drive-place:onedrive-personal/aa:biology/unit 1").as_str())
        );
        assert_eq!(place(None, &["Users", "pablo", "OneDrive", "X"]).drive_key, None);
        // A drive OneDrive did not register here has no drive key.
        assert_eq!(place_among(&path(&["Users", "ana", "OneDrive", "X"]), &[]).unwrap().drive_key, None);
    }
}
