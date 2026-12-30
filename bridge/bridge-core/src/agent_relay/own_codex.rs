//! Spectra's own copy of Codex, for a computer whose other copies can't be
//! updated from here or stay old. It is OpenAI's official package, checked
//! against its checksum, kept beside Spectra, and signs in with the same
//! `~/.codex` as every other Codex. The one before it stays until the new one
//! has answered.

use std::io::{Read, Write as _};
use std::path::{Component, Path, PathBuf};

use semver::Version;
use serde_json::Value;
use sha2::{Digest as _, Sha256};

use super::copies::{Places, ask_version};
use super::releases::{self, Release};
use crate::code::model::new_id;

/// The package is about 200 MB, and what is in it under 1 GB.
const LARGEST_DOWNLOAD: u64 = 1024 * 1024 * 1024;
const LARGEST_UNPACKED: u64 = 4 * LARGEST_DOWNLOAD;
const MOST_FILES: usize = 20_000;
/// A download that was cut off is of no use after this long.
const LEFT_BEHIND: std::time::Duration = std::time::Duration::from_secs(24 * 60 * 60);

fn root(places: &Places) -> Option<PathBuf> {
    Some(places.own.as_ref()?.join("programs").join("codex"))
}

fn program(version: &Path) -> PathBuf {
    version.join("bin").join(if cfg!(windows) { "codex.exe" } else { "codex" })
}

fn current_version(root: &Path) -> Option<String> {
    let version = std::fs::read_to_string(root.join("current")).ok()?.trim().to_string();
    Version::parse(&version).is_ok().then_some(version)
}

/// The one in use, when there is one.
pub(crate) fn current(places: &Places) -> Option<PathBuf> {
    let root = root(places)?;
    Some(program(&root.join(current_version(&root)?))).filter(|cli| cli.is_file())
}

/// Downloads, checks and unpacks this release, asks it for its version, and only then uses it.
pub(crate) async fn install(places: &Places, release: &Release) -> Result<(), String> {
    let root = root(places).ok_or("There is no folder to keep it in.")?;
    let package = release.package.clone().ok_or("OpenAI has no Codex for this kind of computer.")?;
    let target = releases::target().ok_or("OpenAI has no Codex for this kind of computer.")?;
    let making = root.join(format!(".new-{}", new_id()));
    std::fs::create_dir_all(&making).map_err(|error| disk(&error))?;
    let done = async {
        let archive = making.join("package.tar.gz");
        download(&package, &archive).await?;
        let (root, version) = (root.clone(), release.version.clone());
        tokio::task::spawn_blocking(move || {
            // Where it stays from the start: Windows doesn't let a folder be moved while its new files are looked through for viruses.
            let place = empty(&root, &version)?;
            let good = unpack(&archive, &place).and_then(|()| is_it(&place, &version, target)).and_then(|()| put(&root, &version));
            if good.is_err() {
                let _ = std::fs::remove_dir_all(&place);
            }
            good
        })
        .await
        .map_err(|_| "Something went wrong on this computer.".to_string())?
    }
    .await;
    let _ = std::fs::remove_dir_all(&making);
    done
}

async fn download(package: &releases::Package, to: &Path) -> Result<(), String> {
    let lost = |why: String| format!("Codex couldn't be downloaded: {why}.");
    let mut response = releases::client()?.get(&package.url).send().await.and_then(reqwest::Response::error_for_status).map_err(|error| lost(releases::plain(error)))?;
    let mut file = std::fs::File::create(to).map_err(|error| disk(&error))?;
    let (mut sum, mut size) = (Sha256::new(), 0_u64);
    while let Some(part) = response.chunk().await.map_err(|error| lost(releases::plain(error)))? {
        size += part.len() as u64;
        if size > LARGEST_DOWNLOAD {
            return Err("The download was far too large, so it was thrown away.".into());
        }
        sum.update(&part);
        file.write_all(&part).map_err(|error| disk(&error))?;
    }
    file.sync_all().map_err(|error| disk(&error))?;
    if hex::encode(sum.finalize()) != package.sha256 {
        return Err("The download didn't match OpenAI's checksum, so it was thrown away.".into());
    }
    Ok(())
}

fn disk(error: &std::io::Error) -> String {
    match error.kind() {
        std::io::ErrorKind::StorageFull => "There isn't enough room on the disk.".into(),
        _ => format!("Spectra couldn't write to its folder: {error}."),
    }
}

/// Only plain files and folders, and only inside `into`.
fn unpack(archive: &Path, into: &Path) -> Result<(), String> {
    let bad = || "The download isn't a package of Codex, so it was thrown away.".to_string();
    let file = std::fs::File::open(archive).map_err(|error| disk(&error))?;
    let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(file).take(LARGEST_UNPACKED));
    std::fs::create_dir_all(into).map_err(|error| disk(&error))?;
    for (count, entry) in archive.entries().map_err(|_| bad())?.enumerate() {
        let mut entry = entry.map_err(|_| bad())?;
        let path = entry.path().map_err(|_| bad())?.into_owned();
        let inside = path.components().all(|part| matches!(part, Component::Normal(_) | Component::CurDir));
        let kind = entry.header().entry_type();
        if count >= MOST_FILES || !inside || !(kind.is_file() || kind.is_dir()) {
            return Err(bad());
        }
        let to = into.join(&path);
        if kind.is_dir() {
            std::fs::create_dir_all(&to).map_err(|error| disk(&error))?;
            continue;
        }
        if let Some(folder) = to.parent() {
            std::fs::create_dir_all(folder).map_err(|error| disk(&error))?;
        }
        let mut file = std::fs::File::create(&to).map_err(|error| disk(&error))?;
        std::io::copy(&mut entry, &mut file).map_err(|error| disk(&error))?;
        #[cfg(unix)]
        if entry.header().mode().is_ok_and(|mode| mode & 0o111 != 0) {
            use std::os::unix::fs::PermissionsExt as _;
            file.set_permissions(std::fs::Permissions::from_mode(0o755)).map_err(|error| disk(&error))?;
        }
    }
    Ok(())
}

/// The package says what it is, and its program answers with the same version.
fn is_it(unpacked: &Path, version: &Version, target: &str) -> Result<(), String> {
    let about: Value = std::fs::read(unpacked.join("codex-package.json")).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
    let says = |key: &str| about.get(key).and_then(Value::as_str).unwrap_or_default().to_string();
    if says("version") != version.to_string() || says("target") != target || !program(unpacked).is_file() {
        return Err("The download isn't the Codex that was asked for, so it was thrown away.".into());
    }
    match ask_version(&program(unpacked)) {
        Some(said) if said == *version => Ok(()),
        _ => Err("The new Codex didn't start on this computer, so the one before it stays.".into()),
    }
}

/// The folder this version goes in. Nothing uses it until `current` names it.
fn empty(root: &Path, version: &Version) -> Result<PathBuf, String> {
    let place = root.join(version.to_string());
    if place.exists() {
        // One that was cut off: a whole one would have been in use.
        std::fs::remove_dir_all(&place).map_err(|error| disk(&error))?;
    }
    Ok(place)
}

/// Makes it the one in use.
fn put(root: &Path, version: &Version) -> Result<(), String> {
    let beside = root.join(format!("current.{}", &new_id()[..8]));
    std::fs::write(&beside, version.to_string()).and_then(|()| patiently(|| std::fs::rename(&beside, root.join("current")))).map_err(|error| {
        let _ = std::fs::remove_file(&beside);
        disk(&error)
    })
}

/// On Windows a file that was just written may be held for a moment by what looks for viruses.
fn patiently(mut act: impl FnMut() -> std::io::Result<()>) -> std::io::Result<()> {
    for _ in 0..20 {
        match act() {
            Err(error) if cfg!(windows) && error.kind() == std::io::ErrorKind::PermissionDenied => std::thread::sleep(std::time::Duration::from_millis(150)),
            done => return done,
        }
    }
    act()
}

/// Removes the ones before the one in use, and downloads that were cut off. Called while no Codex runs and none is being installed.
pub(crate) fn tidy(places: &Places) {
    let Some(root) = root(places) else { return };
    let Some(current) = current_version(&root).filter(|version| program(&root.join(version)).is_file()) else { return };
    for entry in std::fs::read_dir(&root).into_iter().flatten().flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let old = Version::parse(&name).is_ok() && name != current;
        let left = name.starts_with(".new-") && entry.metadata().and_then(|meta| meta.modified()).is_ok_and(|at| at.elapsed().is_ok_and(|age| age > LEFT_BEHIND));
        if old || left {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn archive(at: &Path, files: &[(&str, tar::EntryType)]) {
        let mut made = tar::Builder::new(flate2::write::GzEncoder::new(std::fs::File::create(at).unwrap(), flate2::Compression::fast()));
        for (name, kind) in files {
            let mut header = tar::Header::new_gnu();
            header.set_entry_type(*kind);
            header.set_size(if kind.is_file() { 2 } else { 0 });
            header.set_mode(0o755);
            let bytes = name.as_bytes();
            header.as_gnu_mut().unwrap().name[..bytes.len()].copy_from_slice(bytes);
            if kind.is_symlink() {
                header.set_link_name("/etc").unwrap();
            }
            header.set_cksum();
            made.append(&header, if kind.is_file() { &b"ok"[..] } else { &b""[..] }).unwrap();
        }
        made.into_inner().unwrap().finish().unwrap();
    }

    #[test]
    fn only_plain_files_inside_are_unpacked() {
        let folder = tempfile::tempdir().unwrap();
        let at = folder.path().join("package.tar.gz");
        let into = folder.path().join("in");
        archive(&at, &[("bin", tar::EntryType::Directory), ("bin/codex", tar::EntryType::Regular)]);
        unpack(&at, &into).unwrap();
        assert_eq!(std::fs::read(into.join("bin/codex")).unwrap(), b"ok");
        for bad in [("../out", tar::EntryType::Regular), ("/out", tar::EntryType::Regular), ("link", tar::EntryType::Symlink), ("link", tar::EntryType::Link)] {
            archive(&at, &[bad]);
            assert!(unpack(&at, &into).is_err(), "{bad:?}");
        }
        assert!(!folder.path().join("out").exists());
        std::fs::write(&at, b"<html>").unwrap();
        assert!(unpack(&at, &into).is_err());
    }

    #[test]
    fn what_doesnt_say_it_is_the_right_one_is_refused() {
        let folder = tempfile::tempdir().unwrap();
        let version = Version::new(0, 180, 0);
        std::fs::create_dir_all(folder.path().join("bin")).unwrap();
        std::fs::write(program(folder.path()), b"").unwrap();
        let says = |version: &str, target: &str| std::fs::write(folder.path().join("codex-package.json"), serde_json::json!({ "version": version, "target": target }).to_string()).unwrap();
        says("0.179.0", "here");
        assert!(is_it(folder.path(), &version, "here").unwrap_err().contains("isn't the Codex"));
        says("0.180.0", "elsewhere");
        assert!(is_it(folder.path(), &version, "here").unwrap_err().contains("isn't the Codex"));
        // The right one that doesn't start is never used.
        says("0.180.0", "here");
        assert!(is_it(folder.path(), &version, "here").unwrap_err().contains("didn't start"));
    }

    #[test]
    fn the_one_before_stays_until_the_new_one_is_in_use() {
        let folder = tempfile::tempdir().unwrap();
        let places = Places::inside(folder.path());
        let root = root(&places).unwrap();
        let make = |name: &str| {
            let at = root.join(name);
            std::fs::create_dir_all(at.join("bin")).unwrap();
            std::fs::write(program(&at), b"").unwrap();
        };
        assert_eq!(current(&places), None);
        make("0.1.0");
        put(&root, &Version::new(0, 1, 0)).unwrap();
        assert_eq!(current(&places), Some(program(&root.join("0.1.0"))));
        make("0.2.0");
        assert_eq!(current(&places), Some(program(&root.join("0.1.0"))));
        put(&root, &Version::new(0, 2, 0)).unwrap();
        assert_eq!(current(&places), Some(program(&root.join("0.2.0"))));
        assert!(root.join("0.1.0").exists());
        make(".new-three");
        tidy(&places);
        // A download that is still going on isn't touched.
        assert!(!root.join("0.1.0").exists() && root.join("0.2.0").exists() && root.join(".new-three").exists());
    }
}
