//! A disposable local cache for dense ink pages. Current OneNote callback
//! keys still decide which strokes are used on every export.

use std::collections::HashSet;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rusqlite::{Connection, params};
use sha2::{Digest, Sha256};

use crate::locks::Locked;

const MAX_BYTES: i64 = 96 * 1024 * 1024;
const MAX_AGE_DAYS: i64 = 7;

#[derive(Clone)]
pub struct InkCache(Arc<Mutex<State>>);

struct State {
    db: Connection,
    notebooks: HashSet<String>,
    generation: u64,
}

pub(super) struct CachedPage {
    pub generation: u64,
    pub strokes: Vec<(Vec<u8>, Vec<u8>)>,
}

fn day() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() as i64 / 86_400
}

impl InkCache {
    pub fn open(path: &Path) -> rusqlite::Result<Self> {
        let db = Connection::open(path)?;
        db.busy_timeout(Duration::from_millis(200))?;
        db.execute_batch(
            "PRAGMA secure_delete=ON;
             CREATE TABLE IF NOT EXISTS ink (
                 notebook TEXT NOT NULL, page BLOB NOT NULL, callback BLOB NOT NULL,
                 bytes BLOB NOT NULL, day INTEGER NOT NULL,
                 PRIMARY KEY (notebook, page, callback)
             );",
        )?;
        Ok(Self(Arc::new(Mutex::new(State { db, notebooks: HashSet::new(), generation: 0 }))))
    }

    pub fn set_notebooks(&self, notebooks: HashSet<String>) -> rusqlite::Result<()> {
        let mut state = self.0.locked();
        if state.notebooks != notebooks {
            state.generation += 1;
            state.notebooks = notebooks;
        }
        let active = state.notebooks.clone();
        let tx = state.db.transaction()?;
        let cached = {
            let mut stmt = tx.prepare("SELECT DISTINCT notebook FROM ink")?;
            stmt.query_map([], |row| row.get::<_, String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?
        };
        for notebook in cached.iter().filter(|key| !active.contains(*key)) {
            tx.execute("DELETE FROM ink WHERE notebook=?1", [notebook])?;
        }
        tx.execute("DELETE FROM ink WHERE day < ?1", [day() - MAX_AGE_DAYS])?;
        tx.commit()
    }

    pub(super) fn read_page(&self, notebook: &str, page: &str) -> Option<CachedPage> {
        let state = self.0.locked();
        if !state.notebooks.contains(notebook) {
            return None;
        }
        let page = Sha256::digest(page);
        let strokes = {
            let mut stmt = state.db.prepare_cached(
                "SELECT callback, bytes FROM ink WHERE notebook=?1 AND page=?2 AND day>=?3",
            ).ok()?;
            stmt.query_map(params![notebook, page.as_slice(), day() - MAX_AGE_DAYS], |row| {
                Ok((row.get(0)?, row.get(1)?))
            }).ok()?.collect::<rusqlite::Result<_>>().ok()?
        };
        Some(CachedPage { generation: state.generation, strokes })
    }

    pub(super) fn remember_page<'a>(
        &self, notebook: &str, page: &str, generation: u64, strokes: impl Iterator<Item = (&'a str, &'a [u8])>,
    ) -> rusqlite::Result<()> {
        let mut state = self.0.locked();
        if state.generation != generation || !state.notebooks.contains(notebook) {
            return Ok(());
        }
        let page = Sha256::digest(page);
        let now = day();
        let tx = state.db.transaction()?;
        tx.execute("DELETE FROM ink WHERE day < ?1", [now - MAX_AGE_DAYS])?;
        {
            let mut stmt = tx.prepare("INSERT OR IGNORE INTO ink (notebook,page,callback,bytes,day) VALUES (?1,?2,?3,?4,?5)")?;
            let mut stored = 0;
            for (callback, bytes) in strokes {
                stored += bytes.len() as i64 + 128;
                if stored > MAX_BYTES {
                    break;
                }
                let callback = Sha256::digest(callback);
                stmt.execute(params![notebook, page.as_slice(), callback.as_slice(), bytes, now])?;
            }
        }
        tx.execute(
            "DELETE FROM ink WHERE rowid IN (
                SELECT rowid FROM (
                    SELECT rowid, SUM(length(bytes) + 128) OVER (ORDER BY day DESC, rowid DESC) AS size FROM ink
                ) WHERE size > ?1
            )",
            [MAX_BYTES],
        )?;
        tx.commit()
    }
}
