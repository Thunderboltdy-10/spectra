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

/// How much an agent may do without asking. There is no "never ask": a page
/// can't turn the questions off.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Mode {
    /// Asks before it changes a file or runs a command that could change something.
    Ask,
    /// Changes files in the folder on its own, and still asks about the rest.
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
    /// "Allow in this thread" can be offered as well as "Allow".
    #[serde(default)]
    pub keep: bool,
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
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Decision {
    Allow,
    /// The same kind of thing again, until this thread's agent is closed.
    AllowThread,
    Deny,
}

/// What a line from an agent, or a word from the person, comes to.
#[derive(Debug, Clone, PartialEq)]
pub enum Out {
    /// A line for the agent.
    Write(String),
    /// A new item, or an item as it is now.
    Item(Item),
    /// More words for an item that is open.
    Append { id: String, text: String },
    Native(String),
    Mode(Mode),
    /// The turn began (again).
    Began,
    /// The turn is over: the agent waits for the next message.
    Ended,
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
