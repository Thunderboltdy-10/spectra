//! How often one file of a watched folder is looked at and sent.
//!
//! A save is sent at once. A file that can't be read, is held open, or is
//! written again and again by a program must not keep the computer or the
//! connection busy: it is looked at less and less often, and its last version
//! always goes.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// The watcher's step while something is pending.
pub const TICK: Duration = Duration::from_millis(250);
/// A file Office holds is looked at this often; closing it is an event of its own.
const HELD_LOOK: Duration = Duration::from_secs(2);
const LONGEST_FAILURE: Duration = Duration::from_secs(60);
/// Versions sent one after another before the next one waits.
const FREE_SENDS: u32 = 8;
const FIRST_GAP: Duration = Duration::from_secs(15);
const LONGEST_GAP: Duration = Duration::from_secs(2 * 60);
const LONGEST_GAP_LARGE: Duration = Duration::from_secs(30 * 60);
const LARGE: u64 = 10 * 1024 * 1024;
/// Without a new version for this long, a file starts afresh.
const CALM: Duration = Duration::from_secs(10 * 60);
/// A file that never rests is still looked at for a moment this often.
const NEVER_RESTS_EVERY: Duration = Duration::from_secs(60);
const NEVER_RESTS_FOR: Duration = Duration::from_secs(3);

#[derive(Debug, Default)]
struct Pace {
    /// Changes seen since the file was last dealt with.
    events: u32,
    first_event: Option<Instant>,
    last_event: Option<Instant>,
    failures: u32,
    look_again: Option<Instant>,
    sent: u32,
    last_sent: Option<Instant>,
    next_send: Option<Instant>,
}

#[derive(Debug, Default)]
pub struct Pacing(HashMap<PathBuf, Pace>);

impl Pacing {
    /// The system says the file changed.
    pub fn changed(&mut self, path: &Path, now: Instant) {
        let pace = self.0.entry(path.to_owned()).or_default();
        pace.events = pace.events.saturating_add(1);
        pace.first_event.get_or_insert(now);
        pace.last_event = Some(now);
        pace.failures = 0;
        pace.look_again = None;
    }

    /// Whether it is time to look at the file.
    pub fn ready(&self, path: &Path, now: Instant) -> bool {
        self.0.get(path).is_none_or(|pace| {
            pace.look_again.is_none_or(|at| at <= now)
                && pace.next_send.is_none_or(|at| at <= now)
                && pace.rests(now)
        })
    }

    /// It could not be read or queued.
    pub fn failed(&mut self, path: &Path, now: Instant) {
        let pace = self.0.entry(path.to_owned()).or_default();
        pace.failures = pace.failures.saturating_add(1);
        pace.look_again = Some(now + TICK.saturating_mul(1 << pace.failures.min(10)).min(LONGEST_FAILURE));
    }

    /// Office holds it.
    pub fn held(&mut self, path: &Path, now: Instant) {
        self.0.entry(path.to_owned()).or_default().look_again = Some(now + HELD_LOOK);
    }

    /// A new version of it was queued.
    pub fn sent(&mut self, path: &Path, size: u64, now: Instant) {
        let pace = self.0.entry(path.to_owned()).or_default();
        if pace.last_sent.is_some_and(|at| now.saturating_duration_since(at) >= CALM.max(gap(pace.sent, size) * 2)) {
            pace.sent = 0;
        }
        *pace = Pace { sent: pace.sent.saturating_add(1), last_sent: Some(now), ..Pace::default() };
        pace.next_send = Some(now + gap(pace.sent, size)).filter(|at| *at > now);
    }

    /// Nothing is left to do for it. How often it was sent stays known for a while.
    pub fn settled(&mut self, path: &Path) {
        if let Some(pace) = self.0.get_mut(path) {
            *pace = Pace { sent: pace.sent, last_sent: pace.last_sent, next_send: pace.next_send, ..Pace::default() };
            if pace.sent == 0 {
                self.0.remove(path);
            }
        }
    }

    pub fn forget_calm(&mut self, now: Instant) {
        self.0.retain(|_, pace| {
            let latest = pace.last_sent.max(pace.last_event).max(pace.look_again).max(pace.next_send);
            latest.is_some_and(|at| now.saturating_duration_since(at) < CALM * 2)
        });
    }

    /// How long until one of these files should be looked at.
    pub fn next_look<'a>(&self, pending: impl IntoIterator<Item = &'a PathBuf>, now: Instant) -> Option<Duration> {
        pending
            .into_iter()
            .map(|path| {
                self.0
                    .get(path)
                    .and_then(|pace| pace.look_again.max(pace.next_send))
                    .map_or(TICK, |at| at.saturating_duration_since(now).max(TICK))
            })
            .min()
    }
}

impl Pace {
    /// A file written to again and again is read once it rests, not at each write.
    fn rests(&self, now: Instant) -> bool {
        let quiet = match self.events {
            0..=7 => return true,
            8..=39 => Duration::from_millis(500),
            _ => Duration::from_secs(2),
        };
        let since = |at: Option<Instant>| at.map_or(Duration::MAX, |at| now.saturating_duration_since(at));
        since(self.last_event) >= quiet
            || since(self.first_event).as_millis() % NEVER_RESTS_EVERY.as_millis() < NEVER_RESTS_FOR.as_millis()
    }
}

/// The wait after the `sent`th version in a row.
fn gap(sent: u32, size: u64) -> Duration {
    // Large files are paced sooner and further apart: each version costs its size.
    let (free, longest) = if size >= LARGE {
        let times = u32::try_from(size / LARGE).unwrap_or(u32::MAX);
        (FREE_SENDS / 2, LONGEST_GAP.saturating_mul(times).min(LONGEST_GAP_LARGE))
    } else {
        (FREE_SENDS, LONGEST_GAP)
    };
    match sent.checked_sub(free) {
        None | Some(0) => Duration::ZERO,
        Some(over) => FIRST_GAP.saturating_mul(1 << (over - 1).min(10)).min(longest),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY: Duration = Duration::from_secs(24 * 60 * 60);

    /// How many versions go in a day when a program writes the file every second.
    fn versions_a_day(size: u64) -> u32 {
        let (mut pacing, path, start) = (Pacing::default(), Path::new("log.xlsx"), Instant::now());
        let mut versions = 0;
        let mut at = Duration::ZERO;
        while at < DAY {
            let now = start + at;
            pacing.changed(path, now);
            if pacing.ready(path, now + Duration::from_millis(800)) {
                versions += 1;
                pacing.sent(path, size, now);
            }
            at += Duration::from_secs(1);
        }
        versions
    }

    #[test]
    fn a_file_a_program_writes_every_second_goes_every_few_minutes() {
        assert!(versions_a_day(1_000) <= 24 * 30 + 20, "{}", versions_a_day(1_000));
        assert!(versions_a_day(100 * 1024 * 1024) <= 24 * 3 + 20, "{}", versions_a_day(100 * 1024 * 1024));
    }

    #[test]
    fn saves_by_hand_go_at_once_and_the_last_version_always_goes() {
        let (mut pacing, path, start) = (Pacing::default(), Path::new("essay.docx"), Instant::now());
        for save in 0..FREE_SENDS {
            let now = start + Duration::from_secs(u64::from(save) * 20);
            pacing.changed(path, now);
            assert!(pacing.ready(path, now));
            pacing.sent(path, 50_000, now);
        }
        let now = start + Duration::from_secs(200);
        pacing.sent(path, 50_000, now);
        pacing.changed(path, now);
        assert!(!pacing.ready(path, now));
        assert!(pacing.ready(path, now + FIRST_GAP));
        // An hour later it is a file like any other.
        let later = now + Duration::from_secs(3_600);
        pacing.sent(path, 50_000, later);
        assert!(pacing.ready(path, later));
    }

    #[test]
    fn a_file_that_cant_be_read_is_looked_at_less_and_a_change_ends_the_wait() {
        let (mut pacing, path, start) = (Pacing::default(), PathBuf::from("locked.docx"), Instant::now());
        let (mut now, mut looks) = (start, 0);
        while now < start + Duration::from_secs(3_600) {
            if pacing.ready(&path, now) {
                looks += 1;
                pacing.failed(&path, now);
            }
            now += pacing.next_look([&path], now).unwrap();
        }
        assert!(looks < 80, "{looks} looks in an hour");
        pacing.changed(&path, now);
        assert!(pacing.ready(&path, now));
    }

    #[test]
    fn a_file_still_being_copied_is_not_read_at_each_write() {
        let (mut pacing, path, start) = (Pacing::default(), Path::new("film.pdf"), Instant::now());
        let mut reads = 0;
        for write in 0..3_000_u64 {
            let now = start + Duration::from_millis(write * 100);
            pacing.changed(path, now);
            reads += u32::from(pacing.ready(path, now));
        }
        assert!(reads < 200, "{reads} reads");
        // Done: read within a couple of seconds.
        assert!(pacing.ready(path, start + Duration::from_millis(300_000 + 2_000)));
    }
}
