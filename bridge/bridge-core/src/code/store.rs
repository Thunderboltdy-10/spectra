//! Projects, threads and their history, in a database on this computer. It is
//! never sent anywhere. Everything belongs to the Spectra account that made it
//! (`owner`): another account on the same computer sees none of it.

use std::path::Path;

use anyhow::Context as _;
use rusqlite::{Connection, OptionalExtension as _, Row, params};
use serde::Serialize;
use serde::de::DeserializeOwned;

use super::backup::HeldFiles;
use super::model::{Backup, Item, Project, Status, Thread};

/// Something the person said not to ask about again.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Rule {
    pub key: String,
    pub label: String,
    pub at: i64,
}

pub struct Store {
    db: Connection,
}

/// How long a run may go on with what it was given: longer than a plan's week, which it may wait for.
const GO_AHEAD_MS: i64 = 14 * 24 * 60 * 60 * 1_000;

const THREAD: &str = "id, project_id, agent, title, model, effort, mode, place, branch, status, created_at, updated_at, folder, native, base";

fn word<T: Serialize>(value: &T) -> String {
    serde_json::to_value(value).ok().and_then(|value| value.as_str().map(str::to_owned)).unwrap_or_default()
}

fn read<T: DeserializeOwned>(row: &Row<'_>, at: usize) -> rusqlite::Result<T> {
    let text: String = row.get(at)?;
    serde_json::from_value(serde_json::Value::String(text))
        .map_err(|error| rusqlite::Error::FromSqlConversionFailure(at, rusqlite::types::Type::Text, Box::new(error)))
}

fn thread(row: &Row<'_>) -> rusqlite::Result<Thread> {
    Ok(Thread {
        id: row.get(0)?,
        project_id: row.get(1)?,
        agent: read(row, 2)?,
        title: row.get(3)?,
        model: row.get(4)?,
        effort: row.get(5)?,
        mode: read(row, 6)?,
        place: read(row, 7)?,
        branch: row.get(8)?,
        status: read(row, 9)?,
        created_at: row.get(10)?,
        updated_at: row.get(11)?,
        folder: row.get(12)?,
        native: row.get(13)?,
        base: row.get(14)?,
    })
}

fn project(row: &Row<'_>) -> rusqlite::Result<Project> {
    Ok(Project { id: row.get(0)?, name: row.get(1)?, path: row.get(2)?, added_at: row.get(3)?, library: row.get(4)?, shows: row.get(5)?, backup: row.get::<_, Option<String>>(6)?.and_then(|said| serde_json::from_str(&said).ok()) })
}

impl Store {
    pub fn open(path: &Path) -> anyhow::Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        Self::with(Connection::open(path).context("Code's history can't be opened")?)
    }

    #[cfg(test)]
    pub fn in_memory() -> Self {
        Self::with(Connection::open_in_memory().unwrap()).unwrap()
    }

    fn with(db: Connection) -> anyhow::Result<Self> {
        db.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             CREATE TABLE IF NOT EXISTS projects (
               id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, path TEXT NOT NULL, added_at INTEGER NOT NULL,
               UNIQUE (owner, path)
             );
             CREATE TABLE IF NOT EXISTS threads (
               id TEXT PRIMARY KEY, owner TEXT NOT NULL,
               project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
               agent TEXT NOT NULL, title TEXT NOT NULL, model TEXT, effort TEXT, mode TEXT NOT NULL, place TEXT NOT NULL,
               branch TEXT, status TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
               folder TEXT NOT NULL, native TEXT, base TEXT
             );
             CREATE INDEX IF NOT EXISTS threads_of ON threads (owner, updated_at);
             CREATE TABLE IF NOT EXISTS in_library (
               project_id TEXT PRIMARY KEY REFERENCES projects (id) ON DELETE CASCADE,
               artifact_id TEXT,
               shows TEXT
             );
             CREATE TABLE IF NOT EXISTS backups (
               project_id TEXT PRIMARY KEY REFERENCES projects (id) ON DELETE CASCADE,
               said TEXT NOT NULL,
               whole_at INTEGER,
               held TEXT
             );
             CREATE TABLE IF NOT EXISTS terminals_allowed (
               project_id TEXT PRIMARY KEY REFERENCES projects (id) ON DELETE CASCADE
             );
             CREATE TABLE IF NOT EXISTS apps_allowed (
               project_id TEXT PRIMARY KEY REFERENCES projects (id) ON DELETE CASCADE
             );
             CREATE TABLE IF NOT EXISTS devices (
               owner TEXT NOT NULL, device TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL, seen INTEGER NOT NULL,
               PRIMARY KEY (owner, device)
             );
             CREATE TABLE IF NOT EXISTS go_aheads (
               owner TEXT NOT NULL, id TEXT NOT NULL, device TEXT NOT NULL, at INTEGER NOT NULL,
               PRIMARY KEY (owner, id)
             );
             CREATE TABLE IF NOT EXISTS rules (
               project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
               key TEXT NOT NULL, label TEXT NOT NULL, at INTEGER NOT NULL,
               PRIMARY KEY (project_id, key)
             );
             CREATE TABLE IF NOT EXISTS never_asks (
               project_id TEXT PRIMARY KEY REFERENCES projects (id) ON DELETE CASCADE
             );
             CREATE TABLE IF NOT EXISTS full_access (
               owner TEXT PRIMARY KEY
             );
             CREATE TABLE IF NOT EXISTS items (
               ord INTEGER PRIMARY KEY AUTOINCREMENT,
               thread_id TEXT NOT NULL REFERENCES threads (id) ON DELETE CASCADE,
               id TEXT NOT NULL, open INTEGER NOT NULL, body TEXT NOT NULL,
               UNIQUE (thread_id, id)
             );
             CREATE INDEX IF NOT EXISTS items_of ON items (thread_id, ord);",
        )?;
        Ok(Self { db })
    }

    pub fn projects(&self, owner: &str) -> anyhow::Result<Vec<Project>> {
        let mut asked = self.db.prepare_cached("SELECT id, name, path, added_at, artifact_id, shows, said FROM projects LEFT JOIN in_library ON in_library.project_id = id LEFT JOIN backups ON backups.project_id = id WHERE owner = ?1 ORDER BY added_at")?;
        Ok(asked.query_map([owner], project)?.collect::<Result<_, _>>()?)
    }

    pub fn project(&self, owner: &str, id: &str) -> anyhow::Result<Option<Project>> {
        Ok(self
            .db
            .prepare_cached("SELECT id, name, path, added_at, artifact_id, shows, said FROM projects LEFT JOIN in_library ON in_library.project_id = id LEFT JOIN backups ON backups.project_id = id WHERE owner = ?1 AND id = ?2")?
            .query_row([owner, id], project)
            .optional()?)
    }

    /// The project for a folder: the one already there when it was picked before.
    pub fn add_project(&self, owner: &str, new: &Project) -> anyhow::Result<Project> {
        self.db.execute(
            "INSERT INTO projects (id, owner, name, path, added_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (owner, path) DO NOTHING",
            params![new.id, owner, new.name, new.path, new.added_at],
        )?;
        Ok(self.db.query_row("SELECT id, name, path, added_at, artifact_id, shows, said FROM projects LEFT JOIN in_library ON in_library.project_id = id LEFT JOIN backups ON backups.project_id = id WHERE owner = ?1 AND path = ?2", [owner, &new.path], project)?)
    }

    /// `library` is kept from the first time on. `shows`: empty puts back what is shown by itself.
    pub fn set_project(&self, id: &str, library: Option<&str>, shows: Option<&str>) -> anyhow::Result<()> {
        self.db.execute(
            "INSERT INTO in_library (project_id, artifact_id, shows) VALUES (?1, ?2, NULLIF(?3, ''))
             ON CONFLICT (project_id) DO UPDATE SET artifact_id = COALESCE(artifact_id, ?2), shows = CASE WHEN ?3 IS NULL THEN shows ELSE NULLIF(?3, '') END",
            params![id, library, shows],
        )?;
        Ok(())
    }

    /// Turned on with nothing in it yet, or off.
    pub fn keep_backup(&self, project_id: &str, on: bool) -> anyhow::Result<()> {
        if on {
            self.db.execute("INSERT OR IGNORE INTO backups (project_id, said) VALUES (?1, ?2)", [project_id, &serde_json::to_string(&Backup::default())?])?;
        } else {
            self.db.execute("DELETE FROM backups WHERE project_id = ?1", [project_id])?;
        }
        Ok(())
    }

    /// What the last backup holds, and when everything was last sent.
    pub fn held(&self, project_id: &str) -> anyhow::Result<Option<(i64, HeldFiles)>> {
        let row = self
            .db
            .prepare_cached("SELECT whole_at, held FROM backups WHERE project_id = ?1 AND whole_at IS NOT NULL AND held IS NOT NULL")?
            .query_row([project_id], |row| Ok((row.get(0)?, row.get::<_, String>(1)?)))
            .optional()?;
        Ok(row.map(|(at, held)| Ok::<_, serde_json::Error>((at, serde_json::from_str(&held)?))).transpose()?)
    }

    pub fn backed_up(&self, project_id: &str, said: &Backup, whole: bool, held: &HeldFiles) -> anyhow::Result<()> {
        self.db.execute(
            "UPDATE backups SET said = ?2, held = ?3, whole_at = CASE WHEN ?4 THEN ?5 ELSE whole_at END WHERE project_id = ?1",
            params![project_id, serde_json::to_string(said)?, serde_json::to_string(held)?, whole, said.at],
        )?;
        Ok(())
    }

    /// The person agreed, on this computer, to terminals in this project.
    pub fn allow_terminals(&self, project_id: &str) -> anyhow::Result<()> {
        self.db.execute("INSERT OR IGNORE INTO terminals_allowed (project_id) VALUES (?1)", [project_id])?;
        Ok(())
    }

    pub fn terminals_allowed(&self, project_id: &str) -> anyhow::Result<bool> {
        Ok(self.db.prepare_cached("SELECT 1 FROM terminals_allowed WHERE project_id = ?1")?.exists([project_id])?)
    }

    /// The person agreed, on this computer, to this project's own commands starting its app.
    pub fn allow_app(&self, project_id: &str) -> anyhow::Result<()> {
        self.db.execute("INSERT OR IGNORE INTO apps_allowed (project_id) VALUES (?1)", [project_id])?;
        Ok(())
    }

    pub fn app_allowed(&self, project_id: &str) -> anyhow::Result<bool> {
        Ok(self.db.prepare_cached("SELECT 1 FROM apps_allowed WHERE project_id = ?1")?.exists([project_id])?)
    }

    /// The person let this device in, in this computer's own window (`afar.rs`).
    pub fn trust_device(&self, owner: &str, device: &str, name: &str, now: i64) -> anyhow::Result<()> {
        self.db.execute(
            "INSERT INTO devices (owner, device, name, at, seen) VALUES (?1, ?2, ?3, ?4, ?4) ON CONFLICT (owner, device) DO UPDATE SET name = ?3, at = ?4, seen = ?4",
            params![owner, device, name, now],
        )?;
        Ok(())
    }

    /// Whether it was let in and came back within `unused` since. Coming is noted, at most once an hour.
    pub fn device_trusted(&self, owner: &str, device: &str, now: i64, unused: i64) -> anyhow::Result<bool> {
        self.db.execute("DELETE FROM devices WHERE owner = ?1 AND seen < ?2", params![owner, now - unused])?;
        self.db.execute("UPDATE devices SET seen = ?3 WHERE owner = ?1 AND device = ?2 AND seen < ?3 - 3600000", params![owner, device, now])?;
        Ok(self.db.prepare_cached("SELECT 1 FROM devices WHERE owner = ?1 AND device = ?2")?.exists([owner, device])?)
    }

    pub fn devices(&self, owner: &str) -> anyhow::Result<Vec<super::afar::Device>> {
        let mut asked = self.db.prepare_cached("SELECT device, name, at, seen FROM devices WHERE owner = ?1 ORDER BY seen DESC, device")?;
        Ok(asked.query_map([owner], |row| Ok(super::afar::Device { id: row.get(0)?, name: row.get(1)?, at: row.get(2)?, seen: row.get(3)? }))?.collect::<Result<_, _>>()?)
    }

    pub fn forget_device(&self, owner: &str, device: &str) -> anyhow::Result<()> {
        self.db.execute("DELETE FROM devices WHERE owner = ?1 AND device = ?2", [owner, device])?;
        self.db.execute("DELETE FROM go_aheads WHERE owner = ?1 AND device = ?2", [owner, device])?;
        Ok(())
    }

    /// Something the person said from here or from a device that was let in: its run may work in a project.
    pub fn go_ahead(&self, owner: &str, id: &str, device: &str, now: i64) -> anyhow::Result<()> {
        self.db.execute("DELETE FROM go_aheads WHERE at < ?1", [now - GO_AHEAD_MS])?;
        self.db.execute("INSERT OR IGNORE INTO go_aheads (owner, id, device, at) VALUES (?1, ?2, ?3, ?4)", params![owner, id, device, now])?;
        Ok(())
    }

    pub fn may_go_ahead(&self, owner: &str, id: &str, now: i64) -> anyhow::Result<bool> {
        Ok(self.db.prepare_cached("SELECT 1 FROM go_aheads WHERE owner = ?1 AND id = ?2 AND at >= ?3")?.exists(params![owner, id, now - GO_AHEAD_MS])?)
    }

    /// What isn't asked about any more in a project, the last one first.
    pub fn rules(&self, project_id: &str) -> anyhow::Result<Vec<Rule>> {
        let mut asked = self.db.prepare_cached("SELECT key, label, at FROM rules WHERE project_id = ?1 ORDER BY at DESC, key")?;
        Ok(asked.query_map([project_id], |row| Ok(Rule { key: row.get(0)?, label: row.get(1)?, at: row.get(2)? }))?.collect::<Result<_, _>>()?)
    }

    pub fn has_rule(&self, project_id: &str, key: &str) -> anyhow::Result<bool> {
        Ok(self.db.prepare_cached("SELECT 1 FROM rules WHERE project_id = ?1 AND key = ?2")?.exists([project_id, key])?)
    }

    pub fn keep_rule(&self, project_id: &str, rule: &Rule) -> anyhow::Result<()> {
        self.db.execute("INSERT OR IGNORE INTO rules (project_id, key, label, at) VALUES (?1, ?2, ?3, ?4)", params![project_id, rule.key, rule.label, rule.at])?;
        Ok(())
    }

    pub fn forget_rule(&self, project_id: &str, key: &str) -> anyhow::Result<()> {
        self.db.execute("DELETE FROM rules WHERE project_id = ?1 AND key = ?2", [project_id, key])?;
        Ok(())
    }

    pub fn never_asks(&self, project_id: &str) -> anyhow::Result<bool> {
        Ok(self.db.prepare_cached("SELECT 1 FROM never_asks WHERE project_id = ?1")?.exists([project_id])?)
    }

    pub fn set_never_ask(&self, project_id: &str, on: bool) -> anyhow::Result<()> {
        self.db.execute(if on { "INSERT OR IGNORE INTO never_asks (project_id) VALUES (?1)" } else { "DELETE FROM never_asks WHERE project_id = ?1" }, [project_id])?;
        Ok(())
    }

    /// The person agreed, on this computer, to Full access where they choose it.
    pub fn full_access(&self, owner: &str) -> anyhow::Result<bool> {
        Ok(self.db.prepare_cached("SELECT 1 FROM full_access WHERE owner = ?1")?.exists([owner])?)
    }

    pub fn set_full_access(&self, owner: &str, on: bool) -> anyhow::Result<()> {
        self.db.execute(if on { "INSERT OR IGNORE INTO full_access (owner) VALUES (?1)" } else { "DELETE FROM full_access WHERE owner = ?1" }, [owner])?;
        Ok(())
    }

    pub fn remove_project(&self, owner: &str, id: &str) -> anyhow::Result<()> {
        self.db.execute("DELETE FROM projects WHERE owner = ?1 AND id = ?2", [owner, id])?;
        Ok(())
    }

    pub fn threads(&self, owner: &str) -> anyhow::Result<Vec<Thread>> {
        let mut asked = self.db.prepare_cached(&format!("SELECT {THREAD} FROM threads WHERE owner = ?1 ORDER BY updated_at DESC"))?;
        Ok(asked.query_map([owner], thread)?.collect::<Result<_, _>>()?)
    }

    pub fn thread(&self, owner: &str, id: &str) -> anyhow::Result<Option<Thread>> {
        Ok(self
            .db
            .prepare_cached(&format!("SELECT {THREAD} FROM threads WHERE owner = ?1 AND id = ?2"))?
            .query_row([owner, id], thread)
            .optional()?)
    }

    pub fn add_thread(&self, owner: &str, new: &Thread) -> anyhow::Result<()> {
        self.db.execute(
            &format!("INSERT INTO threads (owner, {THREAD}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)"),
            params![
                owner, new.id, new.project_id, word(&new.agent), new.title, new.model, new.effort, word(&new.mode), word(&new.place),
                new.branch, word(&new.status), new.created_at, new.updated_at, new.folder, new.native, new.base
            ],
        )?;
        Ok(())
    }

    /// Everything about a thread that can change.
    pub fn save_thread(&self, changed: &Thread) -> anyhow::Result<()> {
        self.db.prepare_cached(
            "UPDATE threads SET title = ?2, model = ?3, effort = ?4, mode = ?5, status = ?6, updated_at = ?7, native = ?8, base = ?9 WHERE id = ?1",
        )?.execute(params![
            changed.id, changed.title, changed.model, changed.effort, word(&changed.mode), word(&changed.status), changed.updated_at,
            changed.native, changed.base
        ])?;
        Ok(())
    }

    pub fn remove_thread(&self, owner: &str, id: &str) -> anyhow::Result<()> {
        self.db.execute("DELETE FROM threads WHERE owner = ?1 AND id = ?2", [owner, id])?;
        Ok(())
    }

    /// Keeps an item and tells it its place in the thread.
    pub fn put_item(&self, thread_id: &str, item: &mut Item) -> anyhow::Result<()> {
        self.db
            .prepare_cached(
                "INSERT INTO items (thread_id, id, open, body) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT (thread_id, id) DO UPDATE SET open = excluded.open, body = excluded.body",
            )?
            .execute(params![thread_id, item.id, item.open(), serde_json::to_string(item)?])?;
        item.order = self.db.prepare_cached("SELECT ord FROM items WHERE thread_id = ?1 AND id = ?2")?.query_row([thread_id, &item.id], |row| row.get(0))?;
        Ok(())
    }

    /// The newest `limit` items before `before`, oldest first, and whether there are older ones.
    pub fn items(&self, thread_id: &str, before: Option<i64>, limit: usize) -> anyhow::Result<(Vec<Item>, bool)> {
        let mut asked = self.db.prepare_cached("SELECT ord, body FROM items WHERE thread_id = ?1 AND ord < ?2 ORDER BY ord DESC LIMIT ?3")?;
        let rows = asked.query_map(params![thread_id, before.unwrap_or(i64::MAX), limit as i64 + 1], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)))?;
        let mut found = Vec::new();
        for row in rows {
            let (order, body) = row?;
            let mut item: Item = serde_json::from_str(&body)?;
            item.order = order;
            found.push(item);
        }
        let more = found.len() > limit;
        found.truncate(limit);
        found.reverse();
        Ok((found, more))
    }

    pub fn open_items(&self, thread_id: &str) -> anyhow::Result<Vec<Item>> {
        let mut asked = self.db.prepare_cached("SELECT ord, body FROM items WHERE thread_id = ?1 AND open = 1 ORDER BY ord")?;
        let rows = asked.query_map([thread_id], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)))?;
        rows.map(|row| {
            let (order, body) = row?;
            let mut item: Item = serde_json::from_str(&body)?;
            item.order = order;
            Ok(item)
        })
        .collect()
    }

    /// Threads that were still going when Spectra closed: their agents are gone.
    pub fn left_running(&self) -> anyhow::Result<Vec<Thread>> {
        let mut asked = self.db.prepare(&format!("SELECT {THREAD} FROM threads WHERE status <> ?1"))?;
        Ok(asked.query_map([word(&Status::Idle)], thread)?.collect::<Result<_, _>>()?)
    }
}

#[cfg(test)]
mod tests {
    use super::super::model::{Agent, Kind, Mode, Place, State, new_id, now};
    use super::*;

    pub fn a_thread(project_id: &str) -> Thread {
        Thread {
            id: new_id(), project_id: project_id.into(), agent: Agent::Codex, title: "Fix it".into(), model: None, effort: None,
            mode: Mode::Ask, place: Place::Folder, branch: None, status: Status::Idle, created_at: now(), updated_at: now(),
            folder: "C:/x".into(), native: None, base: None,
        }
    }

    #[test]
    fn one_account_never_sees_anothers_threads() {
        let store = Store::in_memory();
        let project = Project { id: new_id(), name: "x".into(), path: "C:/x".into(), added_at: 1, library: None, shows: None, backup: None };
        let mine = store.add_project("me", &project).unwrap();
        let theirs = store.add_project("them", &Project { id: new_id(), ..project.clone() }).unwrap();
        assert_ne!(mine.id, theirs.id);
        let thread = a_thread(&mine.id);
        store.add_thread("me", &thread).unwrap();
        assert_eq!(store.threads("me").unwrap().len(), 1);
        assert!(store.threads("them").unwrap().is_empty());
        assert!(store.thread("them", &thread.id).unwrap().is_none());
        store.remove_thread("them", &thread.id).unwrap();
        assert!(store.thread("me", &thread.id).unwrap().is_some());
        // Its first place in the Library is its only one, and what is shown can be put back.
        store.set_project(&mine.id, Some("one"), None).unwrap();
        store.set_project(&mine.id, Some("two"), Some("docs/a.md")).unwrap();
        let kept = store.project("me", &mine.id).unwrap().unwrap();
        assert_eq!((kept.library.as_deref(), kept.shows.as_deref()), (Some("one"), Some("docs/a.md")));
        store.set_project(&mine.id, None, Some("")).unwrap();
        assert_eq!(store.projects("me").unwrap()[0].shows, None);
        assert!(store.project("them", &theirs.id).unwrap().unwrap().library.is_none());
        // The same folder picked again is the same project.
        assert_eq!(store.add_project("me", &Project { id: new_id(), ..project }).unwrap().id, mine.id);
    }

    #[test]
    fn items_keep_their_place_and_come_in_pages() {
        let store = Store::in_memory();
        let project = store.add_project("me", &Project { id: new_id(), name: "x".into(), path: "C:/x".into(), added_at: 1, library: None, shows: None, backup: None }).unwrap();
        let thread = a_thread(&project.id);
        store.add_thread("me", &thread).unwrap();
        for at in 0..5 {
            store.put_item(&thread.id, &mut Item::new(format!("i{at}"), Kind::Reply, State::Running).text(format!("{at}"))).unwrap();
        }
        let mut second = Item::new("i1", Kind::Reply, State::Done).text("done");
        store.put_item(&thread.id, &mut second).unwrap();
        let (last, more) = store.items(&thread.id, None, 3).unwrap();
        assert_eq!(last.iter().map(|item| item.id.as_str()).collect::<Vec<_>>(), ["i2", "i3", "i4"]);
        assert!(more);
        let (first, more) = store.items(&thread.id, Some(last[0].order), 3).unwrap();
        assert_eq!(first.iter().map(|item| item.text.as_str()).collect::<Vec<_>>(), ["0", "done"]);
        assert!(!more);
        assert_eq!(store.open_items(&thread.id).unwrap().len(), 4);
        // Taking the project away takes its threads and their words with it.
        store.remove_project("me", &project.id).unwrap();
        assert!(store.items(&thread.id, None, 3).unwrap().0.is_empty());
    }
}
