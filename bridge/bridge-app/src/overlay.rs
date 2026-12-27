//! Ctrl+Space, on Windows and on a Mac: Spectra over whatever is in front.
//!
//! One frameless, see-through window covering the screen the pointer is on,
//! always on top, showing Spectra's `/overlay` page: the island at the top with
//! Find under it. What it opens opens in Spectra's own window, which comes up
//! underneath while the island glides down to where that window's island
//! stands; then the overlay steps away (`overlay_open`, `overlay_hide`).
//!
//! The window is made on the first press and only hidden after, so the next
//! press shows it at once. It hides when it loses focus, except while it hands
//! over to the main window. The shortcut is kept in the journal and can be
//! changed (or turned off) from Spectra's settings in the app's own windows.

use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use tauri::{Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt as _, Shortcut, ShortcutState};

use crate::desktop::{self, DesktopSite, is_spectra_url};

pub const LABEL: &str = "overlay";
const SHORTCUT_KEY: &str = "desktop_overlay_shortcut";
/// Turned off from settings: no shortcut is held.
const OFF: &str = "off";
/// The same on every computer. A Mac with more than one keyboard language uses it to
/// switch between them; there macOS keeps it until that is turned off, or this is changed.
pub const DEFAULT_SHORTCUT: &str = "Ctrl+Space";
/// The page the overlay shows.
const PATH: &str = "/overlay";

/// Handing over to the main window: its focus must not hide the overlay mid-glide.
static HANDING_OVER: AtomicBool = AtomicBool::new(false);

pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                toggle(app);
            }
        })
        .build()
}

fn journal(app: &tauri::AppHandle) -> Option<std::sync::Arc<spectra_bridge_core::journal::Journal>> {
    app.try_state::<crate::BridgeRuntime>().map(|runtime| runtime.journal.clone())
}

/// The kept shortcut, as the settings show it ("Ctrl+Space", or "off").
fn saved(app: &tauri::AppHandle) -> String {
    journal(app)
        .and_then(|journal| journal.config(SHORTCUT_KEY).ok().flatten())
        .filter(|value| value == OFF || value.parse::<Shortcut>().is_ok())
        .unwrap_or_else(|| DEFAULT_SHORTCUT.to_owned())
}

/// Holds `accelerator` (and only it) for the overlay.
fn hold(app: &tauri::AppHandle, accelerator: &str) -> Result<(), String> {
    let shortcuts = app.global_shortcut();
    shortcuts.unregister_all().map_err(|error| error.to_string())?;
    if accelerator == OFF {
        return Ok(());
    }
    let shortcut = accelerator.parse::<Shortcut>().map_err(|error| error.to_string())?;
    shortcuts.register(shortcut).map_err(|error| error.to_string())
}

/// At start: the kept shortcut. One another app already holds is only noted.
pub fn start(app: &tauri::AppHandle) {
    let accelerator = saved(app);
    if let Err(error) = hold(app, &accelerator) {
        eprintln!("[overlay] {accelerator} could not be held: {error}");
    }
}

fn build(app: &tauri::AppHandle, site: &DesktopSite) -> Option<WebviewWindow> {
    let url = Url::parse(&format!("{}{PATH}", site.origin.trim_end_matches('/'))).ok()?;
    let origins = site.origins.clone();
    let builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(url))
        .title("Spectra")
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .visible(false)
        .initialization_script(desktop::marker_script(spectra_bridge_core::app_version(), site))
        .on_navigation(move |url| desktop::navigation_allowed(url, &origins))
        .enable_clipboard_access();
    // The page paints only the island and its haze; the rest of the screen shows through.
    #[cfg(not(target_os = "macos"))]
    let builder = builder.transparent(true);
    #[cfg(windows)]
    let builder = builder.additional_browser_args(desktop::BROWSER_ARGS);
    let window = builder.build().ok()?;
    let handle = app.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::Focused(false) = event
            && !HANDING_OVER.load(Ordering::SeqCst)
            && let Some(window) = handle.get_webview_window(LABEL)
        {
            hide(&window);
        }
    });
    Some(window)
}

fn hide(window: &WebviewWindow) {
    HANDING_OVER.store(false, Ordering::SeqCst);
    let _ = window.eval("window.dispatchEvent(new CustomEvent('spectra-overlay-hide'))");
    let _ = window.hide();
}

/// Covers the screen the pointer is on (its work area: the taskbar stays visible).
fn cover_pointer_screen(app: &tauri::AppHandle, window: &WebviewWindow) {
    let monitor = app
        .cursor_position()
        .ok()
        .and_then(|point| app.monitor_from_point(point.x, point.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    if let Some(monitor) = monitor {
        let area = monitor.work_area();
        let _ = window.set_position(area.position);
        let _ = window.set_size(area.size);
    }
}

/// The shortcut: shows the overlay, or puts it away if it is up.
pub fn toggle(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        if window.is_visible().unwrap_or(false) {
            hide(&window);
            return;
        }
        show(app, &window);
        return;
    }
    let Some(site) = crate::desktop_site(app) else { return };
    if let Some(window) = build(app, &site) {
        show(app, &window);
    }
}

fn show(app: &tauri::AppHandle, window: &WebviewWindow) {
    HANDING_OVER.store(false, Ordering::SeqCst);
    cover_pointer_screen(app, window);
    let _ = window.show();
    let _ = window.set_focus();
    let _ = window.eval("window.dispatchEvent(new CustomEvent('spectra-overlay-show'))");
}

fn from_overlay(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("Only the overlay can ask this.".into());
    }
    let url = window.url().map_err(|error| error.to_string())?;
    let origins = crate::desktop_site(window.app_handle()).map(|site| site.origins).unwrap_or_default();
    if is_spectra_url(&url, &origins) { Ok(()) } else { Err("This page is not Spectra.".into()) }
}

/// A path inside Spectra, as the page wrote it; never another host.
fn spectra_path(path: &str) -> Result<&str, String> {
    if path.starts_with('/') && !path.starts_with("//") && !path.chars().any(|character| character.is_control() || character == '\\') {
        Ok(path)
    } else {
        Err("That is not a Spectra page.".into())
    }
}

/// Where Spectra's window stands, from the overlay's corner, in the overlay page's pixels.
#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
pub struct Place {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

fn place_of(main: &WebviewWindow, overlay: &WebviewWindow) -> Option<Place> {
    let scale = overlay.scale_factor().ok()?;
    let main_at = main.inner_position().ok()?;
    let main_size = main.inner_size().ok()?;
    let overlay_at = overlay.inner_position().ok()?;
    Some(Place {
        x: f64::from(main_at.x - overlay_at.x) / scale,
        y: f64::from(main_at.y - overlay_at.y) / scale,
        width: f64::from(main_size.width) / scale,
        height: f64::from(main_size.height) / scale,
    })
}

/// The JavaScript that takes Spectra's window to `path` without reloading it,
/// where its page listens (`spectra-desktop-open`); an older page is simply sent there.
fn open_script(path: &str) -> String {
    let detail = serde_json::json!({ "path": path });
    format!(
        "(function(d){{if(window.__spectraDesktopOpens){{window.dispatchEvent(new CustomEvent('spectra-desktop-open',{{detail:d}}))}}else{{location.assign(d.path)}}}})({detail})"
    )
}

/// Opens `path` in Spectra's window, which comes up under the overlay. The
/// overlay stays until it calls `overlay_hide`; the answer says where the
/// window stands so the island can land on its own.
#[tauri::command]
pub fn overlay_open(window: WebviewWindow, path: String) -> Result<Option<Place>, String> {
    from_overlay(&window)?;
    let path = spectra_path(&path)?;
    let app = window.app_handle();
    HANDING_OVER.store(true, Ordering::SeqCst);
    if let Some(main) = app.get_webview_window(desktop::MAIN_LABEL) {
        let _ = main.eval(open_script(path));
    }
    crate::open_spectra(app, app.get_webview_window(desktop::MAIN_LABEL).is_none().then_some(path));
    // Still in front until it lets go.
    let _ = window.set_always_on_top(true);
    Ok(app.get_webview_window(desktop::MAIN_LABEL).and_then(|main| place_of(&main, &window)))
}

#[tauri::command]
pub fn overlay_hide(window: WebviewWindow) -> Result<(), String> {
    from_overlay(&window)?;
    hide(&window);
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutSetting {
    shortcut: String,
    default_shortcut: &'static str,
}

fn from_spectra_window(window: &WebviewWindow) -> Result<(), String> {
    if !desktop::is_spectra_window(window.label()) {
        return Err("Only Spectra's window can change this.".into());
    }
    let url = window.url().map_err(|error| error.to_string())?;
    let origins = crate::desktop_site(window.app_handle()).map(|site| site.origins).unwrap_or_default();
    if is_spectra_url(&url, &origins) { Ok(()) } else { Err("This page is not Spectra.".into()) }
}

#[tauri::command]
pub fn overlay_shortcut(window: WebviewWindow) -> Result<ShortcutSetting, String> {
    from_spectra_window(&window)?;
    Ok(ShortcutSetting { shortcut: saved(window.app_handle()), default_shortcut: DEFAULT_SHORTCUT })
}

/// Changes the shortcut ("off" lets go of it). A shortcut another app holds is refused, and the old one kept.
#[tauri::command]
pub fn overlay_set_shortcut(window: WebviewWindow, shortcut: String) -> Result<ShortcutSetting, String> {
    from_spectra_window(&window)?;
    let app = window.app_handle();
    let next = shortcut.trim();
    let next = if next.eq_ignore_ascii_case(OFF) { OFF.to_owned() } else { next.to_owned() };
    if next != OFF {
        next.parse::<Shortcut>().map_err(|_| format!("{next} isn't a shortcut Spectra can use."))?;
    }
    let before = saved(app);
    if let Err(error) = hold(app, &next) {
        let _ = hold(app, &before);
        return Err(format!("{next} couldn't be used: another app may already use it. ({error})"));
    }
    if let Some(journal) = journal(app) {
        let kept = if next == DEFAULT_SHORTCUT { journal.delete_config(SHORTCUT_KEY) } else { journal.set_config(SHORTCUT_KEY, &next) };
        kept.map_err(|error| error.to_string())?;
    }
    Ok(ShortcutSetting { shortcut: next, default_shortcut: DEFAULT_SHORTCUT })
}

/// Opens the commands: the overlay's to the overlay page, the shortcut's to Spectra's windows.
pub fn allow(app: &tauri::AppHandle, origins: &[String]) {
    let mut overlay = tauri::ipc::CapabilityBuilder::new("overlay")
        .local(false)
        .window(LABEL)
        .permission("allow-overlay-open")
        .permission("allow-overlay-hide");
    let mut setting = tauri::ipc::CapabilityBuilder::new("overlay-shortcut")
        .local(false)
        .window(desktop::MAIN_LABEL)
        .window("spectra-*")
        .permission("allow-overlay-shortcut")
        .permission("allow-overlay-set-shortcut");
    for origin in origins {
        let remote = format!("{}/*", origin.trim_end_matches('/'));
        overlay = overlay.remote(remote.clone());
        setting = setting.remote(remote);
    }
    for capability in [overlay, setting] {
        if let Err(error) = app.add_capability(capability) {
            eprintln!("[overlay] {error}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_default_shortcut_parses() {
        assert!(DEFAULT_SHORTCUT.parse::<Shortcut>().is_ok());
        assert!("Ctrl+Shift+K".parse::<Shortcut>().is_ok());
        assert!("not a key".parse::<Shortcut>().is_err());
    }

    #[test]
    fn only_spectra_paths_are_opened() {
        assert!(spectra_path("/home?prompt=hello%20there").is_ok());
        assert!(spectra_path("/library/abc").is_ok());
        assert!(spectra_path("//evil.example/x").is_err());
        assert!(spectra_path("https://evil.example").is_err());
        assert!(spectra_path("/a\\b").is_err());
        assert!(spectra_path("/a\nb").is_err());
    }

    #[test]
    fn an_older_page_is_sent_where_a_newer_one_is_told() {
        let script = open_script("/home?prompt=x");
        assert!(script.contains("spectra-desktop-open"));
        assert!(script.contains("location.assign"));
        assert!(script.contains("\"/home?prompt=x\""));
    }
}
