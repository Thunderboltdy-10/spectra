//! What this computer is moving right now, file by file, for the Devices page.
//! Only what is really running is here: a job leaves the list the moment its
//! work ends, however it ended.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};

use crate::protocol::LocalActivity;

static NEXT: AtomicU64 = AtomicU64::new(1);
static RUNNING: LazyLock<Mutex<Vec<(u64, LocalActivity)>>> = LazyLock::new(Default::default);

/// Enough to see the Bridge at work, few enough to read.
const LISTED: usize = 40;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Way {
    ToSpectra,
    FromSpectra,
}

impl Way {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::ToSpectra => "toSpectra",
            Self::FromSpectra => "fromSpectra",
        }
    }
}

/// One file being moved. Dropping it, even when its task is cancelled, ends it.
pub struct Moving(u64);

pub fn moving(grant_id: &str, folder: &str, path: &str, way: Way) -> Moving {
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    list().push((
        id,
        LocalActivity {
            id: format!("move-{id}"),
            grant_id: Some(grant_id.to_owned()),
            folder: folder.to_owned(),
            path: path.replace('\\', "/"),
            direction: way.as_str().to_owned(),
            phase: "running".to_owned(),
            reason: None,
            started_at: Some(now_ms()),
        },
    ));
    Moving(id)
}

impl Drop for Moving {
    fn drop(&mut self) {
        list().retain(|(id, _)| *id != self.0);
    }
}

pub fn running() -> Vec<LocalActivity> {
    list().iter().take(LISTED).map(|(_, job)| job.clone()).collect()
}

fn list() -> std::sync::MutexGuard<'static, Vec<(u64, LocalActivity)>> {
    RUNNING.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_is_listed_only_while_it_moves() {
        let job = moving("grant_activity_test", "Biology", "Labs\\Report.docx", Way::ToSpectra);
        let seen = running()
            .into_iter()
            .find(|job| job.grant_id.as_deref() == Some("grant_activity_test"))
            .expect("the file being moved is listed");
        assert_eq!(seen.path, "Labs/Report.docx");
        assert_eq!((seen.direction.as_str(), seen.phase.as_str()), ("toSpectra", "running"));
        drop(job);
        assert!(!running().iter().any(|job| job.grant_id.as_deref() == Some("grant_activity_test")));
    }
}
