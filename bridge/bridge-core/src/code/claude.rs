//! Claude Code's stream-json, as the Agent SDK speaks it to the same program:
//! what it prints becomes items, and its questions wait for the person.
//! Checked against Claude Code 2.1.358. Nothing here touches its sign-in.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use serde_json::{Value, json};

use super::judge::{Finding, Judge, What};
use super::reading::without_the_way_in;
use crate::locks::Locked;
use super::permit::{self, May};
use super::model::{Answer, Ask, Choice, Decision, FileEdit, Item, Kind, Limit, Message, Mode, Out, Question, State, Usage, kept, new_id, short_path};

pub fn mode_word(mode: Mode) -> &'static str {
    match mode {
        // What asks is decided in `judge.rs`. Claude's own way of letting edits through lets `rm` through too.
        Mode::Ask | Mode::Edits => "default",
        Mode::Plan => "plan",
    }
}

/// Files with a project's passwords, when the person turned them off. Every call is
/// judged as well; this also keeps them out of what Claude's own search goes through.
const KEY_FILES: &str = "Read(.env),Read(.env.local),Read(.env.*.local),Read(.env.development),Read(.env.production),Read(.env.staging),Read(.env.test)";

/// Claude's whole command line. Its own settings, instructions and rules load
/// as they do in a terminal; the mode is always said, so a default of
/// "never ask" in someone's settings doesn't apply here.
pub fn args(model: Option<&str>, effort: Option<&str>, mode: Mode, closed: bool, resume: Option<&str>) -> Vec<String> {
    let mut args: Vec<String> = [
        "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
        "--permission-prompt-tool", "stdio", "--permission-mode", mode_word(mode),
    ]
    .iter()
    .map(ToString::to_string)
    .collect();
    if closed {
        args.extend(["--disallowedTools".to_string(), KEY_FILES.to_string()]);
    }
    for (flag, value) in [("--model", model), ("--effort", effort), ("--resume", resume)] {
        if let Some(value) = value {
            args.extend([flag.to_string(), value.to_string()]);
        }
    }
    args
}

/// A conversation of a Spectra thread.
pub struct Conversation<'a> {
    pub model: Option<&'a str>,
    pub effort: Option<&'a str>,
    pub mode: Mode,
    /// The person turned off files with passwords.
    pub closed: bool,
    /// Spectra's own instructions, in a private file.
    pub instructions: &'a str,
    /// Where Spectra's tools answer, on this computer.
    pub tools_at: &'a str,
    /// Its own tools for files and commands: only once a project is open.
    pub own_tools: bool,
    pub id: Id<'a>,
}

pub enum Id<'a> {
    New(&'a str),
    Resume(&'a str),
    /// Goes on from an earlier point as a new conversation.
    Before { from: &'a str, point: &'a str, new: &'a str },
}

/// The command line for a Spectra thread. `-p` keeps it out of Claude's own lists.
pub fn conversation(of: &Conversation) -> Vec<String> {
    let config = json!({ "mcpServers": { "spectra": { "type": "http", "url": of.tools_at } } }).to_string();
    let mut args: Vec<String> = [
        "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--replay-user-messages",
        "--system-prompt-file", of.instructions, "--mcp-config", &config, "--allowedTools", "mcp__spectra",
    ]
    .iter()
    .map(ToString::to_string)
    .collect();
    if of.own_tools {
        args.extend(
            ["--tools", "default", "--setting-sources", "user,project,local", "--permission-prompt-tool", "stdio", "--permission-mode", mode_word(of.mode)]
                .map(str::to_owned),
        );
        if of.closed {
            args.extend(["--disallowedTools", KEY_FILES].map(str::to_owned));
        }
    } else {
        // Nothing on this computer is within reach, and none of the person's own settings load.
        args.extend(["--tools", "", "--setting-sources", "", "--strict-mcp-config"].map(str::to_owned));
    }
    let own: &[(&str, &str)] = match &of.id {
        Id::New(id) => &[("--session-id", id)],
        Id::Resume(id) => &[("--resume", id)],
        Id::Before { from, point, new } => &[("--resume", from), ("--resume-session-at", point), ("--session-id", new)],
    };
    for (flag, value) in own {
        args.extend([flag.to_string(), value.to_string()]);
    }
    if matches!(of.id, Id::Before { .. }) {
        args.push("--fork-session".into());
    }
    for (flag, value) in [("--model", of.model), ("--effort", of.effort)] {
        if let Some(value) = value {
            args.extend([flag.to_string(), value.to_string()]);
        }
    }
    args
}

/// Spectra's own tools arrive by their own way, and are never steps of Claude's.
fn spectras(tool: &str) -> bool {
    tool.starts_with("mcp__spectra__")
}

/// The same step again, whatever words it comes with.
fn step_of(tool: &str, input: &Value) -> String {
    let mut input = input.clone();
    if let Some(fields) = input.as_object_mut() {
        for words in ["description", "timeout"] {
            fields.remove(words);
        }
    }
    format!("{tool} {input}")
}

const UNANSWERED: &str = "Not done: no answer came from the person. They did not say no. Go on without it, say in one sentence that it couldn't be asked, and offer to try again.";
const REFUSED: &str = "The person said no. Ask them what they would like instead, or go on without it.";

struct Waiting {
    item: Item,
    input: Value,
    tool: String,
    /// The id of the step it is about.
    call: String,
    finding: Finding,
}

pub struct Claude {
    folder: String,
    /// It outlives the program, which is started again for another project or model.
    judge: Arc<Mutex<Judge>>,
    /// What was found about a call, by its id, until the person is asked.
    found: HashMap<String, Finding>,
    /// Why a call was refused before it ran, by its id, until its step is over.
    refused: HashMap<String, String>,
    /// The message being written, and its open words by block.
    message: String,
    blocks: HashMap<u64, Item>,
    /// Calls of Spectra's own tools it is writing, by block: their id and name.
    drafts: HashMap<u64, (String, String)>,
    steps: HashMap<String, Item>,
    waiting: HashMap<String, Waiting>,
    working: bool,
    asked: u64,
    /// Spectra's ids of the messages it hasn't taken in yet, by the ids it was given.
    said: HashMap<String, String>,
    /// Calls of Spectra's own tools that have no answer in the conversation yet.
    ours: std::collections::HashSet<String>,
    model: String,
    /// What each model had used by the end of the last turn: Claude counts from its start.
    used: HashMap<String, Usage>,
    /// How long the conversation was when it last asked its model.
    context: u64,
    limit: Limit,
    trouble: Option<&'static str>,
}

fn text_of(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Array(parts) => parts.iter().filter_map(|part| part.get("text").and_then(Value::as_str)).collect::<Vec<_>>().join("\n"),
        _ => String::new(),
    }
}

fn string<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or_default()
}

/// What a tool call is, in the page's words: its kind, and what it is about.
fn describe(tool: &str, input: &Value, folder: &str) -> (&'static str, String) {
    let first = |keys: &[&str]| keys.iter().map(|key| string(input, key)).find(|text| !text.is_empty()).unwrap_or_default().to_string();
    match tool {
        "Bash" | "PowerShell" | "Monitor" => ("command", without_the_way_in(string(input, "command"), folder).into()),
        "Edit" | "Write" | "MultiEdit" | "NotebookEdit" => ("edit", short_path(&first(&["file_path", "notebook_path"]), folder)),
        "Read" => ("read", short_path(&first(&["file_path"]), folder)),
        "Glob" | "Grep" => ("search", first(&["pattern"])),
        "WebSearch" | "WebFetch" => ("web", first(&["query", "url"])),
        "Task" | "Agent" => ("agent", first(&["description", "prompt"])),
        _ => {
            // mcp__server__tool reads as "server: tool".
            let name = tool.strip_prefix("mcp__").map_or_else(|| tool.to_string(), |rest| rest.replacen("__", ": ", 1));
            let about = first(&["description", "title", "query", "path", "url"]);
            ("other", if about.is_empty() { name } else { format!("{name}: {about}") })
        }
    }
}

/// The change an edit would make, before it is made.
fn proposed(tool: &str, input: &Value, folder: &str) -> Vec<FileEdit> {
    let path = short_path(string(input, "file_path"), folder);
    let lines = |sign: char, text: &str| text.lines().map(|line| format!("{sign}{line}\n")).collect::<String>();
    let diff = match tool {
        "Edit" => format!("{}{}", lines('-', string(input, "old_string")), lines('+', string(input, "new_string"))),
        "Write" => lines('+', string(input, "content")),
        "MultiEdit" => input
            .get("edits")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(|edit| format!("@@\n{}{}", lines('-', string(edit, "old_string")), lines('+', string(edit, "new_string"))))
            .collect(),
        _ => return Vec::new(),
    };
    vec![FileEdit { path, diff: kept(diff), kind: if tool == "Write" { String::new() } else { "changed".into() } }]
}

/// The change an edit made, from what the tool reported.
fn made(result: &Value, folder: &str) -> Vec<FileEdit> {
    let path = string(result, "filePath");
    if path.is_empty() {
        return Vec::new();
    }
    let hunks = result.get("structuredPatch").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
    let mut diff = String::new();
    for hunk in hunks {
        let number = |key: &str| hunk.get(key).and_then(Value::as_u64).unwrap_or_default();
        diff.push_str(&format!("@@ -{},{} +{},{} @@\n", number("oldStart"), number("oldLines"), number("newStart"), number("newLines")));
        for line in hunk.get("lines").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str) {
            diff.push_str(line);
            diff.push('\n');
        }
    }
    let new = string(result, "type") == "create";
    if hunks.is_empty() && new {
        diff = string(result, "content").lines().map(|line| format!("+{line}\n")).collect();
    }
    vec![FileEdit { path: short_path(path, folder), diff: kept(diff), kind: if new { "added" } else { "changed" }.into() }]
}

fn questions(input: &Value) -> Vec<Question> {
    input
        .get("questions")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|asked| Question {
            question: string(asked, "question").to_string(),
            several: asked.get("multiSelect").and_then(Value::as_bool).unwrap_or(false),
            choices: asked
                .get("options")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .map(|option| Choice { label: string(option, "label").to_string(), about: Some(string(option, "description").to_string()).filter(|about| !about.is_empty()) })
                .collect(),
        })
        .collect()
}

impl Claude {
    pub fn new(folder: &str, judge: Arc<Mutex<Judge>>) -> Self {
        Self {
            folder: folder.into(),
            judge,
            found: HashMap::new(),
            refused: HashMap::new(),
            message: String::new(),
            blocks: HashMap::new(),
            drafts: HashMap::new(),
            steps: HashMap::new(),
            waiting: HashMap::new(),
            working: false,
            asked: 0,
            said: HashMap::new(),
            ours: Default::default(),
            model: String::new(),
            used: HashMap::new(),
            limit: Limit::default(),
            trouble: None,
            context: 0,
        }
    }

    /// Every call is shown here before it runs, also those Claude would let through by itself.
    pub fn begin(&mut self) -> Vec<Out> {
        vec![self.control(json!({ "subtype": "initialize", "hooks": { "PreToolUse": [{ "matcher": null, "hookCallbackIds": ["judge"] }] } }))]
    }

    fn hooked(&mut self, id: &str, request: &Value) -> Vec<Out> {
        let input = request.get("input").unwrap_or(&Value::Null);
        let tool = string(input, "tool_name");
        let call = Some(string(request, "tool_use_id")).filter(|call| !call.is_empty()).unwrap_or(string(input, "tool_use_id")).to_string();
        let mut judge = self.judge.locked();
        // A question is the person's to answer.
        let said = if spectras(tool) || matches!(tool, "AskUserQuestion" | "ExitPlanMode") {
            json!({})
        } else {
            let given = input.get("tool_input").unwrap_or(&Value::Null);
            let finding = judge.after_no(&step_of(tool, given)).unwrap_or_else(|| judge.tool(tool, given, Some(string(input, "cwd"))));
            if judge.mode == Mode::Plan && finding.refused.is_none() && !finding.reasons.iter().any(|reason| reason.what == What::Keys) {
                // Claude keeps to a plan by itself; only what holds passwords asks here.
                json!({})
            } else if let Some(why) = &finding.refused {
                self.refused.insert(call, permit::to_the_person(why).to_string());
                json!({ "hookSpecificOutput": { "hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": why } })
            } else if finding.goes() {
                judge.went(finding.leaves);
                judge.begins(&call);
                json!({ "hookSpecificOutput": { "hookEventName": "PreToolUse", "permissionDecision": "allow" } })
            } else {
                let why = finding.why().unwrap_or_default();
                self.found.insert(call, finding);
                json!({ "hookSpecificOutput": { "hookEventName": "PreToolUse", "permissionDecision": "ask", "permissionDecisionReason": why } })
            }
        };
        vec![Out::Write(json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id, "response": said } }).to_string())]
    }

    pub fn say(&mut self, message: &Message) -> Vec<Out> {
        self.working = true;
        self.judge.locked().heard();
        let mut frame = json!({ "type": "user", "message": { "role": "user", "content": message.text } });
        if !message.pictures.is_empty() {
            let mut parts: Vec<Value> = message
                .pictures
                .iter()
                .map(|picture| json!({
                    "type": if picture.media_type == "application/pdf" { "document" } else { "image" },
                    "source": { "type": "base64", "media_type": picture.media_type, "data": picture.base64 },
                }))
                .collect();
            parts.push(json!({ "type": "text", "text": message.text }));
            frame["message"]["content"] = parts.into();
        }
        if !message.id.is_empty() {
            let id = new_id();
            frame["uuid"] = id.clone().into();
            self.said.insert(id, message.id.clone());
        }
        vec![Out::Began, Out::Write(frame.to_string())]
    }

    /// Asks what is left of the plan. It answers whatever it is doing, and no model runs for it.
    pub fn ask_left(&mut self) -> Vec<Out> {
        vec![self.control(crate::agent_relay::claude_usage())]
    }

    fn control(&mut self, request: Value) -> Out {
        self.asked += 1;
        Out::Write(json!({ "type": "control_request", "request_id": format!("spectra-{}", self.asked), "request": request }).to_string())
    }

    /// Other choices from the next step on, in the same conversation.
    pub fn set(&mut self, model: Option<&str>, effort: Option<&str>, mode: Option<Mode>) -> Vec<Out> {
        let mut out = vec![self.control(json!({ "subtype": "set_model", "model": model }))];
        if let Some(effort) = effort {
            out.push(self.control(json!({ "subtype": "apply_flag_settings", "settings": { "effortLevel": effort } })));
        }
        if let Some(mode) = mode {
            self.judge.locked().mode = mode;
            out.push(self.control(json!({ "subtype": "set_permission_mode", "mode": mode_word(mode) })));
        }
        out
    }

    /// Has it sum up the conversation so far, with nobody waiting for it.
    pub fn sum_up(&mut self) -> Vec<Out> {
        self.working = true;
        vec![Out::Write(json!({ "type": "user", "message": { "role": "user", "content": "/compact" } }).to_string())]
    }

    pub fn stop(&mut self) -> Vec<Out> {
        let mut out = Vec::new();
        for id in self.waiting.keys().cloned().collect::<Vec<_>>() {
            out.extend(self.answer(&id, &Answer::none()));
        }
        out.push(self.control(json!({ "subtype": "interrupt" })));
        out
    }

    pub fn answer(&mut self, id: &str, answer: &Answer) -> Vec<Out> {
        let Some(waiting) = self.waiting.remove(id) else { return Vec::new() };
        let mut out = Vec::new();
        let response = if answer.unanswered {
            json!({ "behavior": "deny", "message": UNANSWERED })
        } else if answer.decision == Decision::Deny {
            self.judge.locked().no(step_of(&waiting.tool, &waiting.input));
            json!({ "behavior": "deny", "message": REFUSED })
        } else {
            let mut allowed = json!({ "behavior": "allow", "updatedInput": waiting.input });
            if waiting.tool == "AskUserQuestion" {
                allowed["updatedInput"]["answers"] = json!(answer.answers);
            }
            if waiting.tool == "ExitPlanMode" {
                // The plan is agreed: from here it works, and asks as it usually does.
                allowed["updatedPermissions"] = json!([{ "type": "setMode", "mode": "default", "destination": "session" }]);
                let mut judge = self.judge.locked();
                judge.mode = Mode::Edits;
                if judge.rows().project != May::Allow {
                    judge.mode = Mode::Ask;
                }
                out.push(Out::Mode(judge.mode));
            } else {
                let mut judge = self.judge.locked();
                match answer.decision {
                    Decision::AllowThread => judge.allow_in_thread(&waiting.finding),
                    Decision::AllowAlways => judge.allow_always(&waiting.finding),
                    _ => {}
                }
                judge.went(waiting.finding.leaves);
                judge.begins(&waiting.call);
            }
            allowed
        };
        out.push(Out::Write(
            json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id, "response": response } }).to_string(),
        ));
        let mut item = waiting.item;
        if !answer.answers.is_empty() {
            item.text = answer.answers.iter().map(|(asked, said)| format!("{asked}\n{said}")).collect::<Vec<_>>().join("\n\n");
        }
        item.end(if answer.decision == Decision::Deny { State::Denied } else { State::Allowed });
        out.push(Out::Item(item));
        out
    }

    pub fn line(&mut self, line: &str) -> Vec<Out> {
        let Ok(frame) = serde_json::from_str::<Value>(line) else { return Vec::new() };
        // What a helper of Claude's writes is its own; only its questions come up here.
        let nested = frame.get("parent_tool_use_id").is_some_and(|parent| !parent.is_null());
        match string(&frame, "type") {
            "control_request" => self.asks(&frame),
            "control_cancel_request" => self.withdrawn(string(&frame, "request_id")),
            "system" if string(&frame, "subtype") == "init" => {
                let key = Some(string(&frame, "apiKeySource")).filter(|key| !matches!(*key, "" | "none")).map(str::to_owned);
                self.model = string(&frame, "model").to_string();
                let mut out = vec![
                    Out::Native(string(&frame, "session_id").to_string()),
                    Out::Ready { model: Some(self.model.clone()).filter(|model| !model.is_empty()), api_key: key },
                ];
                if !self.working {
                    self.working = true;
                    out.push(Out::Began);
                }
                out
            }
            "system" if string(&frame, "subtype") == "compact_boundary" => {
                self.context = 0;
                vec![Out::Compacted]
            }
            "user" if frame.get("isReplay").and_then(Value::as_bool) == Some(true) => {
                self.said.remove(string(&frame, "uuid")).map(Out::Took).into_iter().collect()
            }
            "stream_event" if !nested => self.streamed(frame.get("event").unwrap_or(&Value::Null)),
            "assistant" if !nested => self.said(&frame),
            "user" if !nested => self.stepped(&frame),
            "rate_limit_event" => {
                let said = frame.get("rate_limit_info").cloned().unwrap_or_default();
                let mut out = Vec::new();
                if string(&said, "status") == "rejected" {
                    let kind = string(&said, "rateLimitType");
                    self.limit = Limit {
                        until: said.get("resetsAt").and_then(Value::as_i64).map(|at| at * 1000),
                        family: kind.strip_prefix("seven_day_").filter(|family| ["fable", "opus", "sonnet", "haiku"].contains(family)).map(str::to_owned),
                        whole: matches!(kind, "five_hour" | "seven_day"),
                    };
                    self.trouble = Some("limit");
                    out.push(Out::Limit(self.limit.clone()));
                }
                out.push(Out::Left { said, whole: false });
                out
            }
            // The one answer that is waited for: what is left of the plan.
            "control_response" => match frame.pointer("/response/response/rate_limits") {
                Some(said) if said.is_object() => vec![Out::Left { said: said.clone(), whole: true }],
                _ => Vec::new(),
            },
            "result" => self.finished(&frame),
            _ => Vec::new(),
        }
    }

    fn asks(&mut self, frame: &Value) -> Vec<Out> {
        let id = string(frame, "request_id").to_string();
        let request = frame.get("request").unwrap_or(&Value::Null);
        if string(request, "subtype") == "hook_callback" {
            return self.hooked(&id, request);
        }
        if string(request, "subtype") != "can_use_tool" {
            let refused = json!({ "type": "control_response", "response": { "subtype": "error", "request_id": id, "error": "Spectra doesn't answer this." } });
            return vec![Out::Write(refused.to_string())];
        }
        let tool = string(request, "tool_name").to_string();
        let input = request.get("input").cloned().unwrap_or_else(|| json!({}));
        let call = string(request, "tool_use_id").to_string();
        let theirs = matches!(tool.as_str(), "AskUserQuestion" | "ExitPlanMode");
        let finding = match self.found.remove(&call) {
            Some(finding) => finding,
            None if theirs => Finding::default(),
            None => {
                let judge = self.judge.locked();
                judge.after_no(&step_of(&tool, &input)).unwrap_or_else(|| judge.tool(&tool, &input, None))
            }
        };
        if let Some(why) = &finding.refused {
            self.refused.insert(call, permit::to_the_person(why).to_string());
            let refused = json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id, "response": { "behavior": "deny", "message": why } } });
            return vec![Out::Write(refused.to_string())];
        }
        if !theirs && finding.goes() {
            let mut judge = self.judge.locked();
            judge.went(finding.leaves);
            judge.begins(&call);
            let allowed = json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id, "response": { "behavior": "allow", "updatedInput": input } } });
            return vec![Out::Write(allowed.to_string())];
        }
        let (kind, title) = describe(&tool, &input, &self.folder);
        let mut item = Item::new(id.clone(), Kind::Ask, State::Waiting);
        let what = match tool.as_str() {
            "AskUserQuestion" => "question",
            "ExitPlanMode" => "plan",
            _ if matches!(kind, "command" | "edit") => kind,
            _ => "other",
        };
        item.title = title;
        if what == "plan" {
            item.title = String::new();
            item.text = kept(string(&input, "plan").to_string());
        }
        item.files = proposed(&tool, &input, &self.folder);
        item.ask = Some(Ask {
            what: what.into(),
            reason: finding.why(),
            about: Some(string(&input, "description").trim().to_string()).filter(|about| what == "command" && !about.is_empty()),
            keep: finding.again().is_some(),
            again: finding.again(),
            questions: if what == "question" { questions(&input) } else { Vec::new() },
        });
        self.waiting.insert(id, Waiting { item: item.clone(), input, tool, call, finding });
        vec![Out::Item(item)]
    }

    fn withdrawn(&mut self, id: &str) -> Vec<Out> {
        let Some(waiting) = self.waiting.remove(id) else { return Vec::new() };
        let mut item = waiting.item;
        item.end(State::Denied);
        vec![Out::Item(item)]
    }

    fn streamed(&mut self, event: &Value) -> Vec<Out> {
        let index = event.get("index").and_then(Value::as_u64).unwrap_or_default();
        match string(event, "type") {
            "message_start" => {
                self.message = event.pointer("/message/id").and_then(Value::as_str).unwrap_or_default().to_string();
                self.blocks.clear();
                self.drafts.clear();
                Vec::new()
            }
            "content_block_start" => {
                let kind = match event.pointer("/content_block/type").and_then(Value::as_str) {
                    Some("text") => Kind::Reply,
                    Some("thinking") => Kind::Thinking,
                    Some("tool_use") => {
                        let block = &event["content_block"];
                        let Some(name) = string(block, "name").strip_prefix("mcp__spectra__") else { return Vec::new() };
                        let (id, name) = (string(block, "id").to_string(), name.to_string());
                        self.drafts.insert(index, (id.clone(), name.clone()));
                        return vec![Out::Draft { id, name, text: String::new() }];
                    }
                    _ => return Vec::new(),
                };
                let item = Item::new(format!("{}:{index}", self.message), kind, State::Running);
                self.blocks.insert(index, item);
                // It shows with its first words: thinking often has none.
                Vec::new()
            }
            "content_block_delta" => {
                let delta = event.get("delta").unwrap_or(&Value::Null);
                let text = match string(delta, "type") {
                    "text_delta" => string(delta, "text"),
                    "thinking_delta" => string(delta, "thinking"),
                    "input_json_delta" => {
                        let Some((id, name)) = self.drafts.get(&index).filter(|_| !string(delta, "partial_json").is_empty()) else { return Vec::new() };
                        return vec![Out::Draft { id: id.clone(), name: name.clone(), text: string(delta, "partial_json").into() }];
                    }
                    _ => return Vec::new(),
                };
                let Some(item) = self.blocks.get_mut(&index).filter(|_| !text.is_empty()) else { return Vec::new() };
                let first = item.text.is_empty();
                item.text.push_str(text);
                if first { vec![Out::Item(item.clone())] } else { vec![Out::Append { id: item.id.clone(), text: text.into() }] }
            }
            "content_block_stop" => {
                let Some(mut item) = self.blocks.remove(&index).filter(|item| !item.text.is_empty()) else { return Vec::new() };
                item.text = kept(item.text);
                item.end(State::Done);
                vec![Out::Item(item)]
            }
            _ => Vec::new(),
        }
    }

    fn said(&mut self, frame: &Value) -> Vec<Out> {
        let streamed = string(frame.get("message").unwrap_or(&Value::Null), "id") == self.message && !self.message.is_empty();
        let mut out: Vec<Out> = Some(string(frame, "uuid")).filter(|id| !id.is_empty()).map(|id| Out::Point(id.into())).into_iter().collect();
        self.trouble = match string(frame, "error") {
            "authentication_failed" | "oauth_org_not_allowed" => Some("signed-out"),
            "billing_error" | "rate_limit" => Some("limit"),
            "model_not_found" => Some("model"),
            _ => self.trouble,
        };
        if let Some(used) = frame.pointer("/message/usage") {
            let number = |key: &str| used.get(key).and_then(Value::as_u64).unwrap_or_default();
            let asked = number("input_tokens") + number("cache_read_input_tokens") + number("cache_creation_input_tokens");
            if asked > 0 {
                self.context = asked;
            }
        }
        for block in frame.pointer("/message/content").and_then(Value::as_array).into_iter().flatten() {
            match string(block, "type") {
                "tool_use" => {
                    let id = string(block, "id").to_string();
                    let tool = string(block, "name");
                    if spectras(tool) {
                        self.ours.insert(id);
                        continue;
                    }
                    // Its question is shown as a question, not as a step too.
                    // Nor is what Claude does for itself: finding its tools, and the file it drafts a plan in.
                    if matches!(tool, "AskUserQuestion" | "ExitPlanMode" | "ToolSearch") {
                        continue;
                    }
                    let input = block.get("input").unwrap_or(&Value::Null);
                    if short_path(string(input, "file_path"), &self.folder).contains("/.claude/plans/") {
                        continue;
                    }
                    let (kind, title) = describe(tool, input, &self.folder);
                    let mut item = Item::new(id.clone(), Kind::Step, State::Running);
                    item.tool = Some(kind.into());
                    item.title = title;
                    self.steps.insert(id, item.clone());
                    out.push(Out::Item(item));
                }
                // Words that didn't stream, like a notice from the program itself.
                "text" if !streamed && self.trouble.is_none() && !string(block, "text").is_empty() => {
                    let mut item = Item::new(new_id(), Kind::Reply, State::Running).text(string(block, "text"));
                    item.end(State::Done);
                    out.push(Out::Item(item));
                }
                _ => {}
            }
        }
        out
    }

    fn stepped(&mut self, frame: &Value) -> Vec<Out> {
        let mut out = Vec::new();
        for block in frame.pointer("/message/content").and_then(Value::as_array).into_iter().flatten() {
            if self.ours.remove(string(block, "tool_use_id")) {
                out.push(Out::Heard);
            }
            let Some(mut item) = self.steps.remove(string(block, "tool_use_id")) else { continue };
            let failed = block.get("is_error").and_then(Value::as_bool).unwrap_or(false);
            self.judge.locked().ends(string(block, "tool_use_id"));
            match item.tool.as_deref() {
                Some("edit") if !failed => {
                    item.files = made(frame.get("tool_use_result").unwrap_or(&Value::Null), &self.folder);
                    self.judge.locked().made(&item.files);
                }
                // A file it read is on the computer already; its words needn't be kept again.
                Some("read") if !failed => {}
                _ => item.text = kept(text_of(block.get("content").unwrap_or(&Value::Null))),
            }
            if let Some(why) = self.refused.remove(string(block, "tool_use_id")).filter(|_| failed) {
                item.text = why;
                item.end(State::Denied);
            } else if failed && item.text.contains(UNANSWERED) {
                item.text = "No answer came, so it didn't go ahead.".into();
                item.end(State::Denied);
            } else if failed && item.text.contains(REFUSED) {
                item.text.clear();
                item.end(State::Denied);
            } else {
                item.end(if failed { State::Failed } else { State::Done });
            }
            out.push(Out::Item(item));
        }
        out
    }

    fn finished(&mut self, frame: &Value) -> Vec<Out> {
        self.working = false;
        self.message.clear();
        self.blocks.clear();
        self.steps.clear();
        self.ours.clear();
        let mut out = self.usage(frame);
        let trouble = self.trouble.take();
        let stopped = string(frame, "terminal_reason").starts_with("aborted");
        if frame.get("is_error").and_then(Value::as_bool).unwrap_or(false) && !stopped {
            let errors = frame.get("errors").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).collect::<Vec<_>>().join("\n");
            let said = [string(frame, "result"), &errors].into_iter().find(|text| !text.trim().is_empty()).unwrap_or("It stopped without saying why.").to_string();
            out.push(Out::Trouble { kind: trouble, said });
        }
        out.push(Out::Ended);
        out
    }

    /// Claude says what each model used since its program began; a turn is what came on top.
    fn usage(&mut self, frame: &Value) -> Vec<Out> {
        let Some(models) = frame.get("modelUsage").and_then(Value::as_object) else { return Vec::new() };
        let mut out = Vec::new();
        for (model, said) in models {
            let number = |key: &str| said.get(key).and_then(Value::as_u64).unwrap_or_default();
            let (cached, cache_written) = (number("cacheReadInputTokens"), number("cacheCreationInputTokens"));
            let now = Usage { model: model.clone(), input: number("inputTokens") + cached + cache_written, cached, cache_written, output: number("outputTokens"), ..Usage::default() };
            let before = self.used.insert(model.clone(), now.clone()).unwrap_or_default();
            let turn = Usage {
                input: now.input.saturating_sub(before.input),
                cached: now.cached.saturating_sub(before.cached),
                cache_written: now.cache_written.saturating_sub(before.cache_written),
                output: now.output.saturating_sub(before.output),
                context: Some(self.context).filter(|context| *context > 0),
                window: said.get("contextWindow").and_then(Value::as_u64).filter(|window| *window > 0),
                ..now
            };
            if turn.input + turn.output > 0 {
                out.push(Out::Usage(turn));
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FOLDER: &str = r"C:\Work\app";

    fn asked(tool: &str, input: Value, suggestions: Value) -> String {
        json!({ "type": "control_request", "request_id": "r1", "request": { "subtype": "can_use_tool", "tool_name": tool, "input": input, "permission_suggestions": suggestions } }).to_string()
    }

    fn written(out: &[Out]) -> Value {
        out.iter().find_map(|out| if let Out::Write(line) = out { serde_json::from_str(line).ok() } else { None }).unwrap()
    }

    fn claude() -> Claude {
        Claude::new(FOLDER, Arc::new(Mutex::new(Judge::new(FOLDER, Mode::Edits, None))))
    }

    fn say(decision: Decision) -> Answer {
        Answer { decision, answers: Default::default(), unanswered: false }
    }

    #[test]
    fn the_command_line_always_says_the_mode_and_never_skips_questions() {
        for mode in [Mode::Ask, Mode::Edits, Mode::Plan] {
            let args = args(Some("opus"), Some("high"), mode, true, Some("s1"));
            let at = args.iter().position(|arg| arg == "--permission-mode").unwrap();
            assert_eq!(args[at + 1], mode_word(mode));
            assert!(args.iter().any(|arg| arg == "--permission-prompt-tool"));
            let closed = args.iter().position(|arg| arg == "--disallowedTools").unwrap();
            assert!(args[closed + 1].starts_with("Read(.env),") && args[closed + 2].starts_with("--"));
            assert!(!args.iter().any(|arg| arg.contains("dangerously") || arg.contains("bypass") || arg == "auto" || arg == "dontAsk"));
        }
    }

    #[test]
    fn a_spectra_thread_reaches_this_computer_only_with_a_project() {
        let of = |own_tools: bool, id: Id| conversation(&Conversation { model: Some("haiku"), effort: Some("low"), mode: Mode::Ask, closed: true, instructions: "s.md", tools_at: "http://here", own_tools, id });
        let after = |args: &[String], flag: &str| args.iter().position(|arg| arg == flag).map(|at| args[at + 1].clone());
        let alone = of(false, Id::New("n"));
        assert_eq!((after(&alone, "--tools"), after(&alone, "--setting-sources"), after(&alone, "--session-id")), (Some(String::new()), Some(String::new()), Some("n".into())));
        assert!(alone.iter().any(|arg| arg == "--strict-mcp-config") && alone[0] == "-p");
        let project = of(true, Id::Resume("r"));
        assert_eq!((after(&project, "--tools"), after(&project, "--permission-mode"), after(&project, "--resume")), (Some("default".into()), Some("default".into()), Some("r".into())));
        assert!(after(&project, "--disallowedTools").unwrap().starts_with("Read(.env),"));
        let back = of(false, Id::Before { from: "r", point: "p", new: "n" });
        assert_eq!((after(&back, "--resume"), after(&back, "--resume-session-at"), after(&back, "--session-id")), (Some("r".into()), Some("p".into()), Some("n".into())));
        assert!(back.iter().any(|arg| arg == "--fork-session"));
        for args in [alone, project, back] {
            assert!(!args.iter().any(|arg| arg.contains("dangerously") || arg.contains("bypass") || arg == "--no-session-persistence"));
        }
    }

    #[test]
    fn a_message_is_known_again_when_it_is_taken_in() {
        let mut claude = claude();
        let sent = written(&claude.say(&Message { id: "m1".into(), text: "hi".into(), pictures: vec![super::super::model::Picture { media_type: "application/pdf".into(), base64: "AA".into() }] }));
        assert_eq!((&sent["message"]["content"][0]["type"], &sent["message"]["content"][1]["text"]), (&json!("document"), &json!("hi")));
        assert_eq!(claude.line(&json!({ "type": "user", "isReplay": true, "uuid": sent["uuid"], "message": { "content": "hi" } }).to_string()), [Out::Took("m1".into())]);
        // Spectra's own tools are no steps of Claude's; their answer is known when it is in.
        let call = json!({ "type": "assistant", "uuid": "a1", "message": { "id": "m", "content": [{ "type": "tool_use", "id": "t1", "name": "mcp__spectra__read_artifact", "input": {} }] } });
        assert_eq!(claude.line(&call.to_string()), [Out::Point("a1".into())]);
        let heard = json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": "t1", "content": "x" }] } });
        assert_eq!(claude.line(&heard.to_string()), [Out::Heard]);
    }

    #[test]
    fn how_long_the_conversation_is_goes_with_what_a_turn_used() {
        let mut claude = claude();
        claude.line(&json!({ "type": "assistant", "message": { "id": "m1", "usage": { "input_tokens": 2, "cache_read_input_tokens": 180_000, "cache_creation_input_tokens": 500 }, "content": [] } }).to_string());
        let result = |output: u64| json!({ "type": "result", "modelUsage": { "claude-haiku": { "inputTokens": 1, "outputTokens": output, "contextWindow": 1_000_000 } } }).to_string();
        let told = |out: Vec<Out>| out.into_iter().find_map(|out| if let Out::Usage(used) = out { Some((used.context, used.window)) } else { None });
        assert_eq!(told(claude.line(&result(5))), Some((Some(180_502), Some(1_000_000))));
        // Summed up by itself: how long it is now is only known at its next question.
        assert!(matches!(&claude.sum_up()[..], [Out::Write(line)] if line.contains("/compact")));
        assert!(matches!(&claude.line(&json!({ "type": "system", "subtype": "compact_boundary" }).to_string())[..], [Out::Compacted]));
        let out = claude.line(&result(9));
        assert!(matches!(out.last(), Some(Out::Ended)));
        assert_eq!(told(out), Some((None, Some(1_000_000))));
    }

    #[test]
    fn a_turn_is_counted_without_the_ones_before_it() {
        let mut claude = claude();
        let result = |input: u64, output: u64| json!({ "type": "result", "modelUsage": { "claude-haiku": { "inputTokens": input, "cacheReadInputTokens": 10, "cacheCreationInputTokens": 5, "outputTokens": output } } }).to_string();
        let first = claude.line(&result(3, 7));
        assert!(matches!(&first[0], Out::Usage(used) if (used.input, used.cached, used.cache_written, used.output) == (18, 10, 5, 7)));
        let next = claude.line(&result(4, 9));
        assert!(matches!(&next[0], Out::Usage(used) if (used.input, used.cached, used.output) == (1, 0, 2)));
    }

    #[test]
    fn words_arrive_as_they_are_written_and_end_whole() {
        let mut claude = claude();
        let event = |event: Value| json!({ "type": "stream_event", "event": event, "parent_tool_use_id": null }).to_string();
        claude.line(&event(json!({ "type": "message_start", "message": { "id": "m1" } })));
        assert!(claude.line(&event(json!({ "type": "content_block_start", "index": 0, "content_block": { "type": "text" } }))).is_empty());
        let first = claude.line(&event(json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "text_delta", "text": "Hel" } })));
        assert!(matches!(&first[..], [Out::Item(item)] if item.id == "m1:0" && item.text == "Hel" && item.state == State::Running));
        let next = claude.line(&event(json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "text_delta", "text": "lo" } })));
        assert_eq!(next, [Out::Append { id: "m1:0".into(), text: "lo".into() }]);
        // The whole message is said again; it is the same words.
        assert!(claude.line(&json!({ "type": "assistant", "message": { "id": "m1", "content": [{ "type": "text", "text": "Hello" }] } }).to_string()).is_empty());
        let end = claude.line(&event(json!({ "type": "content_block_stop", "index": 0 })));
        let call = claude.line(&event(json!({ "type": "content_block_start", "index": 1, "content_block": { "type": "tool_use", "id": "t1", "name": "mcp__spectra__create_artifact" } })));
        assert_eq!(call, [Out::Draft { id: "t1".into(), name: "create_artifact".into(), text: String::new() }]);
        let more = claude.line(&event(json!({ "type": "content_block_delta", "index": 1, "delta": { "type": "input_json_delta", "partial_json": "{\"ty" } })));
        assert_eq!(more, [Out::Draft { id: "t1".into(), name: "create_artifact".into(), text: "{\"ty".into() }]);
        assert!(matches!(&end[..], [Out::Item(item)] if item.text == "Hello" && item.state == State::Done));
        // A helper's own words stay its own.
        assert!(claude.line(&json!({ "type": "assistant", "parent_tool_use_id": "t", "message": { "id": "m2", "content": [{ "type": "text", "text": "x" }] } }).to_string()).is_empty());
    }

    #[test]
    fn an_edit_waits_for_the_person_and_shows_what_it_changed() {
        let mut claude = claude();
        let step = claude.line(&json!({ "type": "assistant", "message": { "id": "m", "content": [{ "type": "tool_use", "id": "t1", "name": "Edit", "input": { "file_path": r"C:\Work\app\a.txt" } }] } }).to_string());
        assert!(matches!(&step[..], [Out::Item(item)] if item.tool.as_deref() == Some("edit") && item.title == "a.txt"));
        claude.judge.locked().mode = Mode::Ask;
        let ask = claude.line(&asked("Edit", json!({ "file_path": r"C:\Work\app\a.txt", "old_string": "one", "new_string": "two" }), json!([])));
        let [Out::Item(item)] = &ask[..] else { panic!("{ask:?}") };
        assert_eq!(item.state, State::Waiting);
        assert_eq!(item.files[0].diff, "-one\n+two\n");
        assert!(item.ask.as_ref().unwrap().keep);
        let answer = claude.answer("r1", &say(Decision::Allow));
        let line = written(&answer);
        assert_eq!(line.pointer("/response/response/behavior").unwrap(), "allow");
        assert!(line.pointer("/response/response/updatedPermissions").is_none());
        assert_eq!(line.pointer("/response/response/updatedInput/new_string").unwrap(), "two");
        // Answered once; a second answer goes nowhere.
        assert!(claude.answer("r1", &say(Decision::Allow)).is_empty());
        let done = claude.line(&json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": "t1", "content": "ok" }] }, "tool_use_result": { "filePath": r"C:\Work\app\a.txt", "structuredPatch": [{ "oldStart": 1, "oldLines": 1, "newStart": 1, "newLines": 1, "lines": ["-one", "+two"] }] } }).to_string());
        assert!(matches!(&done[..], [Out::Item(item)] if item.state == State::Done && item.files[0].diff == "@@ -1,1 +1,1 @@\n-one\n+two\n"));
    }

    #[test]
    fn a_command_that_only_looks_runs_and_another_says_what_it_is_for() {
        let mut claude = claude();
        let looked = claude.line(&asked("PowerShell", json!({ "command": r"Set-Location C:\Work\app; Get-ChildItem; git status", "description": "Look around" }), json!([])));
        assert_eq!(looked.len(), 1);
        assert_eq!(written(&looked).pointer("/response/response/behavior").unwrap(), "allow");
        let ask = claude.line(&asked("Bash", json!({ "command": "npm install -g x", "description": "Install what the game needs" }), json!([])));
        let [Out::Item(item)] = &ask[..] else { panic!("{ask:?}") };
        assert_eq!(item.ask.as_ref().unwrap().about.as_deref(), Some("Install what the game needs"));
        assert_eq!(describe("Bash", &json!({ "command": "cd /c/Work/app && npm test" }), FOLDER), ("command", "npm test".into()));
    }

    #[test]
    fn every_call_is_judged_before_it_runs() {
        let mut claude = claude();
        assert!(written(&claude.begin()).pointer("/request/hooks/PreToolUse/0/hookCallbackIds").is_some());
        let hook = |tool: &str, input: Value| json!({ "type": "control_request", "request_id": "h", "request": { "subtype": "hook_callback", "callback_id": "judge", "tool_use_id": "t1", "input": { "tool_name": tool, "tool_input": input, "cwd": FOLDER } } }).to_string();
        let mut says = |tool: &str, input: Value| written(&claude.line(&hook(tool, input))).pointer("/response/response/hookSpecificOutput/permissionDecision").cloned();
        assert_eq!(says("Bash", json!({ "command": "npm install && npm test" })), Some("allow".into()));
        assert_eq!(says("Write", json!({ "file_path": r"C:\Work\app\new.js", "content": "" })), Some("allow".into()));
        // Its own way would have let this through while it edits freely.
        assert_eq!(says("Bash", json!({ "command": "find . -name '*.js' -delete" })), Some("ask".into()));
        assert_eq!(says("AskUserQuestion", json!({})), None);
        assert_eq!(says("mcp__spectra__search", json!({})), None);
        claude.set(None, None, Some(Mode::Plan));
        assert!(written(&claude.line(&hook("Bash", json!({ "command": "rm a" })))).pointer("/response/response/hookSpecificOutput").is_none());
    }

    #[test]
    fn what_isnt_allowed_is_refused_before_it_runs_and_a_no_isnt_asked_again() {
        let mut claude = claude();
        let hook = |tool: &str, input: Value| json!({ "type": "control_request", "request_id": "h", "request": { "subtype": "hook_callback", "callback_id": "judge", "tool_use_id": "t1", "input": { "tool_name": tool, "tool_input": input, "cwd": FOLDER } } }).to_string();
        let settings = json!({ "file_path": r"C:\Work\app\.claude\settings.json", "content": "{}" });
        for (tool, input) in [("Bash", json!({ "command": "sudo ls" })), ("Write", settings.clone())] {
            let said = written(&claude.line(&hook(tool, input.clone())));
            assert_eq!(said.pointer("/response/response/hookSpecificOutput/permissionDecision").unwrap(), "deny");
            assert!(said.pointer("/response/response/hookSpecificOutput/permissionDecisionReason").and_then(Value::as_str).unwrap().starts_with("Not done."));
            // Asked the other way, without the hook before it: the same.
            assert_eq!(written(&claude.line(&asked(tool, input, json!([])))).pointer("/response/response/behavior").unwrap(), "deny");
        }
        let reset = || json!({ "command": "git reset --hard" });
        assert!(matches!(&claude.line(&asked("Bash", reset(), json!([])))[..], [Out::Item(_)]));
        claude.answer("r1", &say(Decision::Deny));
        assert_eq!(written(&claude.line(&hook("Bash", reset()))).pointer("/response/response/hookSpecificOutput/permissionDecision").unwrap(), "deny");
        // The same command in other words is the same command.
        assert_eq!(written(&claude.line(&hook("Bash", json!({ "command": "git reset --hard", "description": "Once more" })))).pointer("/response/response/hookSpecificOutput/permissionDecision").unwrap(), "deny");
        // They wrote again: it may ask again.
        claude.say(&Message::plain("try once more"));
        assert_eq!(written(&claude.line(&hook("Bash", reset()))).pointer("/response/response/hookSpecificOutput/permissionDecision").unwrap(), "ask");
    }

    #[test]
    fn a_step_refused_before_it_ran_says_why_to_the_person() {
        let mut claude = claude();
        claude.line(&json!({ "type": "assistant", "message": { "id": "m", "content": [{ "type": "tool_use", "id": "t1", "name": "Bash", "input": { "command": "sudo ls" } }] } }).to_string());
        claude.line(&json!({ "type": "control_request", "request_id": "h", "request": { "subtype": "hook_callback", "callback_id": "judge", "tool_use_id": "t1", "input": { "tool_name": "Bash", "tool_input": { "command": "sudo ls" }, "cwd": FOLDER } } }).to_string());
        let over = claude.line(&json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": "t1", "is_error": true, "content": "PreToolUse:Bash hook error: Not done." }] } }).to_string());
        let [Out::Item(item)] = &over[..] else { panic!("{over:?}") };
        assert_eq!(item.state, State::Denied);
        assert!(item.text.ends_with("Only Full access allows this.") && !item.text.contains("Not done"), "{}", item.text);
    }

    #[test]
    fn no_answer_is_not_a_no() {
        let mut claude = claude();
        let ask = || asked("Bash", json!({ "command": "git reset --hard" }), json!([]));
        claude.line(&ask());
        let said = written(&claude.answer("r1", &Answer::none()));
        assert_eq!(said.pointer("/response/response/behavior").unwrap(), "deny");
        assert!(said.pointer("/response/response/message").and_then(Value::as_str).unwrap().contains("They did not say no"));
        // So it may be asked again, where a no would have been the end of it.
        assert!(matches!(&claude.line(&ask())[..], [Out::Item(item)] if item.state == State::Waiting));
    }

    #[test]
    fn a_plan_asks_before_it_opens_what_holds_passwords() {
        let mut claude = Claude::new(FOLDER, Arc::new(Mutex::new(Judge::new(FOLDER, Mode::Plan, None))));
        let mut said = |path: &str| {
            let hook = json!({ "type": "control_request", "request_id": "h", "request": { "subtype": "hook_callback", "callback_id": "judge", "tool_use_id": path, "input": { "tool_name": "Read", "tool_input": { "file_path": path }, "cwd": FOLDER } } });
            written(&claude.line(&hook.to_string())).pointer("/response/response/hookSpecificOutput/permissionDecision").cloned()
        };
        assert_eq!(said(r"C:\Work\app\notes.txt"), None);
        assert_eq!(said(r"C:\Work\app\.env"), Some(json!("ask")));
    }

    #[test]
    fn what_was_allowed_for_the_thread_is_not_asked_about_again() {
        let judge = Arc::new(Mutex::new(Judge::new(FOLDER, Mode::Edits, None)));
        let run = |command: &str| asked("PowerShell", json!({ "command": command }), json!([]));
        let mut claude = Claude::new(FOLDER, judge.clone());
        let ask = claude.line(&run("Get-ChildItem | Remove-Item"));
        let [Out::Item(item)] = &ask[..] else { panic!("{ask:?}") };
        let about = item.ask.as_ref().unwrap();
        assert!(about.keep && about.again.is_some() && about.reason.as_deref().is_some_and(|why| why.contains("deletes")));
        claude.answer("r1", &say(Decision::AllowThread));
        // Also by the program that is started after this one, and nothing else with it.
        let mut claude = Claude::new(FOLDER, judge);
        assert_eq!(written(&claude.line(&run("Get-ChildItem *.a | Remove-Item"))).pointer("/response/response/behavior").unwrap(), "allow");
        assert!(matches!(&claude.line(&run("git reset --hard"))[..], [Out::Item(_)]));
        claude.answer("r1", &say(Decision::Allow));
        assert!(matches!(&claude.line(&run("git reset --hard"))[..], [Out::Item(_)]));
        // The gravest can't be kept.
        claude.answer("r1", &say(Decision::Allow));
        assert!(matches!(&claude.line(&run("Get-Content ..\\a.txt"))[..], [Out::Item(item)] if !item.ask.as_ref().unwrap().keep));
    }

    #[test]
    fn what_claude_does_for_itself_is_not_a_step() {
        let mut claude = claude();
        let mut wrote = |path: &str| claude.line(&json!({ "type": "assistant", "message": { "id": path, "content": [{ "type": "tool_use", "id": path, "name": "Write", "input": { "file_path": path, "content": "x" } }] } }).to_string()).len();
        assert_eq!(wrote(r"C:\Users\me\.claude\plans\a.md"), 0);
        // One of the project's own is the project's.
        assert_eq!(wrote(&format!(r"{FOLDER}\.claude\plans\a.md")), 1);
    }

    #[test]
    fn a_refused_step_is_not_a_failed_one() {
        let mut claude = claude();
        for (id, words, state) in [("t1", REFUSED, State::Denied), ("t2", "exit code 1", State::Failed)] {
            claude.line(&json!({ "type": "assistant", "message": { "id": id, "content": [{ "type": "tool_use", "id": id, "name": "Bash", "input": { "command": "npm test" } }] } }).to_string());
            let done = claude.line(&json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": id, "is_error": true, "content": words }] } }).to_string());
            assert!(matches!(&done[..], [Out::Item(item)] if item.state == state), "{done:?}");
        }
    }

    #[test]
    fn a_question_takes_answers_and_a_plan_starts_the_work() {
        let mut claude = claude();
        let input = json!({ "questions": [{ "question": "Which?", "options": [{ "label": "A", "description": "first" }, { "label": "B" }], "multiSelect": false }] });
        let ask = claude.line(&asked("AskUserQuestion", input, json!([])));
        let [Out::Item(item)] = &ask[..] else { panic!() };
        assert_eq!(item.ask.as_ref().unwrap().questions[0].choices[1].label, "B");
        let line = written(&claude.answer("r1", &Answer { decision: Decision::Allow, answers: [("Which?".to_string(), "B".to_string())].into(), unanswered: false }));
        assert_eq!(line.pointer("/response/response/updatedInput/answers/Which?").unwrap(), "B");

        claude.line(&asked("ExitPlanMode", json!({ "plan": "Do it" }), json!([])));
        let out = claude.answer("r1", &say(Decision::Allow));
        assert!(out.contains(&Out::Mode(Mode::Edits)));
    }

    #[test]
    fn stopping_says_no_to_what_waits() {
        let mut claude = claude();
        claude.line(&asked("Bash", json!({ "command": "rm *.x" }), json!([])));
        let out = claude.stop();
        assert_eq!(written(&out).pointer("/response/response/behavior").unwrap(), "deny");
        assert!(out.iter().any(|out| matches!(out, Out::Write(line) if line.contains("interrupt"))));
        assert!(out.iter().any(|out| matches!(out, Out::Item(item) if item.state == State::Denied)));
    }

    #[test]
    fn a_limit_says_which_one_it_is() {
        let heard = |info: Value| claude().line(&json!({ "type": "rate_limit_event", "rate_limit_info": info }).to_string());
        assert!(matches!(&heard(json!({ "status": "allowed_warning", "rateLimitType": "seven_day", "utilization": 0.8 }))[..], [Out::Left { whole: false, .. }]));
        let limit = |kind: &str| match heard(json!({ "status": "rejected", "rateLimitType": kind, "resetsAt": 7 })).into_iter().next() {
            Some(Out::Limit(limit)) => limit,
            _ => panic!("no limit"),
        };
        assert_eq!(limit("five_hour"), Limit { until: Some(7000), family: None, whole: true });
        assert_eq!(limit("seven_day_opus"), Limit { until: Some(7000), family: Some("opus".into()), whole: false });
        assert_eq!(limit("overage"), Limit { until: Some(7000), family: None, whole: false });
        let mut asked = claude();
        assert!(matches!(&asked.ask_left()[..], [Out::Write(line)] if line.contains("get_usage")));
        assert!(matches!(&asked.line(&json!({ "type": "control_response", "response": { "response": { "rate_limits": { "five_hour": {} } } } }).to_string())[..], [Out::Left { whole: true, .. }]));
    }

    #[test]
    fn a_failure_is_said_and_a_stop_is_not() {
        let mut claude = claude();
        let failed = claude.line(&json!({ "type": "result", "is_error": true, "result": "Not logged in · Please run /login" }).to_string());
        assert!(matches!(&failed[..], [Out::Trouble { said, .. }, Out::Ended] if said.contains("Not logged in")));
        let stopped = claude.line(&json!({ "type": "result", "is_error": true, "subtype": "error_during_execution", "terminal_reason": "aborted_streaming" }).to_string());
        assert_eq!(stopped, [Out::Ended]);
    }
}
