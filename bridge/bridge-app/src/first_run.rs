//! The desktop app's first open: before anyone signs in, the local start page
//! (desktop/index.html) asks whether the person has a ChatGPT or Claude plan
//! and opens the terminal log-in for each one picked. Asked once: an install
//! that was already paired before this version never sees it.
//!
//! The commands exist only for the app's own local page (`allow`), never for a
//! remote one, and only ever reach Codex's and Claude Code's own log-ins.

use serde::Serialize;
use tauri::{Manager, WebviewWindow};

const ASKED_KEY: &str = "desktop_first_run_asked";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FirstRun {
    /// Already asked, or an install that was in use before this was asked.
    asked: bool,
    codex: bool,
    claude: bool,
}

fn local_page(window: &WebviewWindow) -> Result<(), String> {
    let url = window.url().map_err(|error| error.to_string())?;
    if url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost") {
        Ok(())
    } else {
        Err("Only Spectra's start page can ask this.".into())
    }
}

fn journal(window: &WebviewWindow) -> Option<std::sync::Arc<spectra_bridge_core::journal::Journal>> {
    window.app_handle().try_state::<crate::BridgeRuntime>().map(|runtime| runtime.journal.clone())
}

#[tauri::command]
pub async fn desktop_first_run(window: WebviewWindow) -> Result<FirstRun, String> {
    local_page(&window)?;
    let asked = journal(&window).is_none_or(|journal| {
        journal.config(ASKED_KEY).ok().flatten().is_some() || journal.config("device_id").ok().flatten().is_some()
    });
    let (codex, claude) = tauri::async_runtime::spawn_blocking(|| {
        (spectra_bridge_core::agent_relay::cli_installed("codex"), spectra_bridge_core::agent_relay::cli_installed("claude"))
    })
    .await
    .map_err(|error| error.to_string())?;
    Ok(FirstRun { asked, codex, claude })
}

#[tauri::command]
pub async fn desktop_first_run_setup(window: WebviewWindow, tool: String) -> Result<String, String> {
    local_page(&window)?;
    let opened = tauri::async_runtime::spawn_blocking(move || spectra_bridge_core::agent_relay::open_first_setup(&tool))
        .await
        .map_err(|error| error.to_string())?;
    Ok(opened.to_string())
}

#[tauri::command]
pub fn desktop_first_run_done(window: WebviewWindow) -> Result<(), String> {
    local_page(&window)?;
    if let Some(journal) = journal(&window) {
        journal.set_config(ASKED_KEY, "1").map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// Opens the commands to the app's own local start page, in Spectra's windows.
pub fn allow(app: &tauri::AppHandle) {
    let capability = tauri::ipc::CapabilityBuilder::new("first-run")
        .local(true)
        .window(crate::desktop::MAIN_LABEL)
        .window("spectra-*")
        .permission("allow-desktop-first-run")
        .permission("allow-desktop-first-run-setup")
        .permission("allow-desktop-first-run-done");
    if let Err(error) = app.add_capability(capability) {
        eprintln!("[first run] {error}");
    }
}
