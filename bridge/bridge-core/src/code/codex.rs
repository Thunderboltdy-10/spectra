//! Codex through its own `codex app-server`, the interface OpenAI documents for
//! apps like this one. What it prints becomes items, and what it wants to do
//! waits for the person. Checked against Codex 0.180.0.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::{Arc, Mutex};

use serde_json::{Value, json};

use super::judge::{Finding, Judge, Shell};
use crate::locks::Locked;
use super::model::{Answer, Ask, Decision, FileEdit, Item, Kind, Limit, Message, Mode, Out, State, Usage, kept, new_id, short_path};

pub struct Start {
    pub folder: String,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub mode: Mode,
    pub judge: Arc<Mutex<Judge>>,
    pub resume: Option<String>,
    /// Set for a conversation of a Spectra thread.
    pub spectra: Option<Spectra>,
}

/// What a conversation of a Spectra thread has besides.
pub struct Spectra {
    pub instructions: String,
    /// Where Spectra's tools answer, on this computer.
    pub tools_at: String,
    /// Its own tools for files and commands: only once a project is open.
    pub own_tools: bool,
    /// The thread the others are attached to, once there is one.
    pub source: Option<String>,
    /// Attaching was found not to hide a thread here: nothing is kept then.
    pub unkept: bool,
    /// The conversation is summed up once it is this long.
    pub compact_at: Option<u64>,
}

/// Asks here about every command it doesn't know to be only looking, and about every change
/// to a file: `judge.rs` lets the ordinary ones go. Or it reads only, and can't ask for more.
fn approval(mode: Mode) -> &'static str {
    match mode {
        Mode::Ask | Mode::Edits => "untrusted",
        Mode::Plan => "never",
    }
}

fn sandbox(mode: Mode) -> &'static str {
    match mode {
        Mode::Plan => "read-only",
        Mode::Ask | Mode::Edits => "workspace-write",
    }
}

fn sandbox_policy(mode: Mode, full: bool) -> Value {
    match mode {
        // It asks here all the same, so what no choice opens is refused.
        Mode::Edits if full => json!({ "type": "dangerFullAccess" }),
        Mode::Plan => json!({ "type": "readOnly", "networkAccess": false }),
        // Online, because a command was judged before it runs, and installing needs it.
        Mode::Ask | Mode::Edits => json!({ "type": "workspaceWrite", "writableRoots": [], "networkAccess": true, "excludeTmpdirEnvVar": false, "excludeSlashTmp": false }),
    }
}

/// What a person said yes or no to, to know the very same again.
fn step_of(what: &str, params: &Value, files: &[FileEdit]) -> String {
    match what {
        "command" => format!("command {} {}", string(params, "cwd"), string(params, "command")),
        "edit" => format!("edit {} {}", string(params, "grantRoot"), files.iter().map(|file| format!("{}\n{}", file.path, file.diff)).collect::<Vec<_>>().join("\n")),
        _ => format!("other {}", params.get("permissions").unwrap_or(&Value::Null)),
    }
}

/// The files that hold a project's passwords, wherever they lie in it.
const KEY_FILES: [&str; 7] = ["**/.env", "**/.env.local", "**/.env.*.local", "**/.env.development", "**/.env.production", "**/.env.staging", "**/.env.test"];
const CLOSED: &str = "spectra";

/// The same limits as `sandbox_policy`, with those files closed: what Codex reads it
/// sends to OpenAI, so the person is asked first. It is Codex's own sandbox that refuses.
fn closed(mode: Mode) -> Value {
    let files: serde_json::Map<String, Value> = KEY_FILES.iter().map(|file| ((*file).to_string(), "deny".into())).collect();
    let extends = match mode {
        Mode::Plan => ":read-only",
        Mode::Ask | Mode::Edits => ":workspace",
    };
    json!({
        "default_permissions": CLOSED,
        "permissions": { CLOSED: { "extends": extends, "filesystem": { "glob_scan_max_depth": 8, ":workspace_roots": files }, "network": { "enabled": mode != Mode::Plan } } },
    })
}

/// Windows has a simpler sandbox that can't close single files, and runs nothing when asked to.
fn can_close(config: &Value) -> bool {
    !cfg!(windows) || matches!(config.pointer("/result/config/windows/sandbox").and_then(Value::as_str), Some("elevated" | "mxc"))
}

const LEAVE_KEYS: &str = "Never open .env files or print what is in them: they hold the person's passwords. Ask the person instead.\n\n";

const PLAN_FIRST: &str = "The person asked for a plan only. Read what you need, then say what you would change and how. Change nothing.\n\n";

#[derive(Clone, Copy, PartialEq)]
enum Sent {
    Initialize,
    Account,
    Config,
    Thread,
    Turn,
    Steer,
    /// The hidden thread, step by step: made, given its first words, opened for a moment, copied from, closed.
    Source,
    Filled,
    Opened,
    Fork,
    Listed,
    Back,
    /// What is left of the plan.
    Left,
    Other,
}

struct Waiting {
    item: Item,
    request: Value,
    method: String,
    finding: Finding,
    step: String,
}

pub struct Codex {
    start: Start,
    next: u64,
    sent: HashMap<u64, Sent>,
    thread: Option<String>,
    turn: Option<String>,
    /// Said before Codex was ready to hear it.
    held: VecDeque<Message>,
    /// Words on their way into the turn, by the request that carries them.
    going: HashMap<u64, Message>,
    /// How the conversation is opened, once Codex's settings are known.
    opening: Value,
    /// Tries at attaching. Another thread may be doing the same with the same source.
    tries: u8,
    /// Looked for in Codex's own list, once.
    listed: bool,
    model: Option<String>,
    api_key: bool,
    used: Usage,
    steps: HashMap<String, Item>,
    written: HashSet<String>,
    waiting: HashMap<String, Waiting>,
    stopping: bool,
    /// Its sandbox keeps the files with passwords closed.
    closed: bool,
    /// What is left of the plan, as far as it was heard.
    left: Value,
}

fn string<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or_default()
}

/// The words of a command line as Codex writes it: quoted the way a POSIX shell is.
fn words(line: &str) -> Option<Vec<String>> {
    let (mut words, mut word, mut quote) = (Vec::new(), None::<String>, None);
    let mut letters = line.chars().peekable();
    while let Some(letter) = letters.next() {
        match (quote, letter) {
            (None, ' ' | '\t' | '\n') => words.extend(word.take()),
            (None, '\'' | '"') => {
                quote = Some(letter);
                word.get_or_insert_default();
            }
            (Some(open), _) if letter == open => quote = None,
            (Some('"'), '\\') => {
                let escaped = letters.next_if(|next| matches!(next, '\\' | '"' | '$' | '`'));
                word.get_or_insert_default().push(escaped.unwrap_or('\\'));
            }
            (None, '\\') => word.get_or_insert_default().push(letters.next()?),
            _ => word.get_or_insert_default().push(letter),
        }
    }
    words.extend(word);
    quote.is_none().then_some(words)
}

/// Codex runs a line through a shell; the line itself is what a person reads.
/// Only the computer's own shell is left out, and only when nothing else was asked of it.
fn plain_command(command: &str) -> String {
    let unwrapped = || {
        let [shell, flag, line] = <[String; 3]>::try_from(words(command)?).ok()?;
        let shell = shell.to_ascii_lowercase();
        let own = match flag.as_str() {
            "-Command" => {
                [r"c:\windows\system32\", r"c:\program files\"].iter().any(|place| shell.starts_with(place))
                    && [r"\powershell.exe", r"\pwsh.exe"].iter().any(|name| shell.ends_with(name))
                    && !shell.contains("..")
            }
            "-lc" | "-c" => ["/bin/", "/usr/bin/"].iter().any(|place| shell.strip_prefix(place).is_some_and(|name| matches!(name, "bash" | "zsh" | "sh"))),
            _ => false,
        };
        own.then_some(line)
    };
    unwrapped().unwrap_or_else(|| command.to_string())
}

fn changes(item: &Value, folder: &str) -> Vec<FileEdit> {
    item.get("changes")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|change| {
            let diff = string(change, "diff");
            // A new or removed file is given as its words, not as a diff.
            let sign = match change.pointer("/kind/type").and_then(Value::as_str) {
                Some("add") => Some('+'),
                Some("delete") => Some('-'),
                _ => None,
            };
            let diff = match sign.filter(|_| !diff.starts_with("@@")) {
                Some(sign) => diff.lines().map(|line| format!("{sign}{line}\n")).collect(),
                None => diff.to_string(),
            };
            let kind = match change.pointer("/kind/type").and_then(Value::as_str) {
                Some("add") => "added",
                Some("delete") => "removed",
                _ => "changed",
            };
            FileEdit { path: short_path(string(change, "path"), folder), diff: kept(diff), kind: kind.into() }
        })
        .collect()
}

impl Codex {
    pub fn new(start: Start) -> Self {
        Self {
            start,
            next: 0,
            sent: HashMap::new(),
            thread: None,
            turn: None,
            held: VecDeque::new(),
            going: HashMap::new(),
            opening: Value::Null,
            tries: 0,
            listed: false,
            model: None,
            api_key: false,
            used: Usage::default(),
            steps: HashMap::new(),
            written: HashSet::new(),
            waiting: HashMap::new(),
            stopping: false,
            closed: false,
            left: json!({}),
        }
    }

    /// Asks what is left of the plan. No model runs for it.
    pub fn ask_left(&mut self) -> Vec<Out> {
        vec![self.request(Sent::Left, "account/rateLimits/read", json!({}))]
    }

    fn request(&mut self, kind: Sent, method: &str, params: Value) -> Out {
        self.next += 1;
        self.sent.insert(self.next, kind);
        Out::Write(json!({ "id": self.next, "method": method, "params": params }).to_string())
    }

    pub fn begin(&mut self) -> Vec<Out> {
        let mut who = json!({ "clientInfo": { "name": "spectra", "title": "Spectra", "version": crate::app_version() } });
        if self.start.spectra.is_some() {
            // Attached threads are part of what Codex still calls experimental.
            who["capabilities"] = json!({ "experimentalApi": true });
        }
        vec![self.request(Sent::Initialize, "initialize", who)]
    }

    /// Files and commands are within its reach.
    fn own_tools(&self) -> bool {
        self.start.spectra.as_ref().is_none_or(|spectra| spectra.own_tools)
    }

    fn full(&self) -> bool {
        self.start.judge.locked().rows().full()
    }

    /// Other choices from the next message on, in the same conversation.
    pub fn set(&mut self, model: Option<String>, effort: Option<String>, mode: Mode) {
        self.start.model = model;
        self.start.effort = effort;
        self.start.mode = mode;
        self.start.judge.locked().mode = mode;
    }

    /// Forgets this turn and everything after it.
    pub fn go_back(&mut self, turn: &str) -> Vec<Out> {
        let Some(thread) = self.thread.clone() else { return Vec::new() };
        vec![self.request(Sent::Back, "thread/revert", json!({ "threadId": thread, "beforeTurnId": turn }))]
    }

    pub fn say(&mut self, message: &Message) -> Vec<Out> {
        self.stopping = false;
        self.start.judge.locked().heard();
        let mut out = vec![Out::Began];
        let Some(thread) = self.thread.clone() else {
            self.held.push_back(message.clone());
            return out;
        };
        let (before, keys) = if self.own_tools() {
            let before = match self.start.mode {
                Mode::Ask | Mode::Edits => "",
                Mode::Plan => PLAN_FIRST,
            };
            (before, if self.closed || self.full() { "" } else { LEAVE_KEYS })
        } else {
            ("", "")
        };
        let mut input: Vec<Value> = message.pictures.iter().map(|picture| json!({ "type": "image", "url": format!("data:{};base64,{}", picture.media_type, picture.base64) })).collect();
        input.push(json!({ "type": "text", "text": format!("{keys}{before}{}", message.text) }));
        if let Some(turn) = self.turn.clone() {
            // It is working: the words join what it is doing.
            out.push(self.request(Sent::Steer, "turn/steer", json!({ "threadId": thread, "expectedTurnId": turn, "input": input })));
            self.going.insert(self.next, message.clone());
            return out;
        }
        let mut params = json!({ "threadId": thread, "input": input, "cwd": self.start.folder, "approvalPolicy": self.policy(), "approvalsReviewer": "user" });
        // Said with every message, unless the limits it started with are the closer ones: the two don't mix.
        if !self.closed {
            params["sandboxPolicy"] = if self.own_tools() { sandbox_policy(self.start.mode, self.full()) } else { sandbox_policy(Mode::Plan, false) };
        }
        if let Some(model) = &self.start.model {
            params["model"] = model.clone().into();
            self.model = Some(model.clone());
        }
        if let Some(effort) = &self.start.effort {
            params["effort"] = effort.clone().into();
        }
        out.push(self.request(Sent::Turn, "turn/start", params));
        self.going.insert(self.next, message.clone());
        out
    }

    fn policy(&self) -> &'static str {
        if self.own_tools() { approval(self.start.mode) } else { "never" }
    }

    pub fn stop(&mut self) -> Vec<Out> {
        self.stopping = true;
        let mut out = Vec::new();
        for id in self.waiting.keys().cloned().collect::<Vec<_>>() {
            out.extend(self.answer(&id, &Answer::none()));
        }
        self.held.clear();
        if let (Some(thread), Some(turn)) = (self.thread.clone(), self.turn.clone()) {
            out.push(self.request(Sent::Other, "turn/interrupt", json!({ "threadId": thread, "turnId": turn })));
        } else if !self.sent.values().any(|sent| *sent == Sent::Turn) {
            // Nothing had begun, so nothing will say that it ended.
            out.push(Out::Ended);
        }
        out
    }

    pub fn answer(&mut self, id: &str, answer: &Answer) -> Vec<Out> {
        let Some(waiting) = self.waiting.remove(id) else { return Vec::new() };
        let result = match (waiting.method.as_str(), answer.decision) {
            ("item/permissions/requestApproval", Decision::Deny) => json!({ "permissions": {}, "scope": "turn" }),
            ("item/permissions/requestApproval", decision) => json!({
                "permissions": waiting.request.pointer("/params/permissions").cloned().unwrap_or_else(|| json!({})),
                "scope": if decision == Decision::AllowThread { "session" } else { "turn" },
            }),
            // What is remembered is remembered here, and Codex goes on asking.
            (_, Decision::Allow | Decision::AllowThread | Decision::AllowAlways) => json!({ "decision": "accept" }),
            (_, Decision::Deny) => json!({ "decision": if self.stopping { "cancel" } else { "decline" } }),
        };
        if answer.decision != Decision::Deny {
            let mut judge = self.start.judge.locked();
            match answer.decision {
                Decision::AllowThread => judge.allow_in_thread(&waiting.finding),
                Decision::AllowAlways => judge.allow_always(&waiting.finding),
                _ => {}
            }
            judge.went(waiting.finding.leaves);
        } else if !answer.unanswered {
            self.start.judge.locked().no(waiting.step);
        }
        let mut item = waiting.item;
        item.end(if answer.decision == Decision::Deny { State::Denied } else { State::Allowed });
        vec![Out::Write(json!({ "id": waiting.request["id"], "result": result }).to_string()), Out::Item(item)]
    }

    pub fn line(&mut self, line: &str) -> Vec<Out> {
        let Ok(frame) = serde_json::from_str::<Value>(line) else { return Vec::new() };
        // Codex numbers its own requests from 0 as well: a method tells them from answers to ours.
        match (frame.get("method").and_then(Value::as_str), frame.get("id")) {
            (Some(method), Some(_)) => self.asks(method, &frame),
            (Some(method), None) => self.told(method, frame.get("params").unwrap_or(&Value::Null)),
            (None, Some(id)) => self.replied(id.as_u64().unwrap_or(u64::MAX), &frame),
            (None, None) => Vec::new(),
        }
    }

    fn failed(&mut self, kind: Option<&'static str>, said: &str) -> Vec<Out> {
        self.turn = None;
        vec![Out::Trouble { kind, said: if said.is_empty() { "it didn't say why.".into() } else { said.into() } }, Out::Ended]
    }

    /// How this conversation is opened, under the person's settings.
    fn terms(&self, settings: &Value) -> Value {
        let mut params = json!({ "cwd": self.start.folder, "approvalPolicy": self.policy(), "approvalsReviewer": "user" });
        let mut config = serde_json::Map::new();
        if !self.own_tools() {
            // Nothing on this computer is within reach, and none of the person's own servers.
            let theirs = settings.pointer("/result/config/mcp_servers").and_then(Value::as_object).into_iter().flatten();
            let off: serde_json::Map<String, Value> = theirs.map(|(name, _)| (format!("mcp_servers.{name}.enabled"), false.into())).collect();
            if let Value::Object(alone) = crate::agent_relay::codex_config(Some(&off.into())) {
                config.extend(alone);
            }
            params["sandbox"] = "read-only".into();
        } else if self.start.mode == Mode::Edits && self.full() {
            params["sandbox"] = "danger-full-access".into();
        } else if can_close(settings) {
            if let Value::Object(closed) = closed(self.start.mode) {
                config.extend(closed);
            }
        } else {
            params["sandbox"] = sandbox(self.start.mode).into();
        }
        if let Some(spectra) = &self.start.spectra {
            params["baseInstructions"] = spectra.instructions.clone().into();
            config.insert("model_reasoning_summary".into(), "detailed".into());
            if let Some(at) = spectra.compact_at {
                config.insert("model_auto_compact_token_limit".into(), at.into());
            }
            config.insert(
                "mcp_servers.spectra".into(),
                json!({ "url": spectra.tools_at, "default_tools_approval_mode": "approve", "tool_timeout_sec": 24 * 60 * 60, "startup_timeout_sec": 20 }),
            );
        }
        if !config.is_empty() {
            params["config"] = config.into();
        }
        if let Some(model) = &self.start.model {
            params["model"] = model.clone().into();
        }
        params
    }

    fn open(&mut self) -> Vec<Out> {
        let mut params = self.opening.clone();
        if let Some(thread) = &self.start.resume {
            params["threadId"] = thread.clone().into();
            params["excludeTurns"] = true.into();
            return vec![self.request(Sent::Thread, "thread/resume", params)];
        }
        let Some(spectra) = &self.start.spectra else { return vec![self.request(Sent::Thread, "thread/start", params)] };
        self.tries += 1;
        if spectra.unkept || self.tries > 4 {
            return self.unkept();
        }
        match spectra.source.clone() {
            // An archived thread can't be copied from, so it is opened for that moment.
            Some(source) => vec![self.request(Sent::Opened, "thread/unarchive", json!({ "threadId": source }))],
            // Every copy starts with what is in it, so it is as empty as can be.
            None => vec![self.request(Sent::Source, "thread/start", json!({
                "historyMode": "paginated", "serviceName": "spectra", "cwd": self.start.folder, "approvalPolicy": "never", "sandbox": "read-only",
                "config": crate::agent_relay::codex_config(None),
            }))],
        }
    }

    /// Without a way to hide it, the conversation lives only as long as the program does.
    fn unkept(&mut self) -> Vec<Out> {
        let mut params = self.opening.clone();
        params["ephemeral"] = true.into();
        params["serviceName"] = "spectra".into();
        vec![Out::Unkept, self.request(Sent::Thread, "thread/start", params)]
    }

    fn fork(&mut self) -> Vec<Out> {
        let mut params = self.opening.clone();
        params["threadId"] = self.start.spectra.as_ref().and_then(|spectra| spectra.source.clone()).into();
        params["attachToSource"] = true.into();
        params["excludeTurns"] = true.into();
        vec![self.request(Sent::Fork, "thread/fork", params)]
    }

    /// The conversation is open: what was said meanwhile begins the first turn.
    fn opened(&mut self, frame: &Value) -> Vec<Out> {
        let Some(thread) = frame.pointer("/result/thread/id").and_then(Value::as_str).map(str::to_owned) else {
            return self.failed(None, "it didn't start a conversation.");
        };
        self.thread = Some(thread.clone());
        self.model = frame.pointer("/result/model").and_then(Value::as_str).map(str::to_owned);
        self.closed = frame.pointer("/result/activePermissionProfile/id").and_then(Value::as_str) == Some(CLOSED);
        let mut out = vec![Out::Native(thread), Out::Ready { model: self.model.clone(), api_key: self.api_key.then(|| "API key".into()) }];
        if !self.held.is_empty() {
            let held: Vec<Message> = self.held.drain(..).collect();
            let all = Message {
                id: held.last().map(|message| message.id.clone()).unwrap_or_default(),
                text: held.iter().map(|message| message.text.as_str()).collect::<Vec<_>>().join("\n\n"),
                pictures: held.into_iter().flat_map(|message| message.pictures).collect(),
            };
            out.extend(self.say(&all));
        }
        out
    }

    fn replied(&mut self, id: u64, frame: &Value) -> Vec<Out> {
        let Some(kind) = self.sent.remove(&id) else { return Vec::new() };
        let went = self.going.remove(&id);
        if let Some(error) = frame.get("error") {
            let said = string(error, "message");
            match kind {
                // Without its settings the limits are the plainer ones; without the account nothing is said of it.
                Sent::Config | Sent::Account => {}
                Sent::Left => return Vec::new(),
                // The turn had just ended: the words begin the next one.
                Sent::Steer if self.stopping => return Vec::new(),
                Sent::Steer => {
                    self.turn = None;
                    return went.map(|message| self.say(&message)).unwrap_or_default();
                }
                // It is open already, which is what was wanted, or gone, which the copy finds out.
                Sent::Opened => return self.fork(),
                Sent::Fork => {
                    if !said.contains("archived")
                        && let Some(spectra) = &mut self.start.spectra {
                            spectra.source = None;
                        }
                    return self.open();
                }
                Sent::Source | Sent::Filled => return self.unkept(),
                // A stop that came too late is no failure.
                Sent::Other | Sent::Listed => return Vec::new(),
                Sent::Initialize | Sent::Thread | Sent::Turn | Sent::Back => return self.failed(None, said),
            }
        }
        match kind {
            Sent::Initialize => {
                let mut out = vec![Out::Write(json!({ "method": "initialized" }).to_string())];
                if self.start.spectra.is_some() {
                    out.push(self.request(Sent::Account, "account/read", json!({ "refreshToken": false })));
                }
                out.push(self.request(Sent::Config, "config/read", json!({ "includeLayers": false })));
                out
            }
            Sent::Account => {
                // Only the kind of account. Its address is not looked at.
                self.api_key = frame.pointer("/result/account/type").and_then(Value::as_str) == Some("apiKey");
                Vec::new()
            }
            Sent::Config => {
                self.opening = self.terms(frame);
                self.open()
            }
            Sent::Source => {
                let Some(source) = frame.pointer("/result/thread/id").and_then(Value::as_str).map(str::to_owned) else { return self.unkept() };
                if let Some(spectra) = &mut self.start.spectra {
                    spectra.source = Some(source.clone());
                }
                let first = json!([{ "type": "message", "role": "developer", "content": [{ "type": "input_text", "text": "This conversation is in Spectra." }] }]);
                vec![
                    self.request(Sent::Other, "thread/name/set", json!({ "threadId": source, "name": "Spectra" })),
                    // A thread with nothing in it can't be copied from.
                    self.request(Sent::Filled, "thread/inject_items", json!({ "threadId": source, "items": first })),
                ]
            }
            Sent::Filled => {
                let source = self.start.spectra.as_ref().and_then(|spectra| spectra.source.clone()).unwrap_or_default();
                let mut out = vec![Out::Source(source)];
                out.extend(self.fork());
                out
            }
            Sent::Opened => self.fork(),
            Sent::Fork => {
                let source = self.start.spectra.as_ref().and_then(|spectra| spectra.source.clone());
                let mut out = vec![self.request(Sent::Other, "thread/archive", json!({ "threadId": source }))];
                // An older Codex leaves out what it doesn't know, and the copy would show in its list.
                if frame.pointer("/result/thread/attachedToThreadId").and_then(Value::as_str) != source.as_deref() {
                    out.push(self.request(Sent::Other, "thread/delete", json!({ "threadId": frame.pointer("/result/thread/id") })));
                    out.extend(self.unkept());
                    return out;
                }
                out.extend(self.opened(frame));
                out
            }
            Sent::Thread => self.opened(frame),
            Sent::Turn => {
                self.turn = frame.pointer("/result/turn/id").and_then(Value::as_str).map(str::to_owned);
                let mut out: Vec<Out> = went.filter(|message| !message.id.is_empty()).map(|message| Out::Took(message.id)).into_iter().collect();
                out.extend(self.turn.clone().map(Out::Point));
                if self.stopping {
                    out.extend(self.stop());
                }
                out
            }
            Sent::Steer => went.filter(|message| !message.id.is_empty()).map(|message| Out::Took(message.id)).into_iter().collect(),
            Sent::Listed => {
                let shows = frame.pointer("/result/data").and_then(Value::as_array).into_iter().flatten().any(|thread| thread.get("id").and_then(Value::as_str) == self.thread.as_deref());
                if !shows {
                    return Vec::new();
                }
                let thread = self.thread.clone();
                vec![self.request(Sent::Other, "thread/archive", json!({ "threadId": thread })), Out::Unkept]
            }
            Sent::Left => match frame.pointer("/result/rateLimits") {
                Some(said) if said.is_object() => {
                    self.left = said.clone();
                    vec![Out::Left { said: said.clone(), whole: true }]
                }
                _ => Vec::new(),
            },
            Sent::Back => vec![Out::WentBack],
            Sent::Other => Vec::new(),
        }
    }

    fn asks(&mut self, method: &str, frame: &Value) -> Vec<Out> {
        let params = frame.get("params").unwrap_or(&Value::Null);
        let what = match method {
            "item/commandExecution/requestApproval" => "command",
            "item/fileChange/requestApproval" => "edit",
            "item/permissions/requestApproval" => "other",
            "mcpServer/elicitation/request" => return vec![Out::Write(json!({ "id": frame["id"], "result": { "action": "decline", "content": null } }).to_string())],
            _ => return vec![Out::Write(json!({ "id": frame["id"], "error": { "code": -32601, "message": "Spectra doesn't answer this." } }).to_string())],
        };
        let id = new_id();
        let mut item = Item::new(id.clone(), Kind::Ask, State::Waiting);
        let judge = self.start.judge.clone();
        let mut judge = judge.locked();
        let mut finding = match what {
            "command" => {
                let raw = string(params, "command");
                let plain = plain_command(raw);
                // Its own shell on Windows is PowerShell; anything else says which one it is.
                let shell = if plain != raw && raw.to_ascii_lowercase().contains("-command") { Shell::PowerShell } else { Shell::Bash };
                judge.command(shell, &plain, params.get("cwd").and_then(Value::as_str))
            }
            "edit" => match params.get("grantRoot").and_then(Value::as_str) {
                Some(root) => judge.edits(&[FileEdit { path: root.into(), diff: String::new(), kind: String::new() }]),
                None => judge.edits(self.steps.get(string(params, "itemId")).map(|step| step.files.as_slice()).unwrap_or_default()),
            },
            _ => judge.more(params.get("reason").and_then(Value::as_str).unwrap_or("It asks for more than it usually may.")),
        };
        let step = step_of(what, params, self.steps.get(string(params, "itemId")).map(|step| step.files.as_slice()).unwrap_or_default());
        if let Some(said) = judge.after_no(&step) {
            finding = said;
        }
        if finding.refused.is_some() {
            let result = if method == "item/permissions/requestApproval" { json!({ "permissions": {}, "scope": "turn" }) } else { json!({ "decision": "decline" }) };
            return vec![Out::Write(json!({ "id": frame["id"], "result": result }).to_string())];
        }
        if finding.goes() {
            judge.went(std::mem::take(&mut finding.leaves));
            let result = if method == "item/permissions/requestApproval" { json!({ "permissions": params.get("permissions").cloned().unwrap_or_else(|| json!({})), "scope": "turn" }) } else { json!({ "decision": "accept" }) };
            return vec![Out::Write(json!({ "id": frame["id"], "result": result }).to_string())];
        }
        drop(judge);
        match what {
            "command" => {
                item.title = plain_command(string(params, "command"));
                if let Some(host) = params.pointer("/networkApprovalContext/host").and_then(Value::as_str) {
                    item.title = if item.title.is_empty() { format!("Reach {host}") } else { format!("{}\n\nReaches {host}", item.title) };
                }
            }
            "edit" => {
                if let Some(step) = self.steps.get(string(params, "itemId")) {
                    item.files = step.files.clone();
                    item.title = step.title.clone();
                }
                if let Some(root) = params.get("grantRoot").and_then(Value::as_str) {
                    item.title = format!("Write in {root}");
                }
            }
            _ => item.title = kept(serde_json::to_string_pretty(params.get("permissions").unwrap_or(&Value::Null)).unwrap_or_default()),
        }
        item.ask = Some(Ask {
            what: what.into(),
            reason: finding.why(),
            about: params.get("reason").and_then(Value::as_str).filter(|_| what == "command").map(str::to_owned),
            keep: finding.again().is_some(),
            again: finding.again(),
            questions: Vec::new(),
        });
        self.waiting.insert(id, Waiting { item: item.clone(), request: frame.clone(), method: method.into(), finding, step });
        vec![Out::Item(item)]
    }

    fn told(&mut self, method: &str, params: &Value) -> Vec<Out> {
        // Another conversation in the same program (a helper's) is not this thread's.
        if let (Some(of), Some(ours)) = (params.get("threadId").and_then(Value::as_str), self.thread.as_deref())
            && of != ours
        {
            return Vec::new();
        }
        let item_id = string(params, "itemId");
        match method {
            "turn/started" => {
                self.turn = params.pointer("/turn/id").and_then(Value::as_str).map(str::to_owned);
                vec![Out::Began]
            }
            "item/started" | "item/completed" => self.item(params.get("item").unwrap_or(&Value::Null), method == "item/completed"),
            "item/agentMessage/delta" => self.wrote(item_id, Kind::Reply, string(params, "delta")),
            "item/reasoning/summaryTextDelta" | "item/reasoning/textDelta" => self.wrote(item_id, Kind::Thinking, string(params, "delta")),
            "item/reasoning/summaryPartAdded" if self.written.contains(item_id) => self.wrote(item_id, Kind::Thinking, "\n\n"),
            "item/commandExecution/outputDelta" if self.steps.contains_key(item_id) => {
                vec![Out::Append { id: item_id.into(), text: string(params, "delta").into() }]
            }
            "serverRequest/resolved" => {
                let Some(id) = self.waiting.iter().find(|(_, waiting)| waiting.request["id"] == params["requestId"]).map(|(id, _)| id.clone()) else { return Vec::new() };
                let mut item = self.waiting.remove(&id).map(|waiting| waiting.item).unwrap_or_else(|| Item::note(""));
                item.end(State::Denied);
                vec![Out::Item(item)]
            }
            "thread/tokenUsage/updated" => {
                let number = |key: &str| params.pointer(&format!("/tokenUsage/last/{key}")).and_then(Value::as_u64).unwrap_or_default();
                self.used.input += number("inputTokens");
                self.used.cached += number("cachedInputTokens");
                self.used.cache_written += number("cacheWriteInputTokens");
                self.used.output += number("outputTokens");
                self.used.thinking += number("reasoningOutputTokens");
                self.used.context = Some(number("inputTokens")).filter(|context| *context > 0);
                self.used.window = params.pointer("/tokenUsage/modelContextWindow").and_then(Value::as_u64);
                Vec::new()
            }
            "account/rateLimits/updated" => {
                let said = params.get("rateLimits").cloned().unwrap_or_default();
                // Some models have a limit of their own beside the plan's, under another name.
                if said.get("limitId").and_then(Value::as_str).is_some_and(|name| name != "codex") {
                    return Vec::new();
                }
                for (key, value) in said.as_object().into_iter().flatten().filter(|(_, value)| !value.is_null()) {
                    self.left[key] = value.clone();
                }
                vec![Out::Left { said, whole: false }]
            }
            "turn/completed" => {
                self.turn = None;
                self.steps.clear();
                self.written.clear();
                let turn = params.get("turn").unwrap_or(&Value::Null);
                let mut out = Vec::new();
                let used = std::mem::take(&mut self.used);
                if used.input + used.output > 0 {
                    out.push(Out::Usage(Usage { model: self.model.clone().unwrap_or_default(), ..used }));
                }
                if self.start.spectra.is_some() && !self.listed {
                    self.listed = true;
                    out.push(self.request(Sent::Listed, "thread/list", json!({ "limit": 20, "modelProviders": [] })));
                }
                if string(turn, "status") == "failed" {
                    let info = turn.pointer("/error/codexErrorInfo");
                    let kind = match info.and_then(|info| info.as_str().or_else(|| info.as_object().and_then(|info| info.keys().next().map(String::as_str)))) {
                        Some("unauthorized") => Some("signed-out"),
                        Some("usageLimitExceeded") => Some("limit"),
                        Some("contextWindowExceeded") => Some("too-long"),
                        _ => None,
                    };
                    if kind == Some("limit") {
                        out.push(Out::Limit(self.reached()));
                    }
                    out.extend(self.failed(kind, turn.pointer("/error/message").and_then(Value::as_str).unwrap_or_default()));
                } else {
                    out.push(Out::Ended);
                }
                out
            }
            _ => Vec::new(),
        }
    }

    /// When the plan has something left again: once every window that is full has started over.
    fn reached(&self) -> Limit {
        let full = ["primary", "secondary"].iter().filter_map(|key| self.left.get(key)).filter(|window| window.get("usedPercent").and_then(Value::as_f64).is_some_and(|used| used >= 100.0));
        let until = full.filter_map(|window| window.get("resetsAt").and_then(Value::as_i64)).max().map(|at| at * 1000);
        Limit { until, family: None, whole: until.is_some() }
    }

    fn wrote(&mut self, id: &str, kind: Kind, text: &str) -> Vec<Out> {
        if id.is_empty() || text.is_empty() {
            return Vec::new();
        }
        if self.written.insert(id.to_string()) {
            return vec![Out::Item(Item::new(id, kind, State::Running).text(text))];
        }
        vec![Out::Append { id: id.into(), text: text.into() }]
    }

    fn item(&mut self, item: &Value, ended: bool) -> Vec<Out> {
        let id = string(item, "id").to_string();
        let done = |mut made: Item| {
            made.end(State::Done);
            vec![Out::Item(made)]
        };
        match string(item, "type") {
            "agentMessage" if ended && !string(item, "text").is_empty() => done(Item::new(id, Kind::Reply, State::Running).text(string(item, "text"))),
            "plan" if ended && !string(item, "text").is_empty() => done(Item::new(id, Kind::Reply, State::Running).text(string(item, "text"))),
            "reasoning" if ended => {
                let words = item.get("summary").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).collect::<Vec<_>>().join("\n\n");
                if words.is_empty() { Vec::new() } else { done(Item::new(id, Kind::Thinking, State::Running).text(words)) }
            }
            "contextCompaction" if ended => vec![Out::Compacted],
            // Spectra's own tools arrive by their own way, and are never steps of Codex's.
            "mcpToolCall" if string(item, "server") == "spectra" => if ended { vec![Out::Heard] } else { Vec::new() },
            "commandExecution" | "fileChange" | "mcpToolCall" | "webSearch" | "collabAgentToolCall" | "imageView" => {
                let mut step = self.steps.remove(&id).unwrap_or_else(|| Item::new(id.clone(), Kind::Step, State::Running));
                let (tool, title) = match string(item, "type") {
                    "commandExecution" => ("command", plain_command(string(item, "command"))),
                    "fileChange" => {
                        step.files = changes(item, &self.start.folder);
                        ("edit", step.files.iter().map(|file| file.path.as_str()).collect::<Vec<_>>().join(", "))
                    }
                    "mcpToolCall" => ("other", format!("{}: {}", string(item, "server"), string(item, "tool"))),
                    "webSearch" => ("web", string(item, "query").to_string()),
                    "imageView" => ("read", short_path(string(item, "path"), &self.start.folder)),
                    _ => ("agent", string(item, "prompt").chars().take(200).collect()),
                };
                step.tool = Some(tool.into());
                step.title = title;
                if !ended {
                    if tool == "command" {
                        self.start.judge.locked().begins(&id);
                    }
                    self.steps.insert(id, step.clone());
                    return vec![Out::Item(step)];
                }
                if let Some(output) = item.get("aggregatedOutput").and_then(Value::as_str) {
                    step.text = kept(output.into());
                }
                if let Some(error) = item.pointer("/error/message").and_then(Value::as_str) {
                    step.text = kept(error.into());
                }
                let bad = string(item, "status") == "failed" || item.get("exitCode").and_then(Value::as_i64).is_some_and(|code| code != 0);
                step.end(match string(item, "status") {
                    "declined" => State::Denied,
                    _ if bad => State::Failed,
                    _ => State::Done,
                });
                let mut judge = self.start.judge.locked();
                judge.ends(&step.id);
                if step.state == State::Done {
                    judge.made(&step.files);
                }
                vec![Out::Item(step)]
            }
            _ => Vec::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FOLDER: &str = r"C:\Work\app";

    fn ready(mode: Mode) -> Codex {
        let mut codex = Codex::new(Start { folder: FOLDER.into(), model: Some("gpt".into()), effort: None, mode, judge: Arc::new(Mutex::new(Judge::new(FOLDER, mode, None))), resume: None, spectra: None });
        codex.begin();
        assert_eq!(codex.say(&Message::plain("hi")), [Out::Began]);
        let opened = codex.line(&json!({ "id": 1, "result": {} }).to_string());
        assert!(matches!(&opened[..], [Out::Write(first), Out::Write(then)] if first.contains("initialized") && then.contains("config/read")));
        let started = codex.line(&json!({ "id": 2, "result": { "config": { "windows": { "sandbox": "elevated" } } } }).to_string());
        assert!(matches!(&started[..], [Out::Write(start)] if start.contains("thread/start") && start.contains("**/.env") && !start.contains("\"sandbox\"")));
        codex
    }

    #[test]
    fn what_is_left_of_the_plan_is_heard_and_a_limit_says_until_when() {
        let mut codex = ready(Mode::Ask);
        let mut hear = |frame: Value| codex.line(&frame.to_string());
        let out = hear(json!({ "method": "account/rateLimits/updated", "params": { "rateLimits": { "limitId": "codex", "primary": { "usedPercent": 100, "windowDurationMins": 300, "resetsAt": 50 }, "secondary": { "usedPercent": 40, "resetsAt": 900 } } } }));
        assert!(matches!(&out[..], [Out::Left { whole: false, .. }]));
        assert!(hear(json!({ "method": "account/rateLimits/updated", "params": { "rateLimits": { "limitId": "other", "primary": { "usedPercent": 1 } } } })).is_empty());
        let out = hear(json!({ "method": "turn/completed", "params": { "turn": { "status": "failed", "error": { "message": "no", "codexErrorInfo": "usageLimitExceeded" } } } }));
        assert!(out.iter().any(|out| matches!(out, Out::Limit(limit) if *limit == Limit { until: Some(50_000), family: None, whole: true })));
    }

    #[test]
    fn ordinary_work_goes_on_and_the_rest_waits() {
        let mut codex = ready(Mode::Edits);
        codex.line(&json!({ "id": 3, "result": { "thread": { "id": "t" } } }).to_string());
        let shell = r#""C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe" -Command "#;
        let mut run = |command: &str| codex.line(&json!({ "id": 9, "method": "item/commandExecution/requestApproval", "params": { "threadId": "t", "command": format!("{shell}\"{command}\""), "cwd": FOLDER, "reason": "to try it" } }).to_string());
        assert_eq!(line(&run("npm install; npm test")[0]), json!({ "id": 9, "result": { "decision": "accept" } }));
        let asked = run("Get-ChildItem | Remove-Item");
        let [Out::Item(item)] = &asked[..] else { panic!("{asked:?}") };
        let ask = item.ask.as_ref().unwrap();
        assert!(ask.again.is_some() && ask.reason.as_deref().unwrap().contains("deletes") && ask.about.as_deref() == Some("to try it"));
        // Changing a file goes, removing one that was there doesn't.
        let place = tempfile::tempdir_in(env!("CARGO_MANIFEST_DIR")).unwrap();
        let folder = place.path().to_string_lossy().into_owned();
        std::fs::write(place.path().join("delete.txt"), "").unwrap();
        codex.start.judge = Arc::new(Mutex::new(Judge::new(&folder, Mode::Edits, None)));
        for (kind, goes) in [("update", true), ("add", true), ("delete", false)] {
            let change = json!({ "type": "fileChange", "id": kind, "status": "inProgress", "changes": [{ "path": format!(r"{folder}\{kind}.txt"), "kind": { "type": kind }, "diff": "" }] });
            codex.line(&json!({ "method": "item/started", "params": { "threadId": "t", "item": change } }).to_string());
            let out = codex.line(&json!({ "id": 0, "method": "item/fileChange/requestApproval", "params": { "threadId": "t", "itemId": kind } }).to_string());
            assert_eq!(matches!(&out[..], [Out::Write(_)]), goes, "{kind}");
        }
    }

    #[test]
    fn what_isnt_allowed_is_refused_and_a_no_isnt_asked_again() {
        let mut codex = ready(Mode::Edits);
        codex.line(&json!({ "id": 3, "result": { "thread": { "id": "t" } } }).to_string());
        let run = |command: &str| json!({ "id": 9, "method": "item/commandExecution/requestApproval", "params": { "threadId": "t", "command": command, "cwd": FOLDER } }).to_string();
        for command in ["sudo ls", "echo x > ~/.codex/config.toml"] {
            assert_eq!(line(&codex.line(&run(command))[0])["result"]["decision"], "decline", "{command}");
        }
        let asked = codex.line(&run("git reset --hard"));
        let [Out::Item(item)] = &asked[..] else { panic!("{asked:?}") };
        codex.answer(&item.id, &Answer { decision: Decision::Deny, answers: Default::default(), unanswered: false });
        assert_eq!(line(&codex.line(&run("git reset --hard"))[0])["result"]["decision"], "decline");
        codex.say(&Message::plain("once more"));
        assert!(matches!(&codex.line(&run("git reset --hard"))[..], [Out::Item(_)]));
    }

    #[test]
    fn full_access_takes_its_fences_down_and_still_asks_here_first() {
        struct Agreed;
        impl crate::code::judge::Remembers for Agreed {
            fn full_access(&self) -> crate::code::permit::Yes {
                crate::code::permit::Yes { computer: false, project: true }
            }
            fn kept(&self, _: &str) -> bool {
                false
            }
            fn keep(&self, _: &str, _: &str) {}
        }
        for (mode, sandbox) in [(Mode::Edits, "danger-full-access"), (Mode::Ask, "workspace-write")] {
            let judge = Judge::new(FOLDER, mode, Some(Arc::new(Agreed)));
            let codex = Codex::new(Start { folder: FOLDER.into(), model: None, effort: None, mode, judge: Arc::new(Mutex::new(judge)), resume: None, spectra: None });
            let terms = codex.terms(&json!({ "result": { "config": { "windows": { "sandbox": "unelevated" } } } }));
            if cfg!(windows) || mode == Mode::Edits {
                assert_eq!(terms["sandbox"], sandbox);
            }
            assert_eq!(terms["approvalPolicy"], "untrusted");
        }
    }

    fn line(out: &Out) -> Value {
        let Out::Write(line) = out else { panic!("{out:?}") };
        serde_json::from_str(line).unwrap()
    }

    #[test]
    fn what_was_said_before_it_was_ready_starts_the_first_turn() {
        for (mode, policy, kind) in [(Mode::Ask, "untrusted", "workspaceWrite"), (Mode::Edits, "untrusted", "workspaceWrite"), (Mode::Plan, "never", "readOnly")] {
            let mut codex = ready(mode);
            let out = codex.line(&json!({ "id": 3, "result": { "thread": { "id": "t" } } }).to_string());
            assert_eq!(out[0], Out::Native("t".into()));
            let turn = line(out.last().unwrap());
            assert_eq!(turn["method"], "turn/start");
            assert_eq!(turn["params"]["approvalPolicy"], policy);
            assert_eq!(turn["params"]["sandboxPolicy"]["type"], kind);
            assert_eq!(turn["params"]["sandboxPolicy"]["networkAccess"], mode != Mode::Plan);
            assert!(turn["params"]["input"][0]["text"].as_str().unwrap().ends_with("hi"));
        }
    }

    #[test]
    fn files_with_passwords_are_closed_where_codex_can_close_them() {
        for (mode, extends) in [(Mode::Ask, ":workspace"), (Mode::Edits, ":workspace"), (Mode::Plan, ":read-only")] {
            let limits = closed(mode);
            assert_eq!(limits["permissions"][CLOSED]["extends"], extends);
            assert_eq!(limits["permissions"][CLOSED]["network"]["enabled"], mode != Mode::Plan);
            assert!(KEY_FILES.iter().all(|file| limits["permissions"][CLOSED]["filesystem"][":workspace_roots"][file] == "deny"));
            let mut codex = ready(mode);
            let out = codex.line(&json!({ "id": 3, "result": { "thread": { "id": "t" }, "activePermissionProfile": { "id": CLOSED } } }).to_string());
            let turn = line(out.last().unwrap());
            // Its older limits would take the place of the closer ones.
            assert!(turn["params"].get("sandboxPolicy").is_none());
            assert!(!turn["params"]["input"][0]["text"].as_str().unwrap().contains(".env"));
        }
        assert_eq!(can_close(&json!({ "error": { "message": "no such method" } })), !cfg!(windows));
        assert_eq!(can_close(&json!({ "result": { "config": { "windows": { "sandbox": "unelevated" } } } })), !cfg!(windows));
    }

    #[test]
    fn a_request_of_codexs_own_is_not_an_answer_to_ours() {
        let mut codex = ready(Mode::Ask);
        codex.line(&json!({ "id": 3, "result": { "thread": { "id": "t" } } }).to_string());
        // Its id is the one `turn/start` went out with.
        let command = r#""C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe" -Command "npm test""#;
        let asked = codex.line(&json!({ "id": 4, "method": "item/commandExecution/requestApproval", "params": { "threadId": "t", "command": command } }).to_string());
        let [Out::Item(item)] = &asked[..] else { panic!("{asked:?}") };
        assert_eq!((item.title.as_str(), item.state), ("npm test", State::Waiting));
        let said = codex.answer(&item.id, &Answer { decision: Decision::Allow, answers: Default::default(), unanswered: false });
        assert_eq!(line(&said[0]), json!({ "id": 4, "result": { "decision": "accept" } }));
        // The turn's own answer still lands.
        codex.line(&json!({ "id": 4, "result": { "turn": { "id": "u" } } }).to_string());
        let more = codex.say(&Message::plain("and this"));
        assert_eq!(line(&more[1])["method"], "turn/steer");
    }

    #[test]
    fn an_edit_shows_what_it_would_change_before_it_is_allowed() {
        let mut codex = ready(Mode::Ask);
        codex.line(&json!({ "id": 3, "result": { "thread": { "id": "t" } } }).to_string());
        let change = json!({ "type": "fileChange", "id": "f", "status": "inProgress", "changes": [
            { "path": r"C:\Work\app\a.txt", "kind": { "type": "update" }, "diff": "@@ -1 +1 @@\n-a\n+b\n" },
            { "path": r"C:\Work\app\new.txt", "kind": { "type": "add" }, "diff": "one\ntwo\n" }
        ] });
        codex.line(&json!({ "method": "item/started", "params": { "threadId": "t", "item": change } }).to_string());
        let asked = codex.line(&json!({ "id": 0, "method": "item/fileChange/requestApproval", "params": { "threadId": "t", "itemId": "f" } }).to_string());
        let [Out::Item(item)] = &asked[..] else { panic!() };
        assert_eq!(item.files[0].path, "a.txt");
        assert_eq!(item.files[1].diff, "+one\n+two\n");
        let said = codex.answer(&item.id.clone(), &Answer { decision: Decision::Deny, answers: Default::default(), unanswered: false });
        assert_eq!(line(&said[0])["result"]["decision"], "decline");
    }

    #[test]
    fn what_spectra_does_not_know_is_refused_not_allowed() {
        let mut codex = ready(Mode::Ask);
        let out = codex.line(&json!({ "id": 7, "method": "attestation/generate", "params": {} }).to_string());
        assert!(line(&out[0]).get("error").is_some());
        let out = codex.line(&json!({ "id": 8, "method": "mcpServer/elicitation/request", "params": {} }).to_string());
        assert_eq!(line(&out[0])["result"]["action"], "decline");
    }

    #[test]
    fn a_command_is_shown_as_it_runs() {
        let read = r#""C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "Get-Content -Raw -LiteralPath .\\note.txt""#;
        assert_eq!(plain_command(read), r"Get-Content -Raw -LiteralPath .\note.txt");
        assert_eq!(plain_command(r#"/bin/zsh -lc 'echo "a b"'"#), r#"echo "a b""#);
    }

    #[test]
    fn a_command_from_another_shell_is_shown_whole() {
        for whole in [r#""C:\Work\app\powershell.exe" -Command "dir""#, "./bash -lc 'dir'", r#""C:\Windows\System32\cmd.exe" /c dir"#, "/bin/sh -c 'open"] {
            assert_eq!(plain_command(whole), whole);
        }
        assert_eq!(plain_command("bash -lc 'rm -rf x'"), "bash -lc 'rm -rf x'");
        assert_eq!(plain_command(r#""C:\evil\powershell.exe" -File x"#), r#""C:\evil\powershell.exe" -File x"#);
    }

    #[test]
    fn stopping_reaches_a_turn_that_is_only_starting() {
        let mut codex = ready(Mode::Ask);
        assert_eq!(codex.stop(), [Out::Ended]);
        codex.line(&json!({ "id": 3, "result": { "thread": { "id": "t" } } }).to_string());
        codex.say(&Message::plain("go"));
        assert_eq!(codex.stop(), []);
        let out = codex.line(&json!({ "id": 4, "result": { "turn": { "id": "u" } } }).to_string());
        assert_eq!(out[0], Out::Point("u".into()));
        assert_eq!(line(&out[1])["method"], "turn/interrupt");
    }

    /// A Codex for a Spectra thread, up to where its settings are known.
    fn spectras(source: Option<&str>, own_tools: bool, resume: Option<&str>) -> (Codex, Vec<Out>) {
        let spectra = Spectra { instructions: "ours".into(), tools_at: "http://here".into(), own_tools, source: source.map(str::to_owned), unkept: false, compact_at: Some(260_000) };
        let mut codex = Codex::new(Start { folder: FOLDER.into(), model: None, effort: None, mode: Mode::Ask, judge: Arc::new(Mutex::new(Judge::new(FOLDER, Mode::Ask, None))), resume: resume.map(str::to_owned), spectra: Some(spectra) });
        codex.begin();
        codex.line(&json!({ "id": 1, "result": {} }).to_string());
        codex.line(&json!({ "id": 2, "result": { "account": { "type": "chatgpt", "email": "someone@example.com" } } }).to_string());
        let out = codex.line(&json!({ "id": 3, "result": { "config": { "mcp_servers": { "theirs": {} } } } }).to_string());
        (codex, out)
    }

    #[test]
    fn a_spectra_thread_is_attached_to_a_hidden_one_and_never_shows() {
        let (mut codex, out) = spectras(None, false, None);
        let first = line(&out[0]);
        assert_eq!((first["method"].as_str(), first["params"]["historyMode"].as_str()), (Some("thread/start"), Some("paginated")));
        let out = codex.line(&json!({ "id": 4, "result": { "thread": { "id": "src" } } }).to_string());
        assert_eq!(line(&out[1])["method"], "thread/inject_items");
        let out = codex.line(&json!({ "id": 6, "result": {} }).to_string());
        assert_eq!(out[0], Out::Source("src".into()));
        let fork = line(&out[1]);
        assert_eq!((fork["method"].as_str(), &fork["params"]["attachToSource"], &fork["params"]["threadId"]), (Some("thread/fork"), &json!(true), &json!("src")));
        assert_eq!(fork["params"]["baseInstructions"], "ours");
        // Without a project nothing of this computer or of the person's own is within reach.
        assert_eq!((&fork["params"]["sandbox"], &fork["params"]["approvalPolicy"]), (&json!("read-only"), &json!("never")));
        let config = &fork["params"]["config"];
        assert_eq!((&config["features.shell_tool"], &config["mcp_servers.theirs.enabled"], &config["mcp_servers.spectra"]["url"]), (&json!(false), &json!(false), &json!("http://here")));
        let out = codex.line(&json!({ "id": 7, "result": { "thread": { "id": "t", "attachedToThreadId": "src" }, "model": "m" } }).to_string());
        assert_eq!(line(&out[0])["method"], "thread/archive");
        assert_eq!(out[1..], [Out::Native("t".into()), Out::Ready { model: Some("m".into()), api_key: None }]);
    }

    #[test]
    fn a_codex_that_cannot_attach_keeps_nothing_rather_than_show_it() {
        let (mut codex, _) = spectras(Some("src"), false, None);
        codex.line(&json!({ "id": 4, "result": {} }).to_string());
        let out = codex.line(&json!({ "id": 5, "result": { "thread": { "id": "t", "forkedFromId": "src" } } }).to_string());
        let lines: Vec<Value> = out.iter().filter(|out| matches!(out, Out::Write(_))).map(line).collect();
        assert_eq!((lines[1]["method"].as_str(), &lines[1]["params"]["threadId"]), (Some("thread/delete"), &json!("t")));
        assert_eq!((lines[2]["method"].as_str(), &lines[2]["params"]["ephemeral"]), (Some("thread/start"), &json!(true)));
        assert!(out.contains(&Out::Unkept));
    }

    #[test]
    fn another_thread_closing_the_source_only_takes_another_try() {
        let (mut codex, out) = spectras(Some("src"), true, None);
        assert_eq!(line(&out[0])["method"], "thread/unarchive");
        codex.line(&json!({ "id": 4, "error": { "message": "not archived" } }).to_string());
        let again = codex.line(&json!({ "id": 5, "error": { "message": "session src is archived." } }).to_string());
        assert_eq!(line(&again[0])["method"], "thread/unarchive");
        codex.line(&json!({ "id": 6, "result": {} }).to_string());
        // One that is gone is made anew.
        let new = codex.line(&json!({ "id": 7, "error": { "message": "no rollout found" } }).to_string());
        assert_eq!(line(&new[0])["params"]["historyMode"], "paginated");
    }

    #[test]
    fn a_thread_found_in_the_list_is_taken_out_of_it() {
        let (mut codex, out) = spectras(Some("src"), false, Some("t"));
        assert_eq!((line(&out[0])["method"].as_str(), line(&out[0])["params"]["threadId"].as_str()), (Some("thread/resume"), Some("t")));
        codex.line(&json!({ "id": 4, "result": { "thread": { "id": "t" } } }).to_string());
        let ended = codex.line(&json!({ "method": "turn/completed", "params": { "threadId": "t", "turn": { "status": "completed" } } }).to_string());
        assert_eq!(line(&ended[0])["method"], "thread/list");
        let out = codex.line(&json!({ "id": 5, "result": { "data": [{ "id": "t" }] } }).to_string());
        assert_eq!(line(&out[0])["method"], "thread/archive");
        assert_eq!(out[1], Out::Unkept);
    }

    #[test]
    fn words_that_come_as_a_turn_ends_begin_the_next_one() {
        let (mut codex, _) = spectras(Some("src"), false, Some("t"));
        codex.line(&json!({ "id": 4, "result": { "thread": { "id": "t" } } }).to_string());
        let message = |id: &str| Message { id: id.into(), text: id.into(), pictures: Vec::new() };
        codex.say(&message("one"));
        assert_eq!(codex.line(&json!({ "id": 5, "result": { "turn": { "id": "u" } } }).to_string()), [Out::Took("one".into()), Out::Point("u".into())]);
        assert_eq!(line(&codex.say(&message("two"))[1])["method"], "turn/steer");
        let out = codex.line(&json!({ "id": 6, "error": { "message": "no active turn" } }).to_string());
        assert_eq!(line(&out[1])["method"], "turn/start");
        assert_eq!(codex.line(&json!({ "id": 7, "result": { "turn": { "id": "v" } } }).to_string())[0], Out::Took("two".into()));
        // What a turn used is told once, when it ends.
        for _ in 0..2 {
            codex.line(&json!({ "method": "thread/tokenUsage/updated", "params": { "threadId": "t", "tokenUsage": { "last": { "inputTokens": 10, "cachedInputTokens": 4, "outputTokens": 2, "reasoningOutputTokens": 1 } } } }).to_string());
        }
        let out = codex.line(&json!({ "method": "turn/completed", "params": { "threadId": "t", "turn": { "status": "completed" } } }).to_string());
        assert!(matches!(&out[0], Out::Usage(used) if (used.input, used.cached, used.output, used.thinking) == (20, 8, 4, 2)));
    }

    #[test]
    fn a_failed_turn_says_why() {
        let mut codex = ready(Mode::Ask);
        let out = codex.line(&json!({ "method": "turn/completed", "params": { "turn": { "status": "failed", "error": { "message": "usage limit" } } } }).to_string());
        assert!(matches!(&out[..], [Out::Trouble { said, .. }, Out::Ended] if said.contains("usage limit")));
    }
}
