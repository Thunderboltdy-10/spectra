//! Files whose bytes shouldn't travel again just now.
//!
//! A change waits in the journal until Spectra has it, however long that takes.
//! Its bytes can be 100 MB though, so a file that was turned away for the day,
//! doesn't fit in the person's storage, or was sent several times in vain is
//! not read and sent again on every try. What waits is known by its content:
//! a file saved again is a new one. Kept in memory, so a restart, Sync now or
//! the cloud coming back tries everything at once.

use crate::sync::StagedPayload;
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const DAY: Duration = Duration::from_secs(24 * 60 * 60);
/// Full storage is asked about again this often, by one file.
const STORAGE_FULL_WAIT: Duration = Duration::from_secs(60 * 60);
/// Bytes sent in vain this often start to wait longer than the queue's own back-off.
const FREE_SENDS: u32 = 3;
const RESEND_FIRST: Duration = Duration::from_secs(5 * 60);
const RESEND_LONGEST: Duration = Duration::from_secs(6 * 60 * 60);
/// Stored bytes not yet bound to their file are swept after a while.
const STAGED_FOR: Duration = Duration::from_secs(10 * 60);
const REMEMBERED: usize = 5_000;

#[derive(Default)]
struct Waiting {
    files: HashMap<String, File>,
    /// The smallest file that didn't fit, and until when that is believed.
    storage_full: Option<(u64, Instant)>,
    staged: HashMap<(String, String), (StagedPayload, Instant)>,
}

#[derive(Default)]
struct File {
    until: Option<Instant>,
    sends_in_vain: u32,
}

static WAITING: LazyLock<Mutex<Waiting>> = LazyLock::new(Default::default);

fn waiting() -> MutexGuard<'static, Waiting> {
    WAITING.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A refusal that is about the account today, not about the file: the change stays queued.
pub fn refused_for_now(message: &str) -> bool {
    [
        "UPLOAD_BUDGET",
        "STORAGE_LIMIT_REACHED",
        "BRIDGE_CREDENTIAL_INVALID",
        "BRIDGE_ACCOUNT_UNAVAILABLE",
        "BRIDGE_UPDATE_REQUIRED",
        "MOUNT_NOT_ACTIVE",
    ]
    .iter()
    .any(|code| message.contains(code))
}

/// How long this content still waits, if it does.
pub fn held(hash: &str, bytes: u64) -> Option<Duration> {
    held_at(&waiting(), hash, bytes, Instant::now())
}

fn held_at(waiting: &Waiting, hash: &str, bytes: u64, now: Instant) -> Option<Duration> {
    let file = waiting.files.get(hash).and_then(|file| file.until);
    let full = waiting.storage_full.filter(|(size, _)| bytes >= *size).map(|(_, until)| until);
    let until = file.max(full)?;
    (until > now).then(|| until - now)
}

/// Spectra turned this content away for now (`refused_for_now`).
pub fn turned_away(hash: &str, bytes: u64, message: &str) {
    let now = Instant::now();
    let mut waiting = waiting();
    if message.contains("STORAGE_LIMIT_REACHED") {
        let size = waiting.storage_full.filter(|(_, until)| *until > now).map_or(bytes, |(size, _)| size.min(bytes));
        waiting.storage_full = Some((size, now + STORAGE_FULL_WAIT));
    } else if message.contains("UPLOAD_BUDGET") {
        make_room(&mut waiting, now);
        waiting.files.entry(hash.to_owned()).or_default().until = Some(now + until_tomorrow(SystemTime::now()));
    }
}

/// The bytes were sent and it still didn't work.
pub fn sent_in_vain(hash: &str) {
    let now = Instant::now();
    let mut waiting = waiting();
    make_room(&mut waiting, now);
    let file = waiting.files.entry(hash.to_owned()).or_default();
    file.sends_in_vain = file.sends_in_vain.saturating_add(1);
    if file.sends_in_vain >= FREE_SENDS {
        let doublings = (file.sends_in_vain - FREE_SENDS).min(16);
        file.until = Some(now + RESEND_FIRST.saturating_mul(1 << doublings).min(RESEND_LONGEST));
    }
}

/// Spectra has it.
pub fn arrived(hash: &str) {
    waiting().files.remove(hash);
}

/// The cloud came back after it couldn't be used: bytes that were sent in vain
/// may go again. What was turned away for the day or for room still is.
pub fn cloud_back() {
    for file in waiting().files.values_mut().filter(|file| file.sends_in_vain > 0) {
        file.until = None;
    }
}

/// Everything may be tried now, a person asked. How often bytes were sent in
/// vain is still known.
pub fn try_now() {
    let mut waiting = waiting();
    waiting.storage_full = None;
    for file in waiting.files.values_mut() {
        file.until = None;
    }
}

fn make_room(waiting: &mut Waiting, now: Instant) {
    if waiting.files.len() >= REMEMBERED {
        waiting.files.retain(|_, file| file.until.is_some_and(|until| until > now));
    }
}

/// Shortly after midnight UTC, when a new day's room starts.
fn until_tomorrow(now: SystemTime) -> Duration {
    let into_day = now.duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() % DAY.as_secs();
    Duration::from_secs(DAY.as_secs() - into_day + 60)
}

/// Bytes already in storage for this file, when only telling Spectra failed.
pub(crate) fn staged(replica_id: &str, hash: &str) -> Option<StagedPayload> {
    let (staged, at) = waiting().staged.remove(&(replica_id.to_owned(), hash.to_owned()))?;
    (at.elapsed() < STAGED_FOR).then_some(staged)
}

pub(crate) fn keep_staged(replica_id: &str, staged: StagedPayload) {
    let mut waiting = waiting();
    waiting.staged.retain(|_, (_, at)| at.elapsed() < STAGED_FOR);
    waiting.staged.insert((replica_id.to_owned(), staged.hash.clone()), (staged, Instant::now()));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(waiting: &Waiting, hash: &str, bytes: u64) -> Option<Duration> {
        held_at(waiting, hash, bytes, Instant::now())
    }

    #[test]
    fn a_file_over_the_days_room_waits_for_tomorrow_and_others_dont() {
        turned_away("budget-a", 10, "UPLOAD_BUDGET: This computer sent 2 GB today.");
        assert!(held("budget-a", 10).unwrap() <= DAY + Duration::from_secs(60));
        assert_eq!(held("budget-b", 10), None);
        arrived("budget-a");
        assert_eq!(held("budget-a", 10), None);
        assert_eq!(until_tomorrow(UNIX_EPOCH + Duration::from_secs(23 * 3600)), Duration::from_secs(3660));
    }

    #[test]
    fn full_storage_holds_what_is_as_big_and_lets_smaller_files_through() {
        let now = Instant::now();
        let waiting = Waiting { storage_full: Some((1_000, now + STORAGE_FULL_WAIT)), ..Waiting::default() };
        assert!(at(&waiting, "big", 1_000).is_some());
        assert_eq!(at(&waiting, "small", 999), None);
        assert_eq!(held_at(&waiting, "big", 1_000, now + STORAGE_FULL_WAIT), None);
    }

    #[test]
    fn bytes_sent_in_vain_over_and_over_travel_a_few_times_a_day() {
        let mut sends = 0;
        let mut elapsed = Duration::ZERO;
        while elapsed < DAY {
            sent_in_vain("never-arrives");
            sends += 1;
            // The queue's own back-off is at most a quarter of an hour.
            elapsed += held("never-arrives", 1).unwrap_or(Duration::from_secs(2)).max(Duration::from_secs(1));
        }
        assert!(sends <= 13, "sent {sends} times");
    }

    #[test]
    fn only_refusals_about_the_account_keep_the_change() {
        assert!(refused_for_now("UPLOAD_BUDGET: This computer sent 2 GB today."));
        assert!(refused_for_now("STORAGE_LIMIT_REACHED: Your Spectra storage is full."));
        assert!(!refused_for_now("PAYLOAD_HASH_QUARANTINED"));
    }
}
