//! OneNote in Spectra for desktop: notebooks as mounts, page families as
//! resources, change sets as writes.
//!
//! * A notebook the person picks becomes a grant kept in the journal. Its
//!   OneNote id and path stay on this computer; Spectra knows the grant id,
//!   the notebook's name and a root key (a hash of its path).
//! * The worker looks at OneNote's hierarchy every few seconds while OneNote
//!   is open, never starts it to look, and backs off to ten times as long as
//!   its last pass took. Pages stay on this computer: a family is listed by
//!   name, and exported only when someone opened it in Spectra, or it changes
//!   while they have it open.
//! * Writes are change sets (`bridge-core/src/onenote/provider.rs`): checked
//!   against their base, applied step by step with every step journaled, read
//!   back and handed to Spectra with the acknowledgement.
//! * Every OneNote call goes through one lock, so a write never interleaves
//!   with an export. Something a person is waiting for (a write, a rename, a
//!   page they opened) goes first: the background pass stops exporting as
//!   soon as one is queued and finishes its round later.
//! * What was last exported survives a restart, so the first pass after one
//!   does not read every page again.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use spectra_bridge_core::journal::Journal;
use spectra_bridge_core::onenote::apply::{Guard, StepJournal};
use spectra_bridge_core::onenote::hierarchy::page_title;
use spectra_bridge_core::onenote::ink_cache::InkCache;
use spectra_bridge_core::onenote::provider::{
    self, apply_write, delete_family, retitle_family, scan_notebook, Exporter, NotebookScan,
    OneNoteChoice, OneNoteGrant, ScannedFamily, StoredSteps, WriteOutcome, FAMILY_FORMAT, FAMILY_MEDIA_TYPE,
};
use spectra_bridge_core::onenote::{OneNoteApi, OneNoteError};
use spectra_bridge_core::protocol::{LocalMountStatus, LocalOneNoteStatus};
use spectra_bridge_core::sync::{
    claim_exports, register_provider_mount, report_left_out_resources, report_missing_resources,
    stage_payload, upload_resource_payload, ClaimedFsRequest, ClaimedPayloadUpload, ClaimedWrite,
    DiscoveredResource, ProviderAvailability, StagedPayload, WriteCompletion,
};

const GRANTS_KEY: &str = "onenote_grants";
/// A family must look the same for this long before it is exported, so a
/// page being typed into is read once the typing pauses.
const STABLE_FOR: Duration = Duration::from_secs(3);
/// A page that keeps changing is exported anyway after this long.
const EXPORT_ANYWAY_AFTER: Duration = Duration::from_secs(10);
/// A page stays on this computer unless it was open in Spectra this recently.
const VISITED_FOR: Duration = Duration::from_secs(20 * 60);
const TICK_MIN: Duration = Duration::from_secs(3);
const TICK_MAX: Duration = Duration::from_secs(45);
/// Pages read in one pass that nobody is waiting on: the rest follow in later
/// passes, so a notebook full of changes never takes the computer over.
const QUIET_READS_PER_PASS: usize = 2;
/// Pages someone asked for, read in one pass: newest asks first.
const ASKED_READS_PER_PASS: usize = 4;
/// Pages read are forgotten after this long without another, with their pictures.
const FORGET_AFTER: Duration = Duration::from_secs(4 * 60);
/// Without the work signal, ask for requested exports this often.
const EXPORT_POLL_WITHOUT_SIGNAL: Duration = Duration::from_secs(60);
const WRITE_RECOVERY_UNTIL: &str = "$recovery-until";

/* ------------------------------------------------------------ OneNote here */

pub struct OneNoteHere {
    api: Arc<dyn OneNoteApi>,
    #[cfg(windows)]
    com: spectra_bridge_core::onenote::com::ComOneNote,
    #[cfg(windows)]
    _thread: spectra_bridge_core::onenote::com::ComThread,
    state: tokio::sync::Mutex<WorkerState>,
    /// Spectra said someone is waiting for an export.
    exports_waiting: AtomicBool,
    /// Writes and other requests a person is waiting for, queued for the lock.
    people_waiting: AtomicUsize,
    wake: tokio::sync::Notify,
    started: Instant,
}

/// A dropped request must stop counting as soon as it leaves the lock queue.
struct WaitingPerson<'a>(&'a AtomicUsize);

impl Drop for WaitingPerson<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

#[derive(Default)]
struct WorkerState {
    exporter: Option<Exporter>,
    exporter_used: Option<Instant>,
    /// The notebook token at the end of the last complete pass, per grant.
    settled: HashMap<String, String>,
    /// When each family's current change token was first seen.
    seen: HashMap<String, (String, Instant)>,
    /// Change token of the last export successfully reported to Spectra.
    exported: HashMap<String, String>,
    /// Grants whose `exported` tokens were read back from the journal.
    exported_restored: HashSet<String>,
    mounts: HashMap<String, String>,
    last_export_poll: Option<Instant>,
    export_claim_failed: bool,
    /// Claimed exports, kept until answered even when a person interrupts a pass.
    requested_exports: HashMap<String, HashSet<String>>,
    /// When each family was last asked for in Spectra: an open board asks every
    /// two minutes, and its changes travel only around a visit.
    visited: HashMap<String, Instant>,
    /// Families shown in OneNote from Spectra, read again once OneNote has
    /// downloaded their pictures (it only does when a page is viewed).
    refresh: HashMap<String, Instant>,
    /// Families whose last read was missing pictures OneNote could not fetch
    /// (offline, say): read again when due, without holding the pass open.
    retry: HashMap<String, Instant>,
    /// Families Spectra turned away for now (full storage, the day's room):
    /// in `retry` too, and never kept as sent.
    put_off: HashSet<String>,
    /// Notebooks Spectra keeps failing on: how often in a row, and when each is next tried.
    failing: HashMap<String, (u32, Instant)>,
}

static HERE: OnceLock<Option<Arc<OneNoteHere>>> = OnceLock::new();
static INK_CACHE: OnceLock<InkCache> = OnceLock::new();

pub fn initialize_ink_cache(path: &Path, journal: &Journal) {
    if cfg!(windows)
        && let Ok(cache) = InkCache::open(path) {
            let notebooks = grants(journal).into_iter().map(|grant| grant.root_key).collect();
            if cache.set_notebooks(notebooks).is_ok() {
                let _ = INK_CACHE.set(cache);
            }
        }
}

fn new_exporter() -> Exporter {
    INK_CACHE.get().cloned().map_or_else(Exporter::default, Exporter::with_ink_cache)
}

/// OneNote on this computer, when it is installed and this build can talk to it.
pub fn here() -> Option<Arc<OneNoteHere>> {
    HERE.get_or_init(|| {
        #[cfg(windows)]
        {
            if !spectra_bridge_core::onenote::com::installed() {
                return None;
            }
            let (com, thread) = spectra_bridge_core::onenote::com::ComOneNote::start();
            Some(Arc::new(OneNoteHere {
                api: Arc::new(com.clone()),
                com,
                _thread: thread,
                state: tokio::sync::Mutex::new(WorkerState::default()),
                exports_waiting: AtomicBool::new(true),
                people_waiting: AtomicUsize::new(0),
                wake: tokio::sync::Notify::new(),
                started: Instant::now(),
            }))
        }
        #[cfg(not(windows))]
        {
            None
        }
    })
    .clone()
}

impl OneNoteHere {
    fn running(&self) -> bool {
        self.api.is_running()
    }

    /// Starts OneNote in the background. Only for something a person asked for.
    fn start(&self) -> Result<(), OneNoteError> {
        #[cfg(windows)]
        {
            self.com.launch()
        }
        #[cfg(not(windows))]
        {
            Err(OneNoteError::Unavailable("OneNote for Windows only".into()))
        }
    }

    /// Runs blocking OneNote work off the async threads.
    async fn blocking<T: Send + 'static>(
        &self,
        work: impl FnOnce(&dyn OneNoteApi) -> T + Send + 'static,
    ) -> T {
        let api = self.api.clone();
        tokio::task::spawn_blocking(move || work(api.as_ref()))
            .await
            .expect("OneNote work panicked")
    }

    /// The lock, for something a person is waiting on: the background pass
    /// sees it queued and stops exporting so this goes next.
    async fn lock_for_person(&self) -> tokio::sync::MutexGuard<'_, WorkerState> {
        self.people_waiting.fetch_add(1, Ordering::SeqCst);
        let _waiting = WaitingPerson(&self.people_waiting);
        self.state.lock().await
    }

    /// Lets go of the pages and pictures kept from reading, once idle.
    async fn forget_idle(&self) {
        if let Ok(mut state) = self.state.try_lock()
            && state.exporter_used.is_some_and(|at| at.elapsed() >= FORGET_AFTER)
        {
            state.exporter = None;
            state.exporter_used = None;
        }
    }

    fn local_request_waiting(&self) -> bool {
        self.people_waiting.load(Ordering::SeqCst) > 0
    }

    /// Spectra's work signal named an export to make.
    pub fn exports_requested(&self) {
        self.exports_waiting.store(true, Ordering::Relaxed);
        self.wake.notify_one();
    }
}

/// What the Devices page and Spectra are told about OneNote here.
pub fn local_status() -> Option<LocalOneNoteStatus> {
    #[cfg(windows)]
    {
        Some(match here() {
            Some(one) => LocalOneNoteStatus { available: true, running: one.running(), can_open_page: true, reason: None },
            None => LocalOneNoteStatus { available: false, running: false, can_open_page: false, reason: Some("not-installed".into()) },
        })
    }
    #[cfg(not(windows))]
    {
        None
    }
}

pub fn providers() -> Vec<ProviderAvailability> {
    local_status()
        .map(|status| {
            vec![ProviderAvailability {
                key: "onenote".into(),
                available: status.available,
                reason: status.reason,
            }]
        })
        .unwrap_or_default()
}

/* ------------------------------------------------------------ grants */

pub fn grants(journal: &Journal) -> Vec<OneNoteGrant> {
    journal
        .config(GRANTS_KEY)
        .ok()
        .flatten()
        .and_then(|value| serde_json::from_str(&value).ok())
        .unwrap_or_default()
}

fn save_grants(journal: &Journal, grants: &[OneNoteGrant]) -> Result<(), String> {
    journal
        .set_config(GRANTS_KEY, &serde_json::to_string(grants).expect("grants serialise"))
        .map_err(|error| error.to_string())?;
    if let Some(cache) = INK_CACHE.get() {
        let _ = cache.set_notebooks(grants.iter().map(|grant| grant.root_key.clone()).collect());
    }
    Ok(())
}

pub fn grant(journal: &Journal, grant_id: &str) -> Option<OneNoteGrant> {
    grants(journal).into_iter().find(|grant| grant.id == grant_id)
}

pub fn is_onenote_grant(journal: &Journal, grant_id: &str) -> bool {
    grant(journal, grant_id).is_some()
}

/// Forgets a notebook here. OneNote and its pages are not touched.
pub fn remove_grant(journal: &Journal, grant_id: &str) -> Result<bool, String> {
    let mut all = grants(journal);
    let before = all.len();
    all.retain(|grant| grant.id != grant_id);
    if all.len() == before {
        return Ok(false);
    }
    save_grants(journal, &all)?;
    for key in [reported_key(grant_id), loaded_key(grant_id), exported_key(grant_id)] {
        let _ = journal.delete_config(&key);
    }
    Ok(true)
}

pub fn forget_all(journal: &Journal) {
    for grant in grants(journal) {
        let _ = remove_grant(journal, &grant.id);
    }
    let _ = journal.delete_config(GRANTS_KEY);
}

pub fn mount_views(journal: &Journal) -> Vec<LocalMountStatus> {
    grants(journal)
        .into_iter()
        .map(|grant| {
            let value = journal
                .config(&format!("mount_status:{}", grant.id))
                .ok()
                .flatten()
                .and_then(|value| serde_json::from_str::<serde_json::Value>(&value).ok())
                .unwrap_or_else(|| serde_json::json!({}));
            LocalMountStatus {
                friendly_path: match &grant.choice {
                    Some(choice) => format!("OneNote › {}, {}", grant.label, choice.words()),
                    None => format!("OneNote › {}", grant.label),
                },
                selection_kind: Some("onenote".into()),
                paused: crate::flag(journal, &crate::mount_paused_key(&grant.id)),
                last_sync_at: crate::read_ms(journal, &crate::mount_synced_at_key(&grant.id)),
                state: value.get("state").and_then(|v| v.as_str()).unwrap_or("selected").to_owned(),
                detail: value
                    .get("detail")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Waiting for OneNote…")
                    .to_owned(),
                synced: value.get("synced").and_then(|v| v.as_u64()).unwrap_or(0) as usize,
                total: value.get("total").and_then(|v| v.as_u64()).unwrap_or(0) as usize,
                double_sync_risk: false,
                not_included: Vec::new(),
                id: grant.id,
                label: grant.label,
            }
        })
        .collect()
}

/// The notebooks OneNote has open, marked when one is already synced here.
pub async fn notebooks(journal: &Journal, start: bool) -> Result<serde_json::Value, String> {
    let Some(one) = here() else {
        return Err("Install OneNote for Windows to sync notebooks.".into());
    };
    if !one.running() {
        if !start {
            return Ok(serde_json::json!({ "running": false, "notebooks": [] }));
        }
        one.start().map_err(|error| person_message(&error))?;
    }
    let _work = one.lock_for_person().await;
    let open = one
        .blocking(|api| provider::open_notebooks(api))
        .await
        .map_err(|error| person_message(&error))?;
    let synced: BTreeMap<String, OneNoteGrant> = grants(journal).into_iter().map(|grant| (grant.notebook_id.clone(), grant)).collect();
    Ok(serde_json::json!({
        "running": true,
        "notebooks": open.into_iter().map(|(notebook, _path)| serde_json::json!({
            "id": notebook.id,
            "name": notebook.name,
            "cloud": notebook.cloud,
            "synced": synced.contains_key(&notebook.id),
            "part": synced.get(&notebook.id).and_then(|grant| grant.choice.as_ref()).map(OneNoteChoice::words),
        })).collect::<Vec<_>>(),
    }))
}

/// An open notebook's sections and pages, and which of them sync.
pub async fn contents(journal: &Journal, notebook_id: &str) -> Result<serde_json::Value, String> {
    let Some(one) = here() else {
        return Err("Install OneNote for Windows to sync notebooks.".into());
    };
    if !one.running() {
        return Err("Open OneNote to see your notebooks.".into());
    }
    let known = grants(journal).into_iter().find(|grant| grant.notebook_id == notebook_id);
    let id = notebook_id.to_owned();
    let _work = one.lock_for_person().await;
    let sections = one
        .blocking(move |api| {
            let (notebook, path) = provider::open_notebooks(api)?
                .into_iter()
                .find(|(notebook, _)| notebook.id == id)
                .ok_or(OneNoteError::NotFound)?;
            let key = provider::root_key(if path.is_empty() { &notebook.id } else { &path });
            provider::notebook_sections(api, &notebook.id, &key)
        })
        .await
        .map_err(|error| person_message(&error))?;
    Ok(serde_json::json!({
        "synced": known.is_some(),
        "choice": known.and_then(|grant| grant.choice),
        "sections": sections,
    }))
}

/// Starts syncing an open notebook, or the chosen part of it. The same
/// notebook twice is one grant; a new choice replaces the one before.
pub async fn select(journal: &Journal, notebook_id: &str, choice: Option<OneNoteChoice>) -> Result<String, String> {
    if choice.as_ref().is_some_and(OneNoteChoice::is_empty) {
        return Err("Choose at least one section or page.".into());
    }
    let Some(one) = here() else {
        return Err("Install OneNote for Windows to sync notebooks.".into());
    };
    if !one.running() {
        one.start().map_err(|error| person_message(&error))?;
    }
    let open = {
        let _work = one.lock_for_person().await;
        one.blocking(|api| provider::open_notebooks(api))
            .await
            .map_err(|error| person_message(&error))?
    };
    let Some((notebook, path)) = open.into_iter().find(|(notebook, _)| notebook.id == notebook_id) else {
        return Err("That notebook is no longer open in OneNote.".into());
    };
    let mut all = grants(journal);
    if let Some(existing) = all.iter_mut().find(|grant| grant.notebook_id == notebook.id) {
        let id = existing.id.clone();
        if existing.choice != choice {
            existing.choice = choice;
            save_grants(journal, &all)?;
            one.lock_for_person().await.settled.remove(&id);
            one.wake.notify_one();
        }
        return Ok(id);
    }
    let grant = OneNoteGrant {
        id: format!("grant_{}", uuid::Uuid::new_v4().simple()),
        label: if notebook.name.trim().is_empty() { "Notebook".into() } else { notebook.name.clone() },
        root_key: provider::root_key(if path.is_empty() { &notebook.id } else { &path }),
        notebook_id: notebook.id,
        notebook_path: path,
        choice,
    };
    all.push(grant.clone());
    save_grants(journal, &all)?;
    crate::set_mount_status(journal, &grant.id, "selected", "Waiting for OneNote…", 0, 0)?;
    one.wake.notify_one();
    Ok(grant.id)
}

/// "Sync now" for one notebook: it is looked through again at once (its pages
/// listed again, Spectra asked what it wants read), without waking the
/// folders' poll. Returns at once; the pass yields to it.
pub fn resync(journal: &Arc<Journal>, grant_id: &str) {
    let Some(one) = here() else { return };
    let grant_id = grant_id.to_owned();
    let journal = journal.clone();
    tauri::async_runtime::spawn(async move {
        {
            let mut state = one.lock_for_person().await;
            state.settled.remove(&grant_id);
            // Registered again too, so a notebook Spectra lost track of comes back.
            state.mounts.remove(&grant_id);
            state.last_export_poll = None;
        }
        if one.running() {
            let _ = crate::set_mount_status(&journal, &grant_id, "scanning", "Looking through the notebook", current_count(&journal, &grant_id), current_total(&journal, &grant_id));
        }
        one.exports_requested();
    });
}

/// Brings a notebook from the live list to the front in OneNote.
pub async fn open_notebook(notebook_id: &str) -> Result<(), String> {
    let Some(one) = here() else {
        return Err("Install OneNote for Windows to open notebooks.".into());
    };
    if !one.running() {
        return Err("Open OneNote to see your notebooks.".into());
    }
    let _work = one.lock_for_person().await;
    let id = notebook_id.to_owned();
    one.blocking(move |api| {
        if !provider::open_notebooks(api)?.iter().any(|(notebook, _)| notebook.id == id) {
            return Err(OneNoteError::NotFound);
        }
        api.navigate_to(&id)
    })
    .await
    .map_err(|error| person_message(&error))
}

/// Opens a shared notebook in OneNote (the link is checked by the caller).
pub async fn open_link(link: &str) -> Result<(), String> {
    let Some(one) = here() else {
        return Err("Install OneNote for Windows to open notebooks.".into());
    };
    if !one.running() {
        one.start().map_err(|error| person_message(&error))?;
    }
    let _work = one.state.lock().await;
    let link = link.to_owned();
    one.blocking(move |api| api.navigate_to_url(&link))
        .await
        .map_err(|error| person_message(&error))
}

/// Shows the requested page of a synced family, or its root for older clients.
pub async fn open_family(journal: &Journal, grant_id: &str, relative_path: &str, page_key: Option<&str>) -> Result<(), String> {
    let (Some(one), Some(grant)) = (here(), grant(journal, grant_id)) else {
        return Err("This notebook is not synced on this computer.".into());
    };
    if !one.running() {
        one.start().map_err(|error| person_message(&error))?;
    }
    let mut state = one.lock_for_person().await;
    let path = relative_path.to_owned();
    let target = page_key.map(|key| format!("onekey:{key}"));
    let grant_id = grant.id.clone();
    let shown = one
        .blocking(move |api| {
            let scan = scan_notebook(api, &grant.notebook_id, &grant.root_key)?;
            let family = scan
                .families
                .iter()
                .find(|family| family.relative_path == path)
                .ok_or(OneNoteError::NotFound)?;
            let page_id = match target {
                Some(key) => family.pages.iter().find(|page| spectra_bridge_core::onenote::xml::opaque_id(&page.id) == key)
                    .map(|page| page.id.as_str()).ok_or(OneNoteError::NotFound)?,
                None => family.root_id(),
            };
            api.navigate_to(page_id)?;
            Ok::<_, OneNoteError>(family.resource_id.clone())
        })
        .await
        .map_err(|error| person_message(&error))?;
    state.refresh.insert(shown, Instant::now() + PICTURES_SETTLE);
    state.settled.remove(&grant_id);
    Ok(())
}

/// How soon a family missing pictures is read again.
const PICTURES_RETRY: Duration = Duration::from_secs(300);

/// How long OneNote takes to bring a viewed page's pictures down.
const PICTURES_SETTLE: Duration = Duration::from_secs(6);

/// A sentence for the person, in the interface's words.
fn person_message(error: &OneNoteError) -> String {
    match error {
        OneNoteError::Closed => "OneNote is closed.".into(),
        OneNoteError::Busy(_) | OneNoteError::Dialog | OneNoteError::Changed => {
            "OneNote is busy. Try again in a moment.".into()
        }
        OneNoteError::Disconnected => "OneNote stopped answering. Try again in a moment.".into(),
        OneNoteError::NotFound => "OneNote no longer has this page or notebook open.".into(),
        OneNoteError::ReadOnly => "This section is read-only in OneNote.".into(),
        OneNoteError::Locked => "This section is locked in OneNote. Unlock it there first.".into(),
        OneNoteError::NotDownloaded => "OneNote has not downloaded this yet.".into(),
        OneNoteError::FutureContent => "This page uses OneNote features Spectra cannot edit yet.".into(),
        OneNoteError::Refused(_) => "OneNote did not accept the change.".into(),
        OneNoteError::Unavailable(_) => "OneNote is not available on this computer.".into(),
    }
}

/* ------------------------------------------------------------ the worker */

fn reported_key(grant_id: &str) -> String {
    format!("onenote_reported:{grant_id}")
}
fn loaded_key(grant_id: &str) -> String {
    format!("onenote_loaded:{grant_id}")
}
fn steps_key(request_id: &str) -> String {
    format!("onenote_steps:{request_id}")
}
fn exported_key(grant_id: &str) -> String {
    format!("onenote_exported:{grant_id}")
}
/// What a stored export token is only good for: this build's page format.
fn exported_format() -> String {
    format!("{}|{}|opaque-ids", env!("CARGO_PKG_VERSION"), spectra_bridge_core::onenote::package::PACKAGE_VERSION)
}
#[derive(serde::Serialize, serde::Deserialize, Default)]
struct StoredExports {
    format: String,
    tokens: HashMap<String, String>,
}
fn readback_key(request_id: &str) -> String {
    format!("onenote_readback:{request_id}")
}

/// What Spectra was last told about each family: `path|hash` and its section.
#[derive(Default, serde::Serialize, serde::Deserialize)]
struct Reported(BTreeMap<String, (String, String)>);

fn read_json<T: serde::de::DeserializeOwned + Default>(journal: &Journal, key: &str) -> T {
    journal
        .config(key)
        .ok()
        .flatten()
        .and_then(|value| serde_json::from_str(&value).ok())
        .unwrap_or_default()
}

fn write_json<T: serde::Serialize>(journal: &Journal, key: &str, value: &T) {
    let _ = journal.set_config(key, &serde_json::to_string(value).expect("serialises"));
}

fn write_recovery_window() -> Duration {
    spectra_bridge_core::retry::bridge_claim_lease() + TICK_MAX
}

fn epoch_millis() -> u128 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis()
}

/// Publish a recovering write through its own readback. Discovery would make
/// the cloud mistake the partially applied edit for a new external save.
fn recovering_pages(journal: &Journal, starting_up: bool, now: u128) -> anyhow::Result<HashSet<String>> {
    let checkpoints = journal.config_prefix("onenote_steps:")?;
    Ok(checkpoints.into_iter()
        .filter_map(|(_, checkpoint)| serde_json::from_str::<StoredSteps>(&checkpoint).ok())
        .filter(|steps| starting_up || steps.step_result(WRITE_RECOVERY_UNTIL)
            .and_then(|until| until.parse::<u128>().ok()).is_some_and(|until| until > now))
        .flat_map(|steps| steps.original_pages())
        .collect())
}

fn family_is_recovering(family: &ScannedFamily, pages: &HashSet<String>) -> bool {
    family.pages.iter().any(|page| pages.contains(&page.id))
}

/// The readback a change-set write is acknowledged with, kept until the
/// acknowledgement lands so a retried acknowledgement carries it too.
pub fn readback_for(journal: &Journal, request_id: &str) -> Option<StagedPayload> {
    journal
        .config(&readback_key(request_id))
        .ok()
        .flatten()
        .and_then(|value| serde_json::from_str(&value).ok())
}

pub fn acknowledged(journal: &Journal, request_id: &str, completion: &WriteCompletion) {
    // An obsolete claim can have written some of the page before its lease
    // expired. Keep the steps and readback for the claim that takes over.
    if !matches!(completion.state.as_str(), "verified" | "failed" | "conflicted") {
        return;
    }
    let _ = journal.delete_config(&readback_key(request_id));
    let _ = journal.delete_config(&steps_key(request_id));
}

/// Keeps OneNote notebooks in sync for as long as Spectra runs.
pub async fn run_worker(journal: Arc<Journal>, shutdown: impl Fn() -> bool, signal_live: impl Fn() -> bool) {
    let Some(one) = here() else { return };
    let mut tick = TICK_MIN;
    loop {
        tokio::select! {
            _ = tokio::time::sleep(tick) => {}
            _ = one.wake.notified() => {}
        }
        if shutdown() {
            break;
        }
        let started = Instant::now();
        let worked = pass(&one, &journal, signal_live()).await;
        // Never spend more than a tenth of the time talking to OneNote; while
        // there is more to read, no more than a third.
        tick = (started.elapsed() * if worked { 2 } else { 10 }).clamp(TICK_MIN, TICK_MAX);
        one.forget_idle().await;
    }
}

struct Cloud {
    deployment: String,
    credential: String,
}

fn cloud(journal: &Journal) -> Option<Cloud> {
    use spectra_bridge_core::platform::{HostPlatform, Platform};
    let device_id = journal.config("device_id").ok().flatten()?;
    let deployment = journal.config("deployment_url").ok().flatten()?;
    let credential = HostPlatform.read_credential(&device_id).ok().flatten()?;
    Some(Cloud { deployment, credential })
}

/// One look at every synced notebook. True when something was sent.
async fn pass(one: &Arc<OneNoteHere>, journal: &Arc<Journal>, signal_live: bool) -> bool {
    let all = grants(journal);
    if all.is_empty() || crate::sync_paused(journal) || crate::flag(journal, crate::DISCONNECTED_HERE_KEY) {
        return false;
    }
    let Some(cloud) = cloud(journal) else { return false };
    // Reading pages for a Spectra that can't take them is for nothing.
    if !crate::cloud_can_be_used(&cloud.deployment) {
        return false;
    }
    let mut state = one.state.lock().await;
    if one.local_request_waiting() {
        return false;
    }
    let poll_due = (!signal_live || state.export_claim_failed)
        && state.last_export_poll.is_none_or(|at| at.elapsed() >= EXPORT_POLL_WITHOUT_SIGNAL);
    if one.exports_waiting.swap(false, Ordering::Relaxed) || poll_due {
        state.last_export_poll = Some(Instant::now());
        match claim_exports(&cloud.deployment, &cloud.credential).await {
            Ok(exports) => {
                state.export_claim_failed = false;
                for export in exports {
                    state.visited.insert(export.local_resource_id.clone(), Instant::now());
                    state.requested_exports.entry(export.grant_id).or_default().insert(export.local_resource_id);
                }
            }
            Err(_) => {
                // The signal may stay connected when this call fails.
                state.export_claim_failed = true;
            }
        }
    }
    state.requested_exports.retain(|grant, pending| !pending.is_empty() && all.iter().any(|known| known.id == *grant));
    if !one.running() {
        let requested = state.requested_exports.keys().any(|id| !crate::flag(journal, &crate::mount_paused_key(id)));
        if !requested {
            for grant in &all {
                let _ = crate::set_mount_status(journal, &grant.id, "waiting", "OneNote is closed", current_count(journal, &grant.id), current_total(journal, &grant.id));
            }
            state.settled.clear();
            return false;
        }
        // Someone opened a page in Spectra: start OneNote to read it.
        if one.start().is_err() {
            return false;
        }
    }
    let mut worked = false;
    let recovering = match recovering_pages(journal, one.started.elapsed() < write_recovery_window(), epoch_millis()) {
        Ok(pages) => pages,
        Err(_) => return false,
    };
    // A notebook with a page someone is waiting for goes first: a notebook just
    // added can take minutes to read, and the open page should not wait on it.
    let mut all = all;
    all.sort_by_key(|grant| !state.requested_exports.contains_key(&grant.id));
    for grant in all {
        if one.local_request_waiting() ||
            (!state.requested_exports.contains_key(&grant.id) && one.exports_waiting.load(Ordering::Relaxed)) {
            break;
        }
        if crate::flag(journal, &crate::mount_paused_key(&grant.id)) {
            continue;
        }
        if !state.requested_exports.contains_key(&grant.id) && state.failing.get(&grant.id).is_some_and(|(_, next)| *next > Instant::now()) {
            continue;
        }
        match notebook_pass(one, journal, &cloud, &grant, &mut state, &recovering).await {
            Ok(sent) => {
                worked |= sent;
                state.failing.remove(&grant.id);
            }
            Err(error) if error.to_string().contains("MOUNT_REMOVED_IN_SPECTRA") => {
                // Its folder was deleted in the Library: the notebook stops syncing here.
                state.settled.remove(&grant.id);
                state.mounts.remove(&grant.id);
                state.requested_exports.remove(&grant.id);
                if remove_grant(journal, &grant.id).unwrap_or(false) {
                    let _ = crate::forget_mount_config(journal, &grant.id);
                    crate::log_sync_in(journal, Some(&grant.id), None, &grant.label, "scan", "Deleted in Spectra, so it stopped syncing here. OneNote keeps it.");
                }
            }
            Err(error) => {
                state.settled.remove(&grant.id);
                if error.downcast_ref::<OneNoteError>().is_none() {
                    let times = state.failing.get(&grant.id).map_or(1, |(times, _)| times.saturating_add(1));
                    let wait = spectra_bridge_core::retry::bridge_mount_repair_delay_ms(times, &grant.id);
                    state.failing.insert(grant.id.clone(), (times, Instant::now() + Duration::from_millis(wait)));
                }
                // Keep the error code for diagnostics. The mount shows a plain sentence.
                let code = error.downcast_ref::<OneNoteError>().map_or("sync-failed", OneNoteError::code);
                eprintln!("[onenote] {code}");
                let _ = journal.set_config("last_runtime_error", &format!("OneNote: {code}"));
                let detail = match error.downcast_ref::<OneNoteError>() {
                    Some(OneNoteError::NotFound) => "Open this notebook in OneNote to keep syncing it.".to_owned(),
                    Some(other) => person_message(other),
                    None if spectra_bridge_core::cloud_gate::is_unavailable(&error)
                        || error.chain().any(|cause| cause.downcast_ref::<reqwest::Error>().is_some_and(|http| http.is_connect() || http.is_timeout())) =>
                    {
                        "Spectra could not reach the cloud. It will try again.".to_owned()
                    }
                    None => "Spectra could not take these pages yet. It will try again.".to_owned(),
                };
                let unavailable = matches!(error.downcast_ref::<OneNoteError>(), Some(OneNoteError::NotFound | OneNoteError::Locked));
                let _ = crate::set_mount_status(
                    journal,
                    &grant.id,
                    if unavailable { "unavailable" } else { "waiting" },
                    &detail,
                    current_count(journal, &grant.id),
                    current_total(journal, &grant.id),
                );
                if error.to_string().contains("MOUNT_NOT_ACTIVE") {
                    state.mounts.remove(&grant.id);
                }
            }
        }
    }
    worked
}

fn current_count(journal: &Journal, grant_id: &str) -> usize {
    read_json::<HashSet<String>>(journal, &loaded_key(grant_id)).len()
}
fn current_total(journal: &Journal, grant_id: &str) -> usize {
    read_json::<Reported>(journal, &reported_key(grant_id)).0.len()
}

async fn ensure_mount(
    cloud: &Cloud,
    grant: &OneNoteGrant,
    families: usize,
    state: &mut WorkerState,
) -> anyhow::Result<String> {
    if let Some(mount) = state.mounts.get(&grant.id) {
        return Ok(mount.clone());
    }
    let scan_id = uuid::Uuid::new_v4().to_string();
    let mount = register_provider_mount(
        &cloud.deployment,
        &cloud.credential,
        "onenote",
        &grant.label,
        &grant.id,
        &grant.root_key,
        &scan_id,
        families,
    )
    .await?;
    state.mounts.insert(grant.id.clone(), mount.clone());
    Ok(mount)
}

async fn scan(one: &Arc<OneNoteHere>, grant: &OneNoteGrant) -> Result<NotebookScan, OneNoteError> {
    let (notebook, key) = (grant.notebook_id.clone(), grant.root_key.clone());
    let mut scan = one.blocking(move |api| scan_notebook(api, &notebook, &key)).await?;
    scan.choose(grant.choice.as_ref());
    Ok(scan)
}

/// `waited_for`: someone is waiting to see this family, so pictures OneNote
/// keeps in the cloud are fetched; a background read leaves them marked.
/// `fresh`: someone asked for it in Spectra, so its pages are read again.
async fn export(
    one: &Arc<OneNoteHere>,
    state: &mut WorkerState,
    family: &ScannedFamily,
    waited_for: bool,
    fresh: bool,
    should_yield: impl Fn() -> bool + Send + 'static,
) -> Result<spectra_bridge_core::onenote::package::FamilyPackage, OneNoteError> {
    let mut exporter = state.exporter.take().unwrap_or_else(new_exporter);
    exporter.background = !waited_for;
    exporter.fresh = fresh;
    let family = family.clone();
    let (exporter, result) = one
        .blocking(move |api| {
            let result = exporter.export_until(api, &family, should_yield);
            (exporter, result)
        })
        .await;
    state.exporter = Some(exporter);
    state.exporter_used = Some(Instant::now());
    result
}

async fn notebook_pass(
    one: &Arc<OneNoteHere>,
    journal: &Arc<Journal>,
    cloud: &Cloud,
    grant: &OneNoteGrant,
    state: &mut WorkerState,
    recovering: &HashSet<String>,
) -> anyhow::Result<bool> {
    let scan = scan(one, grant).await?;
    let mut requested = state.requested_exports.get(&grant.id).cloned().unwrap_or_default();
    requested.retain(|id| !scan.family(id).is_some_and(|family| family_is_recovering(family, recovering)));
    let token = scan.token();
    if state.exported_restored.insert(grant.id.clone()) {
        let stored: StoredExports = read_json(journal, &exported_key(&grant.id));
        if stored.format == exported_format() {
            for (id, change) in stored.tokens {
                state.exported.entry(id).or_insert(change);
            }
        }
    }
    // Missing pictures are looked for again only while their page is in use in
    // Spectra; a notebook of them would otherwise be read whole every few minutes.
    let visited = &state.visited;
    let (put_off, exported) = (&mut state.put_off, &mut state.exported);
    state.retry.retain(|id, _| {
        let in_use = visited.get(id).is_some_and(|at| at.elapsed() < VISITED_FOR);
        // Never sent: read again the next time its page is used.
        if !in_use && put_off.remove(id) {
            exported.remove(id);
        }
        in_use
    });
    let retry_due: Vec<String> = state
        .retry
        .iter()
        .filter(|(id, at)| **at <= Instant::now() && scan.family(id).is_some())
        .map(|(id, _)| id.clone())
        .collect();
    let refresh_due = state.refresh.iter().any(|(id, at)| *at <= Instant::now() && scan.family(id).is_some());
    if requested.is_empty() && retry_due.is_empty() && !refresh_due && state.settled.get(&grant.id) == Some(&token) && state.mounts.contains_key(&grant.id) {
        return Ok(false);
    }
    let mount_id = ensure_mount(cloud, grant, scan.families.len(), state).await?;
    let now = Instant::now();
    let mut loaded: HashSet<String> = read_json(journal, &loaded_key(&grant.id));
    let mut reported: Reported = read_json(journal, &reported_key(&grant.id));
    let due: Vec<String> = state.refresh.iter().filter(|(id, at)| **at <= now && scan.family(id).is_some()).map(|(id, _)| id.clone()).collect();
    let mut wanted: HashSet<&str> = requested.iter().map(String::as_str).collect();
    wanted.extend(due.iter().map(String::as_str));
    // Asked for in Spectra or shown in OneNote from it: worth fetching pictures for.
    let waited: HashSet<&str> = wanted.clone();
    wanted.extend(retry_due.iter().map(String::as_str));
    let mut settled = true;
    let mut resources: Vec<(DiscoveredResource, Option<Vec<u8>>)> = Vec::new();
    let mut answered = HashSet::new();
    let (mut quiet_reads, mut asked_reads) = (0usize, 0usize);
    // Who is waiting goes first, so the limit below never holds them back.
    let mut in_order: Vec<&ScannedFamily> = scan.families.iter().collect();
    in_order.sort_by_key(|family| !requested.contains(&family.resource_id));
    for family in in_order {
        if one.local_request_waiting() {
            state.settled.remove(&grant.id);
            return Ok(false);
        }
        if family_is_recovering(family, recovering) {
            settled = false;
            continue;
        }
        if !wanted.contains(family.resource_id.as_str())
            && reported.0.contains_key(&family.resource_id)
            && state.exported.get(&family.resource_id) == Some(&family.change_token)
        {
            continue;
        }
        let first_seen = match state.seen.get(&family.resource_id) {
            Some((seen_token, at)) if *seen_token == family.change_token => *at,
            _ => {
                state.seen.insert(family.resource_id.clone(), (family.change_token.clone(), now));
                now
            }
        };
        let exportable = wanted.contains(family.resource_id.as_str())
            || state.visited.get(&family.resource_id).is_some_and(|at| at.elapsed() < VISITED_FOR);
        let stable = now.duration_since(first_seen) >= STABLE_FOR
            || (family.being_viewed() && now.duration_since(first_seen) >= EXPORT_ANYWAY_AFTER)
            || wanted.contains(family.resource_id.as_str());
        let previous = reported.0.get(&family.resource_id).cloned();
        // A page asked for in this pass is sent before any other is read.
        let fresh = requested.contains(&family.resource_id);
        let full = if fresh { asked_reads >= ASKED_READS_PER_PASS } else { quiet_reads >= QUIET_READS_PER_PASS };
        let yielding = full || (!fresh && (!requested.is_empty() || one.exports_waiting.load(Ordering::Relaxed)));
        let (hash, bytes) = if exportable && stable && !yielding {
            if fresh { asked_reads += 1 } else { quiet_reads += 1 }
            let waiting = one.clone();
            match export(one, state, family, waited.contains(family.resource_id.as_str()), fresh, move || {
                waiting.local_request_waiting() || (!fresh && waiting.exports_waiting.load(Ordering::Relaxed))
            }).await {
                Ok(package) => {
                    if package.complete {
                        state.retry.remove(&family.resource_id);
                    } else if state.retry.get(&family.resource_id).is_none_or(|at| *at <= now) {
                        state.retry.insert(family.resource_id.clone(), now + PICTURES_RETRY);
                    }
                    (Some(package.revision), Some(package.bytes))
                }
                Err(error) if error.is_transient() => {
                    settled = false;
                    continue;
                }
                Err(error) => {
                    if fresh { answered.insert(family.resource_id.clone()); }
                    // Never the page itself: the family's id and what OneNote said.
                    eprintln!("[onenote] export {}: {}", family.resource_id, error.code());
                    (None, None)
                }
            }
        } else {
            if exportable {
                settled = false;
            }
            // Not exported: keep telling Spectra what it last heard, so a
            // family waiting to settle is not mistaken for a new one.
            (previous.as_ref().and_then(|(key, _)| key.split_once('|').map(|(_, hash)| hash.to_owned())).filter(|hash| !hash.is_empty()), None)
        };
        let key = format!("{}|{}", family.relative_path, hash.clone().unwrap_or_default());
        // A page someone asked for is sent even when Spectra heard this
        // revision before: its copy there may be gone, and they are waiting.
        let asked = bytes.is_some() && fresh;
        if previous.as_ref().map(|(known, _)| known) == Some(&key) && !asked {
            if bytes.is_some() {
                state.refresh.remove(&family.resource_id);
                state.exported.insert(family.resource_id.clone(), family.change_token.clone());
            }
            continue;
        }
        resources.push((
            DiscoveredResource {
                local_resource_id: family.resource_id.clone(),
                relative_path: family.relative_path.clone(),
                size: bytes.as_ref().map(|bytes| bytes.len() as u64).unwrap_or(0),
                content_hash: hash,
                native_format: FAMILY_FORMAT.into(),
                modified_at: None,
            },
            bytes,
        ));
    }
    if one.local_request_waiting() {
        state.settled.remove(&grant.id);
        return Ok(false);
    }
    resources.sort_by_key(|(resource, _)| !requested.contains(&resource.local_resource_id));
    let mut sent = false;
    let mut uploaded = false;
    // A new page becomes a work, a folder chain and a copy in Spectra: fifty
    // at a time stay well inside one transaction, and a page the cloud still
    // finds too big is split.
    for page in resources.chunks(50) {
        let listed: Vec<DiscoveredResource> = page.iter().map(|(resource, _)| resource.clone()).collect();
        let registrations = match crate::discover_resources_page_with_timeout_split(&cloud.deployment, &cloud.credential, &mount_id, &listed).await {
            Ok(registrations) => registrations,
            Err(error) => {
                // What was taken stays taken: the next pass carries on from here.
                keep_progress(journal, grant, state, &scan, &reported, &loaded);
                return Err(error);
            }
        };
        sent = true;
        for ((resource, bytes), registration) in page.iter().zip(registrations) {
            if registration.skipped {
                if bytes.is_some() {
                    state.refresh.remove(&resource.local_resource_id);
                    answered.insert(resource.local_resource_id.clone());
                }
                continue;
            }
            let family = scan.family(&resource.local_resource_id);
            if let (true, Some(bytes), Some(hash), Some(replica)) = (
                registration.needs_payload,
                bytes,
                resource.content_hash.as_deref(),
                registration.replica_id.as_deref(),
            ) {
                match upload_resource_payload(&cloud.deployment, &cloud.credential, replica, bytes.clone(), hash, FAMILY_MEDIA_TYPE).await {
                    Ok(_) => {
                        uploaded = true;
                        state.put_off.remove(&resource.local_resource_id);
                        if let Some(family) = family {
                            log_page_sent(journal, grant, family);
                        }
                    }
                    Err(error) if unreachable(&error) => {
                        // What was sent stays sent; the rest follows when the cloud answers.
                        keep_progress(journal, grant, state, &scan, &reported, &loaded);
                        return Err(error);
                    }
                    Err(error) => {
                        // One page Spectra does not take never holds back, or
                        // repeats, the others: it is tried again later while
                        // its page is in use, or when it changes.
                        eprintln!("[onenote] send {}: not taken", resource.local_resource_id);
                        let _ = journal.set_config("last_runtime_error", "OneNote: page-not-taken");
                        if let Some(family) = family {
                            let title = page_title(&family.pages[0]).replace(char::is_control, " ");
                            crate::log_sync_in(journal, Some(&grant.id), Some(&family.relative_path), &grant.label, "error", &format!("Couldn't send {title}"));
                            state.exported.insert(resource.local_resource_id.clone(), family.change_token.clone());
                        }
                        state.refresh.remove(&resource.local_resource_id);
                        let held = spectra_bridge_core::uploads::held(hash, bytes.len() as u64);
                        if held.is_some() || !spectra_bridge_core::sync::upload_is_over(&error) {
                            state.put_off.insert(resource.local_resource_id.clone());
                        }
                        state.retry.insert(resource.local_resource_id.clone(), Instant::now() + held.unwrap_or_default().clamp(PICTURES_RETRY, VISITED_FOR));
                        answered.insert(resource.local_resource_id.clone());
                        let section = family.map(|family| family.section_id.clone()).unwrap_or_default();
                        reported.0.entry(resource.local_resource_id.clone()).or_insert((format!("{}|", resource.relative_path), section));
                        continue;
                    }
                }
            }
            if bytes.is_some() {
                state.refresh.remove(&resource.local_resource_id);
                answered.insert(resource.local_resource_id.clone());
                loaded.insert(resource.local_resource_id.clone());
                if let Some(family) = family {
                    state.exported.insert(resource.local_resource_id.clone(), family.change_token.clone());
                }
            }
            let section = family.map(|family| family.section_id.clone()).unwrap_or_default();
            reported.0.insert(
                resource.local_resource_id.clone(),
                (format!("{}|{}", resource.relative_path, resource.content_hash.clone().unwrap_or_default()), section),
            );
        }
    }
    // Families gone from OneNote, except those in sections that could not be read.
    let present: HashSet<&str> = scan.families.iter().map(|family| family.resource_id.as_str()).collect();
    let unreadable: HashSet<&str> = scan.unreadable_sections.iter().map(String::as_str).collect();
    let gone: Vec<String> = reported
        .0
        .iter()
        .filter(|(id, (_, section))| !present.contains(id.as_str()) && !unreadable.contains(section.as_str()))
        .map(|(id, _)| id.clone())
        .collect();
    // No longer chosen is not gone: OneNote keeps it, Spectra lets it go.
    let (left_out, missing): (Vec<String>, Vec<String>) = gone.into_iter().partition(|id| scan.left_out.contains(id));
    for (chunk, left) in left_out.chunks(40).map(|chunk| (chunk, true)).chain(missing.chunks(100).map(|chunk| (chunk, false))) {
        if left {
            report_left_out_resources(&cloud.deployment, &cloud.credential, &mount_id, chunk).await?;
        } else {
            report_missing_resources(&cloud.deployment, &cloud.credential, &mount_id, chunk).await?;
        }
        sent = true;
        for id in chunk {
            reported.0.remove(id);
            loaded.remove(id);
            state.seen.remove(id);
            state.exported.remove(id);
            state.retry.remove(id);
            state.refresh.remove(id);
        }
    }
    if let Some(pending) = state.requested_exports.get_mut(&grant.id) {
        pending.retain(|id| !answered.contains(id) && (present.contains(id.as_str()) ||
            reported.0.get(id).is_some_and(|(_, section)| unreadable.contains(section.as_str()))));
        if pending.is_empty() { state.requested_exports.remove(&grant.id); }
    }
    keep_progress(journal, grant, state, &scan, &reported, &loaded);
    let total = scan.families.len();
    let synced = scan.families.iter().filter(|family| loaded.contains(&family.resource_id)).count();
    crate::set_mount_status(journal, &grant.id, "active", "From OneNote", synced, total).map_err(anyhow::Error::msg)?;
    if settled {
        state.settled.insert(grant.id.clone(), token);
        let _ = journal.set_config(&crate::mount_synced_at_key(&grant.id), &crate::current_time_ms().to_string());
    } else {
        state.settled.remove(&grant.id);
    }
    if sent && !uploaded {
        crate::log_sync_in(journal, Some(&grant.id), None, &grant.label, "scan", &format!("{synced} pages up to date"));
    }
    Ok(sent)
}

/// A failure of the way to Spectra, not of one page.
fn unreachable(error: &anyhow::Error) -> bool {
    let refused = error.chain().any(|cause| cause.is::<spectra_bridge_core::sync::CloudRefused>() || cause.is::<spectra_bridge_core::sync::UploadHeld>())
        || error.to_string().contains("safety ceiling");
    !refused || error.to_string().contains("MOUNT_NOT_ACTIVE")
}

/// What Spectra has, kept as it goes: a pass cut short (paused, closed, the
/// cloud away) goes on from there instead of reading every page again.
fn keep_progress(
    journal: &Journal,
    grant: &OneNoteGrant,
    state: &WorkerState,
    scan: &NotebookScan,
    reported: &Reported,
    loaded: &HashSet<String>,
) {
    write_json(journal, &reported_key(&grant.id), reported);
    write_json(journal, &loaded_key(&grant.id), loaded);
    let tokens = scan
        .families
        .iter()
        .filter(|family| !state.put_off.contains(&family.resource_id))
        .filter_map(|family| state.exported.get(&family.resource_id).map(|change| (family.resource_id.clone(), change.clone())))
        .collect();
    write_json(journal, &exported_key(&grant.id), &StoredExports { format: exported_format(), tokens });
}

/* ------------------------------------------------------------ requests */

fn log_page_sent(journal: &Journal, grant: &OneNoteGrant, family: &ScannedFamily) {
    let title = page_title(&family.pages[0]).replace(char::is_control, " ");
    crate::log_sync_in(
        journal,
        Some(&grant.id),
        Some(&family.relative_path),
        &grant.label,
        "toSpectra",
        &format!("Sent to Spectra: {title}"),
    );
}

/// Spectra asked for a family's content (it has none, or not the latest).
pub async fn upload_requested(journal: &Arc<Journal>, deployment: &str, credential: &str, request: &ClaimedPayloadUpload) -> anyhow::Result<bool> {
    let (Some(one), Some(grant)) = (here(), grant(journal, &request.grant_id)) else { return Ok(false) };
    if !one.running() {
        return Ok(false);
    }
    let mut state = one.lock_for_person().await;
    let scan = scan(&one, &grant).await?;
    let Some(family) = scan.family(&request.local_resource_id).cloned() else { return Ok(false) };
    let recovering = recovering_pages(journal, one.started.elapsed() < write_recovery_window(), epoch_millis())?;
    if family_is_recovering(&family, &recovering) {
        return Ok(false);
    }
    // Many of these come together when works move online: the page is read
    // as it is, never rendered to bring its pictures down.
    let package = export(&one, &mut state, &family, false, true, || false).await?;
    upload_resource_payload(deployment, credential, &request.replica_id, package.bytes, &package.revision, FAMILY_MEDIA_TYPE).await?;
    log_page_sent(journal, &grant, &family);
    let mut loaded: HashSet<String> = read_json(journal, &loaded_key(&grant.id));
    loaded.insert(family.resource_id.clone());
    write_json(journal, &loaded_key(&grant.id), &loaded);
    state.settled.remove(&grant.id);
    Ok(true)
}

/// The step journal of one write, saved after every step.
struct JournalSteps {
    journal: Arc<Journal>,
    key: String,
    steps: StoredSteps,
}

impl StepJournal for JournalSteps {
    fn step_result(&self, step_id: &str) -> Option<String> {
        self.steps.step_result(step_id)
    }
    fn record_step(&mut self, step_id: &str, result: &str) -> Result<(), OneNoteError> {
        self.steps.record_step(step_id, result)?;
        let unavailable = || OneNoteError::Busy("The Bridge could not save its write checkpoint.".into());
        let encoded = serde_json::to_string(&self.steps).map_err(|_| unavailable())?;
        self.journal.set_config(&self.key, &encoded).map_err(|_| unavailable())
    }
}

/// Applies a change-set write. `Ok(false)` parks it (waiting), as for files.
pub async fn process_write(
    journal: &Arc<Journal>,
    deployment: &str,
    credential: &str,
    request: ClaimedWrite,
) -> anyhow::Result<bool> {
    let complete = |outcome: &'static str, revision: Option<String>, error: Option<(String, String)>| {
        let request = request.clone();
        async move {
            crate::complete_claimed_write(
                deployment,
                credential,
                journal,
                &request,
                outcome,
                revision.as_deref(),
                error.as_ref().map(|(code, message)| (code.as_str(), message.as_str())),
            )
            .await
            .map(|told| told.is_some())
        }
    };
    let Some(grant) = grant(journal, &request.grant_id) else {
        complete("failed", None, Some(("target-unavailable".into(), "This notebook is no longer synced on this computer.".into()))).await?;
        return Ok(true);
    };
    if !request.is_change_set() {
        complete("failed", None, Some(("onenote-changeset-invalid".into(), "OneNote takes changes, not whole files.".into()))).await?;
        return Ok(true);
    }
    let Some(one) = here() else {
        complete("waiting", None, Some(("onenote-unavailable".into(), "OneNote is not available on this computer.".into()))).await?;
        return Ok(false);
    };
    if !one.running() && one.start().is_err() {
        complete("waiting", None, Some(("onenote-closed".into(), "Waiting for OneNote…".into()))).await?;
        return Ok(false);
    }
    crate::record_write_progress(journal, "downloading-payload", Some(&request), None);
    let change_set = match crate::download_write_payload(&request.payload_url).await {
        Ok(bytes) => bytes,
        Err((_, message)) => {
            complete("waiting", None, Some(("payload-download-failed".into(), message))).await?;
            return Ok(false);
        }
    };
    use sha2::Digest;
    if hex::encode(sha2::Sha256::digest(&change_set)) != request.content_hash {
        complete("failed", None, Some(("payload-hash-mismatch".into(), "The change did not arrive intact.".into()))).await?;
        return Ok(true);
    }
    let mut state = one.lock_for_person().await;
    let scan = scan(&one, &grant).await;
    let steps_key = steps_key(&request.request_id);
    let mut steps: StoredSteps = read_json(journal, &steps_key);
    let family = match scan {
        Ok(scan) => scan.family(&request.local_resource_id).cloned(),
        Err(error) => {
            drop(state);
            return park_or_fail(&complete, &error.into()).await;
        }
    };
    let Some(family) = family else {
        complete("conflicted", None, Some(("externally-deleted".into(), "The page was removed in OneNote.".into()))).await?;
        return Ok(true);
    };
    let recovery_until = epoch_millis() + write_recovery_window().as_millis();
    steps.record_step(WRITE_RECOVERY_UNTIL, &recovery_until.to_string())?;
    journal.set_config(&steps_key, &serde_json::to_string(&steps)?)?;
    crate::record_write_progress(journal, "applying", Some(&request), None);
    let mut exporter = state.exporter.take().unwrap_or_else(new_exporter);
    // Verifying a write uses the current package without rendering it. A
    // cloud image should never block a change to an unrelated outline.
    exporter.background = true;
    // The guard compares with the page as it is, not as OneNote last dated it.
    exporter.fresh = true;
    let (notebook, key, base) = (grant.notebook_id.clone(), grant.root_key.clone(), request.base_revision.clone());
    let mut step_journal = JournalSteps { journal: journal.clone(), key: steps_key, steps };
    let applied_family = family.clone();
    let (exporter, step_journal, result) = one
        .blocking(move |api| {
            let result = apply_write(api, &mut exporter, &notebook, &key, &applied_family, &base, &change_set, Guard::Utc, &mut step_journal);
            (exporter, step_journal, result)
        })
        .await;
    state.exporter = Some(exporter);
    state.settled.remove(&grant.id);
    drop(step_journal);
    match result {
        Ok(WriteOutcome::Verified { package, resource_id, title }) => {
            crate::record_write_progress(journal, "readback-upload", Some(&request), None);
            let staged = stage_payload(deployment, credential, &request.replica_id, package.bytes, &package.revision, FAMILY_MEDIA_TYPE).await?;
            write_json(journal, &readback_key(&request.request_id), &staged);
            // What Spectra now holds for this family, so the next pass does
            // not announce the write back as a change made in OneNote.
            let mut reported: Reported = read_json(journal, &reported_key(&grant.id));
            reported.0.insert(resource_id.clone(), (format!("{}|{}", family.relative_path, package.revision), family.section_id.clone()));
            write_json(journal, &reported_key(&grant.id), &reported);
            drop(state);
            complete("verified", Some(package.revision), None).await?;
            let title = title.replace(char::is_control, " ");
            crate::log_sync_in(
                journal,
                Some(&grant.id),
                Some(&family.relative_path),
                &grant.label,
                "fromSpectra",
                &format!("Saved to OneNote: {title}"),
            );
            Ok(true)
        }
        Ok(WriteOutcome::Stale { package }) => {
            drop(state);
            // Spectra takes in what changed in OneNote first; the write is
            // rebuilt from there, so nobody is asked to choose.
            upload_resource_payload(deployment, credential, &request.replica_id, package.bytes, &package.revision, FAMILY_MEDIA_TYPE).await?;
            log_page_sent(journal, &grant, &family);
            complete("conflicted", Some(package.revision), Some(("stale-revision".into(), "The page changed in OneNote first.".into()))).await?;
            Ok(true)
        }
        Err(error) => {
            drop(state);
            park_or_fail(&complete, &error).await
        }
    }
}

async fn park_or_fail<F, Fut>(complete: &F, error: &provider::WriteError) -> anyhow::Result<bool>
where
    F: Fn(&'static str, Option<String>, Option<(String, String)>) -> Fut,
    Fut: std::future::Future<Output = anyhow::Result<bool>>,
{
    let message = match error {
        provider::WriteError::OneNote(error) => person_message(error),
        provider::WriteError::Invalid(_) => "Spectra could not turn this change into OneNote content.".into(),
    };
    if error.is_transient() {
        complete("waiting", None, Some((error.code().into(), message))).await?;
        Ok(false)
    } else {
        complete("failed", None, Some((error.code().into(), message))).await?;
        Ok(true)
    }
}

/// Renaming or deleting a page family from Spectra. Moving between sections
/// is done in OneNote.
pub async fn process_structure(
    journal: &Arc<Journal>,
    deployment: &str,
    credential: &str,
    request: &ClaimedFsRequest,
) -> anyhow::Result<()> {
    let finish = |outcome: &'static str, path: Option<String>, error: Option<(&'static str, String)>| async move {
        crate::complete_claimed_structure(
            deployment,
            credential,
            journal,
            request,
            outcome,
            path.as_deref(),
            error.as_ref().map(|(code, message)| (*code, message.as_str())),
        )
        .await
    };
    let (Some(one), Some(grant)) = (here(), grant(journal, &request.grant_id)) else {
        return finish("failed", None, Some(("grant-unavailable", "This notebook is no longer synced on this computer.".into()))).await;
    };
    if !one.running() && one.start().is_err() {
        return finish("waiting", None, Some(("onenote-closed", "Waiting for OneNote…".into()))).await;
    }
    let mut state = one.lock_for_person().await;
    let found = match scan(&one, &grant).await {
        Ok(scan) => scan.family(&request.local_resource_id).cloned(),
        Err(error) => {
            drop(state);
            let outcome = if error.is_transient() { "waiting" } else { "failed" };
            return finish(outcome, None, Some((error.code(), person_message(&error)))).await;
        }
    };
    let Some(family) = found else {
        drop(state);
        return finish("conflicted", None, Some(("externally-deleted", "The page was removed in OneNote.".into()))).await;
    };
    state.settled.remove(&grant.id);
    let expected = request.base_revision.clone();
    let mut exporter = state.exporter.take().unwrap_or_else(new_exporter);
    exporter.background = true;
    exporter.fresh = true;
    let read_family = family.clone();
    let (exporter, current) = one.blocking(move |api| {
        let current = exporter.export(api, &read_family);
        (exporter, current)
    }).await;
    state.exporter = Some(exporter);
    let times = match current {
        Ok(package) if expected.as_deref() == Some(package.revision.as_str()) => package.page_times,
        Ok(_) => {
            drop(state);
            return finish("conflicted", None, Some(("stale-revision", "The page changed in OneNote first.".into()))).await;
        }
        Err(error) => {
            drop(state);
            let outcome = if error.is_transient() { "waiting" } else { "failed" };
            return finish(outcome, None, Some((error.code(), person_message(&error)))).await;
        }
    };
    let result = match request.kind.as_str() {
        "delete" => {
            let family = family.clone();
            one.blocking(move |api| delete_family(api, &family, &times)).await.map(|_| None)
        }
        "rename" | "move" => {
            let target = request.target_relative_path.clone().unwrap_or_default();
            let parent = |path: &str| path.rsplit_once('/').map(|(parent, _)| parent.to_owned()).unwrap_or_default();
            if parent(&target) != parent(&family.relative_path) {
                drop(state);
                return finish("failed", None, Some(("onenote-move-unsupported", "Move pages between sections in OneNote.".into()))).await;
            }
            let title = target
                .rsplit('/')
                .next()
                .unwrap_or_default()
                .trim_end_matches(".onepage")
                .trim()
                .to_owned();
            if title.is_empty() {
                drop(state);
                return finish("failed", None, Some(("structure-operation-failed", "A page needs a title.".into()))).await;
            }
            let family = family.clone();
            one.blocking(move |api| {
                let time = times.get(family.root_id()).ok_or(OneNoteError::Changed)?;
                retitle_family(api, &family, &title, time)
            }).await.map(|_| Some(target))
        }
        _ => Err(OneNoteError::Refused("unknown structure operation".into())),
    };
    drop(state);
    match result {
        Ok(path) => finish("verified", path, None).await,
        Err(OneNoteError::Changed) => finish("conflicted", None, Some(("stale-revision", "The page changed in OneNote first.".into()))).await,
        Err(error) if error.is_transient() => finish("waiting", None, Some((error.code(), person_message(&error)))).await,
        Err(error) => finish("failed", None, Some((error.code(), person_message(&error)))).await,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stale_acknowledgement_keeps_the_write_checkpoint_for_the_next_claim() {
        let journal = Journal::in_memory().unwrap();
        let request = "scratch-write";
        let steps = steps_key(request);
        let readback = readback_key(request);
        journal.set_configs(&[(&steps, "checkpoint"), (&readback, "readback")]).unwrap();

        acknowledged(&journal, request, &WriteCompletion {
            state: "pending".into(), ignored: true, reason: Some("stale-claim".into()),
        });
        assert_eq!(journal.config(&steps).unwrap().as_deref(), Some("checkpoint"));
        assert_eq!(journal.config(&readback).unwrap().as_deref(), Some("readback"));

        acknowledged(&journal, request, &WriteCompletion {
            state: "verified".into(), ignored: false, reason: None,
        });
        assert!(journal.config(&steps).unwrap().is_none());
        assert!(journal.config(&readback).unwrap().is_none());
    }

    #[test]
    fn discovery_waits_for_recent_checkpoints_and_recovers_legacy_steps_on_startup() {
        let journal = Journal::in_memory().unwrap();
        let recent = serde_json::json!({"$pages": "[\"first\",\"second\"]", (WRITE_RECOVERY_UNTIL): "1000"});
        let legacy = serde_json::json!({"$pages": "[\"legacy\"]"});
        journal.set_config(&steps_key("recent"), &recent.to_string()).unwrap();
        journal.set_config(&steps_key("legacy"), &legacy.to_string()).unwrap();
        assert_eq!(recovering_pages(&journal, false, 999).unwrap(), HashSet::from(["first".into(), "second".into()]));
        assert!(recovering_pages(&journal, false, 1000).unwrap().is_empty());
        assert_eq!(recovering_pages(&journal, true, 1000).unwrap(), HashSet::from(["first".into(), "second".into(), "legacy".into()]));
    }
}
