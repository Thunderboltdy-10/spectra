//! How a Spectra page in this app's window reaches the Bridge on macOS.
//!
//! The Bridge answers on http://127.0.0.1. Windows and Chrome let an https page
//! call it; WebKit treats it as mixed content and blocks every request, so in
//! the Mac app Spectra could not see the computer it was running on and showed
//! it as another one. There the page's own requests to the Bridge's address are
//! handed to this process, which makes exactly the same request over the same
//! loopback connection: the page code, the origin check, the sessions and the
//! pairing are the ones every browser uses.
//!
//! The commands exist only for Spectra's own origins (`allow`), reach only the
//! Bridge's port, and take the origin from the window's address, never from what
//! the page says.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64;
use futures_util::{SinkExt as _, StreamExt as _};
use serde::{Deserialize, Serialize};
use spectra_bridge_core::{BRIDGE_PORT, edition};
use tauri::ipc::Channel;
use tauri::{Manager, WebviewWindow, WebviewWindowBuilder};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::{self, Message, client::IntoClientRequest as _};

use crate::desktop::{DesktopSite, is_spectra_url};

const SCRIPT: &str = include_str!("page_bridge.js");
/// Choosing a folder waits for the person; nothing the page asks for takes longer.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10 * 60);

/// Only where WebKit needs it. The development app can turn it on elsewhere to try it.
fn needed() -> bool {
    cfg!(target_os = "macos") || (edition::DEVELOPMENT && std::env::var_os("SPECTRA_PAGE_BRIDGE").is_some())
}

fn script(site: &DesktopSite) -> String {
    SCRIPT
        .replace("__ORIGINS__", &serde_json::to_string(&site.origins).unwrap_or_else(|_| "[]".into()))
        .replace("__PORT__", &BRIDGE_PORT.to_string())
}

pub fn for_window<'a>(
    builder: WebviewWindowBuilder<'a, tauri::Wry, tauri::AppHandle>,
    site: &DesktopSite,
) -> WebviewWindowBuilder<'a, tauri::Wry, tauri::AppHandle> {
    if !needed() {
        return builder;
    }
    builder.initialization_script(script(site)).on_page_load(|window, payload| {
        if payload.event() == tauri::webview::PageLoadEvent::Started {
            close_sockets(window.label());
            // The window only ever shows Spectra: anything else it was sent to opens in the browser.
            let origins = crate::desktop_site(window.app_handle()).map(|site| site.origins).unwrap_or_default();
            if !origins.is_empty() && !crate::desktop::navigation_allowed(payload.url(), &origins) {
                crate::desktop::open_outside(payload.url());
                let _ = window.eval("history.back()");
            }
        }
    })
}

/// Opens the commands to Spectra's pages in Spectra's windows, and to nothing else.
pub fn allow(app: &tauri::AppHandle, origins: &[String]) {
    if !needed() {
        return;
    }
    let mut capability = tauri::ipc::CapabilityBuilder::new("page-bridge")
        .local(false)
        .window(crate::desktop::MAIN_LABEL)
        .window("spectra-*");
    for command in ["bridge-request", "bridge-socket-open", "bridge-socket-send", "bridge-socket-close"] {
        capability = capability.permission(format!("allow-{command}"));
    }
    // WebKit prints nothing for a page's own window.print(); Tauri carries it here.
    if cfg!(target_os = "macos") {
        capability = capability.permission("core:webview:allow-print");
    }
    for origin in origins {
        capability = capability.remote(format!("{}/*", origin.trim_end_matches('/')));
    }
    if let Err(error) = app.add_capability(capability) {
        eprintln!("[page bridge] {error}");
    }
}

fn page_origin(window: &WebviewWindow) -> Result<String, String> {
    let url = window.url().map_err(|error| error.to_string())?;
    let origins = crate::desktop_site(window.app_handle()).map(|site| site.origins).unwrap_or_default();
    if !is_spectra_url(&url, &origins) {
        return Err("This page is not Spectra.".into());
    }
    Ok(url.origin().ascii_serialization())
}

/// A path on the Bridge, as the page wrote it; never another host.
fn bridge_path(path: &str) -> Result<&str, String> {
    if path.starts_with("/v1/") && !path.chars().any(|character| character.is_control() || character == '\\') {
        Ok(path)
    } else {
        Err("That is not one of Bridge's addresses.".into())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Answer {
    status: u16,
    headers: Vec<(String, String)>,
    /// The body, as base64: what Bridge sent, byte for byte.
    body: String,
}

fn client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(3))
            .build()
            .unwrap_or_default()
    })
}

#[tauri::command]
pub async fn bridge_request(
    window: WebviewWindow,
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    body: Option<String>,
) -> Result<Answer, String> {
    let origin = page_origin(&window)?;
    let url = format!("http://127.0.0.1:{BRIDGE_PORT}{}", bridge_path(&path)?);
    let method = reqwest::Method::from_bytes(method.as_bytes()).map_err(|error| error.to_string())?;
    let mut request = client().request(method, url).timeout(REQUEST_TIMEOUT);
    for (name, value) in headers {
        if matches!(name.to_ascii_lowercase().as_str(), "authorization" | "content-type" | "accept") {
            request = request.header(name, value);
        }
    }
    request = request.header("origin", origin);
    if let Some(body) = body {
        request = request.body(BASE64.decode(body).map_err(|error| error.to_string())?);
    }
    let response = request.send().await.map_err(|error| error.to_string())?;
    let status = response.status().as_u16();
    let headers = response
        .headers()
        .iter()
        .filter_map(|(name, value)| Some((name.as_str().to_owned(), value.to_str().ok()?.to_owned())))
        .collect();
    let body = response.bytes().await.map_err(|error| error.to_string())?;
    Ok(Answer { status, headers, body: BASE64.encode(body) })
}

/// One message from the page.
#[derive(Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase", tag = "kind", content = "data")]
pub enum Frame {
    Text(String),
    Binary(String),
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum SocketEvent {
    Open { protocol: String },
    Text { data: String },
    Binary { data: String },
    Closed { code: u16, reason: String },
}

enum Outgoing {
    Frame(Message),
    Close(u16, String),
}

type Sockets = HashMap<(String, String), mpsc::UnboundedSender<Outgoing>>;

fn sockets() -> std::sync::MutexGuard<'static, Sockets> {
    static SOCKETS: OnceLock<Mutex<Sockets>> = OnceLock::new();
    SOCKETS.get_or_init(Default::default).lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// A window that went to another page, or closed, keeps none of its connections.
pub fn close_sockets(label: &str) {
    sockets().retain(|(window, _), _| window != label);
}

#[tauri::command]
pub async fn bridge_socket_open(
    window: WebviewWindow,
    id: String,
    path: String,
    protocols: Vec<String>,
    events: Channel<SocketEvent>,
) -> Result<(), String> {
    let origin = page_origin(&window)?;
    let url = format!("ws://127.0.0.1:{BRIDGE_PORT}{}", bridge_path(&path)?);
    let mut request = url.into_client_request().map_err(|error| error.to_string())?;
    let header = |value: &str| value.parse().map_err(|_| "That connection can't be made.".to_string());
    request.headers_mut().insert("origin", header(&origin)?);
    if !protocols.is_empty() {
        request.headers_mut().insert("sec-websocket-protocol", header(&protocols.join(", "))?);
    }
    let key = (window.label().to_owned(), id);
    let (outgoing, mut queue) = mpsc::unbounded_channel::<Outgoing>();
    sockets().insert(key.clone(), outgoing);
    let connected = tokio_tungstenite::connect_async(request).await;
    let (socket, response) = match connected {
        Ok(connected) => connected,
        Err(error) => {
            sockets().remove(&key);
            return Err(error.to_string());
        }
    };
    let protocol = response
        .headers()
        .get("sec-websocket-protocol")
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_owned();
    let _ = events.send(SocketEvent::Open { protocol });
    tauri::async_runtime::spawn(async move {
        let (mut write, mut read) = socket.split();
        // 1006: gone without a goodbye, as a browser reports it.
        let mut closed = (1006, String::new());
        loop {
            tokio::select! {
                sent = queue.recv() => match sent {
                    Some(Outgoing::Frame(message)) => {
                        if write.send(message).await.is_err() {
                            break;
                        }
                    }
                    Some(Outgoing::Close(code, reason)) => {
                        closed = (code, reason.clone());
                        let frame = tungstenite::protocol::CloseFrame { code: code.into(), reason: reason.into() };
                        let _ = write.send(Message::Close(Some(frame))).await;
                        break;
                    }
                    // The page is gone.
                    None => {
                        let _ = write.send(Message::Close(None)).await;
                        break;
                    }
                },
                heard = read.next() => match heard {
                    Some(Ok(Message::Text(text))) => {
                        if events.send(SocketEvent::Text { data: text.to_string() }).is_err() {
                            break;
                        }
                    }
                    Some(Ok(Message::Binary(bytes))) => {
                        if events.send(SocketEvent::Binary { data: BASE64.encode(&bytes) }).is_err() {
                            break;
                        }
                    }
                    Some(Ok(Message::Close(frame))) => {
                        closed = frame.map_or((1005, String::new()), |frame| (frame.code.into(), frame.reason.to_string()));
                        break;
                    }
                    Some(Ok(_)) => {}
                    Some(Err(_)) | None => break,
                },
            }
        }
        sockets().remove(&key);
        let _ = events.send(SocketEvent::Closed { code: closed.0, reason: closed.1 });
    });
    Ok(())
}

#[tauri::command]
pub fn bridge_socket_send(window: WebviewWindow, id: String, frames: Vec<Frame>) -> Result<(), String> {
    let sockets = sockets();
    let Some(socket) = sockets.get(&(window.label().to_owned(), id)) else { return Err("closed".into()) };
    for frame in frames {
        let message = match frame {
            Frame::Text(text) => Message::text(text),
            Frame::Binary(text) => Message::binary(BASE64.decode(text).map_err(|error| error.to_string())?),
        };
        let _ = socket.send(Outgoing::Frame(message));
    }
    Ok(())
}

#[tauri::command]
pub fn bridge_socket_close(window: WebviewWindow, id: String, code: u16, reason: String) {
    if let Some(socket) = sockets().get(&(window.label().to_owned(), id)) {
        let _ = socket.send(Outgoing::Close(code, reason));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_bridge_addresses_are_reached() {
        assert!(bridge_path("/v1/health").is_ok());
        assert!(bridge_path("/v1/rooms?name=a").is_ok());
        for path in ["//evil.test/v1/", "@evil.test/v1/health", "/v2/health", "/v1/a\r\nHost: b", "v1/health", "/v1/\\evil"] {
            assert!(bridge_path(path).is_err(), "{path}");
        }
    }

    #[test]
    fn the_page_is_told_the_origins_and_the_port() {
        let site = DesktopSite { origin: "https://spectra.ink".into(), origins: vec!["https://spectra.ink".into()] };
        let text = script(&site);
        assert!(text.contains(r#"["https://spectra.ink"]"#) && text.contains(&BRIDGE_PORT.to_string()));
        assert!(!text.contains("__ORIGINS__") && !text.contains("__PORT__"));
    }

    #[test]
    fn frames_read_as_the_page_writes_them() {
        let frames: Vec<Frame> = serde_json::from_str(r#"[{"kind":"text","data":"a"},{"kind":"binary","data":"AQI="}]"#).unwrap();
        assert_eq!(frames, vec![Frame::Text("a".into()), Frame::Binary("AQI=".into())]);
        let open = serde_json::to_value(SocketEvent::Open { protocol: "x".into() }).unwrap();
        assert_eq!(open, serde_json::json!({ "kind": "open", "protocol": "x" }));
    }
}
