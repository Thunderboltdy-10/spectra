//! How much Codex and Claude Code were used on this computer, read from the
//! histories both keep for themselves (docs/workspace/12-code.md, "Usage").
//!
//! Only after the person says so, and only numbers: when, in which folder,
//! which model, how many tokens. Their words are passed over and never kept,
//! and what is kept stays on this computer. Spectra's own conversations are left out, because
//! Spectra counts those itself.
//!
//! These histories can be many gigabytes. They are read once, in the
//! background, and after that only what was added.

use std::collections::{BTreeMap, HashSet};
use std::fs::File;
use std::io::{BufRead as _, BufReader, Seek as _, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use memchr::memmem::Finder;
use rusqlite::{Connection, OptionalExtension as _, params};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};

use crate::locks::Locked as _;

const DAYS: i64 = 92;
const HOUR: i64 = 3_600;
/// A page that asks again soon gets what was read last.
const AGAIN: Duration = Duration::from_secs(60);

#[derive(Clone, Copy, PartialEq, Debug)]
enum Who {
    Claude = 0,
    Codex = 1,
}

/// One answer of a model, as numbers.
#[derive(Debug, PartialEq)]
struct Use {
    key: i64,
    session: i64,
    hour: i64,
    model: String,
    input: i64,
    cached: i64,
    written: i64,
    output: i64,
    reasoning: i64,
}

fn key(parts: &[&str]) -> i64 {
    let mut hash = Sha256::new();
    for part in parts {
        hash.update(part.as_bytes());
        hash.update([0]);
    }
    let bytes = hash.finalize();
    i64::from_le_bytes(bytes[..8].try_into().unwrap_or_default())
}

/// Hours since 1970 of a time like `2026-12-28T08:19:49.647Z`, which is how both write them.
fn hour_of(time: &str) -> Option<i64> {
    let number = |from: usize, to: usize| time.get(from..to)?.parse::<i64>().ok();
    let (year, month, day, hour) = (number(0, 4)?, number(5, 7)?, number(8, 10)?, number(11, 13)?);
    if !time.ends_with('Z') || !(1..=12).contains(&month) || !(1..=31).contains(&day) || !(0..24).contains(&hour) {
        return None;
    }
    // Days from the calendar, with the year starting in March so a leap day comes last.
    let (year, month) = if month <= 2 { (year - 1, month + 9) } else { (year, month - 3) };
    let era = year.div_euclid(400);
    let of_era = year - era * 400;
    let days = era * 146_097 + of_era * 365 + of_era / 4 - of_era / 100 + (153 * month + 2) / 5 + day - 1 - 719_468;
    Some(days * 24 + hour)
}

/* --------------------------------------------------------------- Claude Code */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClaudeLine<'a> {
    r#type: Option<&'a str>,
    timestamp: Option<&'a str>,
    session_id: Option<&'a str>,
    cwd: Option<String>,
    request_id: Option<&'a str>,
    message: Option<ClaudeMessage>,
}
#[derive(Deserialize)]
struct ClaudeMessage {
    id: Option<String>,
    model: Option<String>,
    usage: Option<ClaudeUsage>,
}
#[derive(Deserialize)]
struct ClaudeUsage {
    #[serde(default)]
    input_tokens: i64,
    #[serde(default)]
    cache_creation_input_tokens: Option<i64>,
    #[serde(default)]
    cache_read_input_tokens: Option<i64>,
    #[serde(default)]
    output_tokens: i64,
    output_tokens_details: Option<ClaudeDetails>,
}
#[derive(Deserialize)]
struct ClaudeDetails {
    #[serde(default)]
    thinking_tokens: i64,
}

/// One answer is written over several lines, and a continued conversation copies the earlier ones: the key tells they are the same.
fn claude_use(line: &[u8], before: &mut Before) -> Option<Use> {
    let line: ClaudeLine = serde_json::from_slice(line).ok()?;
    if line.r#type != Some("assistant") {
        return None;
    }
    let message = line.message?;
    let (id, model, usage) = (message.id?, message.model?, message.usage?);
    if model.starts_with('<') {
        return None; // Written by the program itself, not by a model.
    }
    before.begun_in(line.cwd.as_deref());
    let written = usage.cache_creation_input_tokens.unwrap_or(0).max(0);
    Some(Use {
        key: key(&["claude", &id, line.request_id.unwrap_or_default()]),
        session: key(&[line.session_id.unwrap_or_default()]),
        hour: hour_of(line.timestamp?)?,
        model,
        input: usage.input_tokens.max(0) + written,
        cached: usage.cache_read_input_tokens.unwrap_or(0).max(0),
        written,
        output: usage.output_tokens.max(0),
        reasoning: usage.output_tokens_details.map_or(0, |details| details.thinking_tokens.max(0)),
    })
}

/* --------------------------------------------------------------------- Codex */

#[derive(Deserialize)]
struct CodexLine<'a> {
    r#type: &'a str,
    timestamp: Option<&'a str>,
    payload: Option<CodexPayload>,
}
#[derive(Deserialize)]
struct CodexPayload {
    r#type: Option<String>,
    id: Option<String>,
    originator: Option<String>,
    cwd: Option<String>,
    model: Option<String>,
    info: Option<CodexInfo>,
}
#[derive(Deserialize)]
struct CodexInfo {
    total_token_usage: Option<CodexUsage>,
    last_token_usage: Option<CodexUsage>,
}
#[derive(Deserialize)]
struct CodexUsage {
    #[serde(default)]
    input_tokens: i64,
    #[serde(default)]
    cached_input_tokens: i64,
    #[serde(default)]
    cache_write_input_tokens: i64,
    #[serde(default)]
    output_tokens: i64,
    #[serde(default)]
    reasoning_output_tokens: i64,
}

/// What earlier lines of a history said about the later ones.
#[derive(Default, Clone, PartialEq, Debug)]
struct Before {
    session: String,
    model: String,
    /// The total after the last answer: the same total again is the same answer told twice.
    total: String,
    ours: bool,
    /// The project it was begun in.
    folder: String,
}

impl Before {
    fn begun_in(&mut self, folder: Option<&str>) {
        if let Some(folder) = folder.filter(|folder| self.folder.is_empty() && !folder.is_empty()) {
            self.folder = project_of(Path::new(folder)).to_string_lossy().into_owned();
        }
    }
}

/// The project a folder is in: the top of its repository, and for a separate copy of one, the repository it was made from.
fn project_of(folder: &Path) -> PathBuf {
    for top in folder.ancestors() {
        let git = top.join(".git");
        if git.is_dir() {
            return top.to_path_buf();
        }
        if let Ok(said) = std::fs::read_to_string(&git) {
            let main = said.trim().strip_prefix("gitdir:").map(|at| top.join(at.trim())).and_then(|at| at.ancestors().find(|up| up.ends_with(".git")).and_then(Path::parent).map(Path::to_path_buf));
            // Git writes its paths with other strokes than Windows does.
            return main.map_or_else(|| top.to_path_buf(), |main| main.components().collect());
        }
    }
    folder.to_path_buf()
}

fn codex_use(line: &[u8], before: &mut Before) -> Option<Use> {
    let line: CodexLine = serde_json::from_slice(line).ok()?;
    let payload = line.payload?;
    match line.r#type {
        "session_meta" => {
            // A thread that began from another has that one's first line below its own.
            if before.session.is_empty() {
                before.session = payload.id.unwrap_or_default();
                before.ours = payload.originator.is_some_and(|name| name.eq_ignore_ascii_case("spectra"));
                before.begun_in(payload.cwd.as_deref());
            }
            return None;
        }
        "turn_context" => {
            if let Some(model) = payload.model {
                before.model = model;
            }
            return None;
        }
        "event_msg" if payload.r#type.as_deref() == Some("token_count") => {}
        _ => return None,
    }
    let (info, time) = (payload.info?, line.timestamp?);
    let (last, total) = (info.last_token_usage?, info.total_token_usage?);
    let total = format!("{} {} {}", total.input_tokens, total.cached_input_tokens, total.output_tokens);
    if before.ours || before.total == total {
        return None;
    }
    before.total = total;
    let cached = last.cached_input_tokens.clamp(0, last.input_tokens.max(0));
    Some(Use {
        // By its time and size, so a copy of it in another thread's file is the same one.
        key: key(&["codex", time, &before.total]),
        session: key(&[&before.session]),
        hour: hour_of(time)?,
        model: if before.model.is_empty() { "codex".into() } else { before.model.clone() },
        input: last.input_tokens.max(0) - cached,
        cached,
        written: last.cache_write_input_tokens.max(0),
        output: last.output_tokens.max(0),
        reasoning: last.reasoning_output_tokens.max(0),
    })
}

/* ------------------------------------------------------------------- The count */

struct Count {
    db: Connection,
}

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |since| since.as_secs() as i64)
}

impl Count {
    fn with(db: Connection) -> rusqlite::Result<Self> {
        db.busy_timeout(Duration::from_secs(10))?;
        // Counted before it was known in which folder: counted anew.
        if db.query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))? < 1 {
            db.execute_batch("DROP TABLE IF EXISTS uses; DROP TABLE IF EXISTS files; PRAGMA user_version = 1;")?;
        }
        db.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             CREATE TABLE IF NOT EXISTS allowed (owner TEXT PRIMARY KEY);
             CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, size INTEGER NOT NULL, at INTEGER NOT NULL, read INTEGER NOT NULL,
               session TEXT NOT NULL, model TEXT NOT NULL, total TEXT NOT NULL, ours INTEGER NOT NULL, folder TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS uses (key INTEGER PRIMARY KEY, session INTEGER NOT NULL, who INTEGER NOT NULL, hour INTEGER NOT NULL, model TEXT NOT NULL,
               input INTEGER NOT NULL, cached INTEGER NOT NULL, written INTEGER NOT NULL, output INTEGER NOT NULL, reasoning INTEGER NOT NULL, folder TEXT NOT NULL);
             CREATE INDEX IF NOT EXISTS uses_by_hour ON uses (hour);",
        )?;
        Ok(Self { db })
    }

    fn open(path: &Path) -> anyhow::Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        Ok(Self::with(Connection::open(path)?)?)
    }

    fn allowed(&self, owner: &str) -> rusqlite::Result<bool> {
        self.db.query_row("SELECT 1 FROM allowed WHERE owner = ?1", [owner], |_| Ok(())).optional().map(|row| row.is_some())
    }

    /// Turned off by the last person who had it on, nothing that was counted stays.
    fn allow(&self, owner: &str, on: bool) -> rusqlite::Result<()> {
        if on {
            self.db.execute("INSERT OR IGNORE INTO allowed (owner) VALUES (?1)", [owner])?;
            return Ok(());
        }
        self.db.execute("DELETE FROM allowed WHERE owner = ?1", [owner])?;
        if self.db.query_row("SELECT count(*) FROM allowed", [], |row| row.get::<_, i64>(0))? == 0 {
            self.db.execute_batch("DELETE FROM uses; DELETE FROM files;")?;
        }
        Ok(())
    }

    /// Reads what a history has gained since last time.
    fn read(&mut self, who: Who, path: &Path) -> anyhow::Result<()> {
        let about = std::fs::metadata(path)?;
        let at = about.modified()?.duration_since(UNIX_EPOCH)?.as_millis() as i64;
        let (size, name) = (about.len() as i64, path.to_string_lossy().into_owned());
        let known = self
            .db
            .query_row("SELECT size, at, read, session, model, total, ours, folder FROM files WHERE path = ?1", [&name], |row| {
                Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?, row.get::<_, i64>(2)?, Before { session: row.get(3)?, model: row.get(4)?, total: row.get(5)?, ours: row.get(6)?, folder: row.get(7)? }))
            })
            .optional()?;
        let (mut from, mut before) = match known {
            Some((had, when, _, _)) if had == size && when == at => return Ok(()),
            // Shorter than it was: written anew.
            Some((_, _, read, before)) if read <= size => (read, before),
            _ => (0, Before::default()),
        };
        let mut file = File::open(path)?;
        file.seek(SeekFrom::Start(from as u64))?;
        let mut lines = BufReader::with_capacity(512 * 1024, file);
        let mut line = Vec::new();
        let wanted = match who {
            Who::Claude => vec![Finder::new(br#""usage""#)],
            Who::Codex => vec![Finder::new(br#""token_count""#), Finder::new(br#""turn_context""#), Finder::new(br#""session_meta""#)],
        };
        let whole = self.db.transaction()?;
        {
            let mut add = whole.prepare_cached(
                "INSERT INTO uses (key, session, who, hour, model, input, cached, written, output, reasoning, folder) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
                 ON CONFLICT (key) DO UPDATE SET output = max(output, excluded.output), reasoning = max(reasoning, excluded.reasoning)",
            )?;
            let oldest = now() / HOUR - DAYS * 24;
            loop {
                line.clear();
                let read = lines.read_until(b'\n', &mut line)?;
                // A line still being written is read next time, whole.
                if read == 0 || line.last() != Some(&b'\n') {
                    break;
                }
                from += read as i64;
                if !wanted.iter().any(|word| word.find(&line).is_some()) {
                    continue;
                }
                let one = match who {
                    Who::Claude => claude_use(&line, &mut before),
                    Who::Codex => codex_use(&line, &mut before),
                };
                if let Some(one) = one.filter(|one| one.hour >= oldest) {
                    add.execute(params![one.key, one.session, who as i64, one.hour, one.model, one.input, one.cached, one.written, one.output, one.reasoning, before.folder])?;
                }
                if before.ours {
                    from = size;
                    break;
                }
            }
        }
        whole.execute(
            "INSERT OR REPLACE INTO files (path, size, at, read, session, model, total, ours, folder) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![name, size, at, from, before.session, before.model, before.total, before.ours, before.folder],
        )?;
        whole.commit()?;
        Ok(())
    }

    fn tidy(&self) -> rusqlite::Result<()> {
        self.db.execute("DELETE FROM uses WHERE hour < ?1", [now() / HOUR - DAYS * 24])?;
        self.db.execute("DELETE FROM files WHERE at < ?1", [(now() - DAYS * 24 * HOUR) * 1000])?;
        Ok(())
    }

    /// `[hour, "claude" or "codex", model, input, cached, written, output, reasoning, folder, project]`, without Spectra's own
    /// conversations. The folder is only its name; `project` is what Code calls it here, when it is one of its projects.
    fn hours(&self, ours: &HashSet<i64>, projects: &[(PathBuf, String)]) -> rusqlite::Result<Vec<Value>> {
        let mut ask = self.db.prepare_cached(
            "SELECT hour, who, model, session, folder, sum(input), sum(cached), sum(written), sum(output), sum(reasoning) FROM uses GROUP BY hour, who, model, session, folder",
        )?;
        let mut rows = ask.query([])?;
        let mut hours: BTreeMap<(i64, i64, String, String), [i64; 5]> = BTreeMap::new();
        while let Some(row) = rows.next()? {
            if ours.contains(&row.get(3)?) {
                continue;
            }
            let counts: [i64; 5] = [row.get(5)?, row.get(6)?, row.get(7)?, row.get(8)?, row.get(9)?];
            for (sum, more) in hours.entry((row.get(0)?, row.get(1)?, row.get(2)?, row.get(4)?)).or_default().iter_mut().zip(counts) {
                *sum += more;
            }
        }
        Ok(hours
            .into_iter()
            .map(|((hour, who, model, folder), [input, cached, written, output, reasoning])| {
                let folder = Path::new(&folder);
                let project = projects.iter().find(|(place, _)| within(folder, place)).map(|(_, id)| id);
                let name = folder.file_name().map(|name| name.to_string_lossy());
                json!([hour, if who == Who::Claude as i64 { "claude" } else { "codex" }, model, input, cached, written, output, reasoning, name, project])
            })
            .collect())
    }
}

/// Windows writes the same folder with either case.
fn within(folder: &Path, place: &Path) -> bool {
    if cfg!(windows) { Path::new(&folder.to_string_lossy().to_lowercase()).starts_with(place.to_string_lossy().to_lowercase()) } else { folder.starts_with(place) }
}

/// The histories changed in the last months, the newest first: what the page shows first is there first.
fn histories(home: &Path, own: impl Fn(&str) -> Option<PathBuf>) -> Vec<(Who, PathBuf, u64)> {
    let claude = own("CLAUDE_CONFIG_DIR").unwrap_or_else(|| home.join(".claude")).join("projects");
    let codex = own("CODEX_HOME").unwrap_or_else(|| home.join(".codex"));
    let oldest = SystemTime::now() - Duration::from_secs((DAYS * 24 * HOUR) as u64);
    let mut found: Vec<_> = [(Who::Claude, claude), (Who::Codex, codex.join("sessions")), (Who::Codex, codex.join("archived_sessions"))]
        .into_iter()
        .flat_map(|(who, root)| walkdir::WalkDir::new(root).into_iter().flatten().map(move |entry| (who, entry)))
        .filter(|(_, entry)| entry.file_type().is_file() && entry.path().extension().is_some_and(|kind| kind == "jsonl"))
        .filter_map(|(who, entry)| {
            let about = entry.metadata().ok()?;
            let at = about.modified().ok()?;
            (at >= oldest).then(|| (at, (who, entry.into_path(), about.len())))
        })
        .collect();
    found.sort_by(|a, b| b.0.cmp(&a.0));
    found.into_iter().map(|(_, one)| one).collect()
}

/* --------------------------------------------------------- Asked by the page */

#[derive(Default)]
struct Reading {
    /// Bytes gone through and bytes in all, while it reads.
    now: Option<(u64, u64)>,
    last: Option<Instant>,
}

fn reading() -> &'static Arc<Mutex<Reading>> {
    static READING: OnceLock<Arc<Mutex<Reading>>> = OnceLock::new();
    READING.get_or_init(Arc::default)
}

fn kept() -> Result<PathBuf, String> {
    let root = if cfg!(test) { Some(std::env::temp_dir().join(format!("spectra-usage-test-{}", std::process::id()))) } else { crate::agent_relay::relay_root() };
    Ok(root.ok_or("There is no place to keep this on this computer.")?.join("code").join("usage.sqlite"))
}

fn home() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from)
}

/// Claude's conversations that Spectra holds, by the names of the copies it keeps.
fn ours() -> HashSet<i64> {
    let Some(root) = crate::agent_relay::relay_root().filter(|_| !cfg!(test)) else { return HashSet::new() };
    walkdir::WalkDir::new(root.join("code").join("kept"))
        .max_depth(3)
        .into_iter()
        .flatten()
        .filter_map(|entry| Some(key(&[entry.path().file_stem()?.to_str()?])))
        .collect()
}

fn read_all(path: &Path) -> anyhow::Result<()> {
    let mut count = Count::open(path)?;
    let histories = histories(&home().unwrap_or_default(), |name| std::env::var_os(name).map(PathBuf::from));
    let all = histories.iter().map(|(_, _, size)| size).sum();
    let mut done = 0;
    for (who, path, size) in histories {
        // Turned off meanwhile.
        if reading().locked().now.is_none() {
            return Ok(());
        }
        if let Err(error) = count.read(who, &path) {
            eprintln!("[usage] one history couldn't be read: {error:#}");
        }
        done += size;
        if let Some(now) = &mut reading().locked().now {
            *now = (done, all);
        }
    }
    count.tidy()?;
    Ok(())
}

/// What was counted so far, and how far the reading is. Reads on by itself.
/// `on` turns it on or off first; `projects` are the folders of the person's projects, with what each is called.
pub fn told(owner: &str, on: Option<bool>, projects: &[(PathBuf, String)]) -> Result<Value, String> {
    let couldnt = |error: anyhow::Error| {
        eprintln!("[usage] {error:#}");
        "This computer's use couldn't be read.".to_string()
    };
    let path = kept()?;
    let count = Count::open(&path).map_err(couldnt)?;
    if let Some(on) = on {
        if !on {
            let mut reading = reading().locked();
            (reading.now, reading.last) = (None, None);
        }
        count.allow(owner, on).map_err(|error| couldnt(error.into()))?;
    }
    if !count.allowed(owner).map_err(|error| couldnt(error.into()))? {
        return Ok(json!({ "on": false }));
    }
    {
        let mut state = reading().locked();
        if state.now.is_none() && state.last.is_none_or(|last| last.elapsed() > AGAIN) {
            state.now = Some((0, 0));
            std::thread::Builder::new()
                .name("usage".into())
                .spawn(move || {
                    if let Err(error) = read_all(&path) {
                        eprintln!("[usage] {error:#}");
                    }
                    let mut state = reading().locked();
                    if state.now.take().is_some() {
                        state.last = Some(Instant::now());
                    }
                })
                .map_err(|error| couldnt(error.into()))?;
        }
    }
    let hours = count.hours(&ours(), projects).map_err(|error| couldnt(error.into()))?;
    let now = reading().locked().now;
    Ok(json!({ "on": true, "reading": now.map(|(done, all)| json!({ "done": done, "all": all })), "hours": hours }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write as _;

    fn today(hour: i64) -> String {
        // Any recent day will do; it only has to be inside the time that is counted.
        let days = now() / 86_400 - 1;
        let shifted = days + 719_468;
        let era = shifted.div_euclid(146_097);
        let of_era = shifted.rem_euclid(146_097);
        let year_of = (of_era - of_era / 1_460 + of_era / 36_524 - of_era / 146_096) / 365;
        let day_of = of_era - (365 * year_of + year_of / 4 - year_of / 100);
        let march = (5 * day_of + 2) / 153;
        let (day, month) = (day_of - (153 * march + 2) / 5 + 1, if march < 10 { march + 3 } else { march - 9 });
        let year = year_of + era * 400 + i64::from(month <= 2);
        format!("{year:04}-{month:02}-{day:02}T{hour:02}:10:00.000Z")
    }

    fn claude(id: &str, session: &str, output: i64, time: &str) -> String {
        json!({ "type": "assistant", "timestamp": time, "sessionId": session, "requestId": "r", "message": { "id": id, "model": "claude-haiku-5-5",
            "content": [{ "type": "text", "text": "SECRET WORDS" }],
            "usage": { "input_tokens": 2, "cache_creation_input_tokens": 100, "cache_read_input_tokens": 1000, "output_tokens": output, "output_tokens_details": { "thinking_tokens": 3 } } } }).to_string()
    }

    fn count() -> Count {
        Count::with(Connection::open_in_memory().unwrap()).unwrap()
    }

    #[test]
    fn a_time_is_its_hour() {
        assert_eq!(hour_of("1970-01-01T00:00:00.000Z"), Some(0));
        assert_eq!(hour_of("2024-02-29T13:59:59.999Z"), Some(1_709_215_199 / 3_600));
        assert_eq!(hour_of("2026-12-28T08:19:49.647Z"), Some(1_798_445_989 / 3_600));
        assert_eq!(hour_of("2026-12-28T08:19:49+01:00"), None);
        assert_eq!(hour_of("yesterday"), None);
    }

    #[test]
    fn an_answer_counts_once_and_only_what_was_added_is_read() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("one.jsonl");
        let time = today(9);
        // The same answer over two lines, and one half written.
        std::fs::write(&path, format!("{}\n{}\n{}", claude("a", "s", 5, &time), claude("a", "s", 20, &time), &claude("b", "s", 7, &time)[..40])).unwrap();
        let mut count = count();
        count.read(Who::Claude, &path).unwrap();
        let hour = hour_of(&time).unwrap();
        assert_eq!(count.hours(&HashSet::new(), &[]).unwrap(), vec![json!([hour, "claude", "claude-haiku-5-5", 102, 1000, 100, 20, 3, null, null])]);

        // The rest of the half line, and a second history that began as a copy of this one.
        let mut file = std::fs::OpenOptions::new().append(true).open(&path).unwrap();
        writeln!(file, "{}", &claude("b", "s", 7, &time)[40..]).unwrap();
        drop(file);
        let copy = folder.path().join("two.jsonl");
        std::fs::write(&copy, format!("{}\n", claude("a", "other", 20, &time))).unwrap();
        count.read(Who::Claude, &path).unwrap();
        count.read(Who::Claude, &copy).unwrap();
        assert_eq!(count.hours(&HashSet::new(), &[]).unwrap(), vec![json!([hour, "claude", "claude-haiku-5-5", 204, 2000, 200, 27, 6, null, null])]);
        assert!(count.hours(&HashSet::from([key(&["s"])]), &[]).unwrap().is_empty());

        let kept: i64 = count.db.query_row("SELECT count(*) FROM files WHERE path || session || model || total LIKE '%SECRET%'", [], |row| row.get(0)).unwrap();
        assert_eq!(kept, 0);
    }

    #[test]
    fn codex_counts_new_and_remembered_words_apart_and_leaves_spectra_out() {
        let folder = tempfile::tempdir().unwrap();
        let time = today(10);
        let spent = |input: i64, cached: i64, total: i64| {
            json!({ "timestamp": time, "type": "event_msg", "payload": { "type": "token_count", "info": {
                "total_token_usage": { "input_tokens": total, "cached_input_tokens": 0, "output_tokens": 9 },
                "last_token_usage": { "input_tokens": input, "cached_input_tokens": cached, "output_tokens": 4, "reasoning_output_tokens": 1 } } } }).to_string()
        };
        let history = |originator: &str| {
            [
                json!({ "timestamp": time, "type": "session_meta", "payload": { "id": originator, "originator": originator } }).to_string(),
                json!({ "timestamp": time, "type": "turn_context", "payload": { "model": "gpt-6.3-astra" } }).to_string(),
                spent(100, 80, 100),
                spent(100, 80, 100), // Told twice.
                spent(50, 50, 150),
                String::new(),
            ]
            .join("\n")
        };
        let mut count = count();
        for name in ["Codex Desktop", "spectra"] {
            let path = folder.path().join(format!("{name}.jsonl"));
            std::fs::write(&path, history(name)).unwrap();
            count.read(Who::Codex, &path).unwrap();
        }
        assert_eq!(count.hours(&HashSet::new(), &[]).unwrap(), vec![json!([hour_of(&time).unwrap(), "codex", "gpt-6.3-astra", 20, 130, 0, 8, 2, null, null])]);
    }

    #[test]
    fn it_is_off_until_its_person_says_so_and_off_again_keeps_nothing() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("one.jsonl");
        std::fs::write(&path, format!("{}\n", claude("a", "s", 5, &today(9)))).unwrap();
        let mut count = count();
        assert!(!count.allowed("me").unwrap());
        count.allow("me", true).unwrap();
        assert!(count.allowed("me").unwrap() && !count.allowed("them").unwrap());
        count.read(Who::Claude, &path).unwrap();
        count.allow("me", false).unwrap();
        assert!(!count.allowed("me").unwrap());
        assert!(count.hours(&HashSet::new(), &[]).unwrap().is_empty());
        // Counted anew when it is turned on again.
        count.read(Who::Claude, &path).unwrap();
        assert_eq!(count.hours(&HashSet::new(), &[]).unwrap().len(), 1);
    }

    #[test]
    fn use_belongs_to_the_project_it_was_begun_in() {
        let place = tempfile::tempdir().unwrap();
        let project = place.path().join("Snake");
        std::fs::create_dir_all(project.join("src")).unwrap();
        std::fs::create_dir_all(project.join(".git").join("worktrees").join("aside")).unwrap();
        let copy = place.path().join("aside");
        std::fs::create_dir_all(&copy).unwrap();
        std::fs::write(copy.join(".git"), format!("gitdir: {}\n", project.join(".git").join("worktrees").join("aside").display())).unwrap();
        assert_eq!(project_of(&project.join("src")), project);
        assert_eq!(project_of(&copy), project);
        assert_eq!(project_of(&place.path().join("gone")), place.path().join("gone"));

        let time = today(9);
        let mut count = count();
        for (name, folder) in [("one", project.join("src")), ("two", copy), ("three", place.path().join("Notes"))] {
            let mut line: Value = serde_json::from_str(&claude(name, name, 5, &time)).unwrap();
            line["cwd"] = json!(folder);
            let path = place.path().join(format!("{name}.jsonl"));
            std::fs::write(&path, format!("{line}\n")).unwrap();
            count.read(Who::Claude, &path).unwrap();
        }
        let hours = count.hours(&HashSet::new(), &[(project, "p1".into())]).unwrap();
        let told: Vec<_> = hours.iter().map(|row| (row[6].clone(), row[8].clone(), row[9].clone())).collect();
        assert_eq!(told, vec![(json!(5), json!("Notes"), json!(null)), (json!(10), json!("Snake"), json!("p1"))]);
    }

    #[test]
    fn what_was_counted_without_folders_is_counted_anew_and_the_yes_stays() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE allowed (owner TEXT PRIMARY KEY); INSERT INTO allowed VALUES ('me'); CREATE TABLE uses (key INTEGER PRIMARY KEY); CREATE TABLE files (path TEXT);").unwrap();
        let count = Count::with(db).unwrap();
        assert!(count.allowed("me").unwrap());
        assert!(count.hours(&HashSet::new(), &[]).unwrap().is_empty());
    }
}
