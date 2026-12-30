//! Which folders an agent may be given. The page never names one: a folder
//! comes from the native picker, and is checked here when it is picked and
//! again each time an agent starts in it.

use std::path::{Path, PathBuf};

use serde::Serialize;

/// A path without Windows' `\\?\` in front, which git and the agents trip over.
pub fn plain(path: PathBuf) -> PathBuf {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with("UNC\\") => PathBuf::from(rest),
        _ => path,
    }
}

fn kept_apart() -> Vec<PathBuf> {
    let from = |name: &str| std::env::var_os(name).map(PathBuf::from);
    let mut folders: Vec<PathBuf> = ["SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramData"].iter().filter_map(|name| from(name)).collect();
    if cfg!(unix) {
        folders.extend(["/System", "/Library", "/usr", "/etc", "/bin", "/sbin", "/var/db", "/Applications"].map(PathBuf::from));
    }
    if let Some(home) = home() {
        // Where sign-ins and keys are kept.
        folders.extend([".ssh", ".aws", ".gnupg", ".claude", ".codex", ".config", "AppData/Roaming", "Library"].map(|name| home.join(name)));
    }
    folders.extend(from("LOCALAPPDATA").map(|local| local.join(crate::edition::FOLDER)));
    folders
}

fn home() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from)
}

/// The folder as the system knows it, or why it can't be a project.
pub fn check(path: &Path) -> Result<PathBuf, String> {
    let real = plain(std::fs::canonicalize(path).map_err(|_| "That folder isn't there any more.".to_string())?);
    if !real.is_dir() {
        return Err("Choose a folder.".into());
    }
    if real.parent().is_none() {
        return Err("Choose a folder inside this drive, not the whole drive.".into());
    }
    let same = |folder: &Path| std::fs::canonicalize(folder).map(plain).ok();
    if let Some(home) = home().as_deref().and_then(same)
        && home.starts_with(&real)
    {
        return Err("That folder holds everything of yours on this computer. Choose the one with your project.".into());
    }
    if kept_apart().iter().filter_map(|folder| same(folder)).any(|folder| real.starts_with(&folder)) {
        return Err("That folder belongs to the system or to an app. Choose the one with your project.".into());
    }
    Ok(real)
}

/// Folders in the home folder, as a device elsewhere sees them: names, and nothing hidden, linked or kept apart.
#[derive(Debug, Serialize)]
pub struct Below {
    pub folders: Vec<String>,
    /// This one can be a project.
    pub fits: bool,
}

/// A folder named from the home folder on, a step at a time. It has to end inside it.
pub fn in_home(at: &str) -> Result<PathBuf, String> {
    let home = home().ok_or("There is no home folder on this computer.")?;
    if at.split('/').any(|part| part.starts_with('.')) {
        return Err("That folder can’t be chosen from here.".into());
    }
    let real = super::files::inside(&home, at)?;
    if !real.is_dir() || is_kept_apart(&real) {
        return Err("That folder can’t be chosen from here.".into());
    }
    Ok(real)
}

fn is_kept_apart(real: &Path) -> bool {
    kept_apart().iter().filter_map(|folder| std::fs::canonicalize(folder).map(plain).ok()).any(|folder| real.starts_with(&folder))
}

fn is_hidden(about: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt as _;
        about.file_attributes() & 0x6 != 0 // Hidden, or the system's.
    }
    #[cfg(not(windows))]
    {
        let _ = about;
        false
    }
}

pub fn below_home(at: &str) -> Result<Below, String> {
    let folder = in_home(at)?;
    let apart: Vec<PathBuf> = kept_apart().iter().filter_map(|folder| std::fs::canonicalize(folder).map(plain).ok()).collect();
    let mut folders: Vec<String> = std::fs::read_dir(&folder)
        .map_err(|_| "This computer doesn’t allow that for this folder.".to_string())?
        .filter_map(Result::ok)
        .filter(|entry| entry.metadata().is_ok_and(|about| about.is_dir() && !is_hidden(&about)))
        .filter(|entry| !apart.contains(&entry.path()))
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| !name.starts_with('.') && name != "node_modules")
        .collect();
    folders.sort_by_key(|name| name.to_lowercase());
    folders.truncate(500);
    Ok(Below { folders, fits: check(&folder).is_ok() })
}

pub fn name(path: &Path) -> String {
    path.file_name().map_or_else(|| path.to_string_lossy().into_owned(), |name| name.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_project_is_never_the_drive_the_home_folder_or_a_place_with_keys() {
        let home = home().unwrap();
        assert!(check(&home).is_err());
        assert!(check(home.parent().unwrap()).is_err());
        assert!(check(home.ancestors().last().unwrap()).is_err());
        if cfg!(windows) {
            assert!(check(Path::new(r"C:\Windows\System32")).is_err());
        }
        assert!(check(Path::new("no/such/folder")).is_err());
        let folder = tempfile::tempdir().unwrap();
        let checked = check(folder.path()).unwrap();
        assert!(!checked.to_string_lossy().starts_with(r"\\?\"));
        let file = folder.path().join("a.txt");
        std::fs::write(&file, "x").unwrap();
        assert!(check(&file).is_err());
        for away in ["..", "../..", ".ssh", "Documents/../..", "C:/Windows", "/etc", ".claude", ".codex/sessions"] {
            assert!(in_home(away).is_err(), "{away}");
        }
        let seen = below_home("").unwrap();
        assert!(!seen.fits && seen.folders.iter().all(|name| !name.starts_with('.') && name != "AppData"));
        // A way around by `..` ends at the same place.
        assert_eq!(check(&folder.path().join("..").join(folder.path().file_name().unwrap())).unwrap(), checked);
    }
}
