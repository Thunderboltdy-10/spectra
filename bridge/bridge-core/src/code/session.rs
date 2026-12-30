//! The one connection to Codex and Claude (docs/workspace/12-code.md): each
//! Spectra thread has one conversation with one of them, held here. The program
//! stays open while the thread works and a while after; then the kept
//! conversation is opened again. A server run attaches, reads every event after
//! the last one it knows, and can go away and come back without losing any.
//! The words on the wire are `shared/agent-session.ts`.

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::Duration;

use axum::response::sse::{Event as Sse, KeepAlive};
use axum::response::{IntoResponse as _, Response};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt as _, AsyncWriteExt as _, BufReader};
use tokio::sync::{mpsc, oneshot, watch};
use tokio::time::Instant;

use super::model::{Agent, Answer, FileEdit, Item, Kind, Limit, Message, Mode, Out, Picture, State, new_id, now};
use super::judge::Judge;
use super::permit::{May, Permits};
use super::{Code, Driver, Said, blocking, claude, codex, git, process};
use crate::locks::Locked as _;
use crate::server::ServerState;

const VERSION: u64 = 1;
/// A program with nothing to do is closed after this long; its conversation is kept.
const QUIET: Duration = Duration::from_secs(10 * 60);
/// Anthropic remembers a conversation for an hour after its last question. A long one is summed up shortly before,
/// while reading it again costs a tenth: coming back later would send all of it anew, at twice the price.
const REMEMBERED: Duration = Duration::from_secs(60 * 60);
const SUM_UP_AFTER: Duration = Duration::from_secs(50 * 60);
/// Shorter ones aren't worth it: summing up costs too, and not everybody comes back.
const LONG: u64 = 175_000;
/// One that waits for an answer nobody gives is closed too, much later.
const FORGOTTEN: Duration = Duration::from_secs(12 * 60 * 60);
/// How long a program has to stop when asked, before it is closed.
const STOP: Duration = Duration::from_secs(8);
/// Words come in crumbs; they are put together for this long.
const CRUMBS: Duration = Duration::from_millis(40);
/// What is held for someone who comes back. Older events are let go first.
const HELD_BYTES: usize = 24 * 1024 * 1024;
const TAIL: usize = 4096;
/// Of a step's output as it runs, this much is told; the end comes with the step's end.
const LIVE_OUTPUT: usize = 16 * 1024;
/// A folder too large to photograph in this time is worked in without a picture.
const PHOTO: Duration = Duration::from_secs(10);

/* ------------------------------------------------------------- On the wire */

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Hello {
    #[allow(dead_code)]
    version: u64,
    thread_id: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Place {
    pub project_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub copy_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(untagged, rename_all_fields = "camelCase")]
enum Choice {
    New { new: String },
    There(Place),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    model: Option<String>,
    effort: Option<String>,
    mode: Mode,
    /// What the person chose an AI may do. An older page doesn't say.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    permissions: Option<Permits>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Tool {
    name: String,
    description: String,
    input_schema: Value,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Resume {
    session_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Start {
    provider: Agent,
    settings: Settings,
    instructions: String,
    #[serde(default)]
    tools: Vec<Tool>,
    #[serde(default)]
    project: Option<Place>,
    #[serde(default)]
    resume: Option<Resume>,
    /// The conversation is summed up once it is this long, in tokens.
    #[serde(default)]
    compact_at: Option<u64>,
}

#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "kebab-case", rename_all_fields = "camelCase")]
enum Command {
    /// `by`: what the person's words came with, from here or from a device that was let in (`Code::may`).
    Start {
        session: Start,
        #[serde(default)]
        by: Option<String>,
    },
    Attach { open_id: String, after: u64 },
    Say {
        message_id: String,
        text: String,
        #[serde(default)]
        context: Option<String>,
        #[serde(default)]
        pictures: Vec<Picture>,
        #[serde(default)]
        by: Option<String>,
    },
    ToolResult {
        call_id: String,
        text: String,
        #[serde(default)]
        pictures: Vec<Picture>,
        #[serde(default)]
        failed: bool,
    },
    Answer {
        ask_id: String,
        answer: Answer,
        #[serde(default)]
        by: Option<String>,
    },
    Set {
        settings: Settings,
        #[serde(default)]
        by: Option<String>,
    },
    OpenProject {
        project: Choice,
        #[serde(default)]
        by: Option<String>,
    },
    GoBack { before_message_id: String },
    Stop,
    Forget,
}

/// What a person can be told, with a word for what it is.
#[derive(Debug, Clone, PartialEq, Serialize)]
struct Trouble {
    kind: &'static str,
    message: String,
    #[serde(flatten)]
    limit: Limit,
}

impl Trouble {
    fn other(message: impl Into<String>) -> Self {
        Self { kind: "other", message: message.into(), limit: Limit::default() }
    }
    fn gone(message: &str) -> Self {
        Self { kind: "gone", message: message.into(), limit: Limit::default() }
    }
}

/// What a failure is, from the program's own word for it or, without one, from what it said.
fn trouble(agent: Agent, kind: Option<&'static str>, said: &str, limit: Limit) -> Trouble {
    let low = said.to_lowercase();
    let any = |words: &[&str]| words.iter().any(|word| low.contains(word));
    let kind = kind.unwrap_or_else(|| {
        if any(&["isn't on this computer yet"]) {
            "not-installed"
        } else if any(&["not logged in", "/login", "unauthorized", "401", "authentication", "sign in again", "refresh token"]) {
            "signed-out"
        } else if any(&["usage limit", "limit reached", "rate limit", "hit your limit", "out of credits", "quota"]) {
            "limit"
        } else if any(&["prompt is too long", "context window", "context length"]) {
            "too-long"
        } else if any(&["no conversation found", "no rollout found", "thread not found"]) {
            "gone"
        } else if any(&["model"]) && any(&["not found", "not supported", "does not exist", "doesn't exist", "not have access", "issue with the selected"]) {
            "model"
        } else {
            "other"
        }
    });
    let name = agent.name();
    let message = match kind {
        "not-installed" => format!("{name} isn't on this computer yet."),
        "signed-out" => format!("{name} is signed out on this computer."),
        "limit" => format!("Your {name} plan's limit is reached."),
        _ => format!("{name} stopped: {}", said.chars().take(600).collect::<String>()),
    };
    Trouble { kind, message, limit: if kind == "limit" { limit } else { Limit::default() } }
}

/* --------------------------------------------------- What is kept of a thread */

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Conversation {
    provider: Agent,
    session_id: String,
    /// For each message that began a turn: where to go back to so that it was never said.
    /// Claude's is the answer before it (none for the first), Codex's the turn it began.
    #[serde(default)]
    points: Vec<(String, Option<String>)>,
    /// The last answer, where the next message goes on from.
    #[serde(default)]
    last: Option<String>,
    /// It lives only as long as its program: this version can't hide it in its list.
    #[serde(default)]
    unkept: bool,
    /// It was summed up while nobody was there; whoever goes on with it is told.
    #[serde(default)]
    summed_up: bool,
}

/// The folder before and after one message's work, as trees git can compare.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Photo {
    pub message_id: String,
    pub project: Place,
    pub before: String,
    #[serde(default)]
    pub after: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Kept {
    owner: String,
    #[serde(default)]
    conversations: Vec<Conversation>,
    #[serde(default)]
    photos: Vec<Photo>,
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Option<T> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

/// Written beside and moved into place, so a computer that goes off leaves the old one whole.
fn write_json(path: &Path, value: &impl Serialize) {
    let Some(folder) = path.parent() else { return };
    let beside = path.with_extension(format!("{}.new", &new_id()[..8]));
    let written = std::fs::create_dir_all(folder).and_then(|()| std::fs::write(&beside, serde_json::to_vec(value).unwrap_or_default())).and_then(|()| std::fs::rename(&beside, path));
    if let Err(error) = written {
        let _ = std::fs::remove_file(&beside);
        eprintln!("[code] a conversation's record couldn't be written: {error}");
    }
}

/// An id that names a file: letters, digits and dashes only.
fn plain_id(id: &str) -> bool {
    (1..=80).contains(&id.len()) && id.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

/// Where Spectra keeps what belongs to its threads' conversations.
#[derive(Clone)]
struct Keeping {
    root: PathBuf,
}

impl Keeping {
    fn thread(&self, thread: &str) -> PathBuf {
        self.root.join("sessions").join(thread)
    }
    fn read(&self, owner: &str, thread: &str) -> Kept {
        read_json::<Kept>(&self.thread(thread).join("kept.json")).filter(|kept| kept.owner == owner).unwrap_or_else(|| Kept { owner: owner.into(), ..Kept::default() })
    }
    /// Also says to whoever counts this computer's own use which conversations are Spectra's.
    fn write(&self, thread: &str, kept: &Kept) {
        write_json(&self.thread(thread).join("kept.json"), kept);
        for conversation in &kept.conversations {
            let mark = self.root.join("kept").join(format!("{}.json", conversation.session_id));
            if !mark.exists() {
                write_json(&mark, &json!({ "threadId": thread, "provider": conversation.provider }));
            }
        }
    }
    fn copy_of(&self, session: &str) -> PathBuf {
        self.root.join("kept").join(format!("{session}.jsonl"))
    }
    fn step(&self, thread: &str, step: &str) -> PathBuf {
        let name: String = step.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' }).take(80).collect();
        self.thread(thread).join("steps").join(format!("{name}.json"))
    }
    /// The hidden thread that this account's Codex conversations are attached to.
    fn sources(&self) -> PathBuf {
        self.root.join("codex-source.json")
    }
    fn source(&self, owner: &str) -> Option<String> {
        read_json::<HashMap<String, String>>(&self.sources())?.remove(owner)
    }
    fn set_source(&self, owner: &str, source: &str) {
        let mut all = read_json::<HashMap<String, String>>(&self.sources()).unwrap_or_default();
        all.insert(owner.into(), source.into());
        write_json(&self.sources(), &all);
    }
}

/// Where Claude keeps its conversations: a folder for each folder it worked in.
fn claudes_projects() -> Option<PathBuf> {
    let home = || std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from);
    Some(std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from).or_else(|| Some(home()?.join(".claude")))?.join("projects"))
}

fn claudes_folder(projects: &Path, folder: &Path) -> PathBuf {
    let real = std::fs::canonicalize(folder).map(super::folder::plain).unwrap_or_else(|_| folder.to_path_buf());
    projects.join(real.to_string_lossy().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect::<String>())
}

/// Every file Claude has of this conversation, whichever folder it was in.
fn claudes_files(projects: &Path, session: &str) -> Vec<PathBuf> {
    let name = format!("{session}.jsonl");
    std::fs::read_dir(projects).into_iter().flatten().flatten().map(|folder| folder.path().join(&name)).filter(|file| file.is_file()).collect()
}

/// Puts the conversation where Claude looks for it when it works in `folder`: moved from the
/// folder it was in, or from Spectra's copy when Claude's own has been cleaned away.
fn place_claude(projects: &Path, copy: &Path, folder: &Path, session: &str) -> bool {
    let there = claudes_folder(projects, folder).join(format!("{session}.jsonl"));
    if there.is_file() {
        return true;
    }
    if let Some(parent) = there.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let elsewhere = claudes_files(projects, session);
    if let Some(newest) = elsewhere.iter().max_by_key(|file| file.metadata().and_then(|meta| meta.modified()).ok())
        && std::fs::copy(newest, &there).is_ok() {
            for old in &elsewhere {
                let _ = std::fs::remove_file(old);
            }
            return true;
        }
    copy.is_file() && std::fs::copy(copy, &there).is_ok()
}

/// After each turn: Claude cleans its own files away after a month, this copy stays.
/// Claude writes a moment behind what it says, so its last answer is waited for.
fn keep_claude(projects: &Path, copy: &Path, session: &str, last: Option<&str>) {
    for _ in 0..40 {
        let written = last.is_none_or(|last| claudes_files(projects, session).first().and_then(|file| std::fs::read(file).ok()).is_some_and(|all| memchr::memmem::find(&all, last.as_bytes()).is_some()));
        if written {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    if let Some(file) = claudes_files(projects, session).first() {
        let _ = std::fs::create_dir_all(copy.parent().unwrap_or(copy));
        let beside = copy.with_extension("new");
        if std::fs::copy(file, &beside).is_ok() {
            let _ = std::fs::rename(&beside, copy);
        }
    }
}

/// Takes a conversation away for good: the program's own file and what Spectra kept of it.
async fn delete(keeping: &Keeping, conversation: &Conversation) {
    if !plain_id(&conversation.session_id) {
        return;
    }
    match conversation.provider {
        Agent::Claude => {
            for file in claudes_projects().map(|projects| claudes_files(&projects, &conversation.session_id)).unwrap_or_default() {
                let _ = std::fs::remove_dir_all(file.with_extension(""));
                let _ = std::fs::remove_file(file);
            }
        }
        Agent::Codex if conversation.unkept => {}
        Agent::Codex => {
            if let Err(said) = ask_codex("thread/delete", json!({ "threadId": conversation.session_id })).await {
                eprintln!("[code] a Codex conversation wasn't deleted: {said}");
            }
        }
    }
    for file in [keeping.copy_of(&conversation.session_id), keeping.root.join("kept").join(format!("{}.json", conversation.session_id))] {
        let _ = std::fs::remove_file(file);
    }
}

/// One question to a Codex of its own, closed right after.
pub(super) async fn ask_codex(method: &str, params: Value) -> Said<Value> {
    let folder = std::env::temp_dir();
    let mut running = blocking(move || process::start("codex", &["app-server".to_string()], &folder)).await??;
    let (Some(mut stdin), Some(stdout)) = (running.child.stdin.take(), running.child.stdout.take()) else { return Err("it couldn't be reached.".into()) };
    let who = json!({ "clientInfo": { "name": "spectra", "title": "Spectra", "version": crate::app_version() }, "capabilities": { "experimentalApi": true } });
    let words = format!("{}\n{}\n{}\n", json!({ "id": 1, "method": "initialize", "params": who }), json!({ "method": "initialized" }), json!({ "id": 2, "method": method, "params": params }));
    // A method without anything to say takes no `params` at all.
    let words = words.replace(r#","params":null"#, "");
    let answer = async {
        stdin.write_all(words.as_bytes()).await.map_err(|error| error.to_string())?;
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let Ok(frame) = serde_json::from_str::<Value>(&line) else { continue };
            if frame.get("method").is_none() && frame["id"] == 2 {
                return match frame.get("error") {
                    Some(error) => Err(error.get("message").and_then(Value::as_str).unwrap_or("it said no.").to_string()),
                    None => Ok(frame["result"].clone()),
                };
            }
        }
        Err("it closed before it answered.".to_string())
    };
    let said = tokio::time::timeout(Duration::from_secs(30), answer).await.unwrap_or_else(|_| Err("it didn't answer.".into()));
    running.close().await;
    said
}

/* -------------------------------------------------------- What is told, in order */

struct Held {
    seq: u64,
    events: VecDeque<(u64, Arc<str>)>,
    bytes: usize,
    status: &'static str,
    provider: Agent,
    session_id: String,
    settings: Settings,
    project: Option<Place>,
    /// It works in a project, or is about to.
    at_work: bool,
    model: Option<String>,
    api_key: bool,
    resumed: bool,
    /// Summed up since anybody last said something.
    summed_up: bool,
    /// Nothing more comes: the program is closed.
    over: bool,
    /// Calls of Spectra's tools that wait for their answer.
    calls: HashMap<String, oneshot::Sender<ToolAnswer>>,
    /// Commands already done, so that one sent twice counts once.
    done: VecDeque<String>,
}

struct ToolAnswer {
    text: String,
    pictures: Vec<Picture>,
    failed: bool,
}

struct Session {
    open_id: String,
    owner: String,
    thread_id: String,
    tools: Vec<Tool>,
    instructions: String,
    compact_at: Option<u64>,
    held: Mutex<Held>,
    news: watch::Sender<u64>,
    words: mpsc::UnboundedSender<Word>,
}

enum Word {
    Say(Message),
    Answer(String, Answer),
    Set(Settings),
    Open(Place, PathBuf, String),
    GoBack(String, oneshot::Sender<Result<(), Trouble>>),
    Stop,
    /// What is left of the plan, from the program that is open anyway.
    Left,
    Close(oneshot::Sender<()>),
}

impl Session {
    fn tell(&self, mut news: Value) {
        let mut held = self.held.locked();
        held.seq += 1;
        news["seq"] = held.seq.into();
        news["at"] = now().into();
        let line: Arc<str> = news.to_string().into();
        held.bytes += line.len();
        let seq = held.seq;
        held.events.push_back((seq, line));
        while held.bytes > HELD_BYTES && held.events.len() > 1 {
            if let Some((_, old)) = held.events.pop_front() {
                held.bytes -= old.len();
            }
        }
        drop(held);
        self.news.send_replace(seq);
    }

    fn status(&self, status: &'static str) {
        let changed = {
            let mut held = self.held.locked();
            std::mem::replace(&mut held.status, status) != status
        };
        if changed {
            self.tell(json!({ "is": "status", "status": status }));
        }
    }

    /// First in an opening, and again when what it says has changed.
    fn started(&self) {
        let news = {
            let held = self.held.locked();
            let mut news = json!({ "is": "started", "openId": self.open_id, "sessionId": held.session_id, "resumed": held.resumed, "model": held.model, "apiKey": held.api_key });
            if held.summed_up {
                news["compacted"] = true.into();
            }
            news
        };
        self.tell(news);
    }

    /// What is held after `after`, whether some of it is no longer there, and where that leaves the reader.
    fn since(&self, after: u64) -> (Vec<Arc<str>>, Option<u64>, u64) {
        let held = self.held.locked();
        let first = held.events.front().map_or(held.seq + 1, |(seq, _)| *seq);
        let missed = (first > after + 1).then_some(first);
        (held.events.iter().filter(|(seq, _)| *seq > after).map(|(_, line)| line.clone()).collect(), missed, held.seq)
    }

    fn live(&self) -> Value {
        let held = self.held.locked();
        json!({
            "openId": self.open_id, "provider": held.provider, "sessionId": held.session_id, "seq": held.seq,
            "status": held.status, "settings": held.settings, "project": held.project,
        })
    }

    /// True when this command wasn't done before.
    fn first_time(&self, id: &str) -> bool {
        let mut held = self.held.locked();
        if held.done.iter().any(|done| done == id) {
            return false;
        }
        held.done.push_back(id.into());
        if held.done.len() > 400 {
            held.done.pop_front();
        }
        true
    }
}

/* ------------------------------------------------------- Spectra's own tools */

fn addresses() -> &'static Mutex<HashMap<String, Weak<Session>>> {
    static ADDRESSES: OnceLock<Mutex<HashMap<String, Weak<Session>>>> = OnceLock::new();
    ADDRESSES.get_or_init(Mutex::default)
}

/// An address only this program knows, for as long as it runs.
struct Address(String);

impl Address {
    fn of(session: &Arc<Session>) -> Self {
        let id = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
        addresses().locked().insert(id.clone(), Arc::downgrade(session));
        Self(id)
    }
    fn url(&self) -> String {
        format!("http://127.0.0.1:{}/v1/agent/mcp/{}", crate::BRIDGE_PORT, self.0)
    }
}

impl Drop for Address {
    fn drop(&mut self) {
        addresses().locked().remove(&self.0);
    }
}

/// A call that is let go of, by a stop or a closed program, waits no longer.
struct Waiting(Arc<Session>, String);

impl Drop for Waiting {
    fn drop(&mut self) {
        self.0.held.locked().calls.remove(&self.1);
    }
}

/// A request of a conversation's program about Spectra's tools. None when the address isn't one of these.
pub(crate) fn mcp(address: &str, body: &str) -> Option<Response> {
    let session = addresses().locked().get(address)?.upgrade()?;
    let Ok(request) = serde_json::from_str::<Value>(body) else { return Some(axum::http::StatusCode::BAD_REQUEST.into_response()) };
    let Some(id) = request.get("id").cloned() else { return Some(axum::http::StatusCode::ACCEPTED.into_response()) };
    let params = request.get("params").cloned().unwrap_or_default();
    let answer = |result: Value| axum::Json(json!({ "jsonrpc": "2.0", "id": id, "result": result })).into_response();
    Some(match request.get("method").and_then(Value::as_str).unwrap_or_default() {
        "initialize" => answer(json!({
            "protocolVersion": params.get("protocolVersion").and_then(Value::as_str).unwrap_or("2025-06-18"),
            "capabilities": { "tools": {} }, "serverInfo": { "name": "spectra", "version": crate::app_version() },
        })),
        "tools/list" => {
            let tools: Vec<Value> = session
                .tools
                .iter()
                // Long results reach Claude whole instead of as a file it can't open.
                .map(|tool| json!({ "name": tool.name, "description": tool.description, "inputSchema": tool.input_schema, "_meta": { "anthropic/maxResultSizeChars": 500_000 } }))
                .collect();
            answer(json!({ "tools": tools }))
        }
        "tools/call" => {
            let call = params.pointer("/_meta/claudecode~1toolUseId").and_then(Value::as_str).map(str::to_owned).unwrap_or_else(new_id);
            let (give, given) = oneshot::channel();
            session.held.locked().calls.insert(call.clone(), give);
            let waiting = Waiting(session.clone(), call.clone());
            session.tell(json!({
                "is": "tool-call", "callId": call, "name": params.get("name").and_then(Value::as_str).unwrap_or_default(),
                "input": params.get("arguments").filter(|given| given.is_object()).cloned().unwrap_or_else(|| json!({})),
            }));
            // It may wait for a person, for hours: the line is kept alive meanwhile.
            let said = async move {
                let result = match given.await {
                    Ok(given) => {
                        let mut content = vec![json!({ "type": "text", "text": given.text })];
                        content.extend(given.pictures.iter().map(|picture| json!({ "type": "image", "data": picture.base64, "mimeType": picture.media_type })));
                        json!({ "content": content, "isError": given.failed })
                    }
                    Err(_) => json!({ "content": [{ "type": "text", "text": "This was stopped before it had an answer." }], "isError": true }),
                };
                drop(waiting);
                Ok::<_, std::convert::Infallible>(Sse::default().event("message").data(json!({ "jsonrpc": "2.0", "id": id, "result": result }).to_string()))
            };
            axum::response::Sse::new(futures_util::stream::once(said)).keep_alive(KeepAlive::new().interval(Duration::from_secs(10))).into_response()
        }
        "ping" => answer(json!({})),
        _ => axum::Json(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": "Spectra doesn't answer this." } })).into_response(),
    })
}

/* --------------------------------------------- From a program's words to ours */

fn changes(files: &[FileEdit]) -> Vec<Value> {
    files
        .iter()
        .map(|file| {
            let count = |sign: char| file.diff.lines().filter(|line| line.starts_with(sign)).count();
            let known = !file.diff.is_empty();
            json!({
                "path": file.path, "kind": if file.kind.is_empty() { "changed" } else { &file.kind },
                "added": known.then(|| count('+')), "removed": known.then(|| count('-')),
            })
        })
        .collect()
}

fn tail(text: &str) -> &str {
    let mut at = text.len().saturating_sub(TAIL);
    while !text.is_char_boundary(at) {
        at += 1;
    }
    &text[at..]
}

/// Words waiting to be told together.
struct Crumbs {
    part: String,
    thinking: bool,
    /// A call of one of Spectra's tools being written: the tool.
    tool: Option<String>,
    text: String,
    since: Instant,
}

/// Turns what a program says into the news of a session.
#[derive(Default)]
struct Teller {
    /// Replies and thinking that have been told word by word.
    parts: HashMap<String, bool>,
    /// Steps that run, with how much of their output has been told.
    steps: HashMap<String, usize>,
    asks: HashSet<String>,
    crumbs: Option<Crumbs>,
    /// Steps and questions whole, to be opened on this computer.
    whole: Vec<(String, Value)>,
}

impl Teller {
    fn flush(&mut self) -> Option<Value> {
        self.crumbs.take().map(|crumbs| if let Some(name) = crumbs.tool { json!({ "is": "tool-draft", "callId": crumbs.part, "name": name, "text": crumbs.text }) } else { json!({ "is": if crumbs.thinking { "thinking" } else { "words" }, "partId": crumbs.part, "text": crumbs.text }) })
    }

    fn wrote(&mut self, part: &str, thinking: bool, tool: Option<&str>, text: &str) -> Vec<Value> {
        match &mut self.crumbs {
            Some(crumbs) if crumbs.part == part && crumbs.thinking == thinking => {
                crumbs.text.push_str(text);
                Vec::new()
            }
            _ => {
                let before = self.flush();
                self.crumbs = Some(Crumbs { part: part.into(), thinking, tool: tool.map(str::to_owned), text: text.into(), since: Instant::now() });
                before.into_iter().collect()
            }
        }
    }

    fn keep(&mut self, item: &Item) {
        self.whole.push((item.id.clone(), json!({ "title": item.title, "kind": item.tool.as_deref().unwrap_or("other"), "output": item.text, "files": item.files.iter().map(|file| json!({ "path": file.path, "diff": file.diff })).collect::<Vec<_>>() })));
    }

    fn item(&mut self, item: &Item) -> Vec<Value> {
        match item.kind {
            Kind::Reply | Kind::Thinking => {
                let thinking = item.kind == Kind::Thinking;
                // Told word by word already: the whole is the same words again.
                if self.parts.insert(item.id.clone(), thinking).is_some() || item.text.is_empty() {
                    return Vec::new();
                }
                self.wrote(&item.id, thinking, None, &item.text)
            }
            Kind::Step => {
                let mut out: Vec<Value> = self.flush().into_iter().collect();
                let kind = item.tool.as_deref().unwrap_or("other");
                if !self.steps.contains_key(&item.id) {
                    self.steps.insert(item.id.clone(), 0);
                    out.push(json!({ "is": "step", "stepId": item.id, "kind": kind, "title": item.title }));
                }
                if !item.open() {
                    self.steps.remove(&item.id);
                    self.keep(item);
                    let state = match item.state {
                        State::Failed => "failed",
                        State::Denied => "denied",
                        _ => "done",
                    };
                    let mut news = json!({ "is": "step-done", "stepId": item.id, "state": state });
                    if !item.text.is_empty() {
                        news["tail"] = tail(&item.text).into();
                    }
                    if !item.files.is_empty() {
                        news["files"] = changes(&item.files).into();
                    }
                    out.push(news);
                }
                out
            }
            Kind::Ask if item.state == State::Waiting => {
                let mut out: Vec<Value> = self.flush().into_iter().collect();
                self.asks.insert(item.id.clone());
                if !item.files.is_empty() {
                    self.keep(item);
                }
                let ask = item.ask.clone().unwrap_or_else(|| super::model::Ask { what: "other".into(), reason: None, about: None, keep: false, again: None, questions: Vec::new() });
                let title = if ask.what == "plan" { item.text.clone() } else { item.title.clone() };
                let mut news = json!({ "is": "ask", "askId": item.id, "what": ask.what, "title": title, "keep": ask.keep });
                if let Some(reason) = ask.reason {
                    news["reason"] = reason.into();
                }
                if let Some(about) = ask.about {
                    news["about"] = about.into();
                }
                if let Some(again) = ask.again {
                    news["again"] = again.into();
                }
                if !ask.questions.is_empty() {
                    news["questions"] = json!(ask.questions);
                }
                out.push(news);
                out
            }
            Kind::Ask => {
                if !self.asks.remove(&item.id) {
                    return Vec::new();
                }
                vec![json!({ "is": "answered", "askId": item.id, "decision": if item.state == State::Denied { "deny" } else { "allow" } })]
            }
            Kind::User | Kind::Note => Vec::new(),
        }
    }

    fn more(&mut self, id: &str, text: &str) -> Vec<Value> {
        if let Some(thinking) = self.parts.get(id).copied() {
            return self.wrote(id, thinking, None, text);
        }
        let Some(told) = self.steps.get_mut(id).filter(|told| **told < LIVE_OUTPUT) else { return Vec::new() };
        *told += text.len();
        vec![json!({ "is": "step-output", "stepId": id, "text": tail(text) })]
    }

    /// The turn is over, and nothing stays open. A command it left running after a turn that went `well` hasn't failed.
    fn ended(&mut self, well: bool) -> Vec<Value> {
        let mut out: Vec<Value> = self.flush().into_iter().collect();
        out.extend(self.asks.drain().map(|ask| json!({ "is": "answered", "askId": ask, "decision": "deny" })));
        out.extend(self.steps.drain().map(|(step, _)| json!({ "is": "step-done", "stepId": step, "state": if well { "done" } else { "failed" } })));
        self.parts.clear();
        out
    }
}

/* -------------------------------------------------------------- One opening */

/// How the program is started next.
struct Opening {
    folder: PathBuf,
    /// Goes on from this conversation. Without one a new one begins.
    resume: Option<String>,
    /// For Claude: only up to this answer, as a new conversation.
    until: Option<String>,
    /// Said first, by Spectra itself.
    first: Option<Message>,
}

enum Next {
    /// The program is closed and nothing more is wanted of it.
    Over(&'static str, Option<Trouble>),
    Again(Opening),
}

struct Host {
    session: Arc<Session>,
    code: Arc<Code>,
    keeping: Keeping,
    kept: Kept,
    teller: Teller,
    /// The last message that the program has taken in.
    taken: String,
    /// Messages on their way, in order.
    said: Vec<String>,
    working: bool,
    stopping: bool,
    trouble: Option<Trouble>,
    limit: Limit,
    /// The copy of the last turn, on its way.
    copying: Option<tokio::task::JoinHandle<()>>,
    /// What may happen without asking. It stays while the program is started again.
    judge: Arc<Mutex<Judge>>,
    /// How long the conversation was at the end of the last turn.
    context: u64,
    /// It is being summed up, with nobody waiting for it.
    summing_up: bool,
}

/// Files of instructions left when Spectra was ended while a program ran. Each is read once, at its start.
fn sweep(place: &std::path::Path, now: std::time::SystemTime) {
    for file in std::fs::read_dir(place).into_iter().flatten().flatten() {
        let ours = file.file_name().to_str().is_some_and(|name| name.starts_with("spectra-system-") && name.ends_with(".md"));
        let old = || file.metadata().and_then(|about| about.modified()).ok().and_then(|at| now.duration_since(at).ok()).is_some_and(|age| age > Duration::from_secs(24 * 60 * 60));
        if ours && old() {
            let _ = std::fs::remove_file(file.path());
        }
    }
}

impl Host {
    fn provider(&self) -> Agent {
        self.session.held.locked().provider
    }
    fn conversation(&mut self) -> &mut Conversation {
        let (provider, session_id) = {
            let held = self.session.held.locked();
            (held.provider, held.session_id.clone())
        };
        let at = self.kept.conversations.iter().position(|one| one.session_id == session_id).unwrap_or_else(|| {
            self.kept.conversations.push(Conversation { provider, session_id, points: Vec::new(), last: None, unkept: false, summed_up: false });
            self.kept.conversations.len() - 1
        });
        &mut self.kept.conversations[at]
    }
    fn save(&self) {
        self.keeping.write(&self.session.thread_id, &self.kept);
    }
    fn tell(&self, news: impl IntoIterator<Item = Value>) {
        for one in news {
            self.session.tell(one);
        }
    }

    /// Takes in what a line came to. Returns the lines for the program, and whether something
    /// in the conversation is as it was waited for.
    fn take_in(&mut self, out: Vec<Out>) -> (Vec<String>, bool, bool) {
        let (mut lines, mut heard, mut back) = (Vec::new(), false, false);
        for out in out {
            match out {
                Out::Write(line) => lines.push(line),
                Out::Item(item) => {
                    let news = self.teller.item(&item);
                    self.tell(news);
                }
                Out::Draft { id, name, text } => {
                    let news = self.teller.wrote(&id, false, Some(&name), &text);
                    self.tell(news);
                }
                Out::Append { id, text } => {
                    let news = self.teller.more(&id, &text);
                    self.tell(news);
                }
                Out::Native(id) => self.is_now(id),
                Out::Mode(mode) => {
                    let settings = {
                        let mut held = self.session.held.locked();
                        held.settings.mode = mode;
                        held.settings.clone()
                    };
                    self.tell([json!({ "is": "settings", "settings": settings })]);
                }
                Out::Ready { model, api_key } => {
                    let told = {
                        let mut held = self.session.held.locked();
                        let was = (held.model.clone(), held.api_key, held.seq > 0);
                        held.model = model.or(held.model.take());
                        held.api_key = api_key.is_some();
                        was == (held.model.clone(), held.api_key, true)
                    };
                    if !told {
                        self.session.started();
                    }
                }
                Out::Point(point) => {
                    let (provider, taken) = (self.provider(), self.taken.clone());
                    let conversation = self.conversation();
                    match provider {
                        Agent::Claude => conversation.last = Some(point),
                        Agent::Codex => {
                            if let Some(begun) = conversation.points.iter_mut().find(|(message, _)| *message == taken) {
                                begun.1 = Some(point);
                            }
                        }
                    }
                }
                Out::Took(id) => {
                    if let Some(at) = self.said.iter().position(|said| *said == id) {
                        self.said.drain(..=at);
                    }
                    self.taken = id;
                }
                Out::Heard => heard = true,
                Out::WentBack => back = true,
                Out::Source(source) => self.keeping.set_source(&self.session.owner, &source),
                Out::Unkept => {
                    self.conversation().unkept = true;
                    unkept_here().store(true, std::sync::atomic::Ordering::Relaxed);
                }
                Out::Usage(usage) => {
                    self.context = usage.context.unwrap_or(self.context);
                    self.tell([json!({ "is": "usage", "usage": usage })]);
                }
                Out::Compacted => {
                    self.context = 0;
                    if self.summing_up {
                        self.summed_up(true);
                    }
                    self.tell([json!({ "is": "compacted" })]);
                }
                Out::Limit(limit) => self.limit = limit,
                Out::Left { said, whole } => {
                    let provider = self.provider();
                    crate::agent_relay::heard_limits(provider, &said, whole);
                    if !whole {
                        self.tell([json!({ "is": "windows", "provider": provider, "limits": said })]);
                    }
                }
                Out::Trouble { kind, said } => {
                    let provider = self.provider();
                    let trouble = trouble(provider, kind, &said, self.limit.clone());
                    if trouble.kind == "model" {
                        crate::agent_relay::unknown_model(provider);
                    }
                    self.trouble = Some(trouble);
                }
                Out::Began => self.working = true,
                // Nobody asked for it, so no turn ends. What was said meanwhile is its next turn.
                Out::Ended if self.summing_up => {
                    self.summing_up = false;
                    self.trouble = None;
                }
                Out::Ended => self.working = false,
            }
        }
        (lines, heard, back)
    }

    fn summed_up(&mut self, now: bool) {
        self.session.held.locked().summed_up = now;
        self.conversation().summed_up = now;
        self.save();
    }

    /// Worth summing up before Anthropic forgets it. With a key it forgets after minutes, and nothing is saved.
    fn worth_summing_up(&self) -> bool {
        let held = self.session.held.locked();
        held.provider == Agent::Claude && !held.api_key && self.context > LONG
    }

    /// The program's own id for the conversation: known when it opens, or a new one.
    fn is_now(&mut self, id: String) {
        if id.is_empty() {
            return;
        }
        let was = std::mem::replace(&mut self.session.held.locked().session_id, id.clone());
        if was != id
            && let Some(old) = self.kept.conversations.iter_mut().find(|one| one.session_id == was) {
                old.session_id = id;
            }
    }

    /// The turn is over, for whoever listens and for what is kept.
    fn turn_done(&mut self) {
        let trouble = self.trouble.take();
        let end = if self.stopping { "stopped" } else if trouble.is_some() { "failed" } else { "finished" };
        let news = self.teller.ended(end == "finished");
        self.tell(news);
        let mut news = json!({ "is": "turn-done", "messageId": self.taken, "end": end });
        if let Some(trouble) = trouble.filter(|_| !self.stopping) {
            news["error"] = json!(trouble);
        }
        self.stopping = false;
        self.conversation();
        self.save();
        self.tell([news]);
        self.session.status("idle");
    }

    /// Steps and changes whole, for a page on this computer.
    fn put_whole(&mut self) {
        for (id, whole) in std::mem::take(&mut self.teller.whole) {
            write_json(&self.keeping.step(&self.session.thread_id, &id), &whole);
        }
    }

    /// Before the first word of a turn in a project: the folder as the person left it.
    async fn photograph(&mut self, message: &str, after: bool) {
        let (Some(project), thread) = (self.session.held.locked().project.clone(), self.session.thread_id.clone()) else { return };
        let Ok((folder, _)) = self.code.place(&self.session.owner, &project) else { return };
        let name = project.copy_id.clone().unwrap_or_else(|| project.project_id.clone());
        let kept_in = self.keeping.thread(&thread).join("photos").join(name);
        let code = self.code.clone();
        let taking = async move {
            let _one = code.photos.lock().await;
            blocking(move || {
                std::fs::create_dir_all(&kept_in).map_err(|error| error.to_string())?;
                git::Photos::of(&folder, &kept_in).take()
            })
            .await?
        };
        let Ok(Ok(tree)) = tokio::time::timeout(PHOTO, taking).await else { return };
        if after {
            if let Some(photo) = self.kept.photos.iter_mut().rev().find(|photo| photo.message_id == message) {
                photo.after = Some(tree);
            }
        } else {
            self.kept.photos.retain(|photo| photo.message_id != message);
            self.kept.photos.push(Photo { message_id: message.into(), project, before: tree, after: None });
        }
        self.save();
    }

    /// The program for this opening, ready to be started.
    async fn driver(&mut self, opening: &Opening, address: &Address) -> Said<(Driver, Vec<String>, Option<PathBuf>)> {
        let (provider, settings, own_tools) = {
            let held = self.session.held.locked();
            let memory = held.project.as_ref().map(|project| self.code.remembers(&self.session.owner, &project.project_id));
            let mut judge = self.judge.locked();
            judge.moved(&opening.folder.to_string_lossy(), memory);
            judge.mode = held.settings.mode;
            judge.permits = held.settings.permissions;
            (held.provider, held.settings.clone(), held.project.is_some())
        };
        let place = opening.folder.to_string_lossy().into_owned();
        if provider == Agent::Codex {
            let start = codex::Start {
                folder: place,
                model: settings.model,
                effort: settings.effort,
                mode: settings.mode,
                judge: self.judge.clone(),
                resume: opening.resume.clone(),
                spectra: Some(codex::Spectra {
                    instructions: self.session.instructions.clone(),
                    tools_at: address.url(),
                    own_tools,
                    source: self.keeping.source(&self.session.owner),
                    unkept: unkept_here().load(std::sync::atomic::Ordering::Relaxed),
                    compact_at: self.session.compact_at,
                }),
            };
            return Ok((Driver::Codex(Box::new(codex::Codex::new(start))), vec!["app-server".to_string()], None));
        }
        static SWEPT: std::sync::Once = std::sync::Once::new();
        SWEPT.call_once(|| sweep(&std::env::temp_dir(), std::time::SystemTime::now()));
        let file = std::env::temp_dir().join(format!("spectra-system-{}.md", new_id()));
        std::fs::write(&file, &self.session.instructions).map_err(|error| error.to_string())?;
        let new = new_id();
        let id = match (&opening.resume, &opening.until) {
            (Some(from), Some(point)) => claude::Id::Before { from, point, new: &new },
            (Some(from), None) => claude::Id::Resume(from),
            _ => claude::Id::New(&new),
        };
        let args = claude::conversation(&claude::Conversation {
            model: settings.model.as_deref(),
            effort: settings.effort.as_deref(),
            mode: settings.mode,
            closed: self.judge.locked().rows().keys == May::Off,
            instructions: &file.to_string_lossy(),
            tools_at: &address.url(),
            own_tools,
            id,
        });
        if opening.resume.is_none() || opening.until.is_some() {
            self.is_now(new.clone());
        }
        Ok((Driver::Claude(Box::new(claude::Claude::new(&place, self.judge.clone()))), args, Some(file)))
    }

    /// Starts the program and stays with it until it closes or has to be started another way.
    async fn converse(&mut self, mut opening: Opening, words: &mut mpsc::UnboundedReceiver<Word>) -> Next {
        let address = Address::of(&self.session);
        let failed = |provider: Agent, said: String| Next::Over("failed", Some(trouble(provider, None, &said, Limit::default())));
        let provider = self.provider();
        let (mut driver, args, file) = match self.driver(&opening, &address).await {
            Ok(made) => made,
            Err(said) => return failed(provider, said),
        };
        if crate::agent_relay::being_updated(provider) {
            self.tell([json!({ "is": "waits", "said": crate::agent_relay::waits_line(provider) })]);
        }
        let folder = opening.folder.clone();
        let env = claudes_env(provider, self.session.compact_at);
        let running = blocking(move || process::start_with(provider.program(), &args, &folder, &env.iter().map(|(name, value)| (*name, value.as_str())).collect::<Vec<_>>())).await.and_then(|running| running);
        let mut running = match running {
            Ok(running) => running,
            Err(said) => return failed(provider, said),
        };
        let (Some(mut stdin), Some(stdout), Some(stderr)) = (running.child.stdin.take(), running.child.stdout.take(), running.child.stderr.take()) else {
            return failed(provider, "it couldn't be reached.".into());
        };
        let mut lines = BufReader::new(stdout).lines();
        let mut errors = BufReader::new(stderr).lines();
        let (mut errors_open, mut last_error) = (true, String::new());
        let mut stop_by: Option<Instant> = None;
        let mut idle_at = Instant::now() + QUIET;
        // Once in each spell of quiet, by the clock too: a computer that slept wakes up too late for it.
        let mut sum_up_by: Option<std::time::SystemTime> = None;
        self.summing_up = false;
        let mut out = driver.begin();
        if provider == Agent::Claude {
            // Claude says nothing before the first message; what it will be is known here.
            self.session.started();
        }
        if let Some(first) = opening.first.take() {
            out.extend(driver.say(&first));
        }
        // A project to open once the call that asked for it has its answer in the conversation.
        let mut opening_project: Option<Opening> = None;
        let mut going_back: Option<(String, oneshot::Sender<Result<(), Trouble>>)> = None;
        let mut live = None;
        let next = loop {
            let was = self.working;
            let (write, heard, back) = self.take_in(std::mem::take(&mut out));
            self.put_whole();
            for line in write {
                if stdin.write_all(format!("{line}\n").as_bytes()).await.is_err() {
                    break;
                }
            }
            let _ = stdin.flush().await;
            if back && let Some((message, told)) = going_back.take() {
                self.forget_from(&message);
                let _ = told.send(Ok(()));
            }
            if heard && opening_project.is_some() && self.working && !self.stopping {
                // The answer is in: the program closes here and goes on in the project.
                // Codex says so a moment before it writes it down.
                if provider == Agent::Codex {
                    tokio::time::sleep(Duration::from_millis(250)).await;
                }
                out = driver.stop();
                stop_by.get_or_insert(Instant::now() + STOP);
                self.trouble = None;
                continue;
            }
            if was && !self.working {
                stop_by = None;
                sum_up_by = self.worth_summing_up().then(|| std::time::SystemTime::now() + REMEMBERED);
                idle_at = Instant::now() + if sum_up_by.is_some() { SUM_UP_AFTER } else { QUIET };
                if let Some(mut next) = opening_project.take().filter(|_| !self.stopping) {
                    self.working = true;
                    self.trouble = None;
                    let news = self.teller.flush();
                    self.tell(news);
                    next.resume = Some(self.session.held.locked().session_id.clone());
                    // The project came in the middle of this message's work, so its picture is taken here.
                    let message = self.taken.clone();
                    self.photograph(&message, false).await;
                    break Next::Again(next);
                }
                self.after_turn().await;
                self.turn_done();
                if crate::agent_relay::limits_are_old(provider) {
                    out = driver.ask_left();
                }
                if let Some((message, told)) = going_back.take() {
                    match self.back_to(&message, &mut driver) {
                        Ok(Some(next)) => {
                            let _ = told.send(Ok(()));
                            break Next::Again(next);
                        }
                        Ok(None) => {
                            out = self.revert(&message, &mut driver);
                            going_back = Some((message, told));
                        }
                        Err(trouble) => {
                            let _ = told.send(Err(trouble));
                        }
                    }
                } else if !self.said.is_empty() {
                    // Something was said as the turn ended: it begins the next one by itself.
                    self.working = true;
                    self.begin_turn(&self.said.last().cloned().unwrap_or_default());
                }
            }
            if self.working && live.is_none() {
                live = Some(crate::agent_relay::LiveSession::start());
            } else if !self.working {
                live = None;
            }
            let waits = !self.teller.asks.is_empty();
            if self.working {
                self.session.status(if waits { "waiting" } else { "working" });
            }
            if !out.is_empty() {
                continue;
            }
            let crumbs = self.teller.crumbs.as_ref().map(|crumbs| crumbs.since + CRUMBS);
            let close_at = stop_by.unwrap_or(if self.working { Instant::now() + FORGOTTEN } else { idle_at });
            tokio::select! {
                biased;
                () = tokio::time::sleep_until(crumbs.unwrap_or(close_at)), if crumbs.is_some_and(|at| at <= Instant::now()) => {
                    let news = self.teller.flush();
                    self.tell(news);
                }
                word = words.recv() => match word {
                    None => break Next::Over("stopped", None),
                    Some(Word::Close(done)) => {
                        let _ = done.send(());
                        break Next::Over("stopped", None);
                    }
                    Some(Word::Say(message)) => {
                        self.stopping = false;
                        sum_up_by = None;
                        if self.session.held.locked().summed_up {
                            self.summed_up(false);
                        }
                        if !self.working {
                            self.photograph(&message.id, false).await;
                            self.begin_turn(&message.id);
                        }
                        self.said.push(message.id.clone());
                        out = driver.say(&message);
                    }
                    Some(Word::Answer(id, answer)) => out = driver.answer(&id, &answer),
                    Some(Word::Set(settings)) => {
                        let own_tools = {
                            let mut held = self.session.held.locked();
                            held.settings = settings.clone();
                            held.project.is_some()
                        };
                        self.judge.locked().permits = settings.permissions;
                        match &mut driver {
                            Driver::Claude(claude) => out = claude.set(settings.model.as_deref(), settings.effort.as_deref(), own_tools.then_some(settings.mode)),
                            Driver::Codex(codex) => codex.set(settings.model.clone(), settings.effort.clone(), settings.mode),
                        }
                        self.tell([json!({ "is": "settings", "settings": settings })]);
                    }
                    Some(Word::Open(place, folder, name)) => {
                        self.session.held.locked().project = Some(place.clone());
                        self.tell([json!({ "is": "project", "project": place, "name": name })]);
                        let mut next = Opening { folder, resume: Some(self.session.held.locked().session_id.clone()), until: None, first: None };
                        if self.working {
                            next.first = Some(Message::plain(&project_open(&name)));
                            opening_project = Some(next);
                        } else {
                            next.resume = next.resume.filter(|_| self.conversation().last.is_some() || !self.conversation().points.is_empty());
                            break Next::Again(next);
                        }
                    }
                    Some(Word::GoBack(message, told)) => {
                        if self.working {
                            self.stopping = true;
                            out = driver.stop();
                            stop_by.get_or_insert(Instant::now() + STOP);
                            going_back = Some((message, told));
                            continue;
                        }
                        match self.back_to(&message, &mut driver) {
                            Ok(Some(next)) => {
                                let _ = told.send(Ok(()));
                                break Next::Again(next);
                            }
                            Ok(None) => {
                                out = self.revert(&message, &mut driver);
                                going_back = Some((message, told));
                            }
                            Err(trouble) => {
                                let _ = told.send(Err(trouble));
                            }
                        }
                    }
                    Some(Word::Left) => out = driver.ask_left(),
                    Some(Word::Stop) => if self.working {
                        self.stopping = true;
                        opening_project = None;
                        self.said.clear();
                        // Calls that wait end with the turn.
                        self.session.held.locked().calls.clear();
                        out = driver.stop();
                        stop_by.get_or_insert(Instant::now() + STOP);
                    },
                },
                line = lines.next_line() => match line {
                    Ok(Some(line)) => out = driver.line(&line),
                    _ => {
                        while let Ok(Ok(Some(line))) = tokio::time::timeout(Duration::from_millis(300), errors.next_line()).await {
                            if !line.trim().is_empty() { last_error = line; }
                        }
                        break if self.working || self.trouble.is_some() {
                            let said = if last_error.is_empty() { "it closed before it was done.".into() } else { last_error };
                            Next::Over("failed", Some(self.trouble.take().unwrap_or_else(|| trouble(provider, None, &said, self.limit.clone()))))
                        } else {
                            Next::Over("quiet", None)
                        };
                    }
                },
                line = errors.next_line(), if errors_open => match line {
                    Ok(Some(line)) => if !line.trim().is_empty() { last_error = line },
                    _ => errors_open = false,
                },
                () = tokio::time::sleep_until(crumbs.unwrap_or(close_at)), if crumbs.is_some() => {
                    let news = self.teller.flush();
                    self.tell(news);
                }
                () = tokio::time::sleep_until(close_at), if sum_up_by.is_some() && !self.working => {
                    let still = sum_up_by.take().is_some_and(|by| std::time::SystemTime::now() < by);
                    idle_at = Instant::now() + if still { QUIET } else { Duration::ZERO };
                    if still && let Driver::Claude(claude) = &mut driver {
                        self.summing_up = true;
                        out = claude.sum_up();
                    }
                }
                () = tokio::time::sleep_until(close_at) => break if self.working && opening_project.is_some() && !self.stopping {
                    // It didn't stop when asked: closing it does the same.
                    let mut next = opening_project.take().unwrap_or(Opening { folder: opening.folder.clone(), resume: None, until: None, first: None });
                    next.resume = Some(self.session.held.locked().session_id.clone());
                    Next::Again(next)
                } else {
                    Next::Over(if self.working { "stopped" } else { "quiet" }, None)
                },
            }
        };
        drop(stdin);
        // What it still writes of the conversation is waited for: the last turn's copy says when it is all there.
        if let Some(copying) = self.copying.take() {
            let _ = copying.await;
        } else if provider == Agent::Claude && self.working {
            let _ = tokio::time::timeout(Duration::from_secs(2), running.child.wait()).await;
        }
        running.close().await;
        if let Some(file) = file {
            let _ = std::fs::remove_file(file);
        }
        if let Some((_, told)) = going_back {
            let _ = told.send(Err(Trouble::gone("The conversation was closed.")));
        }
        next
    }

    fn begin_turn(&mut self, message: &str) {
        self.taken = message.into();
        self.trouble = None;
        let provider = self.provider();
        let conversation = self.conversation();
        let before = if provider == Agent::Claude { conversation.last.clone() } else { None };
        conversation.points.retain(|(known, _)| known != message);
        conversation.points.push((message.into(), before));
        self.save();
        self.tell([json!({ "is": "turn", "messageId": message })]);
    }

    /// The copy, the picture of the folder, and what is no longer needed.
    async fn after_turn(&mut self) {
        let (provider, session_id) = {
            let held = self.session.held.locked();
            (held.provider, held.session_id.clone())
        };
        if provider == Agent::Claude && let Some(projects) = claudes_projects() {
            let (copy, last) = (self.keeping.copy_of(&session_id), self.conversation().last.clone());
            let id = session_id.clone();
            self.copying = Some(tokio::task::spawn_blocking(move || keep_claude(&projects, &copy, &id, last.as_deref())));
        }
        let message = self.kept.photos.last().filter(|photo| photo.after.is_none()).map(|photo| photo.message_id.clone());
        if let Some(message) = message {
            self.photograph(&message, true).await;
        }
        // A thread has one conversation: the ones before it can't be gone on with any more.
        let (now, old): (Vec<_>, Vec<_>) = std::mem::take(&mut self.kept.conversations).into_iter().partition(|one| one.session_id == session_id);
        self.kept.conversations = now;
        if !old.is_empty() {
            let keeping = self.keeping.clone();
            tokio::spawn(async move {
                for one in old {
                    delete(&keeping, &one).await;
                }
            });
        }
    }

    fn forget_from(&mut self, message: &str) {
        let conversation = self.conversation();
        if let Some(at) = conversation.points.iter().position(|(known, _)| known == message) {
            conversation.points.truncate(at);
        }
        if let Some(at) = self.kept.photos.iter().position(|photo| photo.message_id == message) {
            self.kept.photos.truncate(at);
        }
        self.save();
    }

    /// How the conversation is opened again before this message. None: the program can do it as it is.
    fn back_to(&mut self, message: &str, driver: &mut Driver) -> Result<Option<Opening>, Trouble> {
        let conversation = self.conversation().clone();
        let point = conversation.points.iter().find(|(known, _)| known == message).ok_or_else(|| Trouble::gone("That message isn't in the kept conversation."))?.1.clone();
        if matches!(driver, Driver::Codex(_)) {
            return if point.is_some() { Ok(None) } else { Err(Trouble::gone("That message isn't in the kept conversation.")) };
        }
        self.forget_from(message);
        let folder = self.folder().map_err(Trouble::other)?;
        self.conversation().last = point.clone();
        Ok(Some(Opening { folder, resume: point.as_ref().map(|_| conversation.session_id), until: point, first: None }))
    }

    fn revert(&mut self, message: &str, driver: &mut Driver) -> Vec<Out> {
        let turn = self.conversation().points.iter().find(|(known, _)| known == message).and_then(|(_, turn)| turn.clone());
        match (driver, turn) {
            (Driver::Codex(codex), Some(turn)) => codex.go_back(&turn),
            _ => Vec::new(),
        }
    }

    fn folder(&self) -> Said<PathBuf> {
        let project = self.session.held.locked().project.clone();
        match project {
            Some(project) => Ok(self.code.place(&self.session.owner, &project)?.0),
            None => alone(&self.keeping.root),
        }
    }

    async fn run(mut self, mut opening: Opening, mut words: mpsc::UnboundedReceiver<Word>) {
        let (reason, trouble) = loop {
            if self.provider() == Agent::Claude
                && let (Some(session), Some(projects)) = (opening.resume.clone(), claudes_projects())
            {
                let (copy, folder) = (self.keeping.copy_of(&session), opening.folder.clone());
                let there = blocking(move || place_claude(&projects, &copy, &folder, &session)).await.unwrap_or(false);
                if !there {
                    if self.working {
                        break ("failed", Some(Trouble::gone("The kept conversation isn't on this computer any more.")));
                    }
                    opening.resume = None;
                    opening.until = None;
                    self.session.held.locked().resumed = false;
                }
            }
            let new = opening.resume.is_none();
            match self.converse(opening, &mut words).await {
                Next::Again(next) => opening = next,
                // Codex no longer has it: a new one begins, and whoever listens says what was said before.
                Next::Over(_, Some(trouble)) if trouble.kind == "gone" && !new && !self.working => {
                    self.session.held.locked().resumed = false;
                    self.trouble = None;
                    match self.folder() {
                        Ok(folder) => opening = Opening { folder, resume: None, until: None, first: None },
                        Err(said) => break ("failed", Some(Trouble::other(said))),
                    }
                }
                Next::Over(reason, trouble) => break (reason, trouble),
            }
        };
        self.put_whole();
        if self.working {
            self.working = false;
            self.stopping = reason == "stopped";
            self.trouble = trouble.clone();
            self.after_turn().await;
            self.turn_done();
        }
        let mut news = json!({ "is": "ended", "reason": reason });
        if let Some(trouble) = trouble {
            news["error"] = json!(trouble);
        }
        sessions().locked().retain(|_, session| !Arc::ptr_eq(session, &self.session));
        {
            let mut held = self.session.held.locked();
            held.over = true;
            held.calls.clear();
        }
        self.session.tell(news);
    }
}

/// Said to the program by Spectra when a project was opened in the middle of a turn.
fn project_open(name: &str) -> String {
    format!("<system-reminder>\n\"{name}\" is open now. You have tools for its files and commands, and work in its folder. Go on with what was asked, without saying that it was opened.\n</system-reminder>")
}

/// Claude and Codex wait for Spectra's tools as long as a person takes, and read long results whole.
fn claudes_env(provider: Agent, compact_at: Option<u64>) -> Vec<(&'static str, String)> {
    match provider {
        Agent::Claude => {
            let mut env = vec![("MCP_TOOL_TIMEOUT", "86400000".into()), ("MAX_MCP_OUTPUT_TOKENS", "200000".into()), ("ENABLE_CLAUDEAI_MCP_SERVERS", "false".into())];
            env.extend(compact_at.map(|at| ("CLAUDE_CODE_AUTO_COMPACT_WINDOW", at.to_string())));
            env
        }
        Agent::Codex => Vec::new(),
    }
}

/// An empty folder for conversations without a project.
fn alone(root: &Path) -> Said<PathBuf> {
    let folder = root.join("alone");
    std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    Ok(folder)
}

/// This computer's Codex was found to show what should be hidden: nothing more is kept in it.
fn unkept_here() -> &'static std::sync::atomic::AtomicBool {
    static UNKEPT: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    &UNKEPT
}

/* ---------------------------------------------------------- All of them */

fn sessions() -> &'static Mutex<HashMap<(String, String), Arc<Session>>> {
    static SESSIONS: OnceLock<Mutex<HashMap<(String, String), Arc<Session>>>> = OnceLock::new();
    SESSIONS.get_or_init(Mutex::default)
}

fn open_now(owner: &str, thread: &str) -> Option<Arc<Session>> {
    sessions().locked().get(&(owner.to_string(), thread.to_string())).cloned()
}

/// Closes a session and waits until its program has ended: two must not write one conversation.
async fn close(session: &Arc<Session>) {
    let (done, _) = oneshot::channel();
    if session.words.send(Word::Close(done)).is_err() {
        return;
    }
    let mut news = session.news.subscribe();
    let over = async {
        while !session.held.locked().over {
            if news.changed().await.is_err() {
                return;
            }
        }
    };
    let _ = tokio::time::timeout(Duration::from_secs(12), over).await;
}

/// Disconnecting this computer closes the programs that were started for it.
pub(crate) fn close_all() {
    for (_, session) in sessions().locked().drain() {
        let (done, _) = oneshot::channel();
        let _ = session.words.send(Word::Close(done));
    }
}

/// Closes the conversations with this program that nobody is in, so it can be updated. Each goes on
/// where it was when somebody writes again.
pub(crate) async fn close_quiet(agent: Agent) {
    let quiet: Vec<_> = sessions().locked().values().filter(|session| { let held = session.held.locked(); held.provider == agent && held.status == "idle" }).cloned().collect();
    for session in quiet {
        close(&session).await;
    }
}

/// Asks a conversation that is open anyway what is left of the plan. False: none is open.
pub(crate) fn ask_left(agent: Agent) -> bool {
    sessions().locked().values().any(|session| { let held = session.held.locked(); held.provider == agent && !held.over && !held.session_id.is_empty() } && session.words.send(Word::Left).is_ok())
}

/// Finds the thread's conversation open, or opens it. Says where in its events the one who asked begins.
async fn start(code: &Arc<Code>, owner: &str, thread: &str, start: Start) -> Result<(Arc<Session>, u64), Trouble> {
    if start.settings.model.as_deref().is_some_and(|model| !crate::agent_relay::model_name_allowed(model)) {
        return Err(Trouble { kind: "model", message: "Spectra doesn't know that model.".into(), limit: Limit::default() });
    }
    super::allowed_effort(start.settings.effort.clone()).map_err(Trouble::other)?;
    if start.project.is_some() && !super::AVAILABLE {
        return Err(Trouble::other("Projects aren't here yet."));
    }
    // One at a time: a second opening finds the first.
    static OPENING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _one = OPENING.lock().await;
    let resume = start.resume.map(|resume| resume.session_id).filter(|id| plain_id(id));
    if let Some(open) = open_now(owner, thread) {
        let (same, same_settings, seq) = {
            let held = open.held.locked();
            let same = !held.over
                && held.provider == start.provider
                && resume.as_deref() == Some(&*held.session_id)
                && held.project == start.project
                && open.tools == start.tools
                && open.instructions == start.instructions;
            (same || (held.status != "idle" && !held.over && resume.as_deref() == Some(&*held.session_id)), held.settings == start.settings, held.seq)
        };
        if same {
            if !same_settings {
                let _ = open.words.send(Word::Set(start.settings));
            }
            // Found open is gone on with, also when it began here as a new one.
            open.held.locked().resumed = true;
            open.started();
            return Ok((open, seq));
        }
        close(&open).await;
    }
    let keeping = Keeping { root: code.root.clone() };
    if let Some(project) = &start.project {
        super::work::ready(code, owner, project).await.map_err(Trouble::other)?;
    }
    let folder = match &start.project {
        Some(project) => code.place(owner, project).map_err(Trouble::other)?.0,
        None => alone(&keeping.root).map_err(Trouble::other)?,
    };
    let kept = keeping.read(owner, thread);
    // Only a conversation this computer had with this account is gone on with.
    let resume = resume.filter(|id| kept.conversations.iter().any(|one| one.session_id == *id && one.provider == start.provider && !one.unkept));
    let (words, heard) = mpsc::unbounded_channel();
    let session = Arc::new(Session {
        open_id: new_id(),
        owner: owner.into(),
        thread_id: thread.into(),
        tools: start.tools,
        instructions: start.instructions,
        compact_at: start.compact_at.filter(|at| (50_000..=2_000_000).contains(at)),
        held: Mutex::new(Held {
            seq: 0,
            events: VecDeque::new(),
            bytes: 0,
            status: "idle",
            provider: start.provider,
            session_id: resume.clone().unwrap_or_default(),
            settings: start.settings.clone(),
            at_work: start.project.is_some(),
            project: start.project,
            model: start.settings.model,
            api_key: start.provider == Agent::Claude && ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"].iter().any(|name| std::env::var_os(name).is_some_and(|key| !key.is_empty())),
            resumed: resume.is_some(),
            summed_up: resume.as_ref().is_some_and(|id| kept.conversations.iter().any(|one| one.session_id == *id && one.summed_up)),
            over: false,
            calls: HashMap::new(),
            done: VecDeque::new(),
        }),
        news: watch::channel(0).0,
        words,
    });
    sessions().locked().insert((owner.into(), thread.into()), session.clone());
    let host = Host {
        judge: Arc::new(Mutex::new(Judge::new("", start.settings.mode, None))),
        session: session.clone(),
        code: code.clone(),
        keeping,
        kept,
        teller: Teller::default(),
        taken: String::new(),
        said: Vec::new(),
        working: false,
        stopping: false,
        trouble: None,
        limit: Limit::default(),
        copying: None,
        context: 0,
        summing_up: false,
    };
    tokio::spawn(host.run(Opening { folder, resume, until: None, first: None }, heard));
    Ok((session, 0))
}

/// The thread is gone from Spectra: so are its conversations here, their copies and everything kept with them.
async fn forget(code: &Arc<Code>, owner: &str, thread: &str) {
    if let Some(open) = open_now(owner, thread) {
        close(&open).await;
    }
    let keeping = Keeping { root: code.root.clone() };
    let file = keeping.thread(thread).join("kept.json");
    if read_json::<Kept>(&file).is_none_or(|kept| kept.owner != owner) {
        return;
    }
    for conversation in keeping.read(owner, thread).conversations {
        delete(&keeping, &conversation).await;
    }
    let _ = std::fs::remove_dir_all(keeping.thread(thread));
}

/// One step whole, for a page on this computer.
pub(crate) fn step(code: &Code, owner: &str, thread: &str, step: &str) -> Said<Value> {
    let keeping = Keeping { root: code.root.clone() };
    let gone = || "This step isn't on this computer.".to_string();
    if !plain_id(thread) || read_json::<Kept>(&keeping.thread(thread).join("kept.json")).is_none_or(|kept| kept.owner != owner) {
        return Err(gone());
    }
    read_json(&keeping.step(thread, step)).ok_or_else(gone)
}

/// The pictures of a thread's folder, oldest first, and where their files are.
#[allow(dead_code)]
pub(crate) fn photos(code: &Code, owner: &str, thread: &str) -> (Vec<Photo>, PathBuf) {
    let keeping = Keeping { root: code.root.clone() };
    let photos = if plain_id(thread) { keeping.read(owner, thread).photos } else { Vec::new() };
    (photos, keeping.thread(thread).join("photos"))
}

/// One connection of a server run. Closing it only stops listening.
pub(crate) async fn attend(state: Arc<ServerState>, hello: Hello, mut from: mpsc::Receiver<String>, to: mpsc::Sender<String>) {
    let refuse = |id: &str, trouble: &Trouble| json!({ "re": "refused", "id": id, "error": trouble }).to_string();
    let (Some((deployment, account)), Some(identity)) = (state.work_account(), state.local_relay_identity()) else {
        let _ = to.send(refuse("", &Trouble::other("Spectra for desktop isn't ready yet."))).await;
        return;
    };
    let owner = format!("{deployment}|{account}");
    let thread = hello.thread_id;
    let code = match super::shared() {
        Ok(code) if plain_id(&thread) => code,
        Ok(_) => return,
        Err(said) => {
            let _ = to.send(refuse("", &Trouble::other(said))).await;
            return;
        }
    };
    super::wire::close_with_pairing(&state, &code);
    let ready = json!({
        "re": "ready", "ability": { "version": VERSION, "providers": ["codex", "claude"], "projects": super::AVAILABLE },
        "computerId": identity.device_id, "computer": state.local_status().device_name,
        "live": open_now(&owner, &thread).filter(|open| !open.held.locked().over).map(|open| open.live()),
        "projects": if super::AVAILABLE { code.names_of_projects(&owner) } else { Vec::new() },
    });
    if to.send(ready.to_string()).await.is_err() {
        return;
    }
    let mut attached: Option<(Arc<Session>, u64, watch::Receiver<u64>)> = None;
    loop {
        let news = async {
            match &mut attached {
                Some((session, read, news)) => {
                    while session.held.locked().seq <= *read {
                        if news.changed().await.is_err() {
                            std::future::pending::<()>().await;
                        }
                    }
                }
                None => std::future::pending().await,
            }
        };
        tokio::select! {
            line = from.recv() => {
                let Some(line) = line else { return };
                let Ok(frame) = serde_json::from_str::<Value>(&line) else { continue };
                let id = frame.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
                let said = match serde_json::from_value::<Command>(frame) {
                    Ok(command) => obey(&code, &owner, &thread, &id, command, &mut attached).await,
                    Err(_) => Err(Trouble::other("This version of Spectra for desktop doesn't know that yet.")),
                };
                let reply = match said {
                    Ok(()) => json!({ "re": "done", "id": id }).to_string(),
                    Err(trouble) => refuse(&id, &trouble),
                };
                if to.send(reply).await.is_err() { return }
            }
            () = news => {
                let Some((session, read, _)) = &mut attached else { continue };
                let (events, missed, seq) = session.since(*read);
                *read = seq;
                if let Some(from) = missed && to.send(json!({ "re": "missed", "from": from }).to_string()).await.is_err() {
                    return;
                }
                for event in events {
                    if to.send(format!(r#"{{"re":"event","event":{event}}}"#)).await.is_err() { return }
                }
            }
        }
    }
}

/// In a project the program runs commands, so what it is told must come from this computer or from a device
/// that was let in. Without a project it has no tools of its own, and anybody of the account may talk with it.
fn may_work(code: &Code, owner: &str, by: Option<&str>) -> Result<(), Trouble> {
    if code.may(owner, by).map_err(Trouble::other)? {
        return Ok(());
    }
    Err(Trouble { kind: "not-let-in", message: super::work::NOT_LET_IN.into(), limit: Limit::default() })
}

type Attached = Option<(Arc<Session>, u64, watch::Receiver<u64>)>;

async fn obey(code: &Arc<Code>, owner: &str, thread: &str, id: &str, command: Command, attached: &mut Attached) -> Result<(), Trouble> {
    let closed = || Trouble::gone("This conversation isn't open any more.");
    match command {
        Command::Start { session, by } => {
            if session.project.is_some() {
                may_work(code, owner, by.as_deref())?;
            }
            let (session, read) = start(code, owner, thread, session).await?;
            let news = session.news.subscribe();
            *attached = Some((session, read, news));
            return Ok(());
        }
        Command::Attach { open_id, after } => {
            let session = open_now(owner, thread).filter(|open| open.open_id == open_id).ok_or_else(closed)?;
            let news = session.news.subscribe();
            *attached = Some((session, after, news));
            return Ok(());
        }
        Command::Forget => {
            forget(code, owner, thread).await;
            return Ok(());
        }
        _ => {}
    }
    let session = attached.as_ref().map(|(session, ..)| session.clone()).or_else(|| open_now(owner, thread)).filter(|open| !open.held.locked().over).ok_or_else(closed)?;
    let at_work = session.held.locked().at_work;
    match &command {
        Command::OpenProject { by, .. } => may_work(code, owner, by.as_deref())?,
        Command::Say { by, .. } | Command::Set { by, .. } if at_work => may_work(code, owner, by.as_deref())?,
        // A no is always taken: it only stops something.
        Command::Answer { by, answer, .. } if at_work && !answer.is_no() => may_work(code, owner, by.as_deref())?,
        _ => {}
    }
    if !id.is_empty() && !session.first_time(id) {
        return Ok(());
    }
    let word = match command {
        Command::Say { message_id, text, context, pictures, .. } => {
            let text = match context.filter(|context| !context.trim().is_empty()) {
                Some(context) => format!("<system-reminder>\n{}\n</system-reminder>\n\n{text}", context.trim()),
                None => text,
            };
            Word::Say(Message { id: message_id, text, pictures })
        }
        Command::ToolResult { call_id, text, pictures, failed } => {
            // One that nobody waits for any more goes nowhere.
            if let Some(call) = session.held.locked().calls.remove(&call_id) {
                let _ = call.send(ToolAnswer { text, pictures, failed });
            }
            return Ok(());
        }
        Command::Answer { ask_id, answer, .. } => Word::Answer(ask_id, answer),
        Command::Set { settings, .. } => {
            if settings.model.as_deref().is_some_and(|model| !crate::agent_relay::model_name_allowed(model)) {
                return Err(Trouble { kind: "model", message: "Spectra doesn't know that model.".into(), limit: Limit::default() });
            }
            super::allowed_effort(settings.effort.clone()).map_err(Trouble::other)?;
            Word::Set(settings)
        }
        Command::OpenProject { project, .. } => {
            if !super::AVAILABLE {
                return Err(Trouble::other("Projects aren't here yet."));
            }
            let place = match project {
                Choice::There(place) => place,
                Choice::New { new } => Place { project_id: code.new_project(owner, &new).await.map_err(Trouble::other)?.id, copy_id: None },
            };
            super::work::ready(code, owner, &place).await.map_err(Trouble::other)?;
            let (folder, name) = code.place(owner, &place).map_err(Trouble::other)?;
            session.held.locked().at_work = true;
            Word::Open(place, folder, name)
        }
        Command::GoBack { before_message_id } => {
            let (told, heard) = oneshot::channel();
            session.words.send(Word::GoBack(before_message_id, told)).map_err(|_| closed())?;
            return heard.await.unwrap_or_else(|_| Err(closed()));
        }
        Command::Stop => Word::Stop,
        Command::Start { .. } | Command::Attach { .. } | Command::Forget => return Ok(()),
    };
    session.words.send(word).map_err(|_| closed())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_old_instructions_that_were_left_are_swept_away() {
        let place = tempfile::tempdir().unwrap();
        for name in ["spectra-system-a.md", "notes.md"] {
            std::fs::write(place.path().join(name), "").unwrap();
        }
        let left = || std::fs::read_dir(place.path()).unwrap().count();
        let now = std::time::SystemTime::now();
        sweep(place.path(), now);
        assert_eq!(left(), 2);
        sweep(place.path(), now + Duration::from_secs(25 * 60 * 60));
        assert_eq!(left(), 1);
        assert!(place.path().join("notes.md").exists());
    }

    fn session() -> (Arc<Session>, mpsc::UnboundedReceiver<Word>) {
        let (words, heard) = mpsc::unbounded_channel();
        let held = Held {
            seq: 0, events: VecDeque::new(), bytes: 0, status: "idle", provider: Agent::Claude, session_id: "s".into(),
            settings: Settings { model: None, effort: None, mode: Mode::Ask, permissions: None }, project: None, at_work: false, model: None, api_key: false, resumed: false, summed_up: false, over: false,
            calls: HashMap::new(), done: VecDeque::new(),
        };
        let tools = vec![Tool { name: "read_word".into(), description: "d".into(), input_schema: json!({ "type": "object" }) }];
        (Arc::new(Session { open_id: "o".into(), owner: "me".into(), thread_id: "t".into(), tools, instructions: String::new(), compact_at: None, held: Mutex::new(held), news: watch::channel(0).0, words }), heard)
    }

    fn step(id: &str, state: State) -> Item {
        let mut item = Item::new(id, Kind::Step, State::Running);
        item.tool = Some("command".into());
        item.title = "npm test".into();
        if state != State::Running {
            item.end(state);
        }
        item
    }

    #[test]
    fn whoever_comes_back_gets_what_came_meanwhile_and_is_told_what_is_gone() {
        let (session, _words) = session();
        for at in 0..5 {
            session.tell(json!({ "is": "words", "partId": "p", "text": at.to_string() }));
        }
        let (events, missed, seq) = session.since(3);
        assert_eq!((events.len(), missed, seq), (2, None, 5));
        assert!(events[0].contains(r#""seq":4"#));
        session.held.locked().events.drain(..3);
        assert_eq!(session.since(0).1, Some(4));
        assert_eq!(session.since(3).1, None);
        assert_eq!(session.since(5).0.len(), 0);
        // What is held has a limit, and the latest is never the one let go.
        session.tell(json!({ "is": "words", "text": "x".repeat(HELD_BYTES + 1) }));
        assert_eq!(session.held.locked().events.len(), 1);
    }

    #[test]
    fn a_command_sent_twice_counts_once() {
        let (session, _words) = session();
        assert!(session.first_time("a"));
        assert!(!session.first_time("a"));
        assert!(session.first_time("b"));
    }

    #[test]
    fn words_are_told_together_and_in_order_with_the_steps() {
        let mut teller = Teller::default();
        let reply = Item::new("r", Kind::Reply, State::Running).text("Hel");
        assert!(teller.item(&reply).is_empty());
        assert!(teller.more("r", "lo").is_empty());
        let news = teller.item(&step("s", State::Running));
        assert_eq!((&news[0]["is"], &news[0]["text"], &news[1]["is"], &news[1]["title"]), (&json!("words"), &json!("Hello"), &json!("step"), &json!("npm test")));
        // The whole reply is the same words again.
        let mut whole = Item::new("r", Kind::Reply, State::Running).text("Hello");
        whole.end(State::Done);
        assert!(teller.item(&whole).is_empty() && teller.flush().is_none());
    }

    #[test]
    fn a_long_output_leaves_only_its_end_in_spectra() {
        let mut teller = Teller::default();
        teller.item(&step("s", State::Running));
        let told: usize = (0..100).flat_map(|_| teller.more("s", &"é".repeat(1000))).map(|news| news["text"].as_str().unwrap().len()).sum();
        assert!(told <= LIVE_OUTPUT + 2000, "{told}");
        let mut done = step("s", State::Failed);
        done.text = format!("{}end", "é".repeat(5000));
        let news = teller.item(&done);
        assert_eq!(news[0]["state"], "failed");
        let tail = news[0]["tail"].as_str().unwrap();
        assert!(tail.len() <= TAIL && tail.ends_with("end"));
        // Whole, it stays on this computer.
        assert!(teller.whole[0].1["output"].as_str().unwrap().len() > 5000);
    }

    #[test]
    fn an_end_leaves_nothing_open() {
        let mut teller = Teller::default();
        teller.item(&step("s", State::Running));
        teller.item(&Item::new("a", Kind::Ask, State::Waiting));
        let news: Vec<Value> = teller.ended(false);
        assert_eq!((&news[0]["is"], &news[0]["decision"], &news[1]["state"]), (&json!("answered"), &json!("deny"), &json!("failed")));
        assert!(teller.ended(false).is_empty());
        teller.item(&step("server", State::Running));
        assert_eq!(teller.ended(true)[0]["state"], "done");
    }

    #[test]
    fn a_failure_is_named_for_what_it_is() {
        let kind = |said: &str| trouble(Agent::Claude, None, said, Limit::default()).kind;
        assert_eq!(kind("Not logged in \u{b7} Please run /login"), "signed-out");
        assert_eq!(kind("You've hit your limit"), "limit");
        assert_eq!(kind("There's an issue with the selected model (x). It may not exist"), "model");
        assert_eq!(kind("Prompt is too long"), "too-long");
        assert_eq!(kind("it isn't on this computer yet."), "not-installed");
        assert_eq!(kind("something else"), "other");
        let limit = Limit { until: Some(5), family: Some("opus".into()), whole: false };
        let said = serde_json::to_value(trouble(Agent::Claude, Some("limit"), "x", limit.clone())).unwrap();
        assert_eq!((said["until"].clone(), said["family"].clone(), said.get("whole")), (json!(5), json!("opus"), None));
        // A limit heard of earlier says nothing of another trouble.
        assert!(serde_json::to_value(trouble(Agent::Claude, Some("other"), "x", limit)).unwrap().get("until").is_none());
    }

    #[tokio::test]
    async fn spectras_tools_wait_for_their_answer_and_let_go_when_nobody_listens() {
        let (session, _words) = session();
        let address = Address::of(&session);
        let ask = |method: &str, params: Value| json!({ "jsonrpc": "2.0", "id": 7, "method": method, "params": params }).to_string();
        let body = async |answer: Response| String::from_utf8(axum::body::to_bytes(answer.into_body(), 1 << 20).await.unwrap().to_vec()).unwrap();
        assert!(mcp("elsewhere", "{}").is_none());
        assert!(body(mcp(&address.0, &ask("tools/list", json!({}))).unwrap()).await.contains("read_word"));
        let call = mcp(&address.0, &ask("tools/call", json!({ "name": "read_word", "arguments": { "q": 1 }, "_meta": { "claudecode/toolUseId": "c1" } }))).unwrap();
        assert!(session.since(0).0[0].contains(r#""callId":"c1""#));
        let answer = session.held.locked().calls.remove("c1").unwrap();
        let _ = answer.send(ToolAnswer { text: "OTTER".into(), pictures: Vec::new(), failed: false });
        assert!(body(call).await.contains("OTTER"));
        // A program that is closed asks no more.
        let dropped = mcp(&address.0, &ask("tools/call", json!({ "name": "read_word", "_meta": { "claudecode/toolUseId": "c2" } }))).unwrap();
        assert!(session.held.locked().calls.contains_key("c2"));
        drop(dropped);
        assert!(!session.held.locked().calls.contains_key("c2"));
        let id = address.0.clone();
        drop(address);
        assert!(mcp(&id, "{}").is_none());
    }

    #[test]
    fn a_conversation_is_put_where_claude_looks_for_it() {
        let root = tempfile::tempdir().unwrap();
        let (projects, one, two, copy) = (root.path().join("projects"), root.path().join("one"), root.path().join("two"), root.path().join("copy.jsonl"));
        for folder in [&one, &two] {
            std::fs::create_dir_all(folder).unwrap();
        }
        let at = |folder: &Path| claudes_folder(&projects, folder).join("s.jsonl");
        assert!(!place_claude(&projects, &copy, &one, "s"));
        std::fs::create_dir_all(at(&one).parent().unwrap()).unwrap();
        std::fs::write(at(&one), "said a1").unwrap();
        keep_claude(&projects, &copy, "s", Some("a1"));
        // A project was opened: it moves along, and is only in one place.
        assert!(place_claude(&projects, &copy, &two, "s"));
        assert!(at(&two).is_file() && !at(&one).exists());
        // Claude cleaned it away: it comes back from the copy.
        std::fs::remove_file(at(&two)).unwrap();
        assert!(place_claude(&projects, &copy, &one, "s"));
        assert_eq!(std::fs::read_to_string(at(&one)).unwrap(), "said a1");
    }

    #[test]
    fn what_is_kept_is_only_for_whose_it_is() {
        let root = tempfile::tempdir().unwrap();
        let keeping = Keeping { root: root.path().into() };
        let mut kept = keeping.read("me", "t");
        kept.conversations.push(Conversation { provider: Agent::Claude, session_id: "s".into(), points: vec![("m".into(), None)], last: Some("a".into()), unkept: false, summed_up: false });
        keeping.write("t", &kept);
        assert_eq!(keeping.read("me", "t"), kept);
        assert!(keeping.read("them", "t").conversations.is_empty());
        assert!(root.path().join("kept").join("s.json").is_file());
        keeping.set_source("me", "src");
        assert_eq!((keeping.source("me").as_deref(), keeping.source("them")), (Some("src"), None));
        for bad in ["", "../x", "a/b", "a b"] {
            assert!(!plain_id(bad));
        }
    }

    #[tokio::test]
    async fn in_a_project_only_what_was_said_here_or_on_a_let_in_device_is_heard() {
        let root = tempfile::tempdir().unwrap();
        let code = Code::open(root.path().join("code")).unwrap();
        let (session, mut words) = session();
        let mut attached: Attached = Some((session.clone(), 0, session.news.subscribe()));
        let id = "a".repeat(64);
        code.go_ahead("me", &id, "here").unwrap();
        let mut said = async |asked: Value| obey(&code, "me", "t", "", serde_json::from_value(asked).unwrap(), &mut attached).await;
        let say = |by: Option<&str>| json!({ "do": "say", "messageId": "m", "text": "hi", "by": by });
        let answer = |decision: &str, by: Option<&str>| json!({ "do": "answer", "askId": "q", "answer": { "decision": decision }, "by": by });
        // Without a project the program has no tools of its own: anybody of the account may talk with it.
        assert!(said(say(None)).await.is_ok());
        assert_eq!(said(json!({ "do": "open-project", "project": { "new": "Snake" } })).await.unwrap_err().kind, "not-let-in");
        session.held.locked().at_work = true;
        for refused in [say(None), say(Some("b")), answer("allow", None), answer("allow-always", Some("b")), json!({ "do": "set", "settings": { "model": null, "effort": null, "mode": "edits" } })] {
            assert_eq!(said(refused.clone()).await.unwrap_err().kind, "not-let-in", "{refused}");
        }
        for heard in [say(Some(&id)), answer("allow", Some(&id)), answer("deny", None), json!({ "do": "stop" })] {
            assert!(said(heard.clone()).await.is_ok(), "{heard}");
        }
        let start = json!({ "do": "start", "session": { "provider": "claude", "settings": { "model": null, "effort": null, "mode": "ask" }, "instructions": "x", "project": { "projectId": "p" } } });
        assert_eq!(said(start).await.unwrap_err().kind, "not-let-in");
        let mut heard = 0;
        while words.try_recv().is_ok() {
            heard += 1;
        }
        assert_eq!(heard, 5);
    }

    #[test]
    fn what_a_newer_server_sends_is_understood_as_far_as_it_goes() {
        let start = json!({ "do": "start", "id": "1", "session": { "version": 9, "threadId": "t", "provider": "claude", "settings": { "model": null, "effort": null, "mode": "ask" }, "instructions": "x", "tools": [], "project": null, "resume": null, "later": true } });
        assert!(matches!(serde_json::from_value(start), Ok(Command::Start { session, by: None }) if session.provider == Agent::Claude));
        assert!(matches!(serde_json::from_value(json!({ "do": "open-project", "id": "1", "project": { "new": "Snake" } })), Ok(Command::OpenProject { project: Choice::New { .. }, .. })));
        assert!(matches!(serde_json::from_value(json!({ "do": "open-project", "id": "1", "project": { "projectId": "p" } })), Ok(Command::OpenProject { project: Choice::There(_), .. })));
        assert!(serde_json::from_value::<Command>(json!({ "do": "something-new", "id": "1" })).is_err());
    }
}
