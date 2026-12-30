//! A project's running app on a page of the same person elsewhere. The hub
//! gives it an address of its own and sends what a browser asks there down one
//! line; this answers from the app on this computer. It reaches the port of
//! that one project's app while it runs, and nothing else here. The app takes
//! whatever is sent to it, so it opens only for a device that was let in
//! (`afar.rs`, `see-app`), and only until that device is taken out.
//!
//! One frame: the number of the request, what it is (one byte), and the rest.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use futures_util::{SinkExt as _, StreamExt as _};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::{Semaphore, mpsc, watch};
use tokio_tungstenite::tungstenite::client::IntoClientRequest as _;
use tokio_tungstenite::tungstenite::{self, Message};

use super::afar::{self, Line};
use super::app::Shown;
use crate::server::ServerState;

/// A request's or an answer's first lines, then its bytes, then its end.
const HEAD: u8 = 1;
const BYTES: u8 = 2;
const END: u8 = 3;
/// It is given up: the browser left, or the app did.
const STOP: u8 = 4;
/// A message on a socket the app keeps with its page.
const WORDS: u8 = 5;
const DATA: u8 = 6;
/// So many bytes more were taken.
const TAKEN: u8 = 7;

/// Sent and not yet taken by the browser, for each request.
const AHEAD: usize = 1024 * 1024;
const PIECE: usize = 64 * 1024;
const MOST_SENT: usize = 32 * 1024 * 1024;
/// At once, for one app.
const OPEN: usize = 256;

#[derive(Deserialize)]
struct Head {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    #[serde(default)]
    socket: bool,
}

fn frame(id: u32, kind: u8, rest: &[u8]) -> Message {
    let mut bytes = Vec::with_capacity(rest.len() + 5);
    bytes.extend(id.to_be_bytes());
    bytes.push(kind);
    bytes.extend(rest);
    Message::Binary(bytes.into())
}

fn read(bytes: &[u8]) -> Option<(u32, u8, &[u8])> {
    Some((u32::from_be_bytes(bytes.get(..4)?.try_into().ok()?), *bytes.get(4)?, &bytes[5..]))
}

/// What the app may know of a request: nothing of the way it came, and itself as it is on this computer.
fn asked_headers(head: &Head, port: u16) -> Vec<(String, String)> {
    let own = format!("http://localhost:{port}");
    head.headers
        .iter()
        .filter_map(|(name, value)| {
            let name = name.to_ascii_lowercase();
            let way = matches!(name.as_str(), "host" | "connection" | "keep-alive" | "upgrade" | "te" | "trailer" | "transfer-encoding" | "content-length" | "expect" | "forwarded" | "via" | "x-real-ip" | "x-request-start" | "cdn-loop")
                || ["proxy-", "x-forwarded-", "sec-websocket-", "cf-", "x-railway-"].iter().any(|start| name.starts_with(start));
            (!way).then(|| match name.as_str() {
                "origin" => (name, own.clone()),
                "referer" => {
                    let path = value.split_once("://").and_then(|(_, rest)| rest.find('/').map(|at| rest[at..].to_string())).unwrap_or_else(|| "/".into());
                    (name, format!("{own}{path}"))
                }
                _ => (name, value.clone()),
            })
        })
        .collect()
}

/// The app speaks of itself by its address here. On the other device that leads nowhere.
fn told_headers(headers: impl Iterator<Item = (String, Vec<u8>)>, port: u16) -> Vec<(String, String)> {
    headers
        .filter_map(|(name, value)| {
            let value = String::from_utf8_lossy(&value).into_owned();
            match name.as_str() {
                "connection" | "keep-alive" | "transfer-encoding" | "upgrade" | "trailer" | "strict-transport-security" | "alt-svc" => None,
                "location" => {
                    let here = [format!("http://localhost:{port}"), format!("http://127.0.0.1:{port}")].iter().find_map(|own| value.strip_prefix(own.as_str()).filter(|rest| rest.is_empty() || rest.starts_with(['/', '?', '#'])).map(str::to_owned));
                    Some((name, here.map_or(value, |rest| if rest.starts_with('/') { rest } else { format!("/{rest}") })))
                }
                // Shown inside Spectra's page, only a cookie that says it may be there is kept.
                "set-cookie" => {
                    let mut parts: Vec<&str> = value.split(';').map(str::trim).filter(|part| {
                        let name = part.split('=').next().unwrap_or_default().trim().to_ascii_lowercase();
                        !matches!(name.as_str(), "domain" | "samesite" | "secure" | "partitioned")
                    }).collect();
                    parts.extend(["Secure", "SameSite=None", "Partitioned"]);
                    Some((name, parts.join("; ")))
                }
                _ => Some((name, value)),
            }
        })
        .collect()
}

fn running(project_id: &str) -> Option<Shown> {
    super::work::apps().live().remove(project_id).filter(|app| app.port.is_some() && app.address.is_some())
}

/// A path on this app's own address and no other: it always begins at its root.
fn address(port: u16, scheme: &str, path: &str) -> Option<reqwest::Url> {
    let url: reqwest::Url = path.starts_with('/').then(|| format!("{scheme}://localhost:{port}{path}"))?.parse().ok()?;
    (url.host_str() == Some("localhost") && url.port() == Some(port) && url.username().is_empty()).then_some(url)
}

enum FromPage {
    Bytes(Vec<u8>),
    Words(String),
    Data(Vec<u8>),
    End,
}

struct Going {
    said: mpsc::UnboundedSender<FromPage>,
    room: Arc<Semaphore>,
    task: tokio::task::JoinHandle<()>,
}

impl Drop for Going {
    fn drop(&mut self) {
        self.task.abort();
    }
}

struct Request {
    id: u32,
    head: Head,
    port: u16,
    said: mpsc::UnboundedReceiver<FromPage>,
    room: Arc<Semaphore>,
    out: mpsc::Sender<Message>,
}

impl Request {
    async fn send(&self, kind: u8, rest: &[u8]) -> Option<()> {
        self.out.send(frame(self.id, kind, rest)).await.ok()
    }
    /// No faster than the browser takes it.
    async fn send_bytes(&self, kind: u8, bytes: &[u8]) -> Option<()> {
        self.room.acquire_many(bytes.len().min(AHEAD) as u32).await.ok()?.forget();
        self.send(kind, bytes).await
    }

    async fn answer(mut self, client: reqwest::Client) {
        let done = if self.head.socket { self.keep_socket().await } else { self.fetch(client).await };
        let _ = self.send(if done.is_some() { END } else { STOP }, &[]).await;
    }

    async fn fetch(&mut self, client: reqwest::Client) -> Option<()> {
        let mut body = Vec::new();
        loop {
            match self.said.recv().await? {
                FromPage::Bytes(more) if body.len() + more.len() <= MOST_SENT => body.extend(more),
                FromPage::End => break,
                _ => return None,
            }
        }
        let mut request = client.request(self.head.method.parse().ok()?, address(self.port, "http", &self.head.path)?);
        for (name, value) in asked_headers(&self.head, self.port) {
            request = request.header(name, value);
        }
        if !body.is_empty() {
            request = request.body(body);
        }
        let mut response = request.send().await.ok()?;
        let headers = told_headers(response.headers().iter().map(|(name, value)| (name.as_str().to_owned(), value.as_bytes().to_vec())), self.port);
        self.send(HEAD, json!({ "status": response.status().as_u16(), "headers": headers }).to_string().as_bytes()).await?;
        while let Some(bytes) = response.chunk().await.ok()? {
            for piece in bytes.chunks(PIECE) {
                self.send_bytes(BYTES, piece).await?;
            }
        }
        Some(())
    }

    async fn keep_socket(&mut self) -> Option<()> {
        let mut request = address(self.port, "ws", &self.head.path)?.as_str().into_client_request().ok()?;
        for (name, value) in asked_headers(&self.head, self.port) {
            if let (Ok(name), Ok(value)) = (tungstenite::http::HeaderName::try_from(name), tungstenite::http::HeaderValue::try_from(value)) {
                request.headers_mut().insert(name, value);
            }
        }
        if let Some((_, protocols)) = self.head.headers.iter().find(|(name, _)| name.eq_ignore_ascii_case("sec-websocket-protocol")) {
            request.headers_mut().insert("sec-websocket-protocol", protocols.parse().ok()?);
        }
        let (socket, response) = tokio::time::timeout(Duration::from_secs(10), tokio_tungstenite::connect_async(request)).await.ok()?.ok()?;
        let protocol = response.headers().get("sec-websocket-protocol").and_then(|value| value.to_str().ok());
        self.send(HEAD, json!({ "status": 101, "protocol": protocol }).to_string().as_bytes()).await?;
        let (mut to_app, mut from_app) = socket.split();
        loop {
            tokio::select! {
                said = self.said.recv() => match said? {
                    FromPage::Words(words) => to_app.send(Message::Text(words.into())).await.ok()?,
                    FromPage::Data(bytes) => to_app.send(Message::Binary(bytes.into())).await.ok()?,
                    _ => return Some(()),
                },
                said = from_app.next() => match said {
                    Some(Ok(Message::Text(words))) => self.send_bytes(WORDS, words.as_bytes()).await?,
                    Some(Ok(Message::Binary(bytes))) => self.send_bytes(DATA, &bytes).await?,
                    Some(Ok(Message::Close(_)) | Err(_)) | None => return Some(()),
                    Some(Ok(_)) => {}
                },
            }
        }
    }
}

pub(crate) async fn line(state: Arc<ServerState>, line: Line, project_id: String, pass: Option<String>, mut stopped: watch::Receiver<u64>) {
    let mut revoked = state.relay_changes();
    let (mut out, mut said) = line.split();
    let seer = afar::seer(&state, &project_id, pass.as_deref());
    let first = match &seer {
        Err(said) => json!({ "is": "no", "said": said }),
        Ok(_) => match running(&project_id) {
            Some(app) => {
                let path = app.address.as_deref().and_then(|address| address.parse::<reqwest::Url>().ok()).map_or_else(|| "/".into(), |url| url.query().map_or_else(|| url.path().to_string(), |query| format!("{}?{query}", url.path())));
                json!({ "is": "app", "path": path })
            }
            None => json!({ "is": "no", "said": "The app isn’t running." }),
        },
    };
    if out.send(Message::Text(first.to_string().into())).await.is_err() || first["is"] != "app" {
        let _ = out.close().await;
        return;
    }
    let Ok(seer) = seer else { return };
    let mut look = tokio::time::interval(Duration::from_secs(5));
    let Ok(client) = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).no_proxy().connect_timeout(Duration::from_secs(5)).build() else { return };
    let (to_page, mut from_apps) = mpsc::channel::<Message>(32);
    let mut going: HashMap<u32, Going> = HashMap::new();
    loop {
        tokio::select! {
            _ = revoked.changed() => return,
            _ = stopped.changed() => return,
            _ = look.tick() => if !seer.still() { return },
            Some(message) = from_apps.recv() => if out.send(message).await.is_err() { return },
            message = said.next() => match message {
                Some(Ok(Message::Binary(bytes))) => {
                    let Some((id, kind, rest)) = read(&bytes) else { return };
                    if kind == HEAD {
                        going.retain(|_, one| !one.task.is_finished());
                        // The port is looked up each time: an app that stopped, or began anew, is never reached by the old one.
                        let (Ok(head), Some(port), true) = (serde_json::from_slice::<Head>(rest), running(&project_id).and_then(|app| app.port), going.len() < OPEN) else {
                            if out.send(frame(id, STOP, &[])).await.is_err() { return }
                            continue;
                        };
                        let (tell, heard) = mpsc::unbounded_channel();
                        let room = Arc::new(Semaphore::new(AHEAD));
                        let request = Request { id, head, port, said: heard, room: room.clone(), out: to_page.clone() };
                        going.insert(id, Going { said: tell, room, task: tokio::spawn(request.answer(client.clone())) });
                    } else if let Some(one) = going.get(&id) {
                        match kind {
                            BYTES => { let _ = one.said.send(FromPage::Bytes(rest.to_vec())); }
                            WORDS => { let _ = one.said.send(FromPage::Words(String::from_utf8_lossy(rest).into_owned())); }
                            DATA => { let _ = one.said.send(FromPage::Data(rest.to_vec())); }
                            END => { let _ = one.said.send(FromPage::End); }
                            STOP => { going.remove(&id); }
                            TAKEN => if let Ok(more) = rest.try_into().map(u32::from_be_bytes) {
                                one.room.add_permits((more as usize).min(AHEAD.saturating_sub(one.room.available_permits())));
                            },
                            _ => {}
                        }
                    }
                }
                Some(Ok(Message::Close(_)) | Err(_)) | None => return,
                Some(Ok(_)) => {}
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_path_never_leads_to_another_port_or_computer() {
        for path in ["//evil.example/x", "/x", "/@evil.example/", "/..//x", "/?u=http://a"] {
            let url = address(5173, "http", path).unwrap();
            assert_eq!((url.host_str(), url.port()), (Some("localhost"), Some(5173)), "{path}");
        }
        for path in ["", "x", "@evil.example/", ":47615/v1", "http://evil.example/"] {
            assert!(address(5173, "http", path).is_none(), "{path}");
        }
    }

    #[test]
    fn the_app_sees_itself_at_home_and_nothing_of_the_way() {
        let head = Head {
            method: "GET".into(),
            path: "/".into(),
            headers: [("Host", "abc.apps.example"), ("Origin", "https://abc.apps.example"), ("Referer", "https://abc.apps.example/a?b"), ("X-Forwarded-For", "1.2.3.4"), ("CF-Ray", "x"), ("Accept", "*/*")].map(|(a, b)| (a.into(), b.into())).into(),
            socket: false,
        };
        let told = asked_headers(&head, 5173);
        let want = [("origin", "http://localhost:5173"), ("referer", "http://localhost:5173/a?b"), ("accept", "*/*")].map(|(a, b)| (a.to_string(), b.to_string()));
        assert_eq!(told, want);
    }

    #[test]
    fn what_the_app_says_of_itself_works_elsewhere() {
        let told = |name: &str, value: &str| told_headers([(name.to_string(), value.as_bytes().to_vec())].into_iter(), 5173).pop().map(|(_, value)| value);
        assert_eq!(told("location", "http://localhost:5173/in?a").unwrap(), "/in?a");
        assert_eq!(told("location", "http://localhost:5173").unwrap(), "/");
        assert_eq!(told("location", "http://localhost:51730/").unwrap(), "http://localhost:51730/");
        assert_eq!(told("location", "https://github.com/").unwrap(), "https://github.com/");
        assert_eq!(told("set-cookie", "a=b; Path=/; Domain=localhost; SameSite=Lax; HttpOnly").unwrap(), "a=b; Path=/; HttpOnly; Secure; SameSite=None; Partitioned");
        assert!(told("strict-transport-security", "max-age=1").is_none());
    }
}
