//! What only a Mac needs: being in front when it asks something, and living in
//! the Applications folder, where Spotlight, Launchpad and updates expect it.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use spectra_bridge_core::{edition, journal::Journal};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

/// Spectra with no window open is a menu bar app, and macOS puts what such an
/// app opens (a folder picker, a question) behind everything else.
pub fn come_to_front(app: &tauri::AppHandle) {
    let _ = app.run_on_main_thread(|| {
        use objc2::{class, msg_send, runtime::AnyObject};
        unsafe {
            let application: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
            let _: () = msg_send![application, activateIgnoringOtherApps: true];
        }
    });
}

/// The `.app` a program runs from.
fn bundle_of(exe: &Path) -> Option<PathBuf> {
    exe.ancestors().find(|path| path.extension().is_some_and(|extension| extension == "app")).map(Path::to_path_buf)
}

fn in_applications(bundle: &Path, home: Option<&Path>) -> bool {
    bundle.starts_with("/Applications") || home.is_some_and(|home| bundle.starts_with(home.join("Applications")))
}

/// Opened from its disk image or Downloads, Spectra can't be found by name and
/// can't update itself: it offers to move, once for each version.
pub fn offer_applications(app: &tauri::AppHandle, journal: &Arc<Journal>) {
    const DECLINED: &str = "applications_declined";
    let version = spectra_bridge_core::app_version();
    let Some(bundle) = std::env::current_exe().ok().as_deref().and_then(bundle_of) else { return };
    let home = std::env::var_os("HOME").map(PathBuf::from);
    if edition::DEVELOPMENT
        || in_applications(&bundle, home.as_deref())
        || journal.config(DECLINED).ok().flatten().as_deref() == Some(version)
    {
        return;
    }
    let (app, journal) = (app.clone(), journal.clone());
    let asked = app.clone();
    come_to_front(&app);
    asked
        .dialog()
        .message("Spectra can then be opened from Spotlight and keep itself up to date.")
        .title("Move Spectra to your Applications folder?")
        .buttons(MessageDialogButtons::OkCancelCustom("Move to Applications".into(), "Not now".into()))
        .show(move |agreed| {
            if !agreed {
                let _ = journal.set_config(DECLINED, version);
                return;
            }
            match move_to_applications(&bundle) {
                Ok(installed) => {
                    reopen_after_exit(&installed);
                    app.exit(0);
                }
                Err(error) => {
                    crate::record_runtime_error(&journal, "Could not move Spectra to Applications", &error);
                    app.dialog()
                        .message("Drag Spectra into your Applications folder yourself, then open it from there.")
                        .title("Spectra couldn't be moved")
                        .show(|_| {});
                }
            }
        });
}

fn move_to_applications(bundle: &Path) -> anyhow::Result<PathBuf> {
    let applications = Path::new("/Applications");
    let installed = applications.join(format!("{}.app", edition::NAME));
    let arriving = applications.join(format!(".{}-arriving.app", edition::NAME));
    let _ = std::fs::remove_dir_all(&arriving);
    run("/usr/bin/ditto", &[bundle.as_os_str(), arriving.as_os_str()])?;
    // The person has already let this copy run.
    let _ = run("/usr/bin/xattr", &["-dr".as_ref(), "com.apple.quarantine".as_ref(), arriving.as_os_str()]);
    if installed.exists() {
        trash::delete(&installed)?;
    }
    std::fs::rename(&arriving, &installed)?;
    Ok(installed)
}

fn run(program: &str, arguments: &[&std::ffi::OsStr]) -> anyhow::Result<()> {
    let status = std::process::Command::new(program).args(arguments).status()?;
    anyhow::ensure!(status.success(), "{program} ended with {status}");
    Ok(())
}

/// Two copies never run at once, so the new one opens when this one is gone.
fn reopen_after_exit(installed: &Path) {
    let _ = std::process::Command::new("/bin/sh")
        .args(["-c", "while kill -0 \"$0\" 2>/dev/null; do sleep 0.2; done; open \"$1\""])
        .arg(std::process::id().to_string())
        .arg(installed)
        .spawn();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_copy_outside_applications_is_offered_the_move() {
        let bundle = |path: &str| bundle_of(&Path::new(path).join("Spectra.app/Contents/MacOS/spectra")).unwrap();
        let home = Path::new("/Users/me");
        assert!(in_applications(&bundle("/Applications"), Some(home)));
        assert!(in_applications(&bundle("/Users/me/Applications"), Some(home)));
        for outside in ["/Volumes/Spectra", "/Users/me/Downloads", "/private/var/folders/x/AppTranslocation/y/d"] {
            assert!(!in_applications(&bundle(outside), Some(home)), "{outside}");
        }
        assert!(bundle_of(Path::new("/usr/local/bin/spectra")).is_none());
    }
}
