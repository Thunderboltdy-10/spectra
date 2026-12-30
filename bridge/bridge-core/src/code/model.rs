//! What the Code page is told: projects, threads and what happened in them.
//! The same words for Codex and Claude, so the page never learns either protocol.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Agent {
    Codex,
    Claude,
}

impl Agent {
    pub fn program(self) -> &'static str {
        match self {
            Agent::Codex => "codex",
            Agent::Claude => "claude",
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Agent::Codex => "Codex",
            Agent::Claude => "Claude",
        }
    }
}

/// How a conversation works. How much goes without asking is `permit.rs`: Full access isn't
/// one of these, and a page can't turn it on alone.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Mode {
    /// "Careful": before it changes a file or runs a command that could change something.
    Ask,
    /// What the person chose, "Balanced" unless they chose otherwise.
    Edits,
    /// Reads and plans; changes nothing.
    Plan,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Status {
    Idle,
    Working,
    /// It asked something and is waiting for the person.
    Waiting,
}

/// Where a thread works: the project's folder, or a copy of it on its own branch.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Place {
    Folder,
    Copy,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    pub path: String,
    pub added_at: i64,
    /// Its item in the Library, once it has one.
    pub library: Option<String>,
    /// The file the Library shows of it, when the person chose one.
    pub shows: Option<String>,
    /// Kept with a backup. Without one it is on this computer only.
    pub backup: Option<Backup>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Backup {
    /// When the last one was made.
    pub at: Option<i64>,
    pub files: usize,
    /// Left out because they are too large.
    pub large: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Thread {
    pub id: String,
    pub project_id: String,
    pub agent: Agent,
    pub title: String,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub mode: Mode,
    pub place: Place,
    pub branch: Option<String>,
    pub status: Status,
    pub created_at: i64,
    pub updated_at: i64,
    /// Where the agent runs. Not for the page.
    #[serde(skip)]
    pub folder: String,
    /// The agent's own id for the conversation, to go on with it later.
    #[serde(skip)]
    pub native: Option<String>,
    /// What the folder looked like before the first message.
    #[serde(skip)]
    pub base: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Kind {
    User,
    Reply,
    Thinking,
    Step,
    Ask,
    Note,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum State {
    Running,
    Waiting,
    Done,
    Failed,
    Allowed,
    Denied,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEdit {
    pub path: String,
    pub diff: String,
    /// `added`, `changed` or `removed`; empty when the program didn't say.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub kind: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub about: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Question {
    pub question: String,
    pub choices: Vec<Choice>,
    pub several: bool,
}

/// What an agent wants to do, for the person to allow or not.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ask {
    /// `command`, `edit`, `plan`, `question` or `other`.
    pub what: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// What a command is for, in words, as the program put it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub about: Option<String>,
    /// "Allow in this thread" can be offered as well as "Allow".
    #[serde(default)]
    pub keep: bool,
    /// What isn't asked about any more after "Don't ask again". Without it that isn't offered.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub again: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub questions: Vec<Question>,
}

/// One thing in a thread. An item is sent whole when it starts and when it
/// ends; its words arrive in between as they are written.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: String,
    pub kind: Kind,
    pub state: State,
    pub at: i64,
    /// Its place in the thread, given when it is first kept.
    #[serde(default)]
    pub order: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ended_at: Option<i64>,
    /// `command`, `edit`, `read`, `search`, `web`, `agent` or `other`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool: Option<String>,
    /// The command, the path, the words searched for.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub title: String,
    /// The words of a message, or what a step printed.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub text: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub files: Vec<FileEdit>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ask: Option<Ask>,
}

impl Item {
    pub fn new(id: impl Into<String>, kind: Kind, state: State) -> Self {
        Self {
            id: id.into(),
            kind,
            state,
            at: now(),
            order: 0,
            ended_at: None,
            tool: None,
            title: String::new(),
            text: String::new(),
            files: Vec::new(),
            ask: None,
        }
    }
    pub fn text(mut self, text: impl Into<String>) -> Self {
        self.text = kept(text.into());
        self
    }
    pub fn note(text: impl Into<String>) -> Self {
        Self::new(new_id(), Kind::Note, State::Done).text(text)
    }
    pub fn end(&mut self, state: State) {
        self.state = state;
        self.ended_at = Some(now());
    }
    pub fn open(&self) -> bool {
        matches!(self.state, State::Running | State::Waiting)
    }
}

/// The person's answer to an `Ask`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Answer {
    pub decision: Decision,
    /// For a question: the answer to each, by its words.
    #[serde(default)]
    pub answers: std::collections::BTreeMap<String, String>,
    /// No answer came from the person. It doesn't go ahead, and it isn't kept as their no.
    #[serde(default)]
    pub unanswered: bool,
}

impl Answer {
    pub fn none() -> Self {
        Self { decision: Decision::Deny, answers: Default::default(), unanswered: true }
    }
    pub fn is_no(&self) -> bool {
        self.decision == Decision::Deny
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Decision {
    Allow,
    /// The same kind of thing again, until this thread's agent is closed.
    AllowThread,
    /// The same kind of thing again, in this project, until the person takes it back.
    AllowAlways,
    Deny,
}

/// A message for an agent, with what goes along with it.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Message {
    /// Spectra's own id for it. Empty when nobody needs to know it again.
    pub id: String,
    pub text: String,
    pub pictures: Vec<Picture>,
}

impl Message {
    pub fn plain(text: &str) -> Self {
        Self { text: text.into(), ..Self::default() }
    }
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Picture {
    pub media_type: String,
    pub base64: String,
}

/// What a turn used, for one model.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub model: String,
    /// All that went in, with what was read from the cache and written to it.
    pub input: u64,
    pub cached: u64,
    pub cache_written: u64,
    pub output: u64,
    pub thinking: u64,
    /// How long the conversation was at the last question to the model, and how long it can be.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub window: Option<u64>,
}

/// What a line from an agent, or a word from the person, comes to.
#[derive(Debug, Clone, PartialEq)]
#[allow(clippy::large_enum_variant)]
pub enum Out {
    /// A line for the agent.
    Write(String),
    /// A new item, or an item as it is now.
    Item(Item),
    /// More words for an item that is open.
    Append { id: String, text: String },
    /// One of Spectra's own tools is being called, and its arguments are still being written.
    Draft { id: String, name: String, text: String },
    Native(String),
    Mode(Mode),
    /// The turn began (again).
    Began,
    /// The turn is over: the agent waits for the next message.
    Ended,
    /// The conversation is open: with which model, and whether a key pays instead of the plan.
    Ready { model: Option<String>, api_key: Option<String> },
    /// Where the conversation is now, in the program's own words, to come back to later.
    Point(String),
    /// The program has taken this message in.
    Took(String),
    /// One of Spectra's own tools has its answer in the conversation.
    Heard,
    /// It is back before the point it was asked to go back to.
    WentBack,
    /// The thread the others are attached to, so that none of them shows in Codex's own list.
    Source(String),
    /// The conversation can't be kept by this version of the program without showing in its list.
    Unkept,
    Usage(Usage),
    /// The conversation so far was summed up to make room.
    Compacted,
    /// The plan's limit is reached.
    Limit(Limit),
    /// What is left of the plan, as the program says it. `whole`: it was asked for all of it.
    Left { said: serde_json::Value, whole: bool },
    /// The turn failed. `kind` when the program said what it was.
    Trouble { kind: Option<&'static str>, said: String },
}

/// Which limit is reached: of one family of models, or the plan's own for its session or its week.
/// Neither when the program doesn't say.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Limit {
    /// In milliseconds.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub until: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub family: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub whole: bool,
}

/// The longest text one item keeps. A build log can be endless; its start and
/// its end are what anyone reads.
pub const KEPT_CHARS: usize = 60_000;

pub fn kept(text: String) -> String {
    if text.len() <= KEPT_CHARS {
        return text;
    }
    let head = floor_boundary(&text, KEPT_CHARS / 3);
    let tail = floor_boundary(&text, text.len() - KEPT_CHARS * 2 / 3);
    format!("{}\n\n… {} characters left out …\n\n{}", &text[..head], tail - head, &text[tail..])
}

fn floor_boundary(text: &str, mut at: usize) -> usize {
    while !text.is_char_boundary(at) {
        at -= 1;
    }
    at
}

pub fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// A path as the person knows it: from the folder the thread works in.
pub fn short_path(path: &str, folder: &str) -> String {
    let plain = path.replace('\\', "/");
    let base = folder.replace('\\', "/");
    let base = base.trim_end_matches('/');
    let inside = plain.len() > base.len()
        && plain.is_char_boundary(base.len())
        && plain[..base.len()].eq_ignore_ascii_case(base)
        && plain.as_bytes()[base.len()] == b'/';
    if inside { plain[base.len() + 1..].to_string() } else { plain }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_output_keeps_its_start_and_its_end() {
        let text = format!("start{}énd", "é".repeat(KEPT_CHARS));
        let short = kept(text);
        assert!(short.starts_with("start") && short.ends_with("énd") && short.contains("left out"));
        assert!(short.len() < KEPT_CHARS + 100);
        assert_eq!(kept("small".into()), "small");
    }

    #[test]
    fn paths_are_shown_from_the_folder() {
        assert_eq!(short_path(r"C:\Work\App\src\a.ts", r"C:\work\app"), "src/a.ts");
        assert_eq!(short_path("C:/Work/Apple/a.ts", r"C:\Work\App"), "C:/Work/Apple/a.ts");
        assert_eq!(short_path("src/a.ts", r"C:\Work\App"), "src/a.ts");
    }
}
