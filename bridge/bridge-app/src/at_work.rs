//! A Spectra page out of sight, for the jobs a run asks of this computer while no page
//! of the person's is open (`/at-work`; shared/device-jobs.ts says what the jobs are).
//!
//! It opens when Spectra asks, takes the jobs like any page, and goes once nothing has
//! been asked for a while. It is never shown and holds none of the app's commands.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{Manager, Url, WebviewUrl, WebviewWindowBuilder};

use crate::desktop::{self, DesktopSite};

const LABEL: &str = "at-work";
const PATH: &str = "/at-work";
/// Longer than the longest job, so none is cut off by its page going.
const QUIET: Duration = Duration::from_secs(6 * 60);
/// A page this old that still lets jobs wait didn't load, or was signed out.
const SHOULD_BE_UP: Duration = Duration::from_secs(20);

#[derive(Clone, Copy)]
struct Standing {
    loaded: Instant,
    asked: Instant,
}

static STANDING: Mutex<Option<Standing>> = Mutex::new(None);

fn standing() -> std::sync::MutexGuard<'static, Option<Standing>> {
    STANDING.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[derive(Debug, PartialEq)]
enum Next {
    Open,
    LoadAgain,
    Leave,
}

/// What an ask does to the page there is.
fn next(now: Instant, standing: Option<Standing>) -> Next {
    match standing {
        None => Next::Open,
        // Asked again soon after the last time it may well be busy with that job.
        Some(it) if now.duration_since(it.loaded) > SHOULD_BE_UP && now.duration_since(it.asked) > SHOULD_BE_UP => Next::LoadAgain,
        Some(_) => Next::Leave,
    }
}

pub fn start(app: &tauri::AppHandle) {
    let app = app.clone();
    spectra_bridge_core::at_work::when_asked(move || come(&app));
}

fn address(site: &DesktopSite) -> Option<Url> {
    Url::parse(&format!("{}{PATH}", site.origin.trim_end_matches('/'))).ok()
}

fn come(app: &tauri::AppHandle) -> bool {
    let Some(site) = crate::desktop_site(app) else { return false };
    let Some(url) = address(&site) else { return false };
    let now = Instant::now();
    let step = {
        let mut held = standing();
        let step = next(now, *held);
        let loaded = match (&step, *held) {
            (Next::Leave, Some(it)) => it.loaded,
            _ => now,
        };
        *held = Some(Standing { loaded, asked: now });
        step
    };
    let handle = app.clone();
    let asked = app.run_on_main_thread(move || match step {
        Next::Leave => {}
        Next::LoadAgain => {
            if let Some(window) = handle.get_webview_window(LABEL) {
                let _ = window.navigate(url);
            }
        }
        Next::Open => {
            match build(&handle, &site, url) {
                Ok(()) => leave_when_quiet(handle),
                Err(error) => {
                    eprintln!("[at-work] the page couldn't be opened: {error}");
                    *standing() = None;
                }
            }
        }
    });
    if asked.is_err() {
        *standing() = None;
    }
    asked.is_ok()
}

fn build(app: &tauri::AppHandle, site: &DesktopSite, url: Url) -> tauri::Result<()> {
    let origins = site.origins.clone();
    let builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(url))
        .title("Spectra")
        .skip_taskbar(true)
        .focused(false)
        .visible(false)
        .initialization_script(desktop::marker_script(spectra_bridge_core::app_version(), site))
        .on_navigation(move |url| desktop::navigation_allowed(url, &origins));
    #[cfg(windows)]
    let builder = builder.additional_browser_args(desktop::BROWSER_ARGS);
    builder.build().map(|_| ())
}

fn leave_when_quiet(app: tauri::AppHandle) {
    std::thread::spawn(move || loop {
        let left = standing().map_or(Duration::ZERO, |it| QUIET.saturating_sub(it.asked.elapsed()));
        if !left.is_zero() {
            std::thread::sleep(left);
            continue;
        }
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            // Asked in the meantime: it stays, and this looks again.
            let mut held = standing();
            if held.is_some_and(|it| it.asked.elapsed() < QUIET) {
                drop(held);
                leave_when_quiet(handle);
                return;
            }
            *held = None;
            drop(held);
            if let Some(window) = handle.get_webview_window(LABEL) {
                let _ = window.destroy();
            }
        });
        return;
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_page_does_the_jobs_and_one_that_never_came_up_is_loaded_again() {
        let now = Instant::now() + Duration::from_secs(3600);
        let ago = |seconds| now - Duration::from_secs(seconds);
        assert_eq!(next(now, None), Next::Open);
        assert_eq!(next(now, Some(Standing { loaded: ago(5), asked: ago(5) })), Next::Leave);
        assert_eq!(next(now, Some(Standing { loaded: ago(300), asked: ago(10) })), Next::Leave);
        assert_eq!(next(now, Some(Standing { loaded: ago(300), asked: ago(100) })), Next::LoadAgain);
    }
}
