//! Spectra for desktop: the app's own windows, showing the hosted Spectra.
//!
//! The page in a window is the hosted web app, so web deploys reach the app at
//! once; it talks to the Bridge over the same loopback API a browser uses
//! (docs/desktop/PLAN.md). Closing a window destroys its webview so a closed app
//! costs only the tray and the Bridge.

use crate::page_bridge;
use spectra_bridge_core::edition;
use spectra_bridge_core::journal::Journal;
use tauri::webview::NewWindowResponse;
use tauri::{Manager, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};

pub const MAIN_LABEL: &str = "main";
const BOUNDS_KEY: &str = "desktop_window_bounds";
/// The page zoom chosen with Ctrl +/- or Ctrl and the wheel, kept for the next window.
const ZOOM_KEY: &str = "desktop_page_zoom";
const DEFAULT_WIDTH: f64 = 1280.0;
const DEFAULT_HEIGHT: f64 = 832.0;

/// What a window may show and which origins count as Spectra.
#[derive(Clone, Debug)]
pub struct DesktopSite {
    /// Where the window opens.
    pub origin: String,
    /// Every origin the Bridge serves; the page may move between them.
    pub origins: Vec<String>,
}

/// The browser arguments every webview of this app shares (WebView2 refuses a
/// second webview whose environment options differ). Wry's own defaults are kept;
/// the loopback checks are off because a Spectra window only ever shows Spectra
/// (`navigation_allowed`), and the Bridge it talks to is part of this app.
pub const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests";

pub fn is_spectra_window(label: &str) -> bool {
    label == MAIN_LABEL || label.starts_with("spectra-")
}

fn is_local_shell(url: &Url) -> bool {
    url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost")
}

fn origin_of(url: &Url) -> String {
    url.origin().ascii_serialization()
}

/// Same origin as one Spectra serves.
pub fn is_spectra_url(url: &Url, origins: &[String]) -> bool {
    let origin = origin_of(url);
    origins.iter().any(|allowed| allowed.trim_end_matches('/') == origin)
}

/// Spectra pages that only make sense in the person's own browser: signing the
/// app in from there, and downloading the app itself.
pub fn belongs_in_browser(url: &Url) -> bool {
    let path = url.path();
    path.starts_with("/desktop/sign-in") || path.starts_with("/desktop/download")
}

/// A main-frame navigation the window may follow. Spectra itself, its own
/// subdomains (Clerk runs on accounts./clerk. of the same domain), Clerk's
/// development hosts for a local Spectra, and the local start page. Anything
/// else opens in the person's browser instead.
pub fn navigation_allowed(url: &Url, origins: &[String]) -> bool {
    if is_local_shell(url) || matches!(url.scheme(), "about" | "blob" | "data") {
        return true;
    }
    if is_spectra_url(url, origins) {
        return !belongs_in_browser(url);
    }
    let Some(host) = url.host_str() else { return false };
    origins.iter().filter_map(|origin| Url::parse(origin).ok()).any(|origin| {
        let Some(origin_host) = origin.host_str() else { return false };
        let local = matches!(origin_host, "localhost" | "127.0.0.1" | "[::1]");
        if local {
            host.ends_with(".clerk.accounts.dev") || host.ends_with(".accounts.dev")
        } else {
            url.scheme() == "https" && host.ends_with(&format!(".{origin_host}"))
        }
    })
}

/// The read-only marker a Spectra page uses to know it runs in the app. It is
/// set only on Spectra's own origins and on the local start page.
pub fn marker_script(version: &str, site: &DesktopSite) -> String {
    let origins = serde_json::to_string(&site.origins).unwrap_or_else(|_| "[]".into());
    let marker = serde_json::json!({
        "version": version,
        "protocol": "1",
        "platform": std::env::consts::OS,
        "origin": site.origin,
        "capabilities": ["window", "silent-pair", "sign-in-handoff", "restart-update", "overlay"],
    });
    format!(
        r#"(function(){{var o={origins};var here=location.origin;var shell=location.protocol==="tauri:"||location.hostname==="tauri.localhost";if(!shell&&o.indexOf(here)<0)return;var m={marker};m.capabilities=Object.freeze(m.capabilities);try{{Object.defineProperty(window,"spectraDesktop",{{value:Object.freeze(m),writable:false,configurable:false,enumerable:false}});}}catch(e){{}}}})();"#
    )
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub maximized: bool,
}

pub fn read_bounds(journal: &Journal) -> Option<Bounds> {
    let raw = journal.config(BOUNDS_KEY).ok().flatten()?;
    let bounds: Bounds = serde_json::from_str(&raw).ok()?;
    (bounds.width >= 400.0 && bounds.height >= 300.0 && bounds.width.is_finite() && bounds.height.is_finite())
        .then_some(bounds)
}

fn save_bounds(window: &tauri::WebviewWindow, journal: &Journal) {
    let (Ok(scale), Ok(position), Ok(size), Ok(maximized)) = (
        window.scale_factor(),
        window.outer_position(),
        window.inner_size(),
        window.is_maximized(),
    ) else {
        return;
    };
    if window.is_minimized().unwrap_or(false) {
        return;
    }
    let position = position.to_logical::<f64>(scale);
    let size = size.to_logical::<f64>(scale);
    let mut bounds = Bounds { x: position.x, y: position.y, width: size.width, height: size.height, maximized };
    // A maximized window keeps the size it had before, so restoring it unmaximized looks right.
    if maximized
        && let Some(previous) = read_bounds(journal) {
            bounds = Bounds { maximized: true, ..previous };
        }
    if let Ok(value) = serde_json::to_string(&bounds) {
        let _ = journal.set_config(BOUNDS_KEY, &value);
    }
}

/// Whether a saved position still lands on a connected screen.
fn on_a_screen(app: &tauri::AppHandle, bounds: &Bounds) -> bool {
    let Ok(monitors) = app.available_monitors() else { return false };
    monitors.iter().any(|monitor| {
        let scale = monitor.scale_factor();
        let position = monitor.position().to_logical::<f64>(scale);
        let size = monitor.size().to_logical::<f64>(scale);
        let (x, y) = (bounds.x + 60.0, bounds.y + 20.0);
        x >= position.x && y >= position.y && x < position.x + size.width && y < position.y + size.height
    })
}

static NEXT_WINDOW: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(1);

const PAGE_SCRIPT: &str = include_str!("desktop_page.js");

/// A link that leaves Spectra: a web page in the person's browser, an address or
/// a document in the program made for it. Never a file or a program.
pub fn opens_outside(url: &Url) -> bool {
    matches!(
        url.scheme(),
        "https" | "http" | "mailto" | "tel" | "sms" | "webcal" | "onenote" | "ms-word" | "ms-excel" | "ms-powerpoint" | "msteams" | "zoommtg"
    )
}

pub fn open_outside(url: &Url) {
    if opens_outside(url) {
        let url = url.as_str().to_owned();
        // The window goes on; the browser may take a moment to answer.
        std::thread::spawn(move || {
            let _ = crate::open_with_system(std::ffi::OsStr::new(&url));
        });
    }
}

/// The tray's way out of a page that stopped answering.
pub fn reload_windows(app: &tauri::AppHandle) {
    for (label, window) in app.webview_windows() {
        if is_spectra_window(&label) {
            let _ = window.reload();
        }
    }
}

fn spectra_window_builder<'a>(
    app: &'a tauri::AppHandle,
    label: String,
    url: WebviewUrl,
    site: &DesktopSite,
) -> WebviewWindowBuilder<'a, tauri::Wry, tauri::AppHandle> {
    let guard_origins = site.origins.clone();
    let new_window_app = app.clone();
    let new_window_site = site.clone();
    let builder = WebviewWindowBuilder::new(app, label, url)
        .title(edition::NAME)
        .min_inner_size(720.0, 520.0)
        .initialization_script(marker_script(spectra_bridge_core::app_version(), site))
        // Spectra's own drag and drop (files into the library, blocks, tabs) must reach the page.
        .disable_drag_drop_handler()
        .on_navigation(move |url| {
            if navigation_allowed(url, &guard_origins) {
                return true;
            }
            // WebKit asks about a page's embeds too. A window that itself leaves
            // Spectra is brought back once there (`page_bridge::for_window`).
            if cfg!(target_os = "macos") && matches!(url.scheme(), "https" | "http") {
                return true;
            }
            open_outside(url);
            false
        })
        .on_new_window(move |url, features| {
            // Spectra opening Spectra (a work in a new tab) gets a window of its own;
            // everything else belongs in the person's browser.
            if is_spectra_url(&url, &new_window_site.origins) && !belongs_in_browser(&url) {
                let label = format!(
                    "spectra-{}",
                    NEXT_WINDOW.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
                );
                let built = spectra_window_builder(
                    &new_window_app,
                    label,
                    WebviewUrl::External(url.clone()),
                    &new_window_site,
                )
                .window_features(features)
                .inner_size(DEFAULT_WIDTH, DEFAULT_HEIGHT)
                .build();
                if let Ok(window) = built {
                    watch_window(&new_window_app, &window, None);
                    return NewWindowResponse::Create { window };
                }
            }
            open_outside(&url);
            NewWindowResponse::Deny
        })
        // Paste from the right-click menu reads the clipboard.
        .enable_clipboard_access()
        .initialization_script(PAGE_SCRIPT.replace("__ORIGINS__", &serde_json::to_string(&site.origins).unwrap_or_else(|_| "[]".into())));
    // Off, WebView2 also keeps a trackpad pinch from reaching the page.
    #[cfg(windows)]
    let builder = builder.additional_browser_args(BROWSER_ARGS).zoom_hotkeys_enabled(true);
    // WebView2 saves downloads by itself; WebKit drops them unless someone takes them.
    #[cfg(target_os = "macos")]
    let builder = builder.on_download(|webview, event| {
        if let tauri::webview::DownloadEvent::Finished { path, success, .. } = event {
            let name = path.as_deref().and_then(|path| path.file_name()).map(|name| name.to_string_lossy().into_owned());
            let detail = serde_json::json!({ "name": name, "saved": success });
            let _ = webview.eval(format!("window.dispatchEvent(new CustomEvent('spectra-desktop-download', {{ detail: {detail} }}))"));
        }
        true
    });
    page_bridge::for_window(builder, site)
}

fn watch_window(app: &tauri::AppHandle, window: &tauri::WebviewWindow, journal: Option<std::sync::Arc<Journal>>) {
    let app = app.clone();
    let label = window.label().to_owned();
    window.on_window_event(move |event| match event {
        WindowEvent::Focused(true) => crate::nudge_update_check(),
        WindowEvent::CloseRequested { .. } => {
            if let (Some(journal), Some(window)) = (&journal, app.get_webview_window(MAIN_LABEL)) {
                save_bounds(&window, journal);
            }
        }
        WindowEvent::Destroyed => {
            page_bridge::close_sockets(&label);
            set_dock_presence(&app);
            crate::nudge_update_install();
        }
        _ => {}
    });
}

/// The page zoom (Ctrl +/-, Ctrl and the wheel) is the window's own, so it
/// survives every page it shows, and is kept for the next time Spectra opens.
#[cfg(windows)]
fn keep_zoom(window: &tauri::WebviewWindow, journal: std::sync::Arc<Journal>) {
    let saved = journal
        .config(ZOOM_KEY)
        .ok()
        .flatten()
        .and_then(|value| value.parse::<f64>().ok())
        .filter(|zoom| (0.25..=5.0).contains(zoom));
    let _ = window.with_webview(move |webview| {
        let controller = webview.controller();
        // SAFETY: WebView2 calls on the window's own thread, where Tauri hands the controller over.
        unsafe {
            if let Some(zoom) = saved {
                let _ = controller.SetZoomFactor(zoom);
            }
            let handler = webview2_com::ZoomFactorChangedEventHandler::create(Box::new(move |sender, _| {
                let mut zoom = 1.0f64;
                if let Some(sender) = sender
                    && sender.ZoomFactor(&mut zoom).is_ok()
                    && (0.25..=5.0).contains(&zoom)
                {
                    let _ = if (zoom - 1.0).abs() < 0.001 {
                        journal.delete_config(ZOOM_KEY)
                    } else {
                        journal.set_config(ZOOM_KEY, &format!("{zoom:.4}"))
                    };
                }
                Ok(())
            }));
            let mut token = 0i64;
            let _ = controller.add_ZoomFactorChanged(&handler, &mut token);
        }
    });
}

/// Any Spectra window is open.
pub fn any_open(app: &tauri::AppHandle) -> bool {
    app.webview_windows().keys().any(|label| is_spectra_window(label))
}

/// The Dock icon follows the windows on macOS: an app with no window lives in the menu bar only.
pub fn set_dock_presence(app: &tauri::AppHandle) {
    #[cfg(target_os = "macos")]
    {
        let policy = if any_open(app) {
            tauri::ActivationPolicy::Regular
        } else {
            tauri::ActivationPolicy::Accessory
        };
        let _ = app.set_activation_policy(policy);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

fn show_window(app: &tauri::AppHandle, window: &tauri::WebviewWindow) {
    set_dock_presence(app);
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    #[cfg(target_os = "macos")]
    crate::mac::come_to_front(app);
}

/// Opens Spectra, or brings its window to the front. `path` (such as
/// `/devices`) goes straight to that page; without one the window starts at
/// the local start page, which waits for the network and then opens Spectra.
pub fn open(app: &tauri::AppHandle, journal: std::sync::Arc<Journal>, site: DesktopSite, path: Option<&str>) {
    let target = path.and_then(|path| Url::parse(&format!("{}{}", site.origin.trim_end_matches('/'), path)).ok());
    if let Some(window) = app.get_webview_window(MAIN_LABEL) {
        if let Some(target) = target {
            let _ = window.navigate(target);
        }
        show_window(app, &window);
        return;
    }
    let url = match target {
        Some(target) => WebviewUrl::External(target),
        None => WebviewUrl::App("index.html".into()),
    };
    let mut builder = spectra_window_builder(app, MAIN_LABEL.into(), url, &site).visible(false);
    let bounds = read_bounds(&journal);
    builder = match bounds {
        Some(bounds) if on_a_screen(app, &bounds) => builder
            .inner_size(bounds.width, bounds.height)
            .position(bounds.x, bounds.y)
            .maximized(bounds.maximized),
        Some(bounds) => builder.inner_size(bounds.width, bounds.height).center().maximized(bounds.maximized),
        None => builder.inner_size(DEFAULT_WIDTH, DEFAULT_HEIGHT).center(),
    };
    match builder.build() {
        Ok(window) => {
            watch_window(app, &window, Some(journal.clone()));
            #[cfg(windows)]
            keep_zoom(&window, journal.clone());
            show_window(app, &window);
        }
        Err(error) => {
            crate::record_runtime_error(&journal, "Could not open the Spectra window", &error);
        }
    }
}

/* ------------------------------------------------------------- migration */

/// The Spectra Bridge 0.1.x install this app replaces. The update installs
/// Spectra beside it (a new product name means a new folder), so the old copy,
/// its login task and its uninstall entry are cleared once. App data is never
/// touched: it lives under the unchanged identifier `com.spectra.bridge`.
#[cfg(windows)]
pub fn retire_bridge_install(journal: &Journal) {
    const DONE: &str = "retired_bridge_install";
    if spectra_bridge_core::development_build() || journal.config(DONE).ok().flatten().is_some() {
        return;
    }
    let Some(local) = std::env::var_os("LOCALAPPDATA").map(std::path::PathBuf::from) else { return };
    let old = local.join("Spectra Bridge");
    let running = std::env::current_exe().ok();
    if running.as_ref().is_some_and(|exe| exe.starts_with(&old)) {
        // Still running from the old folder (a source build or a manual copy): nothing to retire.
        return;
    }
    let mut problems = Vec::new();
    retire_old_logon_task(&mut problems);
    {
        use winreg::RegKey;
        use winreg::enums::HKEY_CURRENT_USER;
        let user = RegKey::predef(HKEY_CURRENT_USER);
        if let Ok(run) = user.open_subkey_with_flags(
            "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run",
            winreg::enums::KEY_SET_VALUE,
        ) {
            let _ = run.delete_value("Spectra Bridge");
        }
        let _ = user.delete_subkey_all("Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Spectra Bridge");
        let _ = user.delete_subkey_all("Software\\spectra\\Spectra Bridge");
    }
    if let Some(roaming) = std::env::var_os("APPDATA").map(std::path::PathBuf::from) {
        for shortcut in [
            "Microsoft\\Windows\\Start Menu\\Programs\\Spectra Bridge.lnk",
            "Microsoft\\Windows\\Start Menu\\Programs\\Startup\\Spectra Bridge.lnk",
        ] {
            let path = roaming.join(shortcut);
            if path.exists()
                && let Err(error) = std::fs::remove_file(&path) {
                    problems.push(format!("{}: {error}", path.display()));
                }
        }
    }
    if let Some(desktop) = std::env::var_os("USERPROFILE").map(|home| std::path::PathBuf::from(home).join("Desktop\\Spectra Bridge.lnk")) {
        let _ = std::fs::remove_file(desktop);
    }
    // Only the files the old installer wrote; the folder goes only once empty.
    for file in ["spectra-bridge.exe", "uninstall.exe"] {
        let path = old.join(file);
        if path.exists()
            && let Err(error) = std::fs::remove_file(&path) {
                problems.push(format!("{}: {error}", path.display()));
            }
    }
    let _ = std::fs::remove_dir(&old);
    if problems.is_empty() {
        let _ = journal.set_config(DONE, "1");
    } else {
        // An old file still in use is retried on the next start.
        let _ = journal.set_config("retire_bridge_install_problem", &problems.join("; "));
    }
}

/// The logon task, which Windows starts at once rather than after its own
/// startup delay. True when one stands.
///
/// Everything here happens inside this process, and nothing is touched when the
/// task is already right. The task used to be made again at every start by a
/// hidden PowerShell that first wrote and then removed a login entry, which is
/// exactly what antivirus programs watch for in an app they don't know.
#[cfg(windows)]
pub fn start_at_logon() -> anyhow::Result<bool> {
    let exe = std::env::current_exe()?;
    let task = on_com_thread(move || logon_task(edition::NAME, &exe))?;
    if task == LogonTask::Made {
        use winreg::enums::{HKEY_CURRENT_USER, KEY_SET_VALUE};
        // The login entries the task replaces, under this name and the Bridge's old one.
        if let Ok(run) = winreg::RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey_with_flags("SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run", KEY_SET_VALUE)
        {
            for name in ["Spectra", "Spectra Bridge"] {
                let _ = run.delete_value(name);
            }
        }
        if let Some(roaming) = std::env::var_os("APPDATA").map(std::path::PathBuf::from) {
            let _ = std::fs::remove_file(roaming.join("Microsoft\\Windows\\Start Menu\\Programs\\Startup\\Spectra.lnk"));
        }
    }
    Ok(true)
}

#[cfg(not(windows))]
pub fn start_at_logon() -> anyhow::Result<bool> {
    Ok(false)
}

#[cfg(windows)]
#[derive(Debug, PartialEq, Eq)]
enum LogonTask {
    /// Already there for this program, or turned off by the person.
    Kept,
    Made,
}

#[cfg(windows)]
fn logon_task(name: &str, exe: &std::path::Path) -> anyhow::Result<LogonTask> {
    use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance};
    use windows::Win32::System::TaskScheduler::{
        IExecAction, ILogonTrigger, ITaskService, TASK_ACTION_EXEC, TASK_CREATE_OR_UPDATE, TASK_INSTANCES_IGNORE_NEW,
        TASK_LOGON_INTERACTIVE_TOKEN, TASK_TRIGGER_LOGON, TaskScheduler,
    };
    use windows::Win32::System::Variant::VARIANT;
    use windows::core::{BSTR, Interface};
    let empty = VARIANT::default();
    unsafe {
        let service: ITaskService = CoCreateInstance(&TaskScheduler, None, CLSCTX_INPROC_SERVER)?;
        service.Connect(&empty, &empty, &empty, &empty)?;
        let root = service.GetFolder(&BSTR::from("\\"))?;
        if let Ok(task) = root.GetTask(&BSTR::from(name)) {
            let kept = (|| -> windows::core::Result<bool> {
                if !task.Enabled()?.as_bool() {
                    return Ok(true);
                }
                let action: IExecAction = task.Definition()?.Actions()?.get_Item(1)?.cast()?;
                let mut path = BSTR::new();
                action.Path(&mut path)?;
                Ok(path.to_string().trim_matches('"').eq_ignore_ascii_case(&exe.to_string_lossy()))
            })();
            if matches!(kept, Ok(true)) {
                return Ok(LogonTask::Kept);
            }
        }
        let user = BSTR::from(format!(
            "{}\\{}",
            std::env::var("USERDOMAIN").unwrap_or_default(),
            std::env::var("USERNAME").unwrap_or_default()
        ));
        let definition = service.NewTask(0)?;
        let about = definition.RegistrationInfo()?;
        about.SetDescription(&BSTR::from("Starts Spectra when you sign in to Windows"))?;
        about.SetAuthor(&BSTR::from("Spectra"))?;
        let settings = definition.Settings()?;
        settings.SetEnabled(true.into())?;
        settings.SetStartWhenAvailable(true.into())?;
        settings.SetMultipleInstances(TASK_INSTANCES_IGNORE_NEW)?;
        // Windows ends a task after three days by default, and stops it on battery.
        settings.SetExecutionTimeLimit(&BSTR::from("PT0S"))?;
        settings.SetDisallowStartIfOnBatteries(false.into())?;
        settings.SetStopIfGoingOnBatteries(false.into())?;
        let trigger: ILogonTrigger = definition.Triggers()?.Create(TASK_TRIGGER_LOGON)?.cast()?;
        trigger.SetEnabled(true.into())?;
        trigger.SetUserId(&user)?;
        let action: IExecAction = definition.Actions()?.Create(TASK_ACTION_EXEC)?.cast()?;
        action.SetPath(&BSTR::from(exe.to_string_lossy().as_ref()))?;
        action.SetArguments(&BSTR::from("--autostart"))?;
        if let Some(folder) = exe.parent() {
            action.SetWorkingDirectory(&BSTR::from(folder.to_string_lossy().as_ref()))?;
        }
        root.RegisterTaskDefinition(
            &BSTR::from(name),
            &definition,
            TASK_CREATE_OR_UPDATE.0,
            &empty,
            &empty,
            TASK_LOGON_INTERACTIVE_TOKEN,
            &empty,
        )?;
    }
    Ok(LogonTask::Made)
}

/// A thread of its own: this one may already belong to another COM apartment.
#[cfg(windows)]
fn on_com_thread<T: Send + 'static>(work: impl FnOnce() -> anyhow::Result<T> + Send + 'static) -> anyhow::Result<T> {
    use windows::Win32::System::Com::{COINIT_APARTMENTTHREADED, CoInitializeEx, CoUninitialize};
    std::thread::spawn(move || {
        unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }.ok()?;
        let result = work();
        unsafe { CoUninitialize() };
        result
    })
    .join()
    .map_err(|_| anyhow::anyhow!("Windows did not answer"))?
}

/// Opens a file or a link with whatever the person uses for it.
#[cfg(windows)]
pub fn shell_open(target: &std::ffi::OsStr) -> std::io::Result<()> {
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    use windows::core::{HSTRING, PCWSTR, w};
    let target = HSTRING::from(target);
    on_com_thread(move || {
        let answer = unsafe { ShellExecuteW(None, w!("open"), &target, PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL) };
        anyhow::ensure!(answer.0 as usize > 32, "Windows could not open it (code {}).", answer.0 as usize);
        Ok(())
    })
    .map_err(std::io::Error::other)
}

/// Windows finds Spectra by its Start menu entry. The link can disappear after
/// migration, or still point at an older executable after an update.
#[cfg(windows)]
pub fn ensure_start_menu_entry(journal: &Journal) {
    // A release build run from where it was compiled is not the installed app.
    if spectra_bridge_core::development_build() && !edition::DEVELOPMENT {
        return;
    }
    let result = (|| -> anyhow::Result<()> {
        let exe = std::env::current_exe()?;
        let programs = start_menu_programs()?;
        let name = format!("{}.lnk", edition::NAME);
        let grouped = programs.join(edition::NAME).join(&name);
        let entry = if grouped.exists() { grouped } else { programs.join(&name) };
        write_shortcut(&exe, &entry)
    })();
    if let Err(error) = result {
        let _ = journal.set_config("start_menu_entry_problem", &error.to_string());
    } else if journal.config("start_menu_entry_problem").ok().flatten().is_some() {
        let _ = journal.delete_config("start_menu_entry_problem");
    }
}

#[cfg(windows)]
fn start_menu_programs() -> anyhow::Result<std::path::PathBuf> {
    use std::os::windows::ffi::OsStringExt;
    use windows::Win32::System::Com::CoTaskMemFree;
    use windows::Win32::UI::Shell::{FOLDERID_Programs, KF_FLAG_CREATE, SHGetKnownFolderPath};
    unsafe {
        let path = SHGetKnownFolderPath(&FOLDERID_Programs, KF_FLAG_CREATE, None)?;
        let programs = std::ffi::OsString::from_wide(path.as_wide());
        CoTaskMemFree(Some(path.0.cast()));
        Ok(programs.into())
    }
}

#[cfg(windows)]
fn write_shortcut(exe: &std::path::Path, entry: &std::path::Path) -> anyhow::Result<()> {
    use std::os::windows::ffi::OsStringExt;
    use windows::Win32::Storage::EnhancedStorage::PKEY_AppUserModel_ID;
    use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
    use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance, IPersistFile, STGM_READ};
    use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
    use windows::Win32::UI::Shell::{IShellLinkW, SLGP_RAWPATH, ShellLink};
    use windows::core::{HSTRING, Interface};
    let exe = exe.to_path_buf();
    let entry = entry.to_path_buf();
    on_com_thread(move || unsafe {
        let entry = HSTRING::from(entry.as_os_str());
        let existing: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        let file: IPersistFile = existing.cast()?;
        let mut target = [0; 1024];
        let mut arguments = [0; 2];
        if file.Load(&entry, STGM_READ).is_ok()
            && existing.GetPath(&mut target, std::ptr::null_mut(), SLGP_RAWPATH.0 as u32).is_ok()
            && existing.GetArguments(&mut arguments).is_ok()
            && arguments[0] == 0
        {
            let end = target.iter().position(|unit| *unit == 0).unwrap_or(target.len());
            let target = std::ffi::OsString::from_wide(&target[..end]);
            if let (Ok(target), Ok(current)) = (std::fs::canonicalize(target), exe.canonicalize())
                && target == current
            {
                return Ok(());
            }
        }
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        link.SetPath(&HSTRING::from(exe.as_os_str()))?;
        if let Some(folder) = exe.parent() {
            link.SetWorkingDirectory(&HSTRING::from(folder.as_os_str()))?;
        }
        link.SetDescription(&HSTRING::from(edition::NAME))?;
        let store: IPropertyStore = link.cast()?;
        store.SetValue(&PKEY_AppUserModel_ID, &PROPVARIANT::from(edition::IDENTIFIER))?;
        store.Commit()?;
        let file: IPersistFile = link.cast()?;
        file.Save(&entry, true)?;
        Ok(())
    })
}

#[cfg(not(windows))]
pub fn ensure_start_menu_entry(_journal: &Journal) {}

#[cfg(windows)]
fn retire_old_logon_task(problems: &mut Vec<String>) {
    use std::os::windows::process::CommandExt;
    let status = std::process::Command::new("schtasks.exe")
        .args(["/Delete", "/TN", "Spectra Bridge", "/F"])
        .creation_flags(crate::WINDOWS_CREATE_NO_WINDOW)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
    // A missing task exits non-zero; that is the goal state, not a problem.
    if let Err(error) = status {
        problems.push(format!("logon task: {error}"));
    }
}

#[cfg(not(windows))]
pub fn retire_bridge_install(journal: &Journal) {
    #[cfg(target_os = "macos")]
    {
        const DONE: &str = "retired_bridge_install";
        if journal.config(DONE).ok().flatten().is_some() {
            return;
        }
        // The autostart plugin names its LaunchAgent after the product; the old one would start the app twice.
        if let Some(home) = std::env::var_os("HOME").map(std::path::PathBuf::from) {
            let _ = std::fs::remove_file(home.join("Library/LaunchAgents/Spectra Bridge.plist"));
        }
        let _ = journal.set_config(DONE, "1");
    }
    #[cfg(not(target_os = "macos"))]
    let _ = journal;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn site() -> DesktopSite {
        DesktopSite { origin: "https://spectra.ink".into(), origins: vec!["https://spectra.ink".into()] }
    }

    fn url(value: &str) -> Url {
        Url::parse(value).unwrap()
    }

    #[test]
    fn a_window_stays_on_spectra_and_its_sign_in() {
        let origins = site().origins;
        assert!(navigation_allowed(&url("https://spectra.ink/devices"), &origins));
        assert!(navigation_allowed(&url("https://accounts.spectra.ink/sign-in"), &origins));
        assert!(navigation_allowed(&url("https://clerk.spectra.ink/v1/client"), &origins));
        assert!(navigation_allowed(&url("http://tauri.localhost/index.html"), &origins));
        assert!(navigation_allowed(&url("about:blank"), &origins));
        assert!(!navigation_allowed(&url("http://spectra.ink/"), &origins));
        assert!(!navigation_allowed(&url("https://evilspectra.ink/"), &origins));
        assert!(!navigation_allowed(&url("https://accounts.google.com/o/oauth2"), &origins));
        assert!(!navigation_allowed(&url("https://example.com/"), &origins));
    }

    #[test]
    fn signing_the_app_in_and_downloading_it_open_in_the_browser() {
        let origins = site().origins;
        assert!(!navigation_allowed(&url("https://spectra.ink/desktop/sign-in#s=abc"), &origins));
        assert!(!navigation_allowed(&url("https://spectra.ink/desktop/download/windows"), &origins));
        assert!(navigation_allowed(&url("https://spectra.ink/sign-in"), &origins));
        assert!(navigation_allowed(&url("https://spectra.ink/desktop"), &origins));
    }

    #[test]
    fn a_local_spectra_may_use_clerk_development_hosts() {
        let origins = vec!["http://localhost:3000".to_string()];
        assert!(navigation_allowed(&url("http://localhost:3000/workspace"), &origins));
        assert!(navigation_allowed(&url("https://smart-cat-1.clerk.accounts.dev/sign-in"), &origins));
        assert!(!navigation_allowed(&url("http://localhost:4000/"), &origins));
        assert!(!navigation_allowed(&url("https://sub.localhost/"), &origins));
    }

    #[test]
    fn spectra_urls_are_exact_origins() {
        let origins = site().origins;
        assert!(is_spectra_url(&url("https://spectra.ink/w/1?x=2"), &origins));
        assert!(!is_spectra_url(&url("https://accounts.spectra.ink/"), &origins));
    }

    #[test]
    fn the_marker_names_the_version_and_only_trusts_spectra() {
        let script = marker_script("0.2.0", &site());
        assert!(script.contains("\"version\":\"0.2.0\""));
        assert!(script.contains("[\"https://spectra.ink\"]"));
        assert!(script.contains("spectraDesktop"));
        assert!(script.contains("o.indexOf(here)<0)return"));
    }

    #[cfg(windows)]
    #[test]
    fn the_logon_task_is_made_once_and_then_left_alone() {
        use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance};
        use windows::Win32::System::TaskScheduler::{ITaskService, TaskScheduler};
        use windows::Win32::System::Variant::VARIANT;
        use windows::core::BSTR;
        let name = format!("Spectra test {}", std::process::id());
        // Never run: the task points at a program that isn't there and is removed below.
        let exe = std::env::temp_dir().join("spectra-test-not-there.exe");
        let made = on_com_thread({
            let (name, exe) = (name.clone(), exe.clone());
            move || Ok((logon_task(&name, &exe)?, logon_task(&name, &exe)?, logon_task(&name, &exe.with_file_name("moved.exe"))?))
        });
        let _ = on_com_thread(move || unsafe {
            let service: ITaskService = CoCreateInstance(&TaskScheduler, None, CLSCTX_INPROC_SERVER)?;
            let empty = VARIANT::default();
            service.Connect(&empty, &empty, &empty, &empty)?;
            Ok(service.GetFolder(&BSTR::from("\\"))?.DeleteTask(&BSTR::from(name), 0)?)
        });
        match made {
            Ok(made) => assert_eq!(made, (LogonTask::Made, LogonTask::Kept, LogonTask::Made)),
            // A CI account may not register tasks at all; the login entry is used there.
            Err(error) => eprintln!("no logon task here: {error:#}"),
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_start_menu_entry_is_a_real_shortcut() {
        let folder = std::env::temp_dir().join(format!("spectra-entry-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let entry = folder.join("Spectra.lnk");
        write_shortcut(&std::env::current_exe().unwrap(), &entry).unwrap();
        // Every shell link starts with its header size, 0x4C.
        assert_eq!(std::fs::read(&entry).unwrap()[..4], [0x4c, 0, 0, 0]);
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn browser_args_keep_wry_defaults() {
        for feature in ["msWebOOUI", "msPdfOOUI", "msSmartScreenProtection", "LocalNetworkAccessChecks"] {
            assert!(BROWSER_ARGS.contains(feature));
        }
    }
}
