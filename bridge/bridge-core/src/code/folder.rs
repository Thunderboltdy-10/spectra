//! Which folders an agent may be given. The page never names one: a folder
//! comes from the native picker, and is checked here when it is picked and
//! again each time an agent starts in it.

use std::path::{Path, PathBuf};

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
        // A way around by `..` ends at the same place.
        assert_eq!(check(&folder.path().join("..").join(folder.path().file_name().unwrap())).unwrap(), checked);
    }
}
