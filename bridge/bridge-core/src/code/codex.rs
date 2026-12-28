//! Codex through its own `codex app-server`, the interface OpenAI documents for
//! apps like this one. What it prints becomes items, and what it wants to do
//! waits for the person. Checked against Codex 0.179.0.

use std::collections::{HashMap, HashSet, VecDeque};

use serde_json::{Value, json};

use super::model::{Answer, Ask, Decision, FileEdit, Item, Kind, Mode, Out, State, kept, new_id, short_path};

pub struct Start {
    pub folder: String,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub mode: Mode,
    pub resume: Option<String>,
}

/// Reads in a sandbox that can't write or go online, and asks for anything more;
/// writes in the folder and asks for the rest; or reads only, and can't ask for more.
fn approval(mode: Mode) -> &'static str {
    match mode {
        Mode::Ask | Mode::Edits => "on-request",
        Mode::Plan => "never",
    }
}

fn sandbox(mode: Mode) -> &'static str {
    match mode {
        Mode::Ask | Mode::Plan => "read-only",
        Mode::Edits => "workspace-write",
    }
}

fn sandbox_policy(mode: Mode) -> Value {
    match mode {
        Mode::Ask | Mode::Plan => json!({ "type": "readOnly", "networkAccess": false }),
        Mode::Edits => json!({ "type": "workspaceWrite", "writableRoots": [], "networkAccess": false, "excludeTmpdirEnvVar": false, "excludeSlashTmp": false }),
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
        Mode::Ask | Mode::Plan => ":read-only",
        Mode::Edits => ":workspace",
    };
    json!({
        "default_permissions": CLOSED,
        "permissions": { CLOSED: { "extends": extends, "filesystem": { "glob_scan_max_depth": 8, ":workspace_roots": files } } },
    })
}

/// Windows has a simpler sandbox that can't close single files, and runs nothing when asked to.
fn can_close(config: &Value) -> bool {
    !cfg!(windows) || matches!(config.pointer("/result/config/windows/sandbox").and_then(Value::as_str), Some("elevated" | "mxc"))
}

const LEAVE_KEYS: &str = "Never open .env files or print what is in them: they hold the person's passwords. Ask the person instead.\n\n";

const PLAN_FIRST: &str = "The person asked for a plan only. Read what you need, then say what you would change and how. Change nothing.\n\n";
/// Without it a small model takes the read-only sandbox for a refusal and gives up. The
/// sandbox is what keeps the folder safe; this only gets the question asked.
const ASK_FIRST: &str = "The person wants to be asked before anything changes. Reading needs no question. For a command that writes or goes online, request escalated permissions straight away, so that they are asked; don't stop at read-only.\n\n";

#[derive(Clone, Copy, PartialEq)]
enum Sent {
    Initialize,
    Config,
    Thread,
    Turn,
    Other,
}

struct Waiting {
    item: Item,
    request: Value,
    method: String,
}

pub struct Codex {
    start: Start,
    next: u64,
    sent: HashMap<u64, Sent>,
    thread: Option<String>,
    turn: Option<String>,
    /// Said before Codex was ready to hear it.
    held: VecDeque<String>,
    steps: HashMap<String, Item>,
    written: HashSet<String>,
    waiting: HashMap<String, Waiting>,
    stopping: bool,
    /// Its sandbox keeps the files with passwords closed.
    closed: bool,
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
            FileEdit { path: short_path(string(change, "path"), folder), diff: kept(diff) }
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
            steps: HashMap::new(),
            written: HashSet::new(),
            waiting: HashMap::new(),
            stopping: false,
            closed: false,
        }
    }

    fn request(&mut self, kind: Sent, method: &str, params: Value) -> Out {
        self.next += 1;
        self.sent.insert(self.next, kind);
        Out::Write(json!({ "id": self.next, "method": method, "params": params }).to_string())
    }

    pub fn begin(&mut self) -> Vec<Out> {
        let who = json!({ "clientInfo": { "name": "spectra", "title": "Spectra", "version": crate::app_version() } });
        vec![self.request(Sent::Initialize, "initialize", who)]
    }

    pub fn say(&mut self, text: &str) -> Vec<Out> {
        self.stopping = false;
        let mut out = vec![Out::Began];
        let Some(thread) = self.thread.clone() else {
            self.held.push_back(text.into());
            return out;
        };
        let before = match self.start.mode {
            Mode::Ask => ASK_FIRST,
            Mode::Edits => "",
            Mode::Plan => PLAN_FIRST,
        };
        let keys = if self.closed { "" } else { LEAVE_KEYS };
        let words = format!("{keys}{before}{text}");
        let input = json!([{ "type": "text", "text": words }]);
        if let Some(turn) = self.turn.clone() {
            // It is working: the words join what it is doing.
            out.push(self.request(Sent::Other, "turn/steer", json!({ "threadId": thread, "expectedTurnId": turn, "input": input })));
            return out;
        }
        let mut params = json!({
            "threadId": thread, "input": input, "cwd": self.start.folder, "approvalPolicy": approval(self.start.mode),
            "approvalsReviewer": "user",
        });
        // Said with every message, unless the limits it started with are the closer ones: the two don't mix.
        if !self.closed {
            params["sandboxPolicy"] = sandbox_policy(self.start.mode);
        }
        if let Some(model) = &self.start.model {
            params["model"] = model.clone().into();
        }
        if let Some(effort) = &self.start.effort {
            params["effort"] = effort.clone().into();
        }
        out.push(self.request(Sent::Turn, "turn/start", params));
        out
    }

    pub fn stop(&mut self) -> Vec<Out> {
        self.stopping = true;
        let mut out = Vec::new();
        for id in self.waiting.keys().cloned().collect::<Vec<_>>() {
            out.extend(self.answer(&id, &Answer { decision: Decision::Deny, answers: Default::default() }));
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
            (_, Decision::Allow) => json!({ "decision": "accept" }),
            (_, Decision::AllowThread) => json!({ "decision": "acceptForSession" }),
            (_, Decision::Deny) => json!({ "decision": if self.stopping { "cancel" } else { "decline" } }),
        };
        let mut item = waiting.item;
        item.end(if answer.decision == Decision::Deny { State::Denied } else { State::Allowed });
        vec![Out::Write(json!({ "id": waiting.request["id"], "result": result }).to_string()), Out::Item(item)]
    }

    pub fn line(&mut self, line: &str) -> Vec<Out> {
        let Ok(frame) = serde_json::from_str::<Value>(line) else { return Vec::new() };
        // Codex numbers its own requests from 0 as well: a method tells them from answers to ours.
        match (frame.get("method").and_then(Value::as_str), frame.get("id")) {
            (Some(method), Some(_)) => self.asks(&method.to_string(), &frame),
            (Some(method), None) => self.told(method, frame.get("params").unwrap_or(&Value::Null)),
            (None, Some(id)) => self.replied(id.as_u64().unwrap_or(u64::MAX), &frame),
            (None, None) => Vec::new(),
        }
    }

    fn failed(&mut self, said: &str) -> Vec<Out> {
        self.turn = None;
        let mut note = Item::note(format!("Codex stopped: {}", if said.is_empty() { "it didn't say why." } else { said }));
        note.state = State::Failed;
        vec![Out::Item(note), Out::Ended]
    }

    fn replied(&mut self, id: u64, frame: &Value) -> Vec<Out> {
        let Some(kind) = self.sent.remove(&id) else { return Vec::new() };
        if let Some(error) = frame.get("error").filter(|_| kind != Sent::Config) {
            // A word to a turn that just ended, or a stop that came too late, is no failure.
            return if kind == Sent::Other { Vec::new() } else { self.failed(string(error, "message")) };
        }
        match kind {
            Sent::Initialize => {
                vec![Out::Write(json!({ "method": "initialized" }).to_string()), self.request(Sent::Config, "config/read", json!({ "includeLayers": false }))]
            }
            Sent::Config => {
                let mut params = json!({ "cwd": self.start.folder, "approvalPolicy": approval(self.start.mode), "approvalsReviewer": "user" });
                if can_close(frame) {
                    params["config"] = closed(self.start.mode);
                } else {
                    params["sandbox"] = sandbox(self.start.mode).into();
                }
                if let Some(model) = &self.start.model {
                    params["model"] = model.clone().into();
                }
                let method = match &self.start.resume {
                    Some(thread) => {
                        params["threadId"] = thread.clone().into();
                        params["excludeTurns"] = true.into();
                        "thread/resume"
                    }
                    None => "thread/start",
                };
                vec![self.request(Sent::Thread, method, params)]
            }
            Sent::Thread => {
                let Some(thread) = frame.pointer("/result/thread/id").and_then(Value::as_str).map(str::to_owned) else {
                    return self.failed("it didn't start a conversation.");
                };
                self.thread = Some(thread.clone());
                self.closed = frame.pointer("/result/activePermissionProfile/id").and_then(Value::as_str) == Some(CLOSED);
                let mut out = vec![Out::Native(thread)];
                if !self.held.is_empty() {
                    let words = self.held.drain(..).collect::<Vec<_>>().join("\n\n");
                    out.extend(self.say(&words));
                }
                out
            }
            Sent::Turn => {
                self.turn = frame.pointer("/result/turn/id").and_then(Value::as_str).map(str::to_owned);
                if self.stopping { self.stop() } else { Vec::new() }
            }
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
            reason: params.get("reason").and_then(Value::as_str).map(str::to_owned),
            keep: true,
            questions: Vec::new(),
        });
        self.waiting.insert(id, Waiting { item: item.clone(), request: frame.clone(), method: method.into() });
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
            "turn/completed" => {
                self.turn = None;
                self.steps.clear();
                self.written.clear();
                let turn = params.get("turn").unwrap_or(&Value::Null);
                if string(turn, "status") == "failed" {
                    return self.failed(turn.pointer("/error/message").and_then(Value::as_str).unwrap_or_default());
                }
                vec![Out::Ended]
            }
            _ => Vec::new(),
        }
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
            "contextCompaction" if ended => vec![Out::Item(Item::note("Codex summed up the conversation so far to make room."))],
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
        let mut codex = Codex::new(Start { folder: FOLDER.into(), model: Some("gpt".into()), effort: None, mode, resume: None });
        codex.begin();
        assert_eq!(codex.say("hi"), [Out::Began]);
        let opened = codex.line(&json!({ "id": 1, "result": {} }).to_string());
        assert!(matches!(&opened[..], [Out::Write(first), Out::Write(then)] if first.contains("initialized") && then.contains("config/read")));
        let started = codex.line(&json!({ "id": 2, "result": { "config": { "windows": { "sandbox": "elevated" } } } }).to_string());
        assert!(matches!(&started[..], [Out::Write(start)] if start.contains("thread/start") && start.contains("**/.env") && !start.contains("\"sandbox\"")));
        codex
    }

    fn line(out: &Out) -> Value {
        let Out::Write(line) = out else { panic!("{out:?}") };
        serde_json::from_str(line).unwrap()
    }

    #[test]
    fn what_was_said_before_it_was_ready_starts_the_first_turn() {
        for (mode, policy, kind) in [(Mode::Ask, "on-request", "readOnly"), (Mode::Edits, "on-request", "workspaceWrite"), (Mode::Plan, "never", "readOnly")] {
            let mut codex = ready(mode);
            let out = codex.line(&json!({ "id": 3, "result": { "thread": { "id": "t" } } }).to_string());
            assert_eq!(out[0], Out::Native("t".into()));
            let turn = line(out.last().unwrap());
            assert_eq!(turn["method"], "turn/start");
            assert_eq!(turn["params"]["approvalPolicy"], policy);
            assert_eq!(turn["params"]["sandboxPolicy"]["type"], kind);
            assert_ne!(turn["params"]["sandboxPolicy"]["networkAccess"], true);
            assert!(turn["params"]["input"][0]["text"].as_str().unwrap().ends_with("hi"));
        }
    }

    #[test]
    fn files_with_passwords_are_closed_where_codex_can_close_them() {
        for (mode, extends) in [(Mode::Ask, ":read-only"), (Mode::Edits, ":workspace"), (Mode::Plan, ":read-only")] {
            let limits = closed(mode);
            assert_eq!(limits["permissions"][CLOSED]["extends"], extends);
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
        let said = codex.answer(&item.id, &Answer { decision: Decision::Allow, answers: Default::default() });
        assert_eq!(line(&said[0]), json!({ "id": 4, "result": { "decision": "accept" } }));
        // The turn's own answer still lands.
        codex.line(&json!({ "id": 4, "result": { "turn": { "id": "u" } } }).to_string());
        let more = codex.say("and this");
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
        let said = codex.answer(&item.id.clone(), &Answer { decision: Decision::Deny, answers: Default::default() });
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
        codex.say("go");
        assert_eq!(codex.stop(), []);
        let out = codex.line(&json!({ "id": 4, "result": { "turn": { "id": "u" } } }).to_string());
        assert_eq!(line(&out[0])["method"], "turn/interrupt");
    }

    #[test]
    fn a_failed_turn_says_why() {
        let mut codex = ready(Mode::Ask);
        let out = codex.line(&json!({ "method": "turn/completed", "params": { "turn": { "status": "failed", "error": { "message": "usage limit" } } } }).to_string());
        assert!(matches!(&out[..], [Out::Item(item), Out::Ended] if item.text.contains("usage limit")));
    }
}
