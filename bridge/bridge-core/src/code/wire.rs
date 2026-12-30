//! The Code page's two ways in: one request route, behind the same session as
//! every other, and one socket that proves itself in its first message.

use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;
use std::time::Duration;

use axum::extract::State;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse as _, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{Value, json};

use super::model::{Agent, Answer, Decision, Mode, Place};
use super::terminal::{Terminal, Whose};
use super::{Code, Event, Said, shared};
use crate::server::ServerState;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewThread {
    pub project_id: String,
    pub agent: Agent,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub mode: Mode,
    pub place: Place,
    pub text: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub model: Option<String>,
    pub effort: Option<String>,
    pub mode: Mode,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Set {
    pub title: Option<String>,
    pub settings: Option<Settings>,
}

/// Where files and terminals are: the project's folder, or a thread's separate copy of it.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum At {
    Project(String),
    Thread(String),
    /// A project's separate copy, for its chat or a helper.
    Copy(super::session::Place),
}

impl At {
    pub fn key(&self) -> String {
        match self {
            Self::Project(id) => format!("project:{id}"),
            Self::Thread(id) => format!("thread:{id}"),
            Self::Copy(place) => format!("copy:{}", place.copy_id.as_deref().unwrap_or(&place.project_id)),
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(tag = "do", rename_all = "kebab-case", rename_all_fields = "camelCase")]
pub(crate) enum Asked {
    State,
    /// Opens the native picker; the page can't name a folder.
    AddProject,
    SetProject { project_id: String, library: Option<String>, shows: Option<String> },
    RemoveProject { project_id: String },
    /// What isn't asked about any more in one project, and whether anything is.
    Rules { project_id: String },
    ForgetRule { project_id: String, key: String },
    /// Turning it on opens a window of the desktop app: a page can't do it alone.
    NeverAsk { project_id: String, on: bool },
    /// The same for this whole computer. Without `on` it only tells.
    FullAccess { on: Option<bool> },
    /// The person's choice for one project: a backup in their account, or this computer only.
    KeepBackup { project_id: String, on: bool },
    Pack { project_id: String, #[serde(default)] begin: bool },
    Packed { project_id: String },
    /// Opens the native picker: the page can't say where a project comes back to.
    BringBack { name: String },
    BringPack { id: String, pack: String },
    BringDone { id: String },
    Look { project_id: String },
    Create { thread: NewThread },
    Send { thread_id: String, text: String },
    Set { thread_id: String, set: Set },
    Stop { thread_id: String },
    Answer {
        thread_id: String,
        ask_id: String,
        decision: Decision,
        #[serde(default)]
        answers: BTreeMap<String, String>,
    },
    Delete { thread_id: String },
    Read { thread_id: String, before: Option<i64> },
    Changes { thread_id: String },
    Patch { thread_id: String, path: String },
    List { at: At, path: String, #[serde(default)] all: bool },
    Find { at: At, query: String, #[serde(default)] all: bool },
    Open { at: At, path: String },
    /// Over the version that was read, and no other. Without one, only where nothing is yet.
    Save { at: At, path: String, version: Option<String>, text: String },
    /// One step of a conversation whole: what it printed, and every line it changed.
    Step { thread_id: String, step_id: String },
    Terminals { at: At },
    OpenTerminal { at: At, cols: u16, rows: u16 },
    CloseTerminal { terminal: String },
    /// What Codex and Claude Code were used for on this computer, as numbers. `on` turns the counting on or off.
    ComputerUsage { on: Option<bool> },
    /// Devices elsewhere that were let in, to have a terminal and choose folders here (`afar.rs`).
    Devices,
    ForgetDevice { id: String },
    /// What is said next, under this id, comes from here (`Code::go_ahead`).
    GoAhead { id: String },
    /// About a project itself: its app, its git, its copies (`work.rs`).
    Work { ask: super::work::Ask },
}

/// Whose threads these are: the Spectra account this computer is connected to.
fn owner(state: &ServerState) -> Option<String> {
    state.work_account().map(|(deployment, account)| format!("{deployment}|{account}"))
}

/// How long connecting again may take before it counts as having left.
const BACK_WITHIN: std::time::Duration = std::time::Duration::from_secs(20);

/// Whether this computer is the same account's again. Another browser that joins connects it anew, and what runs goes on.
async fn stays(before: Option<String>, owner: impl Fn() -> Option<String>, left: impl Fn() -> bool, within: std::time::Duration) -> bool {
    let until = tokio::time::Instant::now() + within;
    loop {
        match owner() {
            Some(now) => return before.is_some_and(|before| before == now),
            None if left() || tokio::time::Instant::now() >= until => return false,
            None => tokio::time::sleep(std::time::Duration::from_millis(200)).await,
        }
    }
}

/// Disconnecting this computer, or another account on it, closes what was started for the one before.
pub(super) fn close_with_pairing(state: &Arc<ServerState>, code: &Arc<Code>) {
    static WATCHED: std::sync::Once = std::sync::Once::new();
    WATCHED.call_once(|| {
        let (mut changes, state, code) = (state.relay_changes(), Arc::downgrade(state), Arc::downgrade(code));
        let mut whose = state.upgrade().and_then(|state| owner(&state));
        tokio::spawn(async move {
            while changes.changed().await.is_ok() {
                let (Some(state), Some(code)) = (state.upgrade(), code.upgrade()) else { return };
                if !stays(whose.clone(), || owner(&state), || state.pairing_identity().is_none(), BACK_WITHIN).await {
                    code.close_all();
                }
                whose = owner(&state);
            }
        });
    });
}

/// A file is saved whole, and quotes and line ends grow on the way.
pub fn route() -> axum::routing::MethodRouter<Arc<ServerState>> {
    axum::routing::post(call).layer(axum::extract::DefaultBodyLimit::max(32 * 1024 * 1024))
}

fn origin_of(headers: &HeaderMap) -> Option<&str> {
    headers.get("origin").and_then(|value| value.to_str().ok())
}

async fn call(State(state): State<Arc<ServerState>>, headers: HeaderMap, Json(asked): Json<Asked>) -> Response {
    // The session was checked against this origin on the way in.
    let Some(origin) = origin_of(&headers) else { return StatusCode::FORBIDDEN.into_response() };
    let Some(owner) = owner(&state) else {
        return (StatusCode::SERVICE_UNAVAILABLE, "Code isn't ready on this computer yet").into_response();
    };
    let code = match shared() {
        Ok(code) => code,
        Err(said) => return (StatusCode::INTERNAL_SERVER_ERROR, said).into_response(),
    };
    close_with_pairing(&state, &code);
    match answer(&state, &code, Whose { owner, origin: origin.into() }, asked).await {
        Ok(value) => Json(value).into_response(),
        Err(said) => (StatusCode::BAD_REQUEST, said).into_response(),
    }
}

pub(super) async fn answer(state: &ServerState, code: &Arc<Code>, whose: Whose, asked: Asked) -> Said<Value> {
    let owner = whose.owner.as_str();
    let done = |(): ()| json!({});
    match asked {
        Asked::State => code.state(owner),
        Asked::AddProject => {
            let control = state.control().ok_or("Spectra isn't ready yet. Try again in a moment.")?;
            match control.pick_code_folder().await? {
                Some(picked) => Ok(json!({ "project": code.add_project(owner, &picked)? })),
                None => Ok(json!({ "project": null })),
            }
        }
        Asked::SetProject { project_id, library, shows } => code.set_project(owner, &project_id, library.as_deref(), shows.as_deref()),
        Asked::RemoveProject { project_id } => {
            super::work::apps().stop(&project_id).await;
            code.remove_project(owner, &project_id).await
        }
        Asked::Work { ask } => super::work::ask(state, code, owner, super::work::From::Page, ask).await,
        Asked::Devices => code.devices(owner),
        Asked::ForgetDevice { id } => code.forget_device(owner, &id),
        Asked::GoAhead { id } => code.go_ahead(owner, &id, "here"),
        Asked::Rules { project_id } => code.rules(owner, &project_id),
        Asked::ForgetRule { project_id, key } => code.forget_rule(owner, &project_id, &key),
        Asked::NeverAsk { project_id, on } => {
            let control = state.control().ok_or("Update Spectra for desktop to turn this on.")?;
            code.never_ask(owner, &project_id, on, |folder| async move { control.allow_never_ask(&folder).await }).await
        }
        Asked::FullAccess { on } => {
            let control = state.control().ok_or("Update Spectra for desktop to turn this on.")?;
            code.full_access(owner, on, || async move { control.allow_full_access().await }).await
        }
        Asked::KeepBackup { project_id, on } => code.keep_backup(owner, &project_id, on),
        Asked::Pack { project_id, begin } => code.pack(owner, project_id, begin).await,
        Asked::Packed { project_id } => code.packed(owner, &project_id),
        Asked::BringBack { name } => {
            let control = state.control().ok_or("Spectra isn't ready yet. Try again in a moment.")?;
            match control.pick_code_folder().await? {
                Some(picked) => code.bring_back(owner, &picked, &name),
                None => Ok(json!({ "id": null })),
            }
        }
        Asked::BringPack { id, pack } => code.bring_pack(owner, id, pack).await,
        Asked::BringDone { id } => code.bring_done(owner, &id).await,
        Asked::Look { project_id } => code.look(owner, &project_id).await,
        Asked::Create { thread } => code.create(owner, thread).await,
        Asked::Send { thread_id, text } => code.send(owner, &thread_id, &text).map(done),
        Asked::Set { thread_id, set } => code.set(owner, &thread_id, set).map(done),
        Asked::Stop { thread_id } => code.stop(owner, &thread_id).map(done),
        Asked::Answer { thread_id, ask_id, decision, answers } => code.answer(owner, &thread_id, ask_id, Answer { decision, answers, unanswered: false }).map(done),
        Asked::Delete { thread_id } => code.delete(owner, &thread_id).await,
        Asked::Read { thread_id, before } => code.read(owner, &thread_id, before),
        Asked::Changes { thread_id } => code.changes(owner, &thread_id).await,
        Asked::Patch { thread_id, path } => code.patch(owner, &thread_id, path).await,
        Asked::List { at, path, all } => code.list(owner, &at, path, all).await,
        Asked::Find { at, query, all } => code.find(owner, &at, query, all).await,
        Asked::Open { at, path } => code.open_file(owner, &at, path).await,
        Asked::Save { at, path, version, text } => code.save_file(owner, &at, path, version, text).await,
        Asked::Step { thread_id, step_id } => super::session::step(code, owner, &thread_id, &step_id),
        Asked::Terminals { at } => Ok(json!({ "terminals": code.terminals.list(&whose, &at.key()) })),
        Asked::OpenTerminal { at, cols, rows } => {
            let control = state.control().ok_or("Spectra isn't ready yet. Try again in a moment.")?;
            code.open_terminal(whose, &at, (cols, rows), |folder| async move { control.allow_code_terminal(&folder).await }).await
        }
        Asked::CloseTerminal { terminal } => {
            code.terminals.close(&whose, &terminal);
            Ok(json!({}))
        }
        Asked::ComputerUsage { on } => {
            let owner = owner.to_owned();
            let projects: Vec<_> = crate::locks::Locked::locked(&*code.inner).store.projects(&owner).unwrap_or_default().into_iter().map(|project| (project.path.into(), project.id)).collect();
            super::blocking(move || crate::ai_usage::told(&owner, on, &projects)).await?
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Hello {
    session: String,
}

/// What the page has in front of it.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Watch {
    Watch(Option<String>),
    Files(Option<Files>),
}

/// Files and folders the page shows, each as it knows it.
#[derive(Deserialize)]
pub(super) struct Files {
    pub at: At,
    pub known: HashMap<String, String>,
}

/// What happens in the threads, as it happens. Only a page may ask, and only
/// one of Spectra's own with the session this computer gave it.
pub async fn live(State(state): State<Arc<ServerState>>, headers: HeaderMap, socket: WebSocketUpgrade) -> Response {
    let Some(origin) = page_of(&state, &headers) else { return StatusCode::FORBIDDEN.into_response() };
    socket.max_message_size(512 * 1024).on_upgrade(move |socket| follow(socket, state, origin))
}

fn page_of(state: &ServerState, headers: &HeaderMap) -> Option<String> {
    origin_of(headers).filter(|origin| state.origin_allowed(origin)).map(str::to_owned)
}

/// The first message of a socket, when it carries the session this computer gave that page.
async fn hello<T: serde::de::DeserializeOwned>(socket: &mut WebSocket, state: &ServerState, origin: &str) -> Option<T> {
    let Ok(Some(Ok(Message::Text(first)))) = tokio::time::timeout(Duration::from_secs(10), socket.recv()).await else { return None };
    let hello = serde_json::from_str::<Hello>(&first).ok()?;
    let supplied = base64::Engine::decode(&base64::engine::general_purpose::URL_SAFE_NO_PAD, hello.session).ok()?;
    if !state.origin_session_matches(origin, &supplied) {
        return None;
    }
    serde_json::from_str(&first).ok()
}

async fn follow(mut socket: WebSocket, state: Arc<ServerState>, origin: String) {
    let mut revoked = state.relay_changes();
    if hello::<Hello>(&mut socket, &state, &origin).await.is_none() {
        return;
    }
    let (Some(owner), Ok(code)) = (owner(&state), shared()) else { return };
    let mut events = code.listen();
    let mut watched: Option<String> = None;
    let mut files: Option<Files> = None;
    let mut look = tokio::time::interval(Duration::from_secs(1));
    look.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    if socket.send(Message::Text(r#"[{"is":"ready"}]"#.into())).await.is_err() {
        return;
    }
    let wanted = |event: &Event, watched: &Option<String>| event.owner == owner && (event.thread.is_none() || event.thread == *watched);
    let mut batch: Vec<Value> = Vec::new();
    loop {
        tokio::select! {
            _ = revoked.changed() => return,
            said = socket.recv() => match said {
                Some(Ok(Message::Text(text))) => match serde_json::from_str::<Watch>(&text) {
                    Ok(Watch::Watch(thread)) => {
                        watched = thread;
                        // From here on its words are sent: what came before is in what the page reads next.
                        batch.push(json!({ "is": "watching", "threadId": watched }));
                    }
                    Ok(Watch::Files(shown)) => files = shown,
                    Err(_) => {}
                },
                Some(Ok(Message::Close(_)) | Err(_)) | None => return,
                Some(Ok(_)) => {}
            },
            _ = look.tick(), if files.is_some() => if let Some(files) = &mut files {
                let moved = code.moved_on(&owner, &files.at, files.known.clone()).await;
                if !moved.is_empty() {
                    batch.push(json!({ "is": "files", "at": files.at.key(), "now": moved }));
                    files.known.extend(moved);
                }
            },
            event = events.recv() => match event {
                Ok(event) => {
                    if !wanted(&event, &watched) { continue }
                    batch.push(event.body.clone());
                    // Words come in crumbs; a page needs them a few times a second, not each on its own.
                    tokio::time::sleep(Duration::from_millis(40)).await;
                    while let Ok(event) = events.try_recv() {
                        if wanted(&event, &watched) { batch.push(event.body.clone()); }
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => batch.push(json!({ "is": "missed" })),
                Err(_) => return,
            },
        }
        if !batch.is_empty() {
            let message = Value::Array(joined(std::mem::take(&mut batch))).to_string();
            if socket.send(Message::Text(message.into())).await.is_err() {
                return;
            }
        }
    }
}

#[derive(Deserialize)]
struct Attach {
    terminal: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum Turn {
    Size(u16, u16),
    /// How much of the output the page has drawn.
    Drawn(u64),
}

/// How far a page may be behind before it is sent no more.
const BEHIND: u64 = 512 * 1024;

/// A terminal's keys and output. The same page, the same session, and one of the terminals it opened itself.
pub async fn terminal(State(state): State<Arc<ServerState>>, headers: HeaderMap, socket: WebSocketUpgrade) -> Response {
    let Some(origin) = page_of(&state, &headers) else { return StatusCode::FORBIDDEN.into_response() };
    socket.max_message_size(1024 * 1024).on_upgrade(move |mut socket| async move {
        let mut revoked = state.relay_changes();
        let Some(Attach { terminal }) = hello(&mut socket, &state, &origin).await else { return };
        let (Some(owner), Ok(code)) = (owner(&state), shared()) else { return };
        let Some(terminal) = code.terminals.get(&Whose { owner, origin }, &terminal) else {
            let _ = socket.send(Message::Text(r#"{"is":"gone"}"#.into())).await;
            return;
        };
        tokio::select! {
            _ = revoked.changed() => {}
            () = page(socket, &terminal) => {}
        }
    })
}

/// What goes over a terminal's line, whichever way it came.
pub(super) enum Frame {
    Text(String),
    Bytes(Vec<u8>),
}

async fn page(socket: WebSocket, terminal: &Terminal) {
    use futures_util::{SinkExt as _, StreamExt as _};
    let (out, keys) = socket.split();
    let out = out.with(|frame: Frame| async move {
        Ok::<_, axum::Error>(match frame {
            Frame::Text(text) => Message::Text(text.into()),
            Frame::Bytes(bytes) => Message::Binary(bytes.into()),
        })
    });
    let keys = keys.take_while(|said| std::future::ready(!matches!(said, Err(_) | Ok(Message::Close(_))))).filter_map(|said| async move {
        match said {
            Ok(Message::Text(text)) => Some(Frame::Text(text.to_string())),
            Ok(Message::Binary(bytes)) => Some(Frame::Bytes(bytes.into())),
            _ => None,
        }
    });
    converse(Box::pin(out), Box::pin(keys), terminal).await;
}

pub(super) async fn converse(mut out: impl futures_util::Sink<Frame> + Unpin, mut keys: impl futures_util::Stream<Item = Frame> + Unpin, terminal: &Terminal) {
    use futures_util::{SinkExt as _, StreamExt as _};
    let (drawn_is, mut drawn) = tokio::sync::watch::channel(0_u64);
    let typing = async {
        while let Some(said) = keys.next().await {
            match said {
                Frame::Bytes(bytes) => terminal.write(bytes).await,
                Frame::Text(text) => match serde_json::from_str::<Turn>(&text) {
                    Ok(Turn::Size(cols, rows)) => terminal.resize(cols, rows),
                    Ok(Turn::Drawn(upto)) => { drawn_is.send_replace(upto); }
                    Err(_) => {}
                },
            }
        }
    };
    let showing = async {
        let mut news = terminal.news.subscribe();
        let mut sent: Option<u64> = None;
        loop {
            let (_, ended) = *news.borrow_and_update();
            let piece = terminal.after(sent);
            if piece.afresh {
                // Then everything there is, in one piece.
                let start = json!({ "is": "start", "first": terminal.first_look(), "upto": piece.upto });
                if out.send(Frame::Text(start.to_string())).await.is_err() { return; }
            }
            let more = !piece.bytes.is_empty();
            sent = Some(piece.upto);
            if (more || piece.afresh) && out.send(Frame::Bytes(piece.bytes)).await.is_err() {
                return;
            }
            if more {
                // A page that is still drawing gets the rest when it is done, or the end of it when that is too long.
                if drawn.wait_for(|drawn| piece.upto.saturating_sub(*drawn) < BEHIND).await.is_err() { return; }
                tokio::time::sleep(Duration::from_millis(8)).await;
                continue;
            }
            if let Some(code) = ended {
                let _ = out.send(Frame::Text(json!({ "is": "ended", "code": code }).to_string())).await;
                return;
            }
            if news.changed().await.is_err() { return; }
        }
    };
    tokio::select! {
        () = typing => {}
        () = showing => {}
    }
}

/// Crumbs for the same item, one after another, as one.
fn joined(batch: Vec<Value>) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::with_capacity(batch.len());
    for event in batch {
        if event["is"] == "more"
            && let Some(last) = out.last_mut()
            && last["is"] == "more"
            && last["id"] == event["id"]
        {
            let text = format!("{}{}", last["text"].as_str().unwrap_or_default(), event["text"].as_str().unwrap_or_default());
            last["text"] = text.into();
            last["seq"] = event["seq"].clone();
            continue;
        }
        out.push(event);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::{SinkExt as _, StreamExt as _};
    use tokio_tungstenite::tungstenite::{Message as Said, client::IntoClientRequest as _};

    const PAGE: &str = "http://localhost:3000";

    #[tokio::test]
    async fn what_runs_goes_on_when_the_same_account_connects_again() {
        use std::{cell::Cell, time::Duration};
        let (ana, soon) = (Some("d|ana".to_string()), Duration::from_millis(700));
        let asked = Cell::new(0);
        let back = || { asked.set(asked.get() + 1); (asked.get() > 2).then(|| "d|ana".to_string()) };
        assert!(stays(ana.clone(), back, || false, soon).await);
        assert!(!stays(ana.clone(), || Some("d|ben".into()), || false, soon).await);
        assert!(!stays(ana.clone(), || None, || true, Duration::from_secs(60)).await);
        assert!(!stays(ana, || None, || false, soon).await);
        assert!(!stays(None, || Some("d|ana".into()), || false, soon).await);
    }

    #[tokio::test]
    async fn only_a_page_with_this_computers_session_gets_in() {
        let state = Arc::new(ServerState::with_origins([PAGE], false));
        let token = state.pair(PAGE.into());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, crate::server::router(state)).await.unwrap() });
        let client = reqwest::Client::new();
        let ask = |origin: Option<&str>, token: Option<&str>| {
            let mut request = client.post(format!("http://{address}/v1/code")).json(&json!({ "do": "state" }));
            if let Some(origin) = origin { request = request.header("origin", origin); }
            if let Some(token) = token { request = request.bearer_auth(token); }
            async move { request.send().await.unwrap().status().as_u16() }
        };
        assert_eq!(ask(None, Some(&token)).await, 401);
        assert_eq!(ask(Some(PAGE), None).await, 401);
        assert_eq!(ask(Some("https://evil.example"), Some(&token)).await, 401);
        // Known, and no account's threads are ready: nothing to show, not someone else's.
        assert_eq!(ask(Some(PAGE), Some(&token)).await, 503);

        let socket = |origin: Option<&str>| {
            let mut request = format!("ws://{address}/v1/code/live").into_client_request().unwrap();
            if let Some(origin) = origin { request.headers_mut().insert("origin", origin.parse().unwrap()); }
            tokio_tungstenite::connect_async(request)
        };
        assert!(socket(None).await.is_err());
        assert!(socket(Some("https://evil.example")).await.is_err());
        let (mut page, _) = socket(Some(PAGE)).await.unwrap();
        page.send(Said::Text(r#"{"session":"AAAA"}"#.into())).await.unwrap();
        assert!(!matches!(page.next().await, Some(Ok(said)) if said.is_text()));

        // A terminal is guarded the same, and is never named in the address.
        let terminal = |origin: Option<&str>| {
            let mut request = format!("ws://{address}/v1/code/terminal").into_client_request().unwrap();
            if let Some(origin) = origin { request.headers_mut().insert("origin", origin.parse().unwrap()); }
            tokio_tungstenite::connect_async(request)
        };
        assert!(terminal(None).await.is_err());
        assert!(terminal(Some("https://evil.example")).await.is_err());
        for hello in [json!({ "session": "AAAA", "terminal": "t" }), json!({ "terminal": "t" }), json!({ "session": token })] {
            let (mut page, _) = terminal(Some(PAGE)).await.unwrap();
            page.send(Said::Text(hello.to_string().into())).await.unwrap();
            assert!(!matches!(page.next().await, Some(Ok(said)) if said.is_text() || said.is_binary()));
        }
    }

    #[test]
    fn crumbs_of_one_item_are_joined_in_order() {
        let more = |id: &str, text: &str, seq: u64| json!({ "is": "more", "id": id, "text": text, "seq": seq });
        let out = joined(vec![more("a", "x", 1), more("a", "y", 2), more("b", "z", 3), more("a", "w", 4)]);
        assert_eq!(out, [more("a", "xy", 2), more("b", "z", 3), more("a", "w", 4)]);
    }

    #[test]
    fn a_page_can_not_name_a_folder_or_a_mode_that_never_asks() {
        assert!(matches!(serde_json::from_str::<Asked>(r#"{"do":"add-project","path":"C:/"}"#), Ok(Asked::AddProject)));
        for mode in ["bypass", "full", "bypassPermissions", "danger-full-access"] {
            let asked = json!({ "do": "set", "threadId": "t", "set": { "settings": { "mode": mode } } });
            assert!(serde_json::from_value::<Asked>(asked).is_err());
        }
        // Nor a folder for a terminal, a program, or what it should run.
        let asked = json!({ "do": "open-terminal", "at": { "folder": "C:/" }, "cols": 80, "rows": 24 });
        assert!(serde_json::from_value::<Asked>(asked).is_err());
        let asked = json!({ "do": "open-terminal", "at": { "project": "p" }, "cols": 80, "rows": 24 });
        assert!(matches!(serde_json::from_value::<Asked>(asked), Ok(Asked::OpenTerminal { at: At::Project(_), .. })));
        let asked = json!({ "do": "create", "thread": { "projectId": "p", "agent": "codex", "mode": "ask", "place": "folder", "text": "hi" } });
        assert!(serde_json::from_value::<Asked>(asked).is_ok());
    }
}
