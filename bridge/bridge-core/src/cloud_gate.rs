//! When Spectra's cloud can't be used, this computer asks less and less.
//!
//! Every call to the cloud goes through `admit`. While the cloud refuses
//! everyone (402, 429, a stopped deployment) or can't be reached, one call at a
//! time is let through to look, at growing distances; the others are answered
//! here, without touching the network. One answer opens it for all. So can a
//! person (`reopen`), who shouldn't wait for a timer. What waits to be sent
//! stays in the journal meanwhile.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

/// Why the cloud can't be used.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outage {
    /// It answers, and turns everyone away for now: out of quota, too many requests, switched off.
    Refused,
    /// No answer, or a broken one.
    Down,
}

/// The cloud can't be used right now. Never a verdict on what was being sent:
/// it stays queued.
#[derive(Debug, Clone)]
pub struct CloudUnavailable {
    pub outage: Outage,
    pub message: String,
    pub retry_after: Option<Duration>,
}

impl std::fmt::Display for CloudUnavailable {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for CloudUnavailable {}

/// Whether a failure is about the cloud as a whole rather than about what was sent.
pub fn is_unavailable(error: &anyhow::Error) -> bool {
    error.chain().any(|cause| cause.is::<CloudUnavailable>())
}

/// One slow or dropped request is no outage.
const DOWN_AFTER: u32 = 3;
const DOWN_FIRST: Duration = Duration::from_secs(5);
const DOWN_LONGEST: Duration = Duration::from_secs(15 * 60);
const REFUSED_FIRST: Duration = Duration::from_secs(30);
const REFUSED_LONGEST: Duration = Duration::from_secs(30 * 60);
/// The longest a Retry-After is believed.
const RETRY_AFTER_LONGEST: Duration = Duration::from_secs(60 * 60);
/// A look that never came back (its task was dropped) stops holding the others this long after.
const LOOK_LOST_AFTER: Duration = Duration::from_secs(5 * 60);

#[derive(Default)]
struct Gate {
    /// Failures in a row while open.
    failures: u32,
    /// Times it closed without an answer in between; the wait grows with it.
    closures: u32,
    closed: Option<Closed>,
    /// Which stretch of being open or closed this is: a call from an earlier one says nothing of this one.
    stretch: u64,
}

struct Closed {
    until: Instant,
    why: CloudUnavailable,
    looking_since: Option<Instant>,
}

static GATES: LazyLock<Mutex<HashMap<String, Gate>>> = LazyLock::new(Default::default);
static OPENED: LazyLock<tokio::sync::watch::Sender<u64>> = LazyLock::new(|| tokio::sync::watch::channel(0).0);

fn gates() -> MutexGuard<'static, HashMap<String, Gate>> {
    GATES.lock().unwrap_or_else(PoisonError::into_inner)
}

fn key(deployment_url: &str) -> String {
    deployment_url.trim_end_matches('/').to_owned()
}

/// Leave to make one call. Say how it went with `answered` or `failed`.
#[derive(Debug)]
pub struct Admitted {
    key: String,
    stretch: u64,
    looking: bool,
    settled: bool,
}

/// Leave to call the cloud, or why it can't be called now.
pub fn admit(deployment_url: &str) -> Result<Admitted, CloudUnavailable> {
    admit_at(deployment_url, Instant::now())
}

fn admit_at(deployment_url: &str, now: Instant) -> Result<Admitted, CloudUnavailable> {
    let key = key(deployment_url);
    let mut gates = gates();
    let gate = gates.entry(key.clone()).or_default();
    let mut looking = false;
    if let Some(closed) = &mut gate.closed {
        let someone_looks = closed.looking_since.is_some_and(|since| now.saturating_duration_since(since) < LOOK_LOST_AFTER);
        if now < closed.until || someone_looks {
            return Err(closed.why.clone());
        }
        closed.looking_since = Some(now);
        looking = true;
    }
    Ok(Admitted { key, stretch: gate.stretch, looking, settled: false })
}

impl Admitted {
    /// The cloud answered, whatever it said about the call itself.
    pub fn answered(mut self) {
        self.settled = true;
        open(&self.key);
    }

    /// The cloud couldn't be used for it.
    pub fn failed(self, why: &CloudUnavailable) {
        self.failed_at(why, Instant::now());
    }

    fn failed_at(mut self, why: &CloudUnavailable, now: Instant) {
        self.settled = true;
        let mut gates = gates();
        let gate = gates.entry(self.key.clone()).or_default();
        // Sent before it closed, or before it opened again: old news.
        if gate.stretch != self.stretch || (gate.closed.is_some() && !self.looking) {
            return;
        }
        gate.failures = gate.failures.saturating_add(1);
        let enough = why.outage == Outage::Refused || gate.closures > 0 || gate.failures >= DOWN_AFTER;
        if !enough {
            return;
        }
        gate.closures = gate.closures.saturating_add(1);
        gate.stretch += 1;
        gate.closed = Some(Closed {
            until: now + wait(why, gate.closures),
            why: why.clone(),
            looking_since: None,
        });
    }
}

impl Drop for Admitted {
    fn drop(&mut self) {
        if self.settled || !self.looking {
            return;
        }
        // The call was given up on before it ended: the next one looks instead.
        if let Some(gate) = gates().get_mut(&self.key)
            && gate.stretch == self.stretch
            && let Some(closed) = &mut gate.closed
        {
            closed.looking_since = None;
        }
    }
}

fn wait(why: &CloudUnavailable, closures: u32) -> Duration {
    let (first, longest) = match why.outage {
        Outage::Refused => (REFUSED_FIRST, REFUSED_LONGEST),
        Outage::Down => (DOWN_FIRST, DOWN_LONGEST),
    };
    let nominal = first.saturating_mul(1_u32 << closures.saturating_sub(1).min(16)).min(longest);
    // Up to a fifth longer, different on each computer and each time, so they
    // don't all come back in the same second.
    let spread = nominal.as_millis() as u64 / 5;
    let jitter = Duration::from_millis(uuid::Uuid::new_v4().as_u64_pair().1 % (spread + 1));
    let asked = why.retry_after.unwrap_or_default().min(RETRY_AFTER_LONGEST);
    nominal.max(asked) + jitter
}

fn open(key: &str) {
    let mut gates = gates();
    let gate = gates.entry(key.to_owned()).or_default();
    gate.failures = 0;
    gate.closures = 0;
    if gate.closed.take().is_some() {
        gate.stretch += 1;
        drop(gates);
        OPENED.send_modify(|times| *times += 1);
    }
}

/// The cloud was heard some other way: calls go through again.
pub fn heard(deployment_url: &str) {
    open(&key(deployment_url));
}

/// The network came back after it was away. A cloud that turns everyone away
/// is not opened by this: reaching it says nothing about being let in.
pub fn network_back(deployment_url: &str) {
    let key = key(deployment_url);
    let down = gates().get(&key).is_some_and(|gate| gate.closed.as_ref().is_some_and(|closed| closed.why.outage == Outage::Down));
    if down {
        open(&key);
    }
}

/// A person asked for something: the next call goes through at once. If the
/// cloud still can't be used, the wait goes on growing from where it was.
pub fn reopen(deployment_url: &str) {
    let mut gates = gates();
    let Some(gate) = gates.get_mut(&key(deployment_url)) else { return };
    if gate.closed.take().is_some() {
        gate.stretch += 1;
        drop(gates);
        OPENED.send_modify(|times| *times += 1);
    }
}

/// How long until the next look, when the cloud can't be used now.
pub fn closed_for(deployment_url: &str) -> Option<Duration> {
    let now = Instant::now();
    gates().get(&key(deployment_url))?.closed.as_ref().map(|closed| closed.until.saturating_duration_since(now))
}

/// Why the cloud can't be used now, if it can't.
pub fn outage(deployment_url: &str) -> Option<Outage> {
    gates().get(&key(deployment_url))?.closed.as_ref().map(|closed| closed.why.outage)
}

/// Where a test's own cloud listens, and its address. The system hands a port out
/// again, and what an earlier test's cloud answered on it says nothing of this one.
#[cfg(test)]
pub async fn test_cloud() -> (tokio::net::TcpListener, String) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = format!("http://{}", listener.local_addr().unwrap());
    heard(&endpoint);
    (listener, endpoint)
}

/// Changes each time the cloud can be used again.
pub fn openings() -> tokio::sync::watch::Receiver<u64> {
    OPENED.subscribe()
}

/// A platform's words for a deployment that is switched off or out of quota.
/// Spectra's own refusals start with a CODE and are never this.
pub fn says_switched_off(message: &str) -> bool {
    let message = message.to_ascii_lowercase();
    message.contains("deployment")
        && ["disabled", "paused", "exceeded", "suspended"].iter().any(|word| message.contains(word))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn refused() -> CloudUnavailable {
        CloudUnavailable { outage: Outage::Refused, message: "402".into(), retry_after: None }
    }
    fn down() -> CloudUnavailable {
        CloudUnavailable { outage: Outage::Down, message: "no answer".into(), retry_after: None }
    }

    /// How many calls reach the network in a day when something asks every ten seconds.
    fn calls_in_a_day(deployment: &str, why: &CloudUnavailable) -> usize {
        let start = Instant::now();
        (0..24 * 360)
            .filter(|tick| {
                let now = start + Duration::from_secs(tick * 10);
                match admit_at(deployment, now) {
                    Ok(admitted) => {
                        admitted.failed_at(why, now);
                        true
                    }
                    Err(_) => false,
                }
            })
            .count()
    }

    #[test]
    fn a_cloud_that_refuses_all_day_is_asked_a_few_dozen_times() {
        let asked = calls_in_a_day("http://refuses-all-day", &refused());
        assert!((40..=60).contains(&asked), "asked {asked} times");
        let asked = calls_in_a_day("http://down-all-day", &down());
        assert!((80..=115).contains(&asked), "asked {asked} times");
    }

    #[test]
    fn one_slow_request_is_no_outage_and_an_answer_starts_the_count_again() {
        let url = "http://one-slow-request";
        for _ in 0..DOWN_AFTER - 1 {
            admit(url).unwrap().failed(&down());
        }
        admit(url).unwrap().answered();
        for _ in 0..DOWN_AFTER - 1 {
            admit(url).unwrap().failed(&down());
        }
        assert!(admit(url).is_ok());
        assert_eq!(closed_for(url), None);
    }

    #[test]
    fn many_at_once_failing_together_close_it_once() {
        let url = "http://many-at-once";
        let calls: Vec<_> = (0..20).map(|_| admit(url).unwrap()).collect();
        for call in calls {
            call.failed(&refused());
        }
        assert!(admit(url).is_err());
        assert!(closed_for(url).unwrap() <= REFUSED_FIRST + REFUSED_FIRST / 5);
        assert_eq!(outage(url), Some(Outage::Refused));
    }

    #[test]
    fn one_call_looks_at_a_time_and_its_answer_opens_it_for_all() {
        let url = "http://one-look";
        let mut openings = openings();
        openings.borrow_and_update();
        admit(url).unwrap().failed(&refused());
        let later = Instant::now() + REFUSED_LONGEST;
        let look = admit_at(url, later).unwrap();
        assert!(admit_at(url, later).is_err(), "the others wait for its answer");
        drop(look);
        let look = admit_at(url, later).expect("a look given up on lets the next one look");
        look.answered();
        assert!(admit(url).is_ok());
        assert!(openings.has_changed().unwrap());
    }

    #[test]
    fn a_person_is_let_through_at_once_and_the_wait_still_grows() {
        let url = "http://person-asks";
        let mut now = Instant::now();
        for _ in 0..4 {
            admit_at(url, now).unwrap().failed_at(&refused(), now);
            now += REFUSED_LONGEST * 2;
        }
        assert!(admit(url).is_err());
        reopen(url);
        admit(url).expect("a person doesn't wait").failed(&refused());
        assert!(closed_for(url).unwrap() >= REFUSED_FIRST * 8, "not back to asking every half minute");
    }

    #[test]
    fn retry_after_is_honoured_within_reason() {
        let asked = |seconds| CloudUnavailable { retry_after: Some(Duration::from_secs(seconds)), ..refused() };
        assert!(wait(&asked(600), 1) >= Duration::from_secs(600));
        assert!(wait(&asked(900_000), 1) <= RETRY_AFTER_LONGEST + REFUSED_FIRST);
    }

    #[test]
    fn the_network_coming_back_opens_only_what_the_network_closed() {
        for (url, why, open) in [("http://net-back", down(), true), ("http://net-refused", refused(), false)] {
            for _ in 0..DOWN_AFTER {
                if let Ok(admitted) = admit(url) {
                    admitted.failed(&why);
                }
            }
            network_back(url);
            assert_eq!(admit(url).is_ok(), open, "{url}");
        }
    }

    #[test]
    fn only_a_platforms_own_words_name_a_switched_off_deployment() {
        assert!(says_switched_off("You have exceeded the free plan limits, so your deployments have been disabled."));
        assert!(!says_switched_off("UPLOAD_BUDGET: This computer sent 2 GB today."));
        assert!(!says_switched_off("STORAGE_LIMIT_REACHED: Your storage is full."));
    }
}
