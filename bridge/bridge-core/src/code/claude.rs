//! Claude Code's stream-json, as the Agent SDK speaks it to the same program:
//! what it prints becomes items, and its questions wait for the person.
//! Checked against Claude Code 2.1.358. Nothing here touches its sign-in.

use std::collections::HashMap;

use serde_json::{Value, json};

use super::model::{Answer, Ask, Choice, Decision, FileEdit, Item, Kind, Mode, Out, Question, State, kept, new_id, short_path};

pub fn mode_word(mode: Mode) -> &'static str {
    match mode {
        Mode::Ask => "default",
        Mode::Edits => "acceptEdits",
        Mode::Plan => "plan",
    }
}

/// Files with a project's passwords, which Claude would otherwise read without
/// asking and send to Anthropic. Its own tools and the commands it knows leave them.
const KEY_FILES: &str = "Read(.env),Read(.env.local),Read(.env.*.local),Read(.env.development),Read(.env.production),Read(.env.staging),Read(.env.test)";

/// Claude's whole command line. Its own settings, instructions and rules load
/// as they do in a terminal; the mode is always said, so a default of
/// "never ask" in someone's settings doesn't apply here.
pub fn args(model: Option<&str>, effort: Option<&str>, mode: Mode, resume: Option<&str>) -> Vec<String> {
    let mut args: Vec<String> = [
        "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
        "--permission-prompt-tool", "stdio", "--permission-mode", mode_word(mode), "--disallowedTools", KEY_FILES,
    ]
    .iter()
    .map(ToString::to_string)
    .collect();
    for (flag, value) in [("--model", model), ("--effort", effort), ("--resume", resume)] {
        if let Some(value) = value {
            args.extend([flag.to_string(), value.to_string()]);
        }
    }
    args
}

const REFUSED: &str = "The person said no. Ask them what they would like instead, or go on without it.";

struct Waiting {
    item: Item,
    input: Value,
    tool: String,
    suggestions: Vec<Value>,
}

pub struct Claude {
    folder: String,
    /// The message being written, and its open words by block.
    message: String,
    blocks: HashMap<u64, Item>,
    steps: HashMap<String, Item>,
    waiting: HashMap<String, Waiting>,
    working: bool,
    asked: u64,
    /// It hasn't said yet how it is signed in.
    first: bool,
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
        "Bash" | "PowerShell" | "Monitor" => ("command", first(&["command"])),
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
    vec![FileEdit { path, diff: kept(diff) }]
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
    if hunks.is_empty() && string(result, "type") == "create" {
        diff = string(result, "content").lines().map(|line| format!("+{line}\n")).collect();
    }
    vec![FileEdit { path: short_path(path, folder), diff: kept(diff) }]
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

/// What "Allow in this thread" may turn on: rules that allow, or edits in the
/// folder, and only for this session. Nothing is written to anyone's settings,
/// and nothing here can turn the questions off.
fn for_this_session(suggestions: &[Value]) -> Vec<Value> {
    suggestions
        .iter()
        .filter(|suggestion| match string(suggestion, "type") {
            "addRules" => string(suggestion, "behavior") == "allow",
            "setMode" => string(suggestion, "mode") == "acceptEdits",
            _ => false,
        })
        .map(|suggestion| {
            let mut suggestion = suggestion.clone();
            suggestion["destination"] = "session".into();
            suggestion
        })
        .collect()
}

impl Claude {
    pub fn new(folder: &str) -> Self {
        Self {
            folder: folder.into(),
            message: String::new(),
            blocks: HashMap::new(),
            steps: HashMap::new(),
            waiting: HashMap::new(),
            working: false,
            asked: 0,
            first: true,
        }
    }

    pub fn say(&mut self, text: &str) -> Vec<Out> {
        self.working = true;
        vec![
            Out::Began,
            Out::Write(json!({ "type": "user", "message": { "role": "user", "content": text } }).to_string()),
        ]
    }

    pub fn stop(&mut self) -> Vec<Out> {
        let mut out = Vec::new();
        for id in self.waiting.keys().cloned().collect::<Vec<_>>() {
            out.extend(self.answer(&id, &Answer { decision: Decision::Deny, answers: Default::default() }));
        }
        self.asked += 1;
        out.push(Out::Write(json!({ "type": "control_request", "request_id": format!("spectra-{}", self.asked), "request": { "subtype": "interrupt" } }).to_string()));
        out
    }

    pub fn answer(&mut self, id: &str, answer: &Answer) -> Vec<Out> {
        let Some(waiting) = self.waiting.remove(id) else { return Vec::new() };
        let mut out = Vec::new();
        let response = if answer.decision == Decision::Deny {
            json!({ "behavior": "deny", "message": REFUSED })
        } else {
            let mut allowed = json!({ "behavior": "allow", "updatedInput": waiting.input });
            if waiting.tool == "AskUserQuestion" {
                allowed["updatedInput"]["answers"] = json!(answer.answers);
            }
            if waiting.tool == "ExitPlanMode" {
                // The plan is agreed: from here it works, and asks as it goes.
                allowed["updatedPermissions"] = json!([{ "type": "setMode", "mode": "default", "destination": "session" }]);
                out.push(Out::Mode(Mode::Ask));
            } else if answer.decision == Decision::AllowThread {
                let kept = for_this_session(&waiting.suggestions);
                if kept.iter().any(|suggestion| string(suggestion, "type") == "setMode") {
                    out.push(Out::Mode(Mode::Edits));
                }
                if !kept.is_empty() {
                    allowed["updatedPermissions"] = kept.into();
                }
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
                let mut out = vec![Out::Native(string(&frame, "session_id").to_string())];
                let key = string(&frame, "apiKeySource");
                if self.first && !matches!(key, "" | "none") {
                    out.push(Out::Item(Item::note(format!("Claude is using an API key ({key}) here, not a Claude plan. It is billed to that key."))));
                }
                self.first = false;
                if !self.working {
                    self.working = true;
                    out.push(Out::Began);
                }
                out
            }
            "stream_event" if !nested => self.streamed(frame.get("event").unwrap_or(&Value::Null)),
            "assistant" if !nested => self.said(&frame),
            "user" if !nested => self.stepped(&frame),
            "rate_limit_event" if frame.pointer("/rate_limit_info/status").and_then(Value::as_str) == Some("rejected") => {
                vec![Out::Item(Item::note("Your Claude plan's limit is reached. It goes on when the limit resets."))]
            }
            "result" => self.finished(&frame),
            _ => Vec::new(),
        }
    }

    fn asks(&mut self, frame: &Value) -> Vec<Out> {
        let id = string(frame, "request_id").to_string();
        let request = frame.get("request").unwrap_or(&Value::Null);
        if string(request, "subtype") != "can_use_tool" {
            let refused = json!({ "type": "control_response", "response": { "subtype": "error", "request_id": id, "error": "Spectra doesn't answer this." } });
            return vec![Out::Write(refused.to_string())];
        }
        let tool = string(request, "tool_name").to_string();
        let input = request.get("input").cloned().unwrap_or_else(|| json!({}));
        let suggestions = request.get("permission_suggestions").and_then(Value::as_array).cloned().unwrap_or_default();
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
            reason: Some(string(request, "decision_reason").to_string()).filter(|reason| !reason.is_empty()),
            keep: !matches!(what, "question" | "plan") && !for_this_session(&suggestions).is_empty(),
            questions: if what == "question" { questions(&input) } else { Vec::new() },
        });
        self.waiting.insert(id, Waiting { item: item.clone(), input, tool, suggestions });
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
                Vec::new()
            }
            "content_block_start" => {
                let kind = match event.pointer("/content_block/type").and_then(Value::as_str) {
                    Some("text") => Kind::Reply,
                    Some("thinking") => Kind::Thinking,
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
        let mut out = Vec::new();
        for block in frame.pointer("/message/content").and_then(Value::as_array).into_iter().flatten() {
            match string(block, "type") {
                "tool_use" => {
                    let id = string(block, "id").to_string();
                    let tool = string(block, "name");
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
                "text" if !streamed && !string(block, "text").is_empty() => {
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
            let Some(mut item) = self.steps.remove(string(block, "tool_use_id")) else { continue };
            let failed = block.get("is_error").and_then(Value::as_bool).unwrap_or(false);
            match item.tool.as_deref() {
                Some("edit") if !failed => item.files = made(frame.get("tool_use_result").unwrap_or(&Value::Null), &self.folder),
                // A file it read is on the computer already; its words needn't be kept again.
                Some("read") if !failed => {}
                _ => item.text = kept(text_of(block.get("content").unwrap_or(&Value::Null))),
            }
            if failed && item.text.contains(REFUSED) {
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
        let mut out = Vec::new();
        let stopped = string(frame, "terminal_reason").starts_with("aborted");
        if frame.get("is_error").and_then(Value::as_bool).unwrap_or(false) && !stopped {
            let errors = frame.get("errors").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).collect::<Vec<_>>().join("\n");
            let said = [string(frame, "result"), &errors].into_iter().find(|text| !text.trim().is_empty()).unwrap_or("It stopped without saying why.").to_string();
            let mut note = Item::note(format!("Claude stopped: {said}"));
            note.state = State::Failed;
            out.push(Out::Item(note));
        }
        out.push(Out::Ended);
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

    fn say(decision: Decision) -> Answer {
        Answer { decision, answers: Default::default() }
    }

    #[test]
    fn the_command_line_always_says_the_mode_and_never_skips_questions() {
        for mode in [Mode::Ask, Mode::Edits, Mode::Plan] {
            let args = args(Some("opus"), Some("high"), mode, Some("s1"));
            let at = args.iter().position(|arg| arg == "--permission-mode").unwrap();
            assert_eq!(args[at + 1], mode_word(mode));
            assert!(args.iter().any(|arg| arg == "--permission-prompt-tool"));
            let closed = args.iter().position(|arg| arg == "--disallowedTools").unwrap();
            assert!(args[closed + 1].starts_with("Read(.env),") && args[closed + 2].starts_with("--"));
            assert!(!args.iter().any(|arg| arg.contains("dangerously") || arg.contains("bypass") || arg == "auto" || arg == "dontAsk"));
        }
    }

    #[test]
    fn words_arrive_as_they_are_written_and_end_whole() {
        let mut claude = Claude::new(FOLDER);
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
        assert!(matches!(&end[..], [Out::Item(item)] if item.text == "Hello" && item.state == State::Done));
        // A helper's own words stay its own.
        assert!(claude.line(&json!({ "type": "assistant", "parent_tool_use_id": "t", "message": { "id": "m2", "content": [{ "type": "text", "text": "x" }] } }).to_string()).is_empty());
    }

    #[test]
    fn an_edit_waits_for_the_person_and_shows_what_it_changed() {
        let mut claude = Claude::new(FOLDER);
        let step = claude.line(&json!({ "type": "assistant", "message": { "id": "m", "content": [{ "type": "tool_use", "id": "t1", "name": "Edit", "input": { "file_path": r"C:\Work\app\a.txt" } }] } }).to_string());
        assert!(matches!(&step[..], [Out::Item(item)] if item.tool.as_deref() == Some("edit") && item.title == "a.txt"));
        let suggestions = json!([{ "type": "setMode", "mode": "acceptEdits", "destination": "session" }]);
        let ask = claude.line(&asked("Edit", json!({ "file_path": r"C:\Work\app\a.txt", "old_string": "one", "new_string": "two" }), suggestions));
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
    fn what_claude_does_for_itself_is_not_a_step() {
        let mut claude = Claude::new(FOLDER);
        let mut wrote = |path: &str| claude.line(&json!({ "type": "assistant", "message": { "id": path, "content": [{ "type": "tool_use", "id": path, "name": "Write", "input": { "file_path": path, "content": "x" } }] } }).to_string()).len();
        assert_eq!(wrote(r"C:\Users\me\.claude\plans\a.md"), 0);
        // One of the project's own is the project's.
        assert_eq!(wrote(&format!(r"{FOLDER}\.claude\plans\a.md")), 1);
    }

    #[test]
    fn a_refused_step_is_not_a_failed_one() {
        let mut claude = Claude::new(FOLDER);
        for (id, words, state) in [("t1", REFUSED, State::Denied), ("t2", "exit code 1", State::Failed)] {
            claude.line(&json!({ "type": "assistant", "message": { "id": id, "content": [{ "type": "tool_use", "id": id, "name": "Bash", "input": { "command": "npm test" } }] } }).to_string());
            let done = claude.line(&json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": id, "is_error": true, "content": words }] } }).to_string());
            assert!(matches!(&done[..], [Out::Item(item)] if item.state == state), "{done:?}");
        }
    }

    #[test]
    fn allowing_for_the_thread_never_reaches_further() {
        let suggestions = json!([
            { "type": "setMode", "mode": "bypassPermissions", "destination": "session" },
            { "type": "addRules", "behavior": "allow", "rules": [{ "toolName": "Bash", "ruleContent": "npm test" }], "destination": "userSettings" },
            { "type": "addDirectories", "directories": ["C:/"], "destination": "session" }
        ]);
        let mut claude = Claude::new(FOLDER);
        claude.line(&asked("Bash", json!({ "command": "npm test" }), suggestions));
        let line = written(&claude.answer("r1", &say(Decision::AllowThread)));
        let kept = line.pointer("/response/response/updatedPermissions").unwrap().as_array().unwrap().clone();
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0]["type"], "addRules");
        assert_eq!(kept[0]["destination"], "session");
    }

    #[test]
    fn a_question_takes_answers_and_a_plan_starts_the_work() {
        let mut claude = Claude::new(FOLDER);
        let input = json!({ "questions": [{ "question": "Which?", "options": [{ "label": "A", "description": "first" }, { "label": "B" }], "multiSelect": false }] });
        let ask = claude.line(&asked("AskUserQuestion", input, json!([])));
        let [Out::Item(item)] = &ask[..] else { panic!() };
        assert_eq!(item.ask.as_ref().unwrap().questions[0].choices[1].label, "B");
        let line = written(&claude.answer("r1", &Answer { decision: Decision::Allow, answers: [("Which?".to_string(), "B".to_string())].into() }));
        assert_eq!(line.pointer("/response/response/updatedInput/answers/Which?").unwrap(), "B");

        claude.line(&asked("ExitPlanMode", json!({ "plan": "Do it" }), json!([])));
        let out = claude.answer("r1", &say(Decision::Allow));
        assert!(out.contains(&Out::Mode(Mode::Ask)));
    }

    #[test]
    fn stopping_says_no_to_what_waits() {
        let mut claude = Claude::new(FOLDER);
        claude.line(&asked("Bash", json!({ "command": "rm x" }), json!([])));
        let out = claude.stop();
        assert_eq!(written(&out).pointer("/response/response/behavior").unwrap(), "deny");
        assert!(out.iter().any(|out| matches!(out, Out::Write(line) if line.contains("interrupt"))));
        assert!(out.iter().any(|out| matches!(out, Out::Item(item) if item.state == State::Denied)));
    }

    #[test]
    fn a_failure_is_said_and_a_stop_is_not() {
        let mut claude = Claude::new(FOLDER);
        let failed = claude.line(&json!({ "type": "result", "is_error": true, "result": "Not logged in · Please run /login" }).to_string());
        assert!(matches!(&failed[..], [Out::Item(item), Out::Ended] if item.text.contains("Not logged in") && item.state == State::Failed));
        let stopped = claude.line(&json!({ "type": "result", "is_error": true, "subtype": "error_during_execution", "terminal_reason": "aborted_streaming" }).to_string());
        assert_eq!(stopped, [Out::Ended]);
    }
}
