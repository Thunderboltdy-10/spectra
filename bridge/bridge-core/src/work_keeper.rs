//! Keeps works on the side their owner chose, with no page open: moves them
//! when the choice changes, brings home what was made online while this
//! computer was away, sends online what is in a shared place now, and backs up
//! what is kept here.
//!
//! A work is only let go of on one side once the other holds it, so this can
//! stop anywhere and be taken up again.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use anyhow::Context;
use base64::Engine as _;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use tokio::sync::watch;
use tokio::time::Instant;

use crate::rooms::{Rooms, StoredWorkAuthority};
use crate::server::ServerState;
use crate::sync::CloudRefused;
use crate::works::Projection;

/// What the cloud says about this account's works.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct WorksSignal {
    pub going: Option<MoveSignal>,
    /// The first work made online while a computer was away and waiting for one.
    pub awaiting: Option<String>,
    /// The newest work in a shared place that a computer still keeps: the
    /// others can only open it once it is online.
    pub shared: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MoveSignal {
    pub key: String,
    pub to_device: bool,
    pub store_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KeeperEvent {
    CameHere(usize),
    WentOnline(usize),
    BackedUp(i64),
    Trouble(String),
}

/// Looked at again this often while something waits; nothing is asked of the
/// cloud when nothing does.
const LOOK_EVERY: Duration = Duration::from_secs(60);
const LATER_FIRST: Duration = Duration::from_secs(60);
const LATER_MOST: Duration = Duration::from_secs(10 * 60);
/// A work this computer can't take in (too large for one call) is offered to it again this often.
const LEFT_AGAIN: Duration = Duration::from_secs(6 * 60 * 60);
const BACKUP_FIRST: Duration = Duration::from_secs(2 * 60);
const BACKUP_EVERY: Duration = Duration::from_secs(3 * 60 * 60);
const BACKUP_RETRY: Duration = Duration::from_secs(20 * 60);
/** A backup that keeps failing waits longer each time, so it never uploads again and again. */
const BACKUP_RETRY_MOST: Duration = Duration::from_secs(12 * 60 * 60);
/// Turning a document into words can take a while; a full backup is a large file.
const DOCUMENT_TIMEOUT: Duration = Duration::from_secs(90);
const FILE_TIMEOUT: Duration = Duration::from_secs(10 * 60);
const CALL_TIMEOUT: Duration = Duration::from_secs(20);
/// More than this doesn't fit through one call; an open Spectra moves it.
const MAX_STATE_BYTES: usize = 3 * 1024 * 1024;
const MOVE_DONE: &str = "move-done";
/// Sent online without hearing back, by work, with the change it was sent at.
const UNSURE: &str = "sent:";
const AWAITING_KEY: &str = "awaiting";
const SHARED_KEY: &str = "shared";

/// Runs until `stopped`. `paused` holds everything, as it holds folders.
pub async fn run(
    state: Arc<ServerState>,
    mut signal: watch::Receiver<WorksSignal>,
    paused: impl Fn() -> bool,
    stopped: impl Fn() -> bool,
    tell: impl Fn(KeeperEvent),
) {
    let mut backup_at = Instant::now() + BACKUP_FIRST;
    let mut backup_retry = BACKUP_RETRY;
    let mut later = LATER_FIRST;
    let mut again = Instant::now();
    let mut asked = WorksSignal::default();
    let held_up = Arc::new(Mutex::new(HeldUp::default()));
    loop {
        if stopped() {
            return;
        }
        let now = signal.borrow_and_update().clone();
        if now != asked {
            asked = now.clone();
            again = Instant::now();
            later = LATER_FIRST;
            *locked(&held_up) = HeldUp::default();
        }
        if !paused()
            && let Some(rooms) = state.work_rooms()
            && let Some(authority) = rooms.authority()
        {
            let keeper = Keeper { rooms, authority, held_up: held_up.clone() };
            // Only works open here hold the move up: that is seen from here, and the cloud isn't asked until one closes.
            let still_open = locked(&held_up).only_open(|id| keeper.rooms.is_open(id));
            if still_open {
                again = Instant::now() + LOOK_EVERY;
                later = LATER_FIRST;
            } else if Instant::now() >= again {
                match keeper.follow(&now, &signal, &tell).await {
                    Ok(Next::Settled) => again = Instant::now() + LOOK_EVERY,
                    Ok(Next::In(wait)) => again = Instant::now() + wait,
                    Ok(Next::Later) => {
                        again = Instant::now() + if locked(&held_up).only_open(|_| true) { LOOK_EVERY } else { later };
                        later = (later * 2).min(LATER_MOST);
                    }
                    Err(error) => {
                        trouble(&tell, &error);
                        again = Instant::now() + later;
                        later = (later * 2).min(LATER_MOST);
                    }
                }
            }
            if Instant::now() >= backup_at {
                backup_at = Instant::now()
                    + match keeper.back_up().await {
                        Ok(saved) => {
                            if let Some(works) = saved {
                                tell(KeeperEvent::BackedUp(works));
                            }
                            backup_retry = BACKUP_RETRY;
                            BACKUP_EVERY
                        }
                        Err(error) => {
                            trouble(&tell, &error);
                            let wait = backup_retry;
                            backup_retry = (backup_retry * 2).min(BACKUP_RETRY_MOST);
                            wait
                        }
                    };
            }
        }
        let until = again.max(Instant::now() + Duration::from_millis(250)).min(Instant::now() + LOOK_EVERY);
        tokio::select! {
            changed = signal.changed() => if changed.is_err() { return },
            _ = tokio::time::sleep_until(until) => {}
        }
    }
}

/// Being offline is ordinary and passes by itself.
fn trouble(tell: &impl Fn(KeeperEvent), error: &anyhow::Error) {
    let network = crate::cloud_gate::is_unavailable(error) || error.chain().any(|cause| cause.is::<reqwest::Error>());
    if !network {
        tell(KeeperEvent::Trouble(format!("{error:#}")));
    }
}

enum Next {
    /// Nothing is asked of this computer.
    Settled,
    In(Duration),
    /// Works someone is writing in are left alone for now.
    Later,
}

struct Keeper {
    rooms: Arc<Rooms>,
    authority: StoredWorkAuthority,
    held_up: Arc<Mutex<HeldUp>>,
}

/// What kept the last pass from finishing.
#[derive(Default)]
struct HeldUp {
    /// Works open on this computer.
    open: HashSet<String>,
    /// Something else as well, which only the cloud can tell has passed.
    otherwise: bool,
    /// Works that can't come here, each with when it is tried again.
    left: HashMap<String, Instant>,
}

impl HeldUp {
    fn only_open(&self, is_open: impl Fn(&str) -> bool) -> bool {
        !self.otherwise && !self.open.is_empty() && self.open.iter().all(|id| is_open(id))
    }
}

fn locked(held_up: &Mutex<HeldUp>) -> std::sync::MutexGuard<'_, HeldUp> {
    held_up.lock().unwrap_or_else(PoisonError::into_inner)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Begun { go: bool, #[serde(default)] wait_ms: f64 }

#[derive(Deserialize)]
struct Page { stop: bool, ids: Vec<String> }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Taken { result: String, #[serde(default)] head: String, #[serde(default)] state_base64: String, #[serde(default)] projection: String }

#[derive(Deserialize)]
struct Answer { result: String }

#[derive(Deserialize)]
struct HandOver { id: String, url: Option<String> }

/// Another computer's backup, newer than the last one taken in here.
#[derive(Deserialize)]
struct PeerBackup { url: Option<String>, at: f64 }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupPlan {
    due: bool,
    full: bool,
    hand_over_to: Vec<String>,
    hand_overs: Vec<HandOver>,
    /// Older servers send none.
    #[serde(default)]
    peers: Vec<PeerBackup>,
}

/// The newest of the account's other computers' backups already taken in.
const PEERS_SINCE: &str = "backup_peers_since";

#[derive(Debug, PartialEq, Eq)]
enum Went { Moved, Later, Stays, Left, Gone, Stop }

impl Went {
    fn of(result: &str) -> Self {
        match result {
            "moved" => Self::Moved,
            "later" => Self::Later,
            "stays" => Self::Stays,
            "left" => Self::Left,
            "gone" => Self::Gone,
            _ => Self::Stop,
        }
    }
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> anyhow::Result<T> + Send + 'static) -> anyhow::Result<T> {
    tokio::task::spawn_blocking(work).await.context("Saving stopped unexpectedly")?
}

impl Keeper {
    async fn call<T: DeserializeOwned>(&self, kind: &str, path: &str, mut args: Value, timeout: Duration) -> anyhow::Result<T> {
        args["credential"] = self.authority.credential.clone().into();
        crate::sync::cloud_request_within(&self.authority.deployment, kind, path, args, timeout).await
    }

    async fn follow(&self, now: &WorksSignal, signal: &watch::Receiver<WorksSignal>, tell: &impl Fn(KeeperEvent)) -> anyhow::Result<Next> {
        {
            let mut held_up = locked(&self.held_up);
            held_up.open.clear();
            held_up.otherwise = false;
        }
        let store_id = self.rooms.store().store_id()?;
        let mut next = Next::Settled;
        if let Some(going) = &now.going
            && (!going.to_device || going.store_id.as_ref().is_none_or(|id| *id == store_id))
            && self.rooms.store().note(MOVE_DONE)?.as_deref() != Some(going.key.as_str())
        {
            next = self.move_all(going, &store_id, signal, tell).await?;
        }
        if now.awaiting.is_some() {
            if self.bring_awaiting(&store_id, tell).await? {
                next = Next::Later;
            } else if matches!(next, Next::Settled) {
                // What waits is another computer's.
                next = Next::In(LATER_MOST);
            }
        }
        // Sent without hearing back, it isn't named any more once it arrived: this computer still lets go of it.
        if now.shared.is_some() || !self.rooms.store().notes(UNSURE)?.is_empty() {
            if self.send_shared(&store_id, tell).await? {
                next = Next::Later;
            } else if matches!(next, Next::Settled) {
                // What is left is another computer's, or too large for this.
                next = Next::In(LATER_MOST);
            }
        }
        Ok(next)
    }

    async fn move_all(&self, going: &MoveSignal, store_id: &str, signal: &watch::Receiver<WorksSignal>, tell: &impl Fn(KeeperEvent)) -> anyhow::Result<Next> {
        let args = json!({ "storeId": store_id, "key": going.key });
        let begun: Begun = self.call("mutation", "deviceMoves:begin", args.clone(), CALL_TIMEOUT).await?;
        if !begun.go {
            // Not yet, or no longer this computer's to do.
            return Ok(if begun.wait_ms > 0.0 { Next::In(Duration::from_millis(begun.wait_ms as u64 + 200)) } else { Next::In(LATER_MOST) });
        }
        let (mut moved, mut stayed, mut left, mut later) = (0usize, 0usize, 0usize, 0usize);
        let mut skip = HashSet::<String>::new();
        let mut unsure = if going.to_device { Vec::new() } else { self.rooms.store().notes(UNSURE)? };
        let mut pass = async || -> anyhow::Result<bool> {
            loop {
                let mut paging = args.clone();
                paging["skip"] = skip.iter().cloned().collect();
                let page: Page = self.call("query", "deviceMoves:page", paging, CALL_TIMEOUT).await?;
                if page.stop {
                    return Ok(false);
                }
                let listed: Vec<String> = page.ids.into_iter().filter(|id| !skip.contains(id)).collect();
                // Sent before without hearing back: no longer listed when it arrived.
                let arrived: Vec<String> = std::mem::take(&mut unsure).into_iter().map(|(id, _)| id).filter(|id| !listed.contains(id)).collect();
                if listed.is_empty() && arrived.is_empty() {
                    return Ok(true);
                }
                for id in arrived.into_iter().chain(listed) {
                    // Someone changed their mind.
                    if signal.borrow().going.as_ref().map(|now| &now.key) != Some(&going.key) {
                        return Ok(false);
                    }
                    let tried = if going.to_device {
                        self.take(&going.key, store_id, &id).await
                    } else {
                        self.bring_up(&going.key, store_id, &id).await
                    };
                    let went = match tried {
                        // One work Spectra can't handle doesn't hold up the rest.
                        Err(error) if error.downcast_ref::<CloudRefused>().is_some() => {
                            eprintln!("[works] moving {id}: {error:#}");
                            Went::Left
                        }
                        other => other?,
                    };
                    match went {
                        Went::Moved => moved += 1,
                        Went::Later => {
                            self.waits_for(&id);
                            later += 1;
                        }
                        Went::Stays => stayed += 1,
                        Went::Left => left += 1,
                        Went::Gone => {}
                        Went::Stop => return Ok(false),
                    }
                    skip.insert(id);
                }
            }
        };
        let passed = pass().await;
        if moved > 0 {
            tell(if going.to_device { KeeperEvent::CameHere(moved) } else { KeeperEvent::WentOnline(moved) });
        }
        if !passed? {
            return Ok(Next::Settled);
        }
        let mut ending = args;
        ending["stayed"] = stayed.into();
        ending["left"] = left.into();
        ending["later"] = later.into();
        self.call::<Value>("mutation", "deviceMoves:finish", ending, CALL_TIMEOUT).await?;
        if later > 0 {
            return Ok(Next::Later);
        }
        self.rooms.store().set_note(MOVE_DONE, &going.key)?;
        Ok(Next::Settled)
    }

    /// Why this work is left for later, for `HeldUp`.
    fn waits_for(&self, id: &str) {
        let mut held_up = locked(&self.held_up);
        if self.rooms.is_open(id) {
            held_up.open.insert(id.to_owned());
        } else {
            held_up.otherwise = true;
        }
    }

    /// Brings one work here, and only then has the cloud let go of it.
    async fn take(&self, key: &str, store_id: &str, id: &str) -> anyhow::Result<Went> {
        if self.rooms.is_open(id) {
            return Ok(Went::Later);
        }
        let held = self.rooms.store().rev_of(id)?;
        let args = json!({ "storeId": store_id, "key": key, "artifactId": id });
        let taken: Taken = self.call("action", "deviceMoveContent:take", args.clone(), DOCUMENT_TIMEOUT).await?;
        if taken.result != "ok" {
            return Ok(Went::of(&taken.result));
        }
        let projection: Projection = serde_json::from_str(&taken.projection).context("reading the work to take in")?;
        let state = base64::engine::general_purpose::STANDARD.decode(&taken.state_base64)?;
        let (rooms, work) = (self.rooms.clone(), id.to_string());
        if !blocking(move || rooms.take_in(&work, &projection, &state, held)).await? {
            return Ok(Went::Later);
        }
        let mut settling = args;
        settling["head"] = taken.head.into();
        // Failing here leaves both copies; the next pass starts from what the cloud says then.
        let answer: Answer = self.call("mutation", "deviceMoves:took", settling, CALL_TIMEOUT).await?;
        let went = Went::of(&answer.result);
        if went != Went::Moved
            && let Some(rev) = self.rooms.store().rev_of(id)?
        {
            let (rooms, work) = (self.rooms.clone(), id.to_string());
            blocking(move || rooms.finish_leaving(&work, rev)).await?;
        }
        Ok(went)
    }

    /// Sends one work online, and lets go of it here once it has arrived.
    async fn bring_up(&self, key: &str, store_id: &str, id: &str) -> anyhow::Result<Went> {
        let rooms = self.rooms.clone();
        let work = id.to_string();
        let Some(leaving) = blocking(move || rooms.begin_leaving(&work)).await? else {
            if self.rooms.is_open(id) {
                return Ok(Went::Later);
            }
            // Listed for this computer and not on it.
            self.rooms.store().clear_note(&format!("{UNSURE}{id}"))?;
            return Ok(Went::Gone);
        };
        if leaving.state.len() > MAX_STATE_BYTES {
            return Ok(Went::Left);
        }
        let schema = self.rooms.store().work(id)?.and_then(|work| work["schemaVersion"].as_i64()).unwrap_or(1);
        let note = format!("{UNSURE}{id}");
        // Sent earlier and changed here since: what is online isn't this, so this stays.
        let sent_at = self.rooms.store().note(&note)?.and_then(|rev| rev.parse::<i64>().ok());
        self.rooms.store().set_note(&note, &sent_at.unwrap_or(leaving.rev).to_string())?;
        let answer: Answer = self
            .call(
                "action",
                "deviceMoveContent:bringUp",
                json!({
                    "storeId": store_id,
                    "key": key,
                    "artifactId": id,
                    "schemaVersion": schema,
                    "stateBase64": base64::engine::general_purpose::STANDARD.encode(&leaving.state),
                }),
                DOCUMENT_TIMEOUT,
            )
            .await?;
        self.rooms.store().clear_note(&note)?;
        let went = Went::of(&answer.result);
        if went == Went::Moved {
            let (rooms, work, rev) = (self.rooms.clone(), id.to_string(), sent_at.unwrap_or(leaving.rev));
            blocking(move || rooms.finish_leaving(&work, rev)).await?;
        }
        drop(leaving);
        Ok(went)
    }

    /// Works made online while this computer was away. Says whether any still waits.
    async fn bring_awaiting(&self, store_id: &str, tell: &impl Fn(KeeperEvent)) -> anyhow::Result<bool> {
        let ids: Vec<String> = self.call("query", "deviceMoves:awaitingHere", json!({ "storeId": store_id }), CALL_TIMEOUT).await?;
        let (mut moved, mut waiting) = (0, false);
        for id in ids {
            if locked(&self.held_up).left.get(&id).is_some_and(|until| *until > Instant::now()) {
                continue;
            }
            let went = match self.take(AWAITING_KEY, store_id, &id).await {
                // One work Spectra can't handle doesn't hold up the rest.
                Err(error) if error.downcast_ref::<CloudRefused>().is_some() => {
                    eprintln!("[works] bringing {id} here: {error:#}");
                    Went::Left
                }
                other => other?,
            };
            match went {
                Went::Moved => moved += 1,
                Went::Later => {
                    self.waits_for(&id);
                    waiting = true;
                }
                // An open Spectra brings the ones too large for this.
                Went::Left => {
                    locked(&self.held_up).left.insert(id, Instant::now() + LEFT_AGAIN);
                }
                Went::Stays | Went::Gone => {
                    self.call::<Value>("mutation", "deviceMoves:stopAwaiting", json!({ "artifactId": id }), CALL_TIMEOUT).await?;
                }
                Went::Stop => break,
            }
        }
        if moved > 0 {
            tell(KeeperEvent::CameHere(moved));
        }
        Ok(waiting)
    }

    /// Works in a shared place that are kept here: online, so the others can
    /// open them. Says whether any still waits, being open or not written yet.
    async fn send_shared(&self, store_id: &str, tell: &impl Fn(KeeperEvent)) -> anyhow::Result<bool> {
        let (mut moved, mut waiting) = (0, false);
        let mut looked = HashSet::<String>::new();
        let mut unsure: Vec<String> = self.rooms.store().notes(UNSURE)?.into_iter().map(|(id, _)| id).collect();
        // Whatever stops it, what went is told and the rest is asked for again.
        let mut pass = async || -> anyhow::Result<()> {
            loop {
                let skip: Vec<String> = looked.iter().cloned().collect();
                let ids: Vec<String> = self.call("query", "deviceMoves:sharedHere", json!({ "storeId": store_id, "skip": skip }), CALL_TIMEOUT).await?;
                let mut ids: Vec<String> = ids.into_iter().filter(|id| !looked.contains(id)).collect();
                for id in std::mem::take(&mut unsure) {
                    if !ids.contains(&id) {
                        ids.push(id);
                    }
                }
                if ids.is_empty() {
                    return Ok(());
                }
                for id in ids {
                    looked.insert(id.clone());
                    if locked(&self.held_up).left.get(&id).is_some_and(|until| *until > Instant::now()) {
                        continue;
                    }
                    let went = match self.bring_up(SHARED_KEY, store_id, &id).await {
                        // One work Spectra can't handle doesn't hold up the rest.
                        Err(error) if error.downcast_ref::<CloudRefused>().is_some() => {
                            eprintln!("[works] sending {id} online for the others: {error:#}");
                            Went::Left
                        }
                        other => other?,
                    };
                    match went {
                        Went::Moved => moved += 1,
                        Went::Later => {
                            self.waits_for(&id);
                            waiting = true;
                        }
                        // An open Spectra sends the ones too large for this.
                        Went::Left => {
                            locked(&self.held_up).left.insert(id, Instant::now() + LEFT_AGAIN);
                        }
                        Went::Stays | Went::Gone => {
                            let stopped: bool = self.call("mutation", "deviceMoves:stopShared", json!({ "artifactId": id }), CALL_TIMEOUT).await?;
                            if !stopped {
                                self.waits_for(&id);
                                waiting = true;
                            }
                        }
                        Went::Stop => return Ok(()),
                    }
                }
            }
        };
        let passed = pass().await;
        if moved > 0 {
            tell(KeeperEvent::WentOnline(moved));
        }
        passed.map(|()| waiting)
    }

    /// Merges what other computers left for this one, then makes a backup when
    /// one is due. Says how many works it held.
    async fn back_up(&self) -> anyhow::Result<Option<i64>> {
        let rooms = self.rooms.clone();
        let (store_id, works, mut changed, merged, peers_since) = blocking(move || {
            let store = rooms.store();
            let summary = store.summary()?;
            let since = store.note(PEERS_SINCE)?.and_then(|value| value.parse::<f64>().ok()).unwrap_or(0.0);
            Ok((store.store_id()?, summary["works"].as_i64().unwrap_or(0), store.changed_ids()?, store.hand_overs_merged()?, since))
        })
        .await?;
        if works == 0 {
            return Ok(None);
        }
        let asking = json!({
            "storeId": store_id,
            "changed": changed.iter().take(200).collect::<Vec<_>>(),
            "peersSince": peers_since,
        });
        let plan: BackupPlan = self.call("query", "deviceMoves:backupPlan", asking, CALL_TIMEOUT).await?;
        // One that can't be merged doesn't keep this computer's own works from
        // being backed up; it is tried again, less and less often.
        let mut not_merged = None;
        for hand_over in plan.hand_overs {
            if let Some(url) = hand_over.url.filter(|_| !merged.contains(&hand_over.id))
                && let Err(error) = self.merge_hand_over(&hand_over.id, &url).await
            {
                not_merged = Some(error);
            }
        }
        // What the other computers backed up reaches the works this one holds
        // too, once each: nothing new is copied here, only what both keep meets.
        let mut took_in = false;
        for peer in plan.peers {
            if let Some(url) = peer.url.as_deref() {
                match self.merge_backup(url, None).await {
                    Ok(()) => took_in = true,
                    // One that can't be read is passed over, never fetched again and again.
                    Err(error) => eprintln!("[backup] another computer's backup was passed over: {error:#}"),
                }
            }
            let rooms = self.rooms.clone();
            let at = peer.at;
            blocking(move || rooms.store().set_note(PEERS_SINCE, &format!("{at}"))).await?;
        }
        if took_in {
            let rooms = self.rooms.clone();
            changed = blocking(move || rooms.store().changed_ids()).await?;
        }
        if !plan.due || (!plan.full && changed.is_empty()) {
            return not_merged.map_or(Ok(None), Err);
        }
        let rooms = self.rooms.clone();
        let full = plan.full;
        let (bundle, held, snapshot) = blocking(move || rooms.store().backup_bundle(full)).await?;
        let bytes = bundle.len();
        let url = self.backup_upload_address().await?;
        let answer: Value = crate::sync::cloud_client()?
            .post(url)
            .header("content-type", "application/octet-stream")
            .timeout(FILE_TIMEOUT)
            .body(bundle)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        let mut recording = json!({
            "storeId": store_id,
            "bytes": bytes,
            "works": held,
            "full": full,
            "handOverTo": plan.hand_over_to,
        });
        crate::sync::StoredUpload::from_answer(&answer)?.put_into(&mut recording);
        #[derive(Deserialize)]
        struct Recorded { at: f64 }
        let recorded: Recorded = self.call("mutation", "deviceMoves:recordBackup", recording, CALL_TIMEOUT).await?;
        let rooms = self.rooms.clone();
        blocking(move || rooms.store().mark_backed_up(recorded.at as i64, Some(snapshot))).await?;
        not_merged.map_or(Ok(Some(held)), Err)
    }

    /// Where this backup goes: the blob Worker (R2) when Spectra offers it to
    /// a computer that says it reads receipts (`blobs`), Convex storage from a
    /// Spectra that predates that, which refuses the field.
    async fn backup_upload_address(&self) -> anyhow::Result<String> {
        match self.call("mutation", "deviceMoves:backupUpload", json!({ "blobs": true }), CALL_TIMEOUT).await {
            Err(error) if crate::sync::refuses_field(&error) => {
                self.call("mutation", "deviceMoves:backupUpload", json!({}), CALL_TIMEOUT).await
            }
            other => other,
        }
    }

    async fn merge_hand_over(&self, id: &str, url: &str) -> anyhow::Result<()> {
        self.merge_backup(url, Some(id)).await
    }

    /// Takes a backup into the works this computer already holds.
    async fn merge_backup(&self, url: &str, hand_over: Option<&str>) -> anyhow::Result<()> {
        let bytes = crate::sync::cloud_client()?.get(url).timeout(FILE_TIMEOUT).send().await?.error_for_status()?.bytes().await?;
        let mut params = json!({ "bundleBase64": base64::engine::general_purpose::STANDARD.encode(&bytes), "onlyHeld": true });
        if let Some(id) = hand_over {
            params["handOverId"] = json!(id);
        }
        let request = json!({ "id": 1, "method": "restore", "params": params });
        let reply: Value = serde_json::from_str(&crate::rooms::answer_store_request(self.rooms.clone(), request.to_string()).await)?;
        if let Some(error) = reply["error"].as_str() {
            anyhow::bail!("{error}");
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;
    use yrs::updates::decoder::Decode;
    use yrs::{Doc, GetString, ReadTxn, StateVector, Text, Transact};

    type Asked = Arc<Mutex<Vec<(String, Value)>>>;

    fn words(text: &str) -> Vec<u8> {
        let doc = Doc::new();
        let root = doc.get_or_insert_text("text");
        root.insert(&mut doc.transact_mut(), 0, text);
        doc.transact().encode_state_as_update_v1(&StateVector::default())
    }

    fn text(store: &crate::works::WorkStore, id: &str) -> String {
        let doc = Doc::new();
        let root = doc.get_or_insert_text("text");
        let state = store.readable_state(id).unwrap().0;
        doc.transact_mut().apply_update(yrs::Update::decode_v1(&state).unwrap()).unwrap();
        root.get_string(&doc.transact())
    }

    fn work(title: &str) -> Projection {
        serde_json::from_value(json!({ "title": title, "blueprintKey": "document", "schemaVersion": 4, "content": { "blocks": [] } })).unwrap()
    }

    /// A cloud that answers each function with what `answer` says.
    async fn cloud(answer: impl Fn(&str, &Value) -> Value + Clone + Send + Sync + 'static) -> (String, Asked) {
        let asked: Asked = Arc::default();
        let heard = asked.clone();
        let router = axum::Router::new().fallback(move |axum::Json(request): axum::Json<Value>| {
            let (answer, heard) = (answer.clone(), heard.clone());
            async move {
                let path = request["path"].as_str().unwrap().to_string();
                assert_eq!(request["args"]["credential"], "fixture-only");
                heard.lock().unwrap().push((path.clone(), request["args"].clone()));
                if path == "bridgeSync:ownedStoredWorks" {
                    return axum::Json(json!({ "status": "success", "value": { "accountId": "a", "artifactIds": [] } }));
                }
                let value = answer(&path, &request["args"]);
                axum::Json(match value["refuse"].as_str() {
                    Some(message) => json!({ "status": "error", "errorMessage": message }),
                    None => json!({ "status": "success", "value": value }),
                })
            }
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        (endpoint, asked)
    }

    async fn keeper(endpoint: &str, folder: &std::path::Path) -> Keeper {
        let path = folder.join("works.db");
        let rooms = Rooms::for_account(path.clone(), path, endpoint.into(), "fixture-only".into(), "a".into()).await.unwrap();
        let authority = rooms.authority().unwrap();
        Keeper { rooms, authority, held_up: Arc::default() }
    }

    fn going(to_device: bool) -> (WorksSignal, watch::Sender<WorksSignal>, watch::Receiver<WorksSignal>) {
        let now = WorksSignal { going: Some(MoveSignal { key: "m:1".into(), to_device, store_id: None }), awaiting: None, shared: None };
        let (sender, receiver) = watch::channel(now.clone());
        (now, sender, receiver)
    }

    fn calls(asked: &Asked, path: &str) -> Vec<Value> {
        asked.lock().unwrap().iter().filter(|(called, _)| called == path).map(|(_, args)| args.clone()).collect()
    }

    fn listed(ids: &[&str], args: &Value) -> Value {
        let skip: Vec<String> = serde_json::from_value(args["skip"].clone()).unwrap();
        let ids: Vec<_> = ids.iter().filter(|id| !skip.contains(&id.to_string())).collect();
        json!({ "stop": false, "ids": ids })
    }

    #[tokio::test]
    async fn works_come_here_and_those_that_cannot_are_counted() {
        let state = base64::engine::general_purpose::STANDARD.encode(words("hello"));
        let (endpoint, asked) = cloud(move |path, args| {
            let id = args["artifactId"].as_str().unwrap_or_default();
            match path {
                "deviceMoves:begin" => json!({ "go": true, "waitMs": 0, "total": 5 }),
                "deviceMoves:page" => listed(&["w1", "shared", "busy", "broken", "raced"], args),
                "deviceMoveContent:take" => match id {
                    "shared" => json!({ "result": "stays" }),
                    "busy" => json!({ "result": "later" }),
                    "broken" => json!({ "refuse": "Server Error" }),
                    _ => json!({ "result": "ok", "head": "h", "stateBase64": state, "projection": serde_json::to_string(&work(id)).unwrap() }),
                },
                // Edited online between being read and being settled.
                "deviceMoves:took" => json!({ "result": if id == "raced" { "later" } else { "moved" } }),
                "deviceMoves:finish" => json!(true),
                other => panic!("{other}"),
            }
        })
        .await;
        let folder = tempfile::tempdir().unwrap();
        let keeper = keeper(&endpoint, folder.path()).await;
        // Left here by an earlier move: replaced, never merged into its words twice over.
        keeper.rooms.store().import("w1", &work("Old"), &words("hello")).unwrap();
        let (now, _sender, receiver) = going(true);
        let told = Mutex::new(Vec::new());
        let next = keeper.follow(&now, &receiver, &|event| told.lock().unwrap().push(event)).await.unwrap();
        assert!(matches!(next, Next::Later));
        assert_eq!(*told.lock().unwrap(), vec![KeeperEvent::CameHere(1)]);
        assert!(!locked(&keeper.held_up).only_open(|_| true), "the cloud knows when these are ready, not this computer");
        let finish = calls(&asked, "deviceMoves:finish").remove(0);
        assert_eq!((finish["stayed"].as_i64(), finish["left"].as_i64(), finish["later"].as_i64()), (Some(1), Some(1), Some(2)));
        assert_eq!(calls(&asked, "deviceMoves:took")[0]["head"], "h");
        let store = keeper.rooms.store();
        assert_eq!(text(store, "w1"), "hello");
        assert!(store.rev_of("raced").unwrap().is_none(), "a copy the cloud did not let go of is not kept");
        assert!(store.note(MOVE_DONE).unwrap().is_none(), "works left for later keep the move open");
    }

    #[tokio::test]
    async fn works_go_online_once_and_are_only_then_let_go_of() {
        let (endpoint, asked) = cloud(|path, args| match path {
            "deviceMoves:begin" => json!({ "go": true, "waitMs": 0, "total": 2 }),
            "deviceMoves:page" => listed(&["up", "refused"], args),
            "deviceMoveContent:bringUp" => json!({ "result": if args["artifactId"] == "refused" { "left" } else { "moved" } }),
            "deviceMoves:finish" => json!(true),
            other => panic!("{other}"),
        })
        .await;
        let folder = tempfile::tempdir().unwrap();
        let keeper = keeper(&endpoint, folder.path()).await;
        for id in ["up", "refused", "unheard", "unheard-changed"] {
            keeper.rooms.store().import(id, &work(id), &words(id)).unwrap();
        }
        // Sent before without hearing back; one of them was changed here since.
        for id in ["unheard", "unheard-changed"] {
            let rev = keeper.rooms.store().rev_of(id).unwrap().unwrap();
            keeper.rooms.store().set_note(&format!("{UNSURE}{id}"), &rev.to_string()).unwrap();
        }
        keeper.rooms.store().append_update("unheard-changed", &words("more")).unwrap();
        let (now, _sender, receiver) = going(false);
        assert!(matches!(keeper.follow(&now, &receiver, &|_| ()).await.unwrap(), Next::Settled));
        let store = keeper.rooms.store();
        assert!(store.rev_of("up").unwrap().is_none());
        assert!(store.rev_of("unheard").unwrap().is_none());
        assert!(store.rev_of("refused").unwrap().is_some(), "kept where the cloud has no copy");
        assert!(store.rev_of("unheard-changed").unwrap().is_some(), "an edit that was not sent is never thrown away");
        assert!(store.notes(UNSURE).unwrap().is_empty());
        assert_eq!(store.note(MOVE_DONE).unwrap().as_deref(), Some("m:1"));
        // Done once: the same move asks nothing more.
        let before = asked.lock().unwrap().len();
        keeper.follow(&now, &receiver, &|_| ()).await.unwrap();
        assert_eq!(asked.lock().unwrap().len(), before);
    }

    #[tokio::test]
    async fn a_wait_is_kept_and_another_computers_move_is_left_to_it() {
        let (endpoint, asked) = cloud(|path, _| match path {
            "deviceMoves:begin" => json!({ "go": false, "waitMs": 9000, "total": 0 }),
            other => panic!("{other}"),
        })
        .await;
        let folder = tempfile::tempdir().unwrap();
        let keeper = keeper(&endpoint, folder.path()).await;
        let (now, _sender, receiver) = going(false);
        let Next::In(wait) = keeper.follow(&now, &receiver, &|_| ()).await.unwrap() else { panic!() };
        assert!(wait >= Duration::from_secs(9));
        let going = MoveSignal { key: "m:2".into(), to_device: true, store_id: Some("other".into()) };
        let elsewhere = WorksSignal { going: Some(going), awaiting: None, shared: None };
        assert!(matches!(keeper.follow(&elsewhere, &receiver, &|_| ()).await.unwrap(), Next::Settled));
        assert_eq!(calls(&asked, "deviceMoves:begin").len(), 1);
    }

    /// Works in a shared place, with what the cloud answers for each.
    #[tokio::test]
    async fn what_is_in_a_shared_place_goes_online_and_what_cannot_waits() {
        let (endpoint, asked) = cloud(|path, args| match path {
            "deviceMoves:sharedHere" => listed(&["fine", "private", "broken", "unwritten"], args)["ids"].clone(),
            "deviceMoveContent:bringUp" => {
                assert_eq!(args["key"], "shared");
                match args["artifactId"].as_str().unwrap() {
                    "private" => json!({ "result": "stays" }),
                    "broken" => json!({ "refuse": "Server Error" }),
                    _ => json!({ "result": "moved" }),
                }
            }
            "deviceMoves:stopShared" => json!(args["artifactId"] != "unwritten"),
            other => panic!("{other}"),
        })
        .await;
        let folder = tempfile::tempdir().unwrap();
        let keeper = keeper(&endpoint, folder.path()).await;
        for id in ["fine", "private", "broken"] {
            keeper.rooms.store().import(id, &work(id), &words(id)).unwrap();
        }
        let now = WorksSignal { going: None, awaiting: None, shared: Some("newest".into()) };
        let (_sender, receiver) = watch::channel(now.clone());
        let told = Mutex::new(Vec::new());
        let next = keeper.follow(&now, &receiver, &|event| told.lock().unwrap().push(event)).await.unwrap();
        assert!(matches!(next, Next::Later), "the first words of one are still on their way");
        assert_eq!(*told.lock().unwrap(), vec![KeeperEvent::WentOnline(1)]);
        let here = |id: &str| keeper.rooms.store().rev_of(id).unwrap().is_some();
        assert!(!here("fine") && here("private") && here("broken"));
        let stopped: Vec<_> = calls(&asked, "deviceMoves:stopShared").iter().map(|args| args["artifactId"].as_str().unwrap().to_owned()).collect();
        assert!(stopped.contains(&"private".to_owned()) && !stopped.contains(&"broken".to_owned()));
        // The one Spectra refused isn't sent again straight away.
        keeper.follow(&now, &receiver, &|_| ()).await.unwrap();
        let sent = calls(&asked, "deviceMoveContent:bringUp").iter().filter(|args| args["artifactId"] == "broken").count();
        assert_eq!(sent, 1);
    }

    #[tokio::test]
    async fn one_that_arrived_without_an_answer_is_let_go_of_here() {
        let (endpoint, _asked) = cloud(|path, _| match path {
            // Online already, so it is named no more.
            "deviceMoves:sharedHere" => json!([]),
            "deviceMoveContent:bringUp" => json!({ "result": "moved" }),
            other => panic!("{other}"),
        })
        .await;
        let folder = tempfile::tempdir().unwrap();
        let keeper = keeper(&endpoint, folder.path()).await;
        keeper.rooms.store().import("sent", &work("Sent"), &words("hello")).unwrap();
        let rev = keeper.rooms.store().rev_of("sent").unwrap().unwrap();
        keeper.rooms.store().set_note(&format!("{UNSURE}sent"), &rev.to_string()).unwrap();
        let now = WorksSignal::default();
        let (_sender, receiver) = watch::channel(now.clone());
        keeper.follow(&now, &receiver, &|_| ()).await.unwrap();
        assert!(keeper.rooms.store().rev_of("sent").unwrap().is_none());
        assert!(keeper.rooms.store().notes(UNSURE).unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_work_that_cannot_come_here_holds_up_nothing_and_is_not_fetched_again_and_again() {
        let state = base64::engine::general_purpose::STANDARD.encode(words("hello"));
        let (endpoint, asked) = cloud(move |path, args| match path {
            "deviceMoves:awaitingHere" => json!(["broken", "large", "fine"]),
            "deviceMoveContent:take" => match args["artifactId"].as_str().unwrap() {
                "broken" => json!({ "refuse": "Server Error" }),
                "large" => json!({ "result": "left" }),
                id => json!({ "result": "ok", "head": "h", "stateBase64": state, "projection": serde_json::to_string(&work(id)).unwrap() }),
            },
            "deviceMoves:took" => json!({ "result": "moved" }),
            other => panic!("{other}"),
        })
        .await;
        let folder = tempfile::tempdir().unwrap();
        let keeper = keeper(&endpoint, folder.path()).await;
        let now = WorksSignal { going: None, awaiting: Some("broken".into()), shared: None };
        let (_sender, receiver) = watch::channel(now.clone());
        for _ in 0..3 {
            assert!(matches!(keeper.follow(&now, &receiver, &|_| ()).await.unwrap(), Next::In(LATER_MOST)));
        }
        assert_eq!(text(keeper.rooms.store(), "fine"), "hello", "the ones after it still come");
        let takes = |id: &str| calls(&asked, "deviceMoveContent:take").iter().filter(|args| args["artifactId"] == id).count();
        assert_eq!((takes("broken"), takes("large")), (1, 1));
    }

    #[test]
    fn a_move_held_up_only_by_open_works_waits_for_them_without_asking() {
        let mut held_up = HeldUp::default();
        assert!(!held_up.only_open(|_| true));
        held_up.open.insert("essay".into());
        assert!(held_up.only_open(|id| id == "essay"));
        assert!(!held_up.only_open(|_| false), "closed: the move goes on");
        held_up.otherwise = true;
        assert!(!held_up.only_open(|_| true));
    }

    #[tokio::test]
    async fn a_change_of_mind_stops_the_rest() {
        let (endpoint, asked) = cloud(|path, args| match path {
            "deviceMoves:begin" => json!({ "go": true, "waitMs": 0, "total": 2 }),
            "deviceMoves:page" => listed(&["one", "two"], args),
            other => panic!("{other}"),
        })
        .await;
        let folder = tempfile::tempdir().unwrap();
        let keeper = keeper(&endpoint, folder.path()).await;
        let (now, sender, receiver) = going(true);
        sender.send_replace(WorksSignal::default());
        assert!(matches!(keeper.follow(&now, &receiver, &|_| ()).await.unwrap(), Next::Settled));
        assert!(calls(&asked, "deviceMoveContent:take").is_empty());
        assert!(calls(&asked, "deviceMoves:finish").is_empty());
    }

    #[tokio::test]
    async fn other_computers_backups_are_followed_once_and_never_fetched_again() {
        let (endpoint, asked) = cloud(move |path, args| match path {
            "deviceMoves:backupPlan" => {
                let since = args["peersSince"].as_f64().unwrap_or(-1.0);
                // A backup that can't be fetched, then nothing newer.
                let peers = if since < 5.0 { json!([{ "url": "http://127.0.0.1:9/gone", "at": 5.0 }]) } else { json!([]) };
                json!({ "due": false, "full": false, "handOverTo": [], "handOvers": [], "peers": peers })
            }
            other => panic!("{other}"),
        })
        .await;
        let folder = tempfile::tempdir().unwrap();
        let keeper = keeper(&endpoint, folder.path()).await;
        keeper.rooms.store().import("w1", &work("One"), &words("one")).unwrap();
        assert_eq!(keeper.back_up().await.unwrap(), None);
        assert_eq!(keeper.back_up().await.unwrap(), None);
        let plans = calls(&asked, "deviceMoves:backupPlan");
        assert_eq!(plans[0]["peersSince"], json!(0.0));
        assert_eq!(plans[1]["peersSince"], json!(5.0), "the one passed over is not asked for again");
    }

    #[tokio::test]
    async fn backups_are_made_only_when_due_and_count_only_what_they_held() {
        let upload = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let given = format!("http://{}/up", upload.local_addr().unwrap());
        let taking = axum::Router::new().fallback(|| async { axum::Json(json!({ "storageId": "kept" })) });
        tokio::spawn(async move { axum::serve(upload, taking).await.unwrap() });
        let due = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let asked_due = due.clone();
        let (endpoint, asked) = cloud(move |path, _| match path {
            "deviceMoves:backupPlan" => json!({
                "due": asked_due.load(std::sync::atomic::Ordering::SeqCst), "full": false, "handOverTo": ["store-B"], "handOvers": [],
            }),
            "deviceMoves:backupUpload" => json!(given),
            "deviceMoves:recordBackup" => json!({ "at": 1_764_000_000_000.0_f64 }),
            other => panic!("{other}"),
        })
        .await;
        let folder = tempfile::tempdir().unwrap();
        let keeper = keeper(&endpoint, folder.path()).await;
        assert_eq!(keeper.back_up().await.unwrap(), None);
        assert!(calls(&asked, "deviceMoves:backupPlan").is_empty(), "nothing is asked for an empty computer");
        keeper.rooms.store().import("w1", &work("One"), &words("one")).unwrap();
        assert_eq!(keeper.back_up().await.unwrap(), None);
        due.store(true, std::sync::atomic::Ordering::SeqCst);
        assert_eq!(keeper.back_up().await.unwrap(), Some(1));
        let recorded = calls(&asked, "deviceMoves:recordBackup").remove(0);
        assert_eq!(recorded["works"], 1);
        assert_eq!(recorded["storageId"], "kept");
        assert!(recorded.get("receipt").is_none());
        assert_eq!(calls(&asked, "deviceMoves:backupUpload")[0]["blobs"], true, "it says it reads receipts");
        assert_eq!(recorded["handOverTo"], json!(["store-B"]));
        assert_eq!(calls(&asked, "deviceMoves:backupPlan").pop().unwrap()["changed"], json!(["w1"]));
        assert!(keeper.rooms.store().changed_ids().unwrap().is_empty());
        // Nothing changed since: no second copy of the same.
        assert_eq!(keeper.back_up().await.unwrap(), None);
    }

    /// One backup against a cloud whose `backupUpload` answers `offer` and
    /// whose upload address answers `stored`; returns what was asked.
    async fn one_backup(offer: impl Fn(&Value) -> Value + Clone + Send + Sync + 'static, stored: Value) -> Asked {
        let upload = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let given = format!("http://{}/up", upload.local_addr().unwrap());
        let taking = axum::Router::new().fallback(move || {
            let stored = stored.clone();
            async move { axum::Json(stored) }
        });
        tokio::spawn(async move { axum::serve(upload, taking).await.unwrap() });
        let (endpoint, asked) = cloud(move |path, args| match path {
            "deviceMoves:backupPlan" => json!({ "due": true, "full": true, "handOverTo": [], "handOvers": [] }),
            "deviceMoves:backupUpload" => match offer(args) {
                Value::Null => json!(given),
                refusal => refusal,
            },
            "deviceMoves:recordBackup" => json!({ "at": 1.0 }),
            other => panic!("{other}"),
        })
        .await;
        let folder = tempfile::tempdir().unwrap();
        let keeper = keeper(&endpoint, folder.path()).await;
        keeper.rooms.store().import("w1", &work("One"), &words("one")).unwrap();
        assert_eq!(keeper.back_up().await.unwrap(), Some(1));
        asked
    }

    #[tokio::test]
    async fn a_backup_to_the_blob_store_is_recorded_by_its_receipt() {
        let asked = one_backup(|_| Value::Null, json!({ "receipt": "signed", "bytes": 10, "sha256": "x" })).await;
        let recorded = calls(&asked, "deviceMoves:recordBackup").remove(0);
        assert_eq!(recorded["receipt"], "signed");
        assert!(recorded.get("storageId").is_none());
    }

    #[tokio::test]
    async fn a_spectra_that_predates_the_blob_store_still_gets_its_backup() {
        let asked = one_backup(
            |args| match args.get("blobs") {
                Some(_) => json!({ "refuse": "ArgumentValidationError: Object contains extra field `blobs` that is not in the validator." }),
                None => Value::Null,
            },
            json!({ "storageId": "kept" }),
        )
        .await;
        let offers = calls(&asked, "deviceMoves:backupUpload");
        assert_eq!(offers.len(), 2);
        assert!(offers[1].get("blobs").is_none(), "asked again the old way");
        assert_eq!(calls(&asked, "deviceMoves:recordBackup").remove(0)["storageId"], "kept");
    }

    #[tokio::test]
    async fn a_backup_refused_for_another_reason_is_not_asked_again_the_old_way() {
        let (endpoint, asked) = cloud(|path, _| match path {
            "deviceMoves:backupPlan" => json!({ "due": true, "full": true, "handOverTo": [], "handOvers": [] }),
            "deviceMoves:backupUpload" => json!({ "refuse": "Server Error" }),
            other => panic!("{other}"),
        })
        .await;
        let folder = tempfile::tempdir().unwrap();
        let keeper = keeper(&endpoint, folder.path()).await;
        keeper.rooms.store().import("w1", &work("One"), &words("one")).unwrap();
        assert!(keeper.back_up().await.is_err());
        assert_eq!(calls(&asked, "deviceMoves:backupUpload").len(), 1);
    }

    #[tokio::test]
    async fn a_work_on_its_way_online_is_not_opened_until_it_stays() {
        let (endpoint, _) = cloud(|path, _| panic!("{path}")).await;
        let folder = tempfile::tempdir().unwrap();
        let keeper = keeper(&endpoint, folder.path()).await;
        keeper.rooms.store().import("w1", &work("One"), &words("one")).unwrap();
        let leaving = keeper.rooms.begin_leaving("w1").unwrap().unwrap();
        let rev = leaving.rev;
        assert!(keeper.rooms.finish_leaving("w1", rev).unwrap());
        drop(leaving);
        assert!(keeper.rooms.begin_leaving("w1").unwrap().is_none());
        assert!(keeper.rooms.store().rev_of("w1").unwrap().is_none());
    }
}
