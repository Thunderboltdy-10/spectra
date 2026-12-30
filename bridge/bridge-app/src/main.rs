#![cfg_attr(windows, windows_subsystem = "windows")]
#![allow(clippy::too_many_arguments, clippy::type_complexity)]

mod at_work;
mod desktop;
#[cfg(target_os = "macos")]
mod mac;
mod onenote_sync;
mod overlay;
mod page_bridge;
mod pairing_work;
mod polling;
mod watch_pace;

use sha2::Digest;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Arc, Mutex};

use pairing_work::PairingWork;
use watch_pace::{Pacing, TICK};
use polling::{PollResult, PollScheduler, PollWake, WaitResult};
use spectra_bridge_core::edition;
use spectra_bridge_core::folder_rules::KeptAsIsGate;
use spectra_bridge_core::fs::{
    FsError, Grant, GrantRegistry, SafeWriter, SyncedFile, WriteRequest, resolve_write_target,
};
use spectra_bridge_core::identity::{AdoptionCandidate, adopt, distinct_resource_id, local_resource_id};
use spectra_bridge_core::journal::{Journal, NativeAckItem, OpState, ResourceRecord};
use spectra_bridge_core::platform::{HostPlatform, OsFileIdentity, Platform};
use spectra_bridge_core::activity::{Way, moving};
use spectra_bridge_core::protocol::{
    LocalActivity, LocalControlSnapshot, LocalMountStatus, LocalOfficeFile, NotIncludedFile, PairingOffer, SyncLogEntry,
};
use spectra_bridge_core::retry::bridge_mount_repair_delay_ms;
use spectra_bridge_core::server::{BroughtIn, FilesSelected, LocalBridgeControl, ServerState, serve};
use spectra_bridge_core::sync::{
    Backoff, ClaimPrecondition, ClaimedFsRequest, ClaimedPayloadUpload, ClaimedWrite, CloudRefused,
    SignalNow, UploadHeld, WorkClaims,
    DeliveredChange, DeviceHealthReport, DiscoveredRegistration, DiscoveredResource,
    MAX_NATIVE_PAYLOAD_BYTES, QueuedChangeEnvelope, ReplicaMigrationPage, ReportedChange,
    ClaimedFolderOp, ReportedFolder, WriteCompletion, complete_folder_op, report_folders,
    complete_fs_request_with_claim, complete_write_with_claim, detach_mount,
    disconnect_self, discover_resources_page, drain_cloud_queue_holding, exchange_pairing, inspect_write_target,
    migrate_cloud_replica_page, refresh_structure_claim, refresh_write_claim, register_mount,
    report_health, report_missing_resources, resume_pairing, set_mount_availability,
    upload_is_over, upload_resource_payload,
};
use spectra_bridge_core::{cloud_gate, uploads};
use spectra_bridge_core::watcher::{
    MountWatcher, ScanEntry, StabilityTracker, WatcherConfig, file_held_by_office,
    is_held_back_conflict_copy, is_office_lock_file, is_online_only, is_provider_conflict_copy,
    office_lock_exists, office_lock_paths, relative_key, reusable_hash, scan_selection,
    stable_file_snapshot,
};
use futures_util::StreamExt;
use tauri::Manager;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tauri_plugin_updater::UpdaterExt;

struct BridgeRuntime {
    grants: Arc<GrantRegistry>,
    journal: Arc<Journal>,
    active_mount_syncs: ActiveMountSyncs,
}

#[derive(Default)]
struct MountSyncs {
    mounts: Mutex<HashSet<String>>,
    pairing: PairingWork,
}

type ActiveMountSyncs = Arc<MountSyncs>;

impl MountSyncs {
    /// A pass over this folder runs now.
    fn running(&self, grant_id: &str) -> bool {
        self.mounts.lock().unwrap_or_else(std::sync::PoisonError::into_inner).contains(grant_id)
    }
}

/// Reading and hashing a folder takes as long as it takes: the other work of
/// this thread moves over meanwhile.
fn heavy<T>(work: impl FnOnce() -> T) -> T {
    match tokio::runtime::Handle::try_current().map(|handle| handle.runtime_flavor()) {
        Ok(tokio::runtime::RuntimeFlavor::MultiThread) => tokio::task::block_in_place(work),
        _ => work(),
    }
}

/// A page that timed out or was too big for one transaction is safely
/// replayable because resource discovery resolves by stable device/resource
/// identity. Split it in halves, at most twice (100 → 25), so each part can
/// commit on its own; never fan a failing backend into a retry storm.
async fn discover_resources_page_with_timeout_split(
    deployment: &str,
    credential: &str,
    mount_id: &str,
    resources: &[DiscoveredResource],
) -> anyhow::Result<Vec<DiscoveredRegistration>> {
    discover_split(deployment, credential, mount_id, resources, 2, &RefusedAlone::default()).await
}

/// Files refused each by itself in one pass over a folder. One that Spectra
/// can't take is set aside so the others go on; when it refuses anything it is
/// given, the pass stops instead of asking file by file.
#[derive(Default)]
struct RefusedAlone {
    in_a_row: std::sync::atomic::AtomicU32,
    in_all: std::sync::atomic::AtomicU32,
}

const REFUSED_IN_A_ROW: u32 = 3;
const REFUSED_IN_A_PASS: u32 = 20;
const REFUSED_ALONE: &str = "refused-alone";

impl RefusedAlone {
    fn accepts(&self) {
        self.in_a_row.store(0, std::sync::atomic::Ordering::Relaxed);
    }

    /// Whether what was refused may be about one file, and is worth finding.
    fn may_be_one_file(&self, error: &anyhow::Error) -> bool {
        use std::sync::atomic::Ordering;
        error.downcast_ref::<CloudRefused>().is_some_and(|CloudRefused(message)| {
            !uploads::refused_for_now(message) && !message.contains("MOUNT_") && !message.contains("DISCOVERY_")
        }) && self.in_a_row.load(Ordering::Relaxed) < REFUSED_IN_A_ROW
            && self.in_all.load(Ordering::Relaxed) < REFUSED_IN_A_PASS
    }

    fn set_aside(&self) -> DiscoveredRegistration {
        use std::sync::atomic::Ordering;
        self.in_a_row.fetch_add(1, Ordering::Relaxed);
        self.in_all.fetch_add(1, Ordering::Relaxed);
        DiscoveredRegistration {
            work_id: None,
            replica_id: None,
            revision: None,
            payload_hash: None,
            needs_payload: false,
            skipped: true,
            reason: Some(REFUSED_ALONE.into()),
        }
    }
}

fn too_big_for_one_page(error: &anyhow::Error) -> bool {
    let words = format!("{error:#}").to_ascii_lowercase();
    ["request timed out", "too many", "too large", "limit", "timed out"].iter().any(|said| words.contains(said))
}

fn discover_split<'a>(
    deployment: &'a str,
    credential: &'a str,
    mount_id: &'a str,
    resources: &'a [DiscoveredResource],
    splits_left: u8,
    refused: &'a RefusedAlone,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = anyhow::Result<Vec<DiscoveredRegistration>>> + Send + 'a>> {
    Box::pin(async move {
        match discover_resources_page(deployment, credential, mount_id, resources).await {
            Ok(registrations) => {
                refused.accepts();
                Ok(registrations)
            }
            Err(error) if resources.len() > 1 && splits_left > 0 && too_big_for_one_page(&error) => {
                let middle = resources.len() / 2;
                let mut registrations = discover_split(deployment, credential, mount_id, &resources[..middle], splits_left - 1, refused).await?;
                registrations.extend(discover_split(deployment, credential, mount_id, &resources[middle..], splits_left - 1, refused).await?);
                Ok(registrations)
            }
            Err(error) if refused.may_be_one_file(&error) => {
                if resources.len() == 1 {
                    eprintln!("[sync] Spectra can't take one file as it is: {error:#}");
                    return Ok(vec![refused.set_aside()]);
                }
                let middle = resources.len() / 2;
                let mut registrations = discover_split(deployment, credential, mount_id, &resources[..middle], splits_left, refused).await?;
                registrations.extend(discover_split(deployment, credential, mount_id, &resources[middle..], splits_left, refused).await?);
                Ok(registrations)
            }
            Err(error) => Err(error),
        }
    })
}

fn record_write_progress(
    journal: &Journal,
    stage: &str,
    request: Option<&ClaimedWrite>,
    detail: Option<&str>,
) {
    let recorded_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let value = serde_json::json!({
        "stage": stage,
        "requestId": request.map(|value| value.request_id.as_str()),
        "claimGeneration": request.and_then(|value| value.claim_generation),
        "detail": detail,
        "recordedAt": recorded_at,
    });
    let _ = journal.set_config("write_worker_progress", &value.to_string());
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum MountSyncOutcome {
    Completed,
    RetryScheduled,
    AlreadyRunning,
    /// The folder is paused: nothing was scanned or sent. It is scanned again
    /// once it resumes.
    Paused,
}

fn retain_current_mounts(
    reconciled: &mut HashSet<String>,
    current_mount_ids: impl IntoIterator<Item = String>,
) {
    let current_mount_ids = current_mount_ids.into_iter().collect::<HashSet<_>>();
    reconciled.retain(|mount_id| current_mount_ids.contains(mount_id));
}

/// A paused folder holds its changes, and a rename or move made while it was
/// paused may never reach the watcher's queue. Forgetting that the folder was
/// reconciled makes the first pass after Resume scan it in full (F20).
fn forget_paused_reconciles(
    reconciled: &mut HashSet<String>,
    all_paused: bool,
    paused_grants: &HashSet<String>,
) {
    if all_paused {
        reconciled.clear();
    } else {
        reconciled.retain(|grant_id| !paused_grants.contains(grant_id));
    }
}

struct ActiveMountSyncGuard {
    active_mount_syncs: ActiveMountSyncs,
    grant_id: String,
}

impl ActiveMountSyncGuard {
    fn acquire(active_mount_syncs: &ActiveMountSyncs, grant_id: &str) -> Option<Self> {
        let acquired = active_mount_syncs
            .mounts
            .lock()
            .expect("mount sync gate is not poisoned")
            .insert(grant_id.to_owned());
        acquired.then(|| Self {
            active_mount_syncs: active_mount_syncs.clone(),
            grant_id: grant_id.to_owned(),
        })
    }
}

impl Drop for ActiveMountSyncGuard {
    fn drop(&mut self) {
        match self.active_mount_syncs.mounts.lock() {
            Ok(mut active_mount_syncs) => {
                active_mount_syncs.remove(&self.grant_id);
            }
            Err(poisoned) => {
                poisoned.into_inner().remove(&self.grant_id);
            }
        }
    }
}

fn resolve_bridge_data_dir(
    isolated_runtime: Option<std::ffi::OsString>,
    app_data_dir: std::path::PathBuf,
) -> anyhow::Result<std::path::PathBuf> {
    let Some(path) = isolated_runtime else {
        return Ok(app_data_dir);
    };
    let path = std::path::PathBuf::from(path);
    anyhow::ensure!(
        path.is_absolute(),
        "SPECTRA_BRIDGE_DATA_DIR must be absolute"
    );
    Ok(path)
}

#[derive(Clone)]
struct SpectraLocalControl {
    app: tauri::AppHandle,
    state: Arc<ServerState>,
    grants: Arc<GrantRegistry>,
    journal: Arc<Journal>,
    wake: PollWake,
    active_mount_syncs: ActiveMountSyncs,
    selection_gate: Arc<tokio::sync::Mutex<()>>,
    /// The recent Office files last listed, by the handle the page was given.
    office_handles: Arc<Mutex<HashMap<String, OfficeTarget>>>,
    /// What searches of this computer found, by the handle the page was given.
    found: Arc<Mutex<HashMap<String, std::path::PathBuf>>>,
}

/// The connection that may search this computer: said yes to once, here.
const FIND_ALLOWED: &str = "find_allowed";
const FOUND_AT_MOST: usize = 40;
/// Handles stay good for a whole Add, not for ever.
const FOUND_KEPT: usize = 20_000;
const FOLDER_FILES_AT_MOST: usize = 2_000;
const COPY_AT_MOST: u64 = 100 * 1024 * 1024;

impl SpectraLocalControl {
    fn may_find(&self) -> bool {
        let device = self.journal.config("device_id").ok().flatten().filter(|id| !id.is_empty());
        device.is_some() && self.journal.config(FIND_ALLOWED).ok().flatten() == device
    }

    fn found_path(&self, handle: &str) -> Result<std::path::PathBuf, String> {
        if !self.may_find() {
            return Err("Allow Spectra to search this computer first.".into());
        }
        let path = self.found.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).get(handle).cloned();
        path.filter(|path| path.exists()).ok_or_else(|| "That isn't on this computer any more. Search for it again.".into())
    }

    fn hand_out(&self, paths: impl IntoIterator<Item = std::path::PathBuf>) -> Vec<String> {
        let mut found = self.found.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if found.len() > FOUND_KEPT {
            found.clear();
        }
        paths
            .into_iter()
            .map(|path| {
                let handle = spectra_bridge_core::office_recent::handle_for(&path.to_string_lossy());
                found.insert(handle.clone(), path);
                handle
            })
            .collect()
    }

    /// Syncing that starts again starts now; stopping it only needs a look.
    fn resumed_or_paused(&self, paused: bool) {
        if paused {
            self.wake.wake();
        } else {
            person_asked(&self.journal, &self.wake);
        }
    }

    fn office_target(&self, handle: &str) -> Result<OfficeTarget, String> {
        self.office_handles
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .get(handle)
            .cloned()
            .ok_or_else(|| "That list is out of date. Look again and choose the file once more.".to_string())
    }
}

/// Everything the Devices page does on this computer arrives here through the
/// local control API. Each change refreshes the tray at once.
#[async_trait::async_trait]
impl LocalBridgeControl for SpectraLocalControl {
    async fn auto_pair(&self, challenge: &str) -> Result<(), String> {
        let _selection = self
            .selection_gate
            .try_lock()
            .map_err(|_| "Finish the current connection or file selection first.".to_string())?;
        let offer = self
            .state
            .take_pairing_offer(challenge)
            .map_err(|error| error.to_string())?;
        let result = complete_pairing_offer(self, &offer).await;
        if result.is_ok() {
            mark_disconnected_here(&self.state, &self.journal, false);
            self.active_mount_syncs.pairing.resume();
            self.wake.wake_configuration();
            refresh_tray(&self.app);
        }
        result
    }

    async fn request_update(&self) -> Result<String, String> {
        request_bridge_update(&self.app).await
    }

    async fn restart_update(&self) -> Result<String, String> {
        restart_for_update(&self.app)
    }

    fn snapshot(&self) -> LocalControlSnapshot {
        control_snapshot(&self.grants, &self.journal)
    }

    async fn select_mount(&self) -> Result<Option<SyncedFile>, String> {
        let _selection = self
            .selection_gate
            .try_lock()
            .map_err(|_| "Finish the current connection or file selection first.".to_string())?;
        let result = select_mount_impl(
            &self.app,
            &self.grants,
            &self.journal,
            &self.wake,
            &self.active_mount_syncs,
        )
        .await;
        refresh_tray(&self.app);
        result
    }

    async fn select_files(&self) -> Result<FilesSelected, String> {
        let _selection = self
            .selection_gate
            .try_lock()
            .map_err(|_| "Finish the current connection or file selection first.".to_string())?;
        let result = select_files_impl(
            &self.app,
            &self.grants,
            &self.journal,
            &self.wake,
            &self.active_mount_syncs,
        )
        .await;
        refresh_tray(&self.app);
        result
    }

    async fn bring_in(&self, paths: &[String]) -> Result<Option<Vec<BroughtIn>>, String> {
        let _selection = self
            .selection_gate
            .try_lock()
            .map_err(|_| "Another question from Spectra is open on this computer. Answer that one first.".to_string())?;
        let result = bring_in_impl(
            paths,
            &self.app,
            &self.grants,
            &self.journal,
            &self.wake,
            &self.active_mount_syncs,
        )
        .await;
        refresh_tray(&self.app);
        result
    }

    async fn pick_code_folder(&self) -> Result<Option<std::path::PathBuf>, String> {
        let _selection = self
            .selection_gate
            .try_lock()
            .map_err(|_| "Finish the current connection or file selection first.".to_string())?;
        let (tx, rx) = tokio::sync::oneshot::channel();
        let owner = PickerOwner::new(&self.app);
        owner.file(&self.app).pick_folder(move |selection| {
            let _ = tx.send(selection);
        });
        let picked = rx.await.map_err(|_| "Folder picker closed before returning a selection".to_string())?;
        drop(owner);
        let Some(picked) = picked else { return Ok(None) };
        let path = spectra_bridge_core::code::folder::check(&picked.into_path().map_err(|error| error.to_string())?)?;
        let words = format!(
            "{}\n\nCodex and Claude will be able to read this folder, and change it when you let them. Settings and hooks in the folder itself also run. Only add a project you trust.",
            path.display()
        );
        Ok(agreed(&self.app, words, "Use this folder in Code?", "Use folder").await.then_some(path))
    }
    async fn allow_code_terminal(&self, folder: &std::path::Path) -> Result<bool, String> {
        let _selection = self
            .selection_gate
            .try_lock()
            .map_err(|_| "Finish the current connection or file selection first.".to_string())?;
        let words = format!(
            "{}\n\nCode will open your own command line here. What you type in it runs on this computer as you, without asking again. Codex and Claude can't use it.",
            folder.display()
        );
        Ok(agreed(&self.app, words, "Open a terminal in this project?", "Open terminal").await)
    }
    async fn allow_code_app(&self, folder: &std::path::Path, command: &str) -> Result<bool, String> {
        let _selection = self
            .selection_gate
            .try_lock()
            .map_err(|_| "Finish the current connection or file selection first.".to_string())?;
        let words = format!(
            "{}\n\nThis starts the project's app:\n{command}\n\nIt runs on this computer as you, and can do what any program you open can do. Only start a project you trust. Spectra won't ask again for this one.",
            folder.display()
        );
        Ok(agreed(&self.app, words, "Start this project's app?", "Start").await)
    }
    async fn allow_never_ask(&self, folder: &std::path::Path) -> Result<bool, String> {
        let _selection = self
            .selection_gate
            .try_lock()
            .map_err(|_| "Finish the current connection or file selection first.".to_string())?;
        let words = format!(
            "{}\n\nCodex and Claude won't ask you about anything in this project any more. They can delete files, install programs, open passwords and change things outside this folder, as you, on this computer.\n\nYou can turn this off in Spectra whenever you like.",
            folder.display()
        );
        Ok(agreed(&self.app, words, "Give Full access in this project?", "Give Full access").await)
    }
    async fn allow_full_access(&self) -> Result<bool, String> {
        let _selection = self
            .selection_gate
            .try_lock()
            .map_err(|_| "Finish the current connection or file selection first.".to_string())?;
        let words = "Codex and Claude will do what you allowed in Spectra's Settings, under Permissions, without asking you, in every code project on this computer. With Full access they can delete files, install programs, open passwords and change the computer itself, as you.\n\nYou can turn this off in Spectra whenever you like.".to_string();
        Ok(agreed(&self.app, words, "Give Full access on this computer?", "Give Full access").await)
    }
    async fn allow_code_device(&self, name: &str, number: &str) -> Result<bool, String> {
        let _selection = self
            .selection_gate
            .try_lock()
            .map_err(|_| "Another question from Spectra is open on the computer. Answer that one first.".to_string())?;
        let words = format!(
            "{name} is signed in to your Spectra account and shows the number {number}.\n\nIf you say yes, it can write to the AI in your projects, change their files, open a command line and start their apps, on this computer, as you.\n\nSay yes only if that device is yours and shows this same number. You can take it back in Spectra's Settings, under Permissions.",
        );
        Ok(agreed(&self.app, words, "Let this device use your computer?", "It’s mine, let it in").await)
    }
    async fn sync_named(&self, path: &str) -> Result<Option<SyncedFile>, String> {
        let _selection = self
            .selection_gate
            .try_lock()
            .map_err(|_| "Finish the current connection or file selection first.".to_string())?;
        let result = sync_named_impl(
            path,
            &self.app,
            &self.grants,
            &self.journal,
            &self.wake,
            &self.active_mount_syncs,
        )
        .await;
        refresh_tray(&self.app);
        result
    }

    async fn office_recent(&self) -> Result<serde_json::Value, String> {
        let grants = self.grants.device_grants();
        let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(std::path::PathBuf::from);
        let (handles, files, searching) = tokio::task::spawn_blocking(move || {
            let (older, searching) = spectra_bridge_core::office_recent::older::older_files(home.clone());
            let mut handles = HashMap::new();
            let mut files = Vec::new();
            for (app, items, open) in office_recent_items(older) {
                for item in items {
                    files.extend(office_recent_entry(app, item, &open, &grants, home.as_deref(), &mut handles));
                }
            }
            (handles, files, searching)
        })
        .await
        .map_err(|error| error.to_string())?;
        *self.office_handles.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = handles;
        // `searching`: older files are still being looked for; ask again in a moment.
        Ok(serde_json::json!({ "files": files, "searching": searching }))
    }

    async fn office_add(&self, handle: &str) -> Result<Option<String>, String> {
        let OfficeTarget::Local { path, .. } = self.office_target(handle)? else {
            return Err("That file is only online. Open it in Office before adding it.".into());
        };
        if !path.is_file() {
            return Err("That file isn't on this computer any more.".into());
        }
        let _selection = self
            .selection_gate
            .try_lock()
            .map_err(|_| "Finish the current connection or file selection first.".to_string())?;
        let result = add_files_at(&[path], &self.grants, &self.journal, &self.wake, &self.active_mount_syncs).map(|files| {
            files
                .added
                .into_iter()
                .chain(files.existing)
                .next()
                .map(|file| file.grant_id)
        });
        refresh_tray(&self.app);
        result
    }

    async fn find(&self, query: &str, covered: &[String]) -> Result<serde_json::Value, String> {
        use spectra_bridge_core::office_recent::{inside, same_path};
        if !self.may_find() {
            return Ok(serde_json::json!({ "allowed": false, "searching": false, "hits": [] }));
        }
        let (query, covered) = (query.to_owned(), covered.to_vec());
        let (hits, searching) = tokio::task::spawn_blocking(move || spectra_bridge_core::computer_index::search(&query, &covered, FOUND_AT_MOST))
            .await
            .map_err(|error| error.to_string())?;
        let grants = self.grants.device_grants();
        let handles = self.hand_out(hits.iter().map(|hit| hit.path.clone()));
        let hits: Vec<_> = hits
            .iter()
            .zip(handles)
            .map(|(hit, handle)| {
                let synced = grants.iter().find_map(|grant| match grant.selected_file() {
                    Some(file) => same_path(&grant.device_root().join(file), &hit.path).then(|| (grant.id.clone(), String::new())),
                    None if same_path(grant.device_root(), &hit.path) => Some((grant.id.clone(), String::new())),
                    None => inside(grant.device_root(), &hit.path).map(|relative| (grant.id.clone(), relative)),
                });
                serde_json::json!({
                    "handle": handle,
                    "name": hit.name,
                    "within": hit.within,
                    "folder": hit.folder,
                    "changedAt": hit.changed_at,
                    "size": hit.size,
                    "syncs": hit.folder || carries_native_payload(&native_format(&hit.path)),
                    "grantId": synced.as_ref().map(|(grant_id, _)| grant_id),
                    "relativePath": synced.as_ref().map(|(_, relative)| relative),
                })
            })
            .collect();
        Ok(serde_json::json!({ "allowed": true, "searching": searching, "hits": hits }))
    }

    async fn find_allow(&self, on: bool) -> Result<bool, String> {
        if !on {
            self.journal.delete_config(FIND_ALLOWED).map_err(|error| error.to_string())?;
            self.found.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).clear();
            spectra_bridge_core::computer_index::forget();
            return Ok(false);
        }
        if self.may_find() {
            return Ok(true);
        }
        let _selection = self
            .selection_gate
            .try_lock()
            .map_err(|_| "Finish the current connection or file selection first.".to_string())?;
        let words = "When you add something, Spectra can look for it by name in your own folders on this computer.

The list of names stays on this computer. A file only goes to Spectra when you add it. You can switch this off in Connections.";
        if !agreed(&self.app, words.into(), "Search this computer?", "Allow").await {
            return Ok(false);
        }
        let device = self
            .journal
            .config("device_id")
            .ok()
            .flatten()
            .filter(|id| !id.is_empty())
            .ok_or_else(|| "Connect this computer first.".to_string())?;
        self.journal.set_config(FIND_ALLOWED, &device).map_err(|error| error.to_string())?;
        spectra_bridge_core::computer_index::warm();
        Ok(true)
    }

    async fn find_add(&self, handle: &str) -> Result<SyncedFile, String> {
        let path = self.found_path(handle)?;
        let _selection = self.selection_gate.lock().await;
        let result = if path.is_dir() {
            add_folder_at(&path, &self.grants, &self.journal, &self.wake, &self.active_mount_syncs)
        } else {
            add_files_at(&[path], &self.grants, &self.journal, &self.wake, &self.active_mount_syncs)
                .and_then(|files| files.added.into_iter().chain(files.existing).next().ok_or_else(|| "That file couldn't be added.".to_string()))
        };
        refresh_tray(&self.app);
        result
    }

    async fn find_files(&self, handle: &str) -> Result<serde_json::Value, String> {
        let folder = self.found_path(handle)?;
        let (files, more) = tokio::task::spawn_blocking(move || spectra_bridge_core::computer_index::files_in(&folder, FOLDER_FILES_AT_MOST))
            .await
            .map_err(|error| error.to_string())?;
        let handles = self.hand_out(files.iter().map(|file| file.1.clone()));
        let files: Vec<_> = files.iter().zip(handles).map(|((path, _, size), handle)| serde_json::json!({ "handle": handle, "path": path, "size": size })).collect();
        Ok(serde_json::json!({ "files": files, "more": more }))
    }

    async fn find_read(&self, handle: &str) -> Result<Vec<u8>, String> {
        let path = self.found_path(handle)?;
        let size = tokio::fs::metadata(&path).await.map_err(|error| error.to_string())?.len();
        if size > COPY_AT_MOST {
            return Err("It is larger than 100 MB.".into());
        }
        tokio::fs::read(&path).await.map_err(|error| error.to_string())
    }

    async fn office_open(&self, handle: &str) -> Result<(), String> {
        let target = self.office_target(handle)?;
        match target {
            OfficeTarget::Local { app, path } => {
                let path = path.canonicalize().ok().filter(|path| path.is_file() && office_document_for(app, path))
                    .ok_or_else(|| "That Office file isn't on this computer any more.".to_string())?;
                open_office_document(app, &shell_path(&path))
            }
            OfficeTarget::Online { app, url } => {
                let uri = format!("ms-{app}:ofe|u|{url}");
                open_with_system(uri.as_ref())
            }
        }
        .map_err(|error| format!("Could not open the Office file: {error}"))
    }

    async fn open_notebook(&self, notebook_id: &str) -> Result<(), String> {
        onenote_sync::open_notebook(notebook_id).await
    }

    async fn retry_mount(&self, grant_id: &str) -> Result<(), String> {
        retry_mount_impl(
            grant_id,
            &self.grants,
            &self.journal,
            &self.wake,
            &self.active_mount_syncs,
        )
        .await
    }

    async fn remove_mount(&self, grant_id: &str) -> Result<(), String> {
        let result = remove_mount_impl(grant_id, &self.grants, &self.journal, &self.wake).await;
        refresh_tray(&self.app);
        result
    }

    async fn set_mount_paused(&self, grant_id: &str, paused: bool) -> Result<(), String> {
        set_mount_paused(&self.grants, &self.journal, grant_id, paused)?;
        self.resumed_or_paused(paused);
        refresh_tray(&self.app);
        Ok(())
    }

    async fn set_sync_paused(&self, paused: bool) -> Result<(), String> {
        set_sync_paused(&self.journal, paused)?;
        self.resumed_or_paused(paused);
        refresh_tray(&self.app);
        Ok(())
    }

    async fn open_logs(&self) -> Result<(), String> {
        open_sync_log(&self.app)
    }

    async fn open_file(&self, grant_id: &str, relative_path: &str) -> Result<(), String> {
        if onenote_sync::is_onenote_grant(&self.journal, grant_id) {
            return onenote_sync::open_family(&self.journal, grant_id, relative_path, None).await;
        }
        let path = local_document(&self.grants, grant_id, relative_path)?;
        if !opens_in_desktop_app(&path) {
            return Err("Spectra opens Office documents on this computer, not other files.".into());
        }
        open_with_system(shell_path(&path).as_os_str())
            .map_err(|error| format!("Could not open the file: {error}"))
    }

    async fn reveal_file(&self, grant_id: &str, relative_path: &str) -> Result<(), String> {
        if onenote_sync::is_onenote_grant(&self.journal, grant_id) {
            return onenote_sync::open_family(&self.journal, grant_id, relative_path, None).await;
        }
        let path = local_document(&self.grants, grant_id, relative_path)?;
        reveal_in_file_manager(&shell_path(&path))
            .map_err(|error| format!("Could not show the file in its folder: {error}"))
    }

    async fn onenote_notebooks(&self, start: bool) -> Result<serde_json::Value, String> {
        onenote_sync::notebooks(&self.journal, start).await
    }

    async fn open_onenote_page(&self, grant_id: &str, relative_path: &str, page_key: &str) -> Result<(), String> {
        onenote_sync::open_family(&self.journal, grant_id, relative_path, Some(page_key)).await
    }

    async fn onenote_contents(&self, notebook_id: &str) -> Result<serde_json::Value, String> {
        onenote_sync::contents(&self.journal, notebook_id).await
    }

    async fn select_onenote(
        &self,
        notebook_id: &str,
        choice: Option<spectra_bridge_core::onenote::provider::OneNoteChoice>,
    ) -> Result<String, String> {
        let _selection = self
            .selection_gate
            .try_lock()
            .map_err(|_| "Finish the current connection or file selection first.".to_string())?;
        let grant_id = onenote_sync::select(&self.journal, notebook_id, choice).await?;
        self.wake.wake();
        refresh_tray(&self.app);
        Ok(grant_id)
    }

    async fn open_notebook_link(&self, link: &str) -> Result<(), String> {
        onenote_sync::open_link(link).await
    }

    async fn unpair(&self) -> Result<(), String> {
        let _selection = self
            .selection_gate
            .try_lock()
            .map_err(|_| "Finish the current connection or file selection first.".to_string())?;
        // Spectra forgets this computer too, so it never stays listed as
        // connected. Best effort: offline, the key is forgotten here anyway
        // and Spectra lists the computer as offline.
        let leaving = self
            .journal
            .config("device_id")
            .ok()
            .flatten()
            .and_then(|device_id| HostPlatform.read_credential(&device_id).ok().flatten());
        if let (Some(credential), Ok(deployment)) = (leaving, deployment_url(&self.journal)) {
            let _ = tokio::time::timeout(
                std::time::Duration::from_secs(5),
                disconnect_self(&deployment, &credential),
            )
            .await;
        }
        unpair_this_computer(
            &self.grants,
            &self.journal,
            &self.active_mount_syncs.pairing,
        )?;
        self.state.forget_pairing();
        mark_disconnected_here(&self.state, &self.journal, true);
        self.wake.wake_configuration();
        refresh_tray(&self.app);
        Ok(())
    }
}

/* ---------------------------------------------------------------- local state */

const SYNC_PAUSED_KEY: &str = "sync_paused";
/// Set when this computer was disconnected on purpose; cleared by the next pairing.
const DISCONNECTED_HERE_KEY: &str = "disconnected_here";

fn mark_disconnected_here(state: &ServerState, journal: &Journal, disconnected: bool) {
    let _ = if disconnected {
        journal.set_config(DISCONNECTED_HERE_KEY, "1")
    } else {
        journal.delete_config(DISCONNECTED_HERE_KEY)
    };
    state.set_disconnected_here(disconnected);
}
const LAST_SYNC_KEY: &str = "last_sync_at";

fn mount_paused_key(grant_id: &str) -> String {
    format!("mount_paused:{grant_id}")
}

fn mount_synced_at_key(grant_id: &str) -> String {
    format!("mount_synced_at:{grant_id}")
}

/// How soon after a finished pass a reconnect may scan the same folder again.
const RESTORE_RESCAN_MIN_MS: u64 = 5 * 60 * 1000;

fn synced_within(journal: &Journal, grant_id: &str, window_ms: u64) -> bool {
    read_ms(journal, &mount_synced_at_key(grant_id))
        .is_some_and(|at| current_time_ms().saturating_sub(at) < window_ms)
}

fn set_flag(journal: &Journal, key: &str, on: bool) -> Result<(), String> {
    if on {
        journal.set_config(key, "true")
    } else {
        journal.delete_config(key)
    }
    .map_err(|error| error.to_string())
}

fn flag(journal: &Journal, key: &str) -> bool {
    journal.config(key).ok().flatten().as_deref() == Some("true")
}

/// Syncing is paused for every folder, from the tray or the Devices page.
fn sync_paused(journal: &Journal) -> bool {
    flag(journal, SYNC_PAUSED_KEY)
}

fn set_sync_paused(journal: &Journal, paused: bool) -> Result<(), String> {
    set_flag(journal, SYNC_PAUSED_KEY, paused)
}

/// The folders paused one by one. Their changes wait in the journal.
fn paused_mounts(grants: &GrantRegistry, journal: &Journal) -> HashSet<String> {
    grants
        .device_grants()
        .into_iter()
        .map(|grant| grant.id)
        .filter(|grant_id| flag(journal, &mount_paused_key(grant_id)))
        .collect()
}

/// Whether this folder holds its changes: syncing is paused for every folder,
/// or for this one.
fn folder_paused(journal: &Journal, grant_id: &str) -> bool {
    sync_paused(journal) || flag(journal, &mount_paused_key(grant_id))
}

fn set_mount_paused(
    grants: &GrantRegistry,
    journal: &Journal,
    grant_id: &str,
    paused: bool,
) -> Result<(), String> {
    if !grants
        .device_grants()
        .iter()
        .any(|grant| grant.id == grant_id)
        && !onenote_sync::is_onenote_grant(journal, grant_id)
    {
        return Err("This folder is no longer on this computer.".into());
    }
    set_flag(journal, &mount_paused_key(grant_id), paused)
}

fn read_ms(journal: &Journal, key: &str) -> Option<u64> {
    journal
        .config(key)
        .ok()
        .flatten()
        .and_then(|value| value.parse().ok())
}

/// A pass that finished cleanly: every active folder that is not paused is
/// up to date as of now.
fn record_clean_pass(
    grants: &GrantRegistry,
    journal: &Journal,
    paused_grants: &HashSet<String>,
    now: u64,
) {
    let _ = journal.set_config(LAST_SYNC_KEY, &now.to_string());
    for grant in grants.device_grants() {
        if paused_grants.contains(&grant.id) {
            continue;
        }
        let active = journal
            .config(&format!("mount_status:{}", grant.id))
            .ok()
            .flatten()
            .and_then(|value| serde_json::from_str::<serde_json::Value>(&value).ok())
            .is_some_and(|value| {
                value.get("state").and_then(|state| state.as_str()) == Some("active")
            });
        if active {
            let _ = journal.set_config(&mount_synced_at_key(&grant.id), &now.to_string());
        }
    }
}

/// The computer's name as its owner knows it.
fn this_device_name() -> String {
    static NAME: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    NAME.get_or_init(|| {
        #[cfg(target_os = "macos")]
        {
            if let Ok(output) = std::process::Command::new("scutil")
                .args(["--get", "ComputerName"])
                .output()
            {
                let name = String::from_utf8_lossy(&output.stdout).trim().to_owned();
                if output.status.success() && !name.is_empty() {
                    return name;
                }
            }
        }
        ["COMPUTERNAME", "HOSTNAME"]
            .iter()
            .find_map(|name| std::env::var(name).ok())
            .map(|name| name.trim().to_owned())
            .filter(|name| !name.is_empty())
            .unwrap_or_else(|| "This computer".into())
    })
    .clone()
}

/// "Documents › Biology": the folder and the one it sits in.
fn friendly_path(path: &std::path::Path) -> String {
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default();
    let parent = path
        .parent()
        .and_then(|parent| parent.file_name())
        .and_then(|parent| parent.to_str());
    match (parent, name) {
        (_, "") => path.display().to_string(),
        (Some(parent), name) => format!("{parent} \u{203a} {name}"),
        (None, name) => name.to_owned(),
    }
}

#[derive(Clone)]
enum OfficeTarget {
    Local { app: &'static str, path: std::path::PathBuf },
    Online { app: &'static str, url: String },
}

type OfficeShelf = (&'static str, Vec<spectra_bridge_core::office_recent::RecentItem>, HashSet<String>);

/// The files found on this computer that no recent list names, after those that do.
fn with_older(items: &mut Vec<spectra_bridge_core::office_recent::RecentItem>, found: Option<Vec<spectra_bridge_core::office_recent::older::OlderFile>>) {
    use spectra_bridge_core::office_recent::RecentItem;
    let mut listed: HashSet<_> = items.iter().map(|item| item.target.to_lowercase()).collect();
    for file in found.unwrap_or_default() {
        let target = file.path.to_string_lossy().into_owned();
        if listed.insert(target.to_lowercase()) {
            items.push(RecentItem { target, opened_at: file.opened_at, changed_at: file.changed_at });
        }
    }
}

/// Office's recent lists and open files for Word, PowerPoint and Excel, with
/// the older files found on this computer.
#[cfg(windows)]
fn office_recent_items(mut older: spectra_bridge_core::office_recent::older::OlderFiles) -> Vec<OfficeShelf> {
    use spectra_bridge_core::office_recent::{newest_unique, open_targets, parse_mru_item, RecentItem, OFFICE_APPS};
    use winreg::RegKey;
    use winreg::enums::HKEY_CURRENT_USER;
    let user = RegKey::predef(HKEY_CURRENT_USER);
    let read_list = |key: &RegKey, into: &mut Vec<_>| {
        for (name, _) in key.enum_values().flatten() {
            if !name.starts_with("Item") {
                continue;
            }
            if let Some(item) = key.get_value::<String, _>(&name).ok().as_deref().and_then(parse_mru_item) {
                into.push(item);
            }
        }
    };
    OFFICE_APPS
        .iter()
        .map(|(id, key_name)| {
            let mut items = Vec::new();
            if let Ok(app) = user.open_subkey(format!("Software\\Microsoft\\Office\\16.0\\{key_name}")) {
                if let Ok(list) = app.open_subkey("File MRU") {
                    read_list(&list, &mut items);
                }
                // Signed in to Office, each account keeps its own list.
                if let Ok(users) = app.open_subkey("User MRU") {
                    for account in users.enum_keys().flatten() {
                        if let Ok(list) = users.open_subkey(format!("{account}\\File MRU")) {
                            read_list(&list, &mut items);
                        }
                    }
                }
            }
            let mut items = newest_unique(items);
            let mut listed: HashSet<_> = items.iter().map(|item| item.target.to_lowercase()).collect();
            let mut open = HashSet::new();
            for target in open_targets(id) {
                let key = target.to_lowercase();
                open.insert(key.clone());
                if listed.insert(key) {
                    items.push(RecentItem::opened(target, None));
                }
            }
            with_older(&mut items, older.remove(id));
            (*id, items, open)
        })
        .collect()
}

#[cfg(not(windows))]
fn office_recent_items(mut older: spectra_bridge_core::office_recent::older::OlderFiles) -> Vec<OfficeShelf> {
    spectra_bridge_core::office_recent::OFFICE_APPS
        .iter()
        .map(|(id, _)| {
            let mut items = Vec::new();
            with_older(&mut items, older.remove(id));
            (*id, items, HashSet::new())
        })
        .collect()
}

/// One recent file as the Devices page sees it: no path, only a handle.
fn office_recent_entry(
    app: &'static str,
    item: spectra_bridge_core::office_recent::RecentItem,
    open: &HashSet<String>,
    grants: &[Grant],
    home: Option<&std::path::Path>,
    handles: &mut HashMap<String, OfficeTarget>,
) -> Option<serde_json::Value> {
    use spectra_bridge_core::office_recent::{handle_for, inside, is_web_target, plain_place, same_path, web_name};
    let handle = handle_for(&item.target);
    let is_open = open.contains(&item.target.to_lowercase());
    if is_web_target(&item.target) {
        let url = reqwest::Url::parse(&item.target).ok()?;
        if url.host_str().is_none() || !url.username().is_empty() || url.password().is_some() || item.target.contains('|') {
            return None;
        }
        handles.insert(handle.clone(), OfficeTarget::Online { app, url: url.to_string() });
        return Some(serde_json::json!({
            "app": app,
            "name": web_name(&item.target).unwrap_or_else(|| "A file in OneDrive".into()),
            "place": "OneDrive or SharePoint",
            "openedAt": item.opened_at,
        "changedAt": item.changed_at,
            "handle": handle,
            "local": false,
            "open": is_open,
        }));
    }
    let path = std::path::PathBuf::from(&item.target);
    let name = path.file_name().and_then(|name| name.to_str()).unwrap_or(&item.target).to_owned();
    let synced = grants.iter().find_map(|grant| match grant.selected_file() {
        Some(file) => same_path(&grant.device_root().join(file), &path).then(|| (grant.id.clone(), name.clone())),
        None => inside(grant.device_root(), &path).map(|relative| (grant.id.clone(), relative)),
    });
    // A file since deleted or moved is no longer worth offering.
    if !path.is_absolute() || !office_document_for(app, &path) || !path.is_file() {
        return None;
    }
    let is_open = is_open || office_lock_exists(&path);
    handles.insert(handle.clone(), OfficeTarget::Local { app, path: path.clone() });
    Some(serde_json::json!({
        "app": app,
        "name": name,
        "place": plain_place(&path, home),
        "openedAt": item.opened_at,
        "changedAt": item.changed_at,
        "handle": handle,
        "local": true,
        "open": is_open,
        "grantId": synced.as_ref().map(|(grant_id, _)| grant_id),
        "relativePath": synced.as_ref().map(|(_, relative)| relative),
    }))
}

/// The files Office holds open right now in the selected folders.
fn office_files(grants: &GrantRegistry, journal: &Journal) -> Vec<LocalOfficeFile> {
    let grants = grants.device_grants();
    let mut files = Vec::new();
    for (key, _) in journal.config_prefix("lock_held:").unwrap_or_default() {
        let held = key.trim_start_matches("lock_held:");
        let Some(grant) = grants
            .iter()
            .find(|grant| held.starts_with(&format!("{}:", grant.id)))
        else {
            continue;
        };
        let Ok(Some(resource)) = journal.resource_by_id(&held[grant.id.len() + 1..]) else {
            continue;
        };
        let name = resource
            .path_key
            .rsplit('/')
            .next()
            .unwrap_or(&resource.path_key)
            .to_owned();
        files.push(LocalOfficeFile {
            folder: grant.label.clone(),
            name,
        });
    }
    files.sort_by(|left, right| (&left.folder, &left.name).cmp(&(&right.folder, &right.name)));
    files.dedup();
    files
}

fn control_snapshot(grants: &GrantRegistry, journal: &Journal) -> LocalControlSnapshot {
    LocalControlSnapshot {
        device_name: this_device_name(),
        paused: sync_paused(journal),
        last_sync_at: read_ms(journal, LAST_SYNC_KEY),
        mounts: mount_views(grants, journal),
        office_files: office_files(grants, journal),
        sync_log: read_sync_log(journal).into_iter().rev().take(100).collect(),
        activity: current_activity(grants, journal),
        update_note: journal.config(UPDATE_NOTE_KEY).ok().flatten(),
        onenote: onenote_sync::local_status(),
    }
}

/// How many changes waiting their turn are named.
const QUEUED_LISTED: usize = 60;

/// The files moving now, and those waiting to be sent with why they wait.
fn current_activity(grants: &GrantRegistry, journal: &Journal) -> Vec<LocalActivity> {
    let mut activity = spectra_bridge_core::activity::running();
    let paused = sync_paused(journal);
    let paused_grants = paused_mounts(grants, journal);
    let labels = grants
        .device_grants()
        .into_iter()
        .map(|grant| (grant.id, grant.label))
        .collect::<HashMap<_, _>>();
    let now = current_time_ms();
    for item in journal.queue_ahead(QUEUED_LISTED).unwrap_or_default() {
        let Ok(envelope) = serde_json::from_str::<QueuedChangeEnvelope>(&item.payload) else {
            continue;
        };
        let Some(path) = envelope.change.relative_path.as_deref().filter(|_| envelope.change.op == "upsert") else {
            continue;
        };
        let path = path.replace('\\', "/");
        if activity
            .iter()
            .any(|job| job.grant_id.as_deref() == Some(envelope.grant_id.as_str()) && job.path == path)
        {
            continue;
        }
        let Some(folder) = labels.get(&envelope.grant_id) else {
            continue;
        };
        let due = item.available_at.max(0) as u64;
        let reason = if paused || paused_grants.contains(&envelope.grant_id) {
            "Paused"
        } else if item.attempts > 0 && due > now {
            "Trying again soon"
        } else {
            "Waiting its turn"
        };
        activity.push(LocalActivity {
            id: format!("queue-{}", item.id),
            grant_id: Some(envelope.grant_id.clone()),
            folder: folder.clone(),
            path,
            direction: "toSpectra".into(),
            phase: "queued".into(),
            reason: Some(reason.into()),
            started_at: (due > now).then_some(due),
        });
    }
    activity
}

/// When something waiting here is next worth a pass: a change to send (not
/// one a paused folder holds) or an acknowledgement.
fn next_outbound_at(journal: &Journal, paused_grants: &HashSet<String>) -> Option<u64> {
    let change = journal
        .queue_ahead(200)
        .unwrap_or_default()
        .into_iter()
        .filter(|item| {
            paused_grants.is_empty()
                || !serde_json::from_str::<QueuedChangeEnvelope>(&item.payload)
                    .is_ok_and(|envelope| paused_grants.contains(&envelope.grant_id))
        })
        .map(|item| item.available_at)
        .next();
    let acknowledgement = journal.next_native_ack_at().ok().flatten();
    change.into_iter().chain(acknowledgement).min().map(|at| at.max(0) as u64)
}

/// What the journal keeps for one folder, forgotten when the folder goes.
fn forget_mount_config(journal: &Journal, grant_id: &str) -> Result<(), String> {
    for prefix in [
        "mount:",
        "file-mount:",
        "mount_status:",
        "mount_double_sync:",
        "cloud_mount:",
        "mount_paused:",
        "mount_synced_at:",
        "mount_left_out:",
        "aside_chosen:",
        "aside_told:",
        "mount_waiting:",
        "mount_repair_retry:",
        "mount_quick_recheck:",
        "mount_pass:",
    ] {
        journal
            .delete_config(&format!("{prefix}{grant_id}"))
            .map_err(|error| error.to_string())?;
    }
    journal
        .end_pass(grant_id, true)
        .map_err(|error| error.to_string())
}

/// Unpairing forgets this computer's key, its folders and the browser
/// session, and stops syncing. The files in the folders stay where they are.
fn unpair_this_computer(
    grants: &GrantRegistry,
    journal: &Journal,
    pairing: &PairingWork,
) -> Result<(), String> {
    if let Some(device_id) = journal
        .config("device_id")
        .map_err(|error| error.to_string())?
    {
        HostPlatform
            .delete_credential(&device_id)
            .map_err(|error| format!("Couldn't forget this computer's key: {error}"))?;
    }
    pairing.retire();
    for grant in grants.device_grants() {
        grants.remove(&grant.id);
        forget_mount_config(journal, &grant.id)?;
    }
    for grant in onenote_sync::grants(journal) {
        forget_mount_config(journal, &grant.id)?;
    }
    onenote_sync::forget_all(journal);
    // Unavailable or differently bound selections may not be in the registry.
    // Forget their persisted permissions too, so a later repair cannot revive them.
    for prefix in ["mount:", "file-mount:"] {
        for (key, _) in journal
            .config_prefix(prefix)
            .map_err(|error| error.to_string())?
        {
            let (_, id) = key.split_once(':').expect("persisted grant prefix");
            forget_mount_config(journal, id)?;
        }
    }
    for key in [
        "device_id",
        "browser_origin",
        "browser_session_token",
        "browser_sessions",
        "work_account",
        SYNC_PAUSED_KEY,
        LAST_SYNC_KEY,
        "replica_migration_complete",
        "replica_migration_dry_run",
        "replica_migration_cutover",
        "replica_migration_verify",
    ] {
        journal
            .delete_config(key)
            .map_err(|error| error.to_string())?;
    }
    journal
        .retire_pairing_work()
        .map_err(|error| error.to_string())?;
    Ok(())
}

/* ---------------------------------------------------------------- health */

const HEALTH_REPORT_INTERVAL: std::time::Duration = std::time::Duration::from_secs(15 * 60);

/// What this computer tells Spectra about itself, so the Devices page on any
/// other device can show it. The problem is a stable code; Spectra words it.
fn health_report(grants: &GrantRegistry, journal: &Journal, paused: bool) -> DeviceHealthReport {
    let mounts = mount_views(grants, journal);
    let active = || mounts.iter().filter(|mount| !mount.paused);
    // A folder that can't be reached comes first; then one waiting for its
    // next try, so another device doesn't read this computer as all done.
    // A notebook waiting only for OneNote to open has nothing to retry.
    let problem = active()
        .find_map(|mount| match mount.state.as_str() {
            "unavailable" => Some(("folder-unavailable", mount)),
            "error" => Some(("folder-error", mount)),
            _ => None,
        })
        .or_else(|| {
            active()
                .find(|mount| mount.state == "waiting" && !mount.detail.to_ascii_lowercase().contains("onenote is closed"))
                .map(|mount| ("folder-waiting", mount))
        });
    DeviceHealthReport {
        paused,
        folders: mounts.len(),
        providers: onenote_sync::providers(),
        programs: spectra_bridge_core::agent_relay::programs_now(),
        problem: problem.map(|(code, _)| code.to_owned()),
        // Only the folder's own name leaves the computer, as it already does
        // when the folder is registered; its parents stay local.
        problem_folder: problem.map(|(_, mount)| mount.label.clone()),
        last_sync_at: read_ms(journal, LAST_SYNC_KEY),
    }
}

/// Sends a report when the state changes, and every 15 minutes otherwise so the
/// page knows when this computer was last seen.
#[derive(Default)]
struct HealthReporter {
    last: Option<(DeviceHealthReport, std::time::Instant)>,
}

impl HealthReporter {
    fn due(&self, report: &DeviceHealthReport, now: std::time::Instant) -> bool {
        match &self.last {
            None => true,
            Some((last, sent_at)) => {
                (
                    last.paused,
                    last.folders,
                    &last.problem,
                    &last.problem_folder,
                    &last.providers,
                    &last.programs,
                ) != (
                    report.paused,
                    report.folders,
                    &report.problem,
                    &report.problem_folder,
                    &report.providers,
                    &report.programs,
                ) || now.saturating_duration_since(*sent_at) >= HEALTH_REPORT_INTERVAL
            }
        }
    }

    /// Report on the next pass whatever changed: a cloud call was refused as
    /// if this computer had been removed, and the report is what confirms it.
    fn recheck(&mut self) {
        self.last = None;
    }

    fn sent(&mut self, report: DeviceHealthReport) {
        self.last = Some((report, std::time::Instant::now()));
    }
}

/* ---------------------------------------------------------------- tray */

const TRAY_ID: &str = "spectra-bridge";
const TRAY_REFRESH: std::time::Duration = std::time::Duration::from_secs(5);
/// The tray waits a few missed polls before it calls the cloud unreachable.
const TRAY_CLOUD_GRACE_MS: u64 = 45_000;

/// The state dot on the tray prism (docs/product/DEVICES.md).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TrayDot {
    None,
    Grey,
    Orange,
    Red,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct TrayView {
    dot: TrayDot,
    tooltip: String,
}

fn folder_count(count: usize) -> String {
    match count {
        0 => "No folders yet".into(),
        1 => "1 folder".into(),
        count => format!("{count} folders"),
    }
}

/// Tray tooltips are short (Windows keeps 127 characters).
fn short_label(label: &str) -> String {
    if label.chars().count() > 32 {
        format!("{}\u{2026}", label.chars().take(31).collect::<String>())
    } else {
        label.to_owned()
    }
}

/// What the tray says, in plain words, and which dot it shows: none when
/// connected, grey when disconnected or paused, orange when it needs the
/// person, red for a problem.
fn tray_view(paired: bool, connected: bool, paused: bool, mounts: &[LocalMountStatus]) -> TrayView {
    if !paired {
        return TrayView {
            dot: TrayDot::Orange,
            tooltip: "Spectra \u{b7} Not connected yet".into(),
        };
    }
    if paused {
        return TrayView {
            dot: TrayDot::Grey,
            tooltip: format!(
                "Spectra \u{b7} Paused \u{b7} {}",
                folder_count(mounts.len())
            ),
        };
    }
    let problems = mounts
        .iter()
        .filter(|mount| !mount.paused && matches!(mount.state.as_str(), "error" | "unavailable"))
        .collect::<Vec<_>>();
    match problems.as_slice() {
        [] => {}
        [only] => {
            return TrayView {
                dot: TrayDot::Red,
                tooltip: format!(
                    "Spectra \u{b7} Problem with {}",
                    short_label(&only.label)
                ),
            };
        }
        many => {
            return TrayView {
                dot: TrayDot::Red,
                tooltip: format!("Spectra \u{b7} Problem with {} folders", many.len()),
            };
        }
    }
    if !connected {
        return TrayView {
            dot: TrayDot::Grey,
            tooltip: "Spectra \u{b7} Disconnected".into(),
        };
    }
    TrayView {
        dot: TrayDot::None,
        tooltip: format!(
            "Spectra \u{b7} Connected \u{b7} {}",
            folder_count(mounts.len())
        ),
    }
}

/// The icon pixels for the display scale: 16 px at 100 percent.
fn tray_icon_size(scale_factor: f64) -> u32 {
    (16.0 * scale_factor.clamp(1.0, 2.0)).round() as u32
}

macro_rules! tray_png {
    ($theme:literal, $dot:literal, $size:literal) => {
        include_bytes!(concat!(
            "../icons/tray/",
            $theme,
            "-",
            $dot,
            "-",
            $size,
            ".png"
        )) as &[u8]
    };
}

macro_rules! tray_png_by_size {
    ($theme:literal, $dot:literal, $size:expr) => {
        match $size {
            0..=17 => tray_png!($theme, $dot, 16),
            18..=21 => tray_png!($theme, $dot, 20),
            22..=27 => tray_png!($theme, $dot, 24),
            _ => tray_png!($theme, $dot, 32),
        }
    };
}

macro_rules! tray_png_by_dot {
    ($theme:literal, $dot:expr, $size:expr) => {
        match $dot {
            TrayDot::None => tray_png_by_size!($theme, "none", $size),
            TrayDot::Grey => tray_png_by_size!($theme, "grey", $size),
            TrayDot::Orange => tray_png_by_size!($theme, "orange", $size),
            TrayDot::Red => tray_png_by_size!($theme, "red", $size),
        }
    };
}

/// The prism tray icons, generated from the app's prism renderer by
/// scripts/generate-bridge-tray-icons.ts (npm run icons:bridge).
fn tray_icon_png(light_taskbar: bool, dot: TrayDot, size: u32) -> &'static [u8] {
    if light_taskbar {
        tray_png_by_dot!("light", dot, size)
    } else {
        tray_png_by_dot!("dark", dot, size)
    }
}

/// The tray icon; the development app's is turned to another colour so the two
/// are told apart at a glance.
fn tray_image(light_taskbar: bool, dot: TrayDot, size: u32) -> tauri::Result<tauri::image::Image<'static>> {
    let image = tauri::image::Image::from_bytes(tray_icon_png(light_taskbar, dot, size))?;
    if !edition::DEVELOPMENT {
        return Ok(image);
    }
    let (width, height) = (image.width(), image.height());
    Ok(tauri::image::Image::new_owned(development_colours(image.rgba()), width, height))
}

fn development_colours(rgba: &[u8]) -> Vec<u8> {
    rgba.chunks_exact(4).flat_map(|pixel| [pixel[2], pixel[0], pixel[1], pixel[3]]).collect()
}

#[cfg(windows)]
fn taskbar_is_light() -> bool {
    use winreg::RegKey;
    use winreg::enums::HKEY_CURRENT_USER;
    RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize")
        .and_then(|key| key.get_value::<u32, _>("SystemUsesLightTheme"))
        .map(|value| value == 1)
        .unwrap_or(false)
}

#[cfg(target_os = "macos")]
fn taskbar_is_light() -> bool {
    static CACHE: Mutex<Option<(std::time::Instant, bool)>> = Mutex::new(None);
    let mut cache = CACHE
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some((checked_at, light)) = *cache
        && checked_at.elapsed() < std::time::Duration::from_secs(60)
    {
        return light;
    }
    let light = std::process::Command::new("defaults")
        .args(["read", "-g", "AppleInterfaceStyle"])
        .output()
        .map(|output| !String::from_utf8_lossy(&output.stdout).contains("Dark"))
        .unwrap_or(false);
    *cache = Some((std::time::Instant::now(), light));
    light
}

#[cfg(all(unix, not(target_os = "macos")))]
fn taskbar_is_light() -> bool {
    false
}

struct TrayHandles {
    account: MenuItem<tauri::Wry>,
    pause: MenuItem<tauri::Wry>,
    shown: Mutex<Option<(TrayView, bool, u32, bool, String)>>,
}

/// The tray's first line: which Spectra account this computer serves.
fn tray_account_line(paired: bool, name: Option<&str>) -> String {
    match (paired, name.map(str::trim).filter(|name| !name.is_empty())) {
        (false, _) => "Not connected to Spectra".into(),
        (true, Some(name)) => format!("Connected as {name}"),
        (true, None) => "Connected to Spectra".into(),
    }
}

/// Brings the tray icon, tooltip and Pause/Resume item up to date.
fn refresh_tray(app: &tauri::AppHandle) {
    let (Some(handles), Some(runtime), Some(state)) = (
        app.try_state::<TrayHandles>(),
        app.try_state::<BridgeRuntime>(),
        app.try_state::<Arc<ServerState>>(),
    ) else {
        return;
    };
    let paused = sync_paused(&runtime.journal);
    let view = tray_view(
        state.is_paired(),
        state.cloud_seen_within(TRAY_CLOUD_GRACE_MS),
        paused,
        &mount_views(&runtime.grants, &runtime.journal),
    );
    let light = taskbar_is_light();
    let scale = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|monitor| monitor.scale_factor())
        .unwrap_or(1.0);
    let account = tray_account_line(
        state.is_paired(),
        runtime
            .journal
            .config("account_name")
            .ok()
            .flatten()
            .as_deref(),
    );
    let next = (view, light, tray_icon_size(scale), paused, account);
    let mut shown = handles
        .shown
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if shown.as_ref() == Some(&next) {
        return;
    }
    let (view, light, size, paused, account) = &next;
    let _ = handles.account.set_text(account);
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        if let Ok(icon) = tray_image(*light, view.dot, *size) {
            let _ = tray.set_icon(Some(icon));
        }
        let _ = tray.set_tooltip(Some(view.tooltip.replacen("Spectra", edition::NAME, 1)));
    }
    let _ = handles.pause.set_text(if *paused {
        "Resume syncing"
    } else {
        "Pause syncing"
    });
    *shown = Some(next);
}


/// Which Spectra the app window shows: the one this computer is paired with,
/// else the first deployed origin the build serves.
fn desktop_site(app: &tauri::AppHandle) -> Option<desktop::DesktopSite> {
    let state = app.try_state::<Arc<ServerState>>()?;
    let origins = state.origins();
    let paired = app
        .try_state::<BridgeRuntime>()
        .and_then(|runtime| runtime.journal.config("browser_origin").ok().flatten())
        .filter(|origin| state.origin_allowed(origin));
    let origin = paired.or_else(|| state.primary_origin())?;
    let mut all = origins;
    if !all.contains(&origin) {
        all.push(origin.clone());
    }
    Some(desktop::DesktopSite { origin, origins: all })
}

/// Opens the Spectra window, at `path` when given (such as `/devices`).
fn open_spectra(app: &tauri::AppHandle, path: Option<&str>) {
    let Some(runtime) = app.try_state::<BridgeRuntime>() else { return };
    let journal = runtime.journal.clone();
    // Someone is here: a Spectra that could not be used is tried again now.
    if let Ok(Some(deployment)) = journal.config("deployment_url") {
        cloud_gate::reopen(&deployment);
    }
    match desktop_site(app) {
        Some(site) => desktop::open(app, journal, site, path),
        None => record_runtime_error(
            &journal,
            "Could not open Spectra",
            &"this build has no Spectra address",
        ),
    }
}

#[cfg(windows)]
const WINDOWS_CREATE_NO_WINDOW: u32 = 0x08000000;

/// Release builds receive the public deployment/origin configuration from the
/// manually-dispatched release workflow. Local development and friend-Mac
/// testing can still override these values at process launch. Keeping the
/// fallback at the app boundary means the bridge never silently returns to a
/// localhost deployment when it is launched by an installer/autostart entry.
/// A release Bridge serves only what it was built for: the baked value wins
/// over anything in the environment. A debug build may be pointed elsewhere.
fn embedded_setting(running: Option<String>, baked: Option<&str>, debug: bool) -> Option<String> {
    if debug {
        running.or_else(|| baked.map(str::to_owned))
    } else {
        baked.map(str::to_owned)
    }
}

fn configure_embedded_release_environment() {
    for (name, baked) in [
        ("SPECTRA_CONVEX_URL", option_env!("SPECTRA_CONVEX_URL")),
        ("SPECTRA_ORIGINS", option_env!("SPECTRA_ORIGINS")),
    ] {
        let running = std::env::var(name).ok();
        // Rust 2024 makes process-wide environment mutation explicit.
        // This runs before Tauri starts any worker or plugin thread.
        match embedded_setting(running, baked, cfg!(debug_assertions)) {
            Some(value) => unsafe { std::env::set_var(name, value) },
            None => unsafe { std::env::remove_var(name) },
        }
    }
    // The development app keeps its data with the local stack it was built for.
    if edition::DEVELOPMENT
        && std::env::var_os("SPECTRA_BRIDGE_DATA_DIR").is_none()
        && let Some(folder) = option_env!("SPECTRA_BRIDGE_DATA_DIR")
    {
        unsafe { std::env::set_var("SPECTRA_BRIDGE_DATA_DIR", folder) };
    }
}

fn record_process_start() {
    let Some(directory) = bridge_log_directory() else {
        return;
    };
    if std::fs::create_dir_all(&directory).is_err() {
        return;
    }
    use std::io::Write;
    if let Ok(mut log) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(directory.join("startup.log"))
    {
        let source = if std::env::args().any(|argument| argument == "--autostart") {
            "autostart"
        } else {
            "interactive"
        };
        let _ = writeln!(
            log,
            "{:?} {source} process started",
            std::time::SystemTime::now()
        );
    }
}

/// Crashes this close together stop the app starting itself again, so a crash
/// on start can never turn into a loop.
const CRASH_WINDOW_SECS: u64 = 15 * 60;
const CRASHES_BEFORE_STOPPING: usize = 3;

/// The crash times still inside the window, and whether one more may start the app again.
fn crash_restart_allowed(log: &str, now: u64) -> (Vec<u64>, bool) {
    let recent: Vec<u64> = log
        .lines()
        .filter_map(|line| line.split_whitespace().next()?.parse::<u64>().ok())
        .filter(|at| now.saturating_sub(*at) < CRASH_WINDOW_SECS)
        .collect();
    let allowed = recent.len() + 1 < CRASHES_BEFORE_STOPPING;
    (recent, allowed)
}

/// A crash ends the app, and with it syncing: it starts again by itself,
/// quietly, unless it keeps crashing. Panics in background tasks don't end
/// the app (they are caught where they happen), so only the main thread's count.
fn restart_after_crash() {
    if spectra_bridge_core::development_build() || std::env::var_os("SPECTRA_BRIDGE_DATA_DIR").is_some() {
        return;
    }
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        previous(info);
        if std::thread::current().name() != Some("main") {
            return;
        }
        let Some(directory) = bridge_log_directory() else {
            return;
        };
        let _ = std::fs::create_dir_all(&directory);
        let path = directory.join("crashes.log");
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|elapsed| elapsed.as_secs())
            .unwrap_or(0);
        let (recent, allowed) = crash_restart_allowed(&std::fs::read_to_string(&path).unwrap_or_default(), now);
        let mut log: String = recent.iter().map(|at| format!("{at}\n")).collect();
        let about = info.to_string().replace(['\n', '\r'], " ");
        log.push_str(&format!("{now} {}\n", about.chars().take(400).collect::<String>()));
        let _ = std::fs::write(&path, log);
        if !allowed {
            return;
        }
        if let Ok(exe) = std::env::current_exe() {
            let _ = std::process::Command::new(exe).args(["--autostart", "--after-crash"]).spawn();
        }
    }));
}

fn bridge_log_directory() -> Option<std::path::PathBuf> {
    #[cfg(windows)]
    {
        return std::env::var_os("APPDATA")
            .map(std::path::PathBuf::from)
            .map(|base| base.join(edition::IDENTIFIER));
    }
    #[cfg(target_os = "macos")]
    {
        return std::env::var_os("HOME")
            .map(std::path::PathBuf::from)
            .map(|home| home.join("Library/Application Support").join(edition::IDENTIFIER));
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        return std::env::var_os("HOME")
            .map(std::path::PathBuf::from)
            .map(|home| home.join(".local/share").join(edition::IDENTIFIER));
    }
    #[allow(unreachable_code)]
    None
}

const SYNC_LOG_KEY: &str = "sync_log";
const SYNC_LOG_LIMIT: usize = 300;

fn read_sync_log(journal: &Journal) -> Vec<SyncLogEntry> {
    journal
        .config(SYNC_LOG_KEY)
        .ok()
        .flatten()
        .and_then(|value| serde_json::from_str(&value).ok())
        .unwrap_or_default()
}

/// The local record for Devices and the tray's "Show sync log", with the
/// selection and file when known. Consecutive repeats share one line.
fn log_sync_in(
    journal: &Journal,
    grant_id: Option<&str>,
    path: Option<&str>,
    folder: &str,
    kind: &str,
    detail: &str,
) {
    static LOG_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _lock = LOG_LOCK.lock().unwrap_or_else(|error| error.into_inner());
    let mut entries = read_sync_log(journal);
    let now = current_time_ms();
    let detail = detail.chars().take(400).collect::<String>();
    let grant_id = grant_id.map(str::to_owned);
    let path = path.map(|path| path.replace('\\', "/"));
    match entries.last_mut() {
        Some(last)
            if last.folder == folder
                && last.kind == kind
                && last.detail == detail
                && last.grant_id == grant_id
                && last.path == path =>
        {
            last.at = now;
            last.repeats = last.repeats.saturating_add(1);
        }
        _ => entries.push(SyncLogEntry {
            at: now,
            folder: folder.to_owned(),
            kind: kind.to_owned(),
            detail,
            repeats: 0,
            grant_id,
            path,
        }),
    }
    if entries.len() > SYNC_LOG_LIMIT {
        entries.drain(..entries.len() - SYNC_LOG_LIMIT);
    }
    if let Ok(value) = serde_json::to_string(&entries) {
        let _ = journal.set_config(SYNC_LOG_KEY, &value);
    }
}

fn grant_label(grants: &GrantRegistry, grant_id: &str) -> String {
    grants
        .device_grants()
        .into_iter()
        .find(|grant| grant.id == grant_id)
        .map(|grant| grant.label)
        .unwrap_or_else(|| "A folder".to_owned())
}

/// The sync log as a person reads it, written beside Bridge's logs and opened.
fn open_sync_log(app: &tauri::AppHandle) -> Result<(), String> {
    let runtime = app
        .try_state::<BridgeRuntime>()
        .ok_or_else(|| "Spectra is still starting".to_string())?;
    let dir = app.path().app_log_dir().map_err(|error| error.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let path = dir.join("Spectra sync log.txt");
    let mut text = format!(
        "Spectra {} sync log (Bridge), newest first. Times are UTC.\n\n",
        spectra_bridge_core::app_version()
    );
    for entry in read_sync_log(&runtime.journal).iter().rev() {
        let again = if entry.repeats > 0 {
            format!(" (and {} more times since)", entry.repeats)
        } else {
            String::new()
        };
        text.push_str(&format!(
            "{}  {}  {}{again}\n",
            utc_minute(entry.at),
            entry.folder,
            entry.detail
        ));
    }
    std::fs::write(&path, text).map_err(|error| error.to_string())?;
    open_with_system(path.as_os_str()).map_err(|error| error.to_string())
}

/// "2026-11-18 16:35" from Unix milliseconds, without a date library.
fn utc_minute(ms: u64) -> String {
    let secs = ms / 1000;
    let days = (secs / 86_400) as i64;
    let (hour, minute) = ((secs % 86_400) / 3600, (secs % 3600) / 60);
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02} {hour:02}:{minute:02}")
}

/// What happened to the artifacts kept on this computer, beside the folders' lines.
fn log_works(journal: &Journal, event: spectra_bridge_core::work_keeper::KeeperEvent) {
    use spectra_bridge_core::work_keeper::KeeperEvent::*;
    let some = |count: i64| if count == 1 { "1 artifact".to_owned() } else { format!("{count} artifacts") };
    let (kind, detail) = match event {
        CameHere(count) => ("fromSpectra", format!("Moved {} to this computer", some(count as i64))),
        WentOnline(count) => ("toSpectra", format!("Moved {} online", some(count as i64))),
        BackedUp(count) => ("toSpectra", format!("Backed up {}", some(count))),
        Trouble(error) => ("error", format!("Moving or backing up artifacts stopped: {error}")),
    };
    log_sync_in(journal, None, None, "Your artifacts", kind, &detail);
}

fn record_runtime_error(journal: &Journal, context: &str, error: &dyn std::fmt::Display) {
    let detail = format!("{context}: {error}");
    let bounded = detail.chars().take(1_000).collect::<String>();
    let _ = journal.set_config("last_runtime_error", &bounded);
}

fn mount_views(grants: &GrantRegistry, journal: &Journal) -> Vec<LocalMountStatus> {
    grants
        .device_grants()
        .into_iter()
        .map(|grant| {
            let grant_id = grant.id.clone();
            let value = journal
                .config(&format!("mount_status:{}", grant.id))
                .ok()
                .flatten()
                .and_then(|value| serde_json::from_str::<serde_json::Value>(&value).ok())
                .unwrap_or_else(|| serde_json::json!({}));
            let double_sync_risk = journal
                .config(&format!("mount_double_sync:{}", grant.id))
                .ok()
                .flatten()
                .as_deref()
                == Some("true");
            let base_detail = value
                .get("detail")
                .and_then(|v| v.as_str())
                .unwrap_or("Selected on this device");
            let detail = if double_sync_risk {
                format!(
                    "{base_detail} Provider-managed folder detected; conflict windows may be wider."
                )
            } else {
                base_detail.to_owned()
            };
            LocalMountStatus {
                friendly_path: friendly_path(&grant.selection_path()),
                selection_kind: Some(
                    if grant.selected_file().is_some() {
                        "file"
                    } else {
                        "folder"
                    }
                    .into(),
                ),
                paused: flag(journal, &mount_paused_key(&grant.id)),
                last_sync_at: read_ms(journal, &mount_synced_at_key(&grant.id)),
                id: grant.id,
                label: grant.label,
                state: value
                    .get("state")
                    .and_then(|v| v.as_str())
                    .unwrap_or("selected")
                    .to_owned(),
                detail,
                synced: value.get("synced").and_then(|v| v.as_u64()).unwrap_or(0) as usize,
                total: value.get("total").and_then(|v| v.as_u64()).unwrap_or(0) as usize,
                double_sync_risk,
                not_included: read_left_out(journal, &grant_id),
            }
        })
        .chain(onenote_sync::mount_views(journal))
        .collect()
}

fn set_mount_status(
    journal: &Journal,
    grant_id: &str,
    state: &str,
    detail: &str,
    synced: usize,
    total: usize,
) -> Result<(), String> {
    let key = format!("mount_status:{grant_id}");
    let status = serde_json::json!({ "state": state, "detail": detail, "synced": synced, "total": total }).to_string();
    // Asked every moment by the watchers, written only when it is news.
    if journal.config(&key).ok().flatten().as_deref() == Some(status.as_str()) {
        return Ok(());
    }
    journal.set_config(&key, &status).map_err(|error| error.to_string())
}

/// Names a file that is behind without taking the folder out of service: the
/// folder stays active and keeps its last known counts.
fn set_mount_file_note(journal: &Journal, grant_id: &str, detail: &str) -> Result<(), String> {
    let previous = journal
        .config(&format!("mount_status:{grant_id}"))
        .ok()
        .flatten()
        .and_then(|value| serde_json::from_str::<serde_json::Value>(&value).ok());
    let count = |key: &str| {
        previous
            .as_ref()
            .and_then(|value| value.get(key))
            .and_then(serde_json::Value::as_u64)
            .unwrap_or_default() as usize
    };
    set_mount_status(
        journal,
        grant_id,
        "active",
        detail,
        count("synced"),
        count("total"),
    )
}

#[derive(Debug, Clone, Copy, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct MountRepairRetry {
    attempts: u32,
    retry_at_ms: u64,
    /// When the wait was chosen, to notice a clock set back since.
    #[serde(default)]
    scheduled_at_ms: u64,
}

/// Passes in a row that left something undone before the next one waits
/// longer than a quarter of an hour: about two hours of trying.
const REPAIRS_CLOSE_TOGETHER: u32 = 12;
const LONGEST_REPAIR_WAIT_MS: u64 = 6 * 60 * 60 * 1_000;

/// A file that can't be read for days has its whole folder looked through a
/// few times a day, not every quarter of an hour. The file changing, Spectra
/// coming back or a person asking starts a pass at once, as before.
fn mount_repair_delay_ms(attempts: u32, grant_id: &str) -> u64 {
    let usual = bridge_mount_repair_delay_ms(attempts, grant_id);
    match attempts.checked_sub(REPAIRS_CLOSE_TOGETHER) {
        None | Some(0) => usual,
        Some(more) => usual.saturating_mul(1 << more.min(10)).min(LONGEST_REPAIR_WAIT_MS),
    }
}

const MOUNT_REPAIR_RETRY: &str = "mount_repair_retry:";

fn mount_repair_retry_key(grant_id: &str) -> String {
    format!("{MOUNT_REPAIR_RETRY}{grant_id}")
}

fn current_time_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn mount_waiting_key(grant_id: &str) -> String {
    format!("mount_waiting:{grant_id}")
}

/// Files the last pass named as open in Office or still uploading. When one of
/// them is free, the folder is checked again in a moment instead of keeping
/// "0 of 1" until the next repair or the six-hourly reconciliation (F11).
fn remember_waiting_files(journal: &Journal, grant_id: &str, paths: &[String]) {
    let key = mount_waiting_key(grant_id);
    if paths.is_empty() {
        let _ = journal.delete_config(&key);
    } else if let Ok(value) = serde_json::to_string(&paths.iter().take(200).collect::<Vec<_>>()) {
        let _ = journal.set_config(&key, &value);
    }
}

/// True when `relative` was waiting and is now free: the folder is rechecked
/// within a couple of seconds, once per waiting file.
fn recheck_when_waiting_file_frees(journal: &Journal, grant_id: &str, relative: &str) -> bool {
    let key = mount_waiting_key(grant_id);
    let Some(mut waiting) = journal
        .config(&key)
        .ok()
        .flatten()
        .and_then(|value| serde_json::from_str::<Vec<String>>(&value).ok())
    else {
        return false;
    };
    let before = waiting.len();
    let same = |path: &str| {
        path.replace('\\', "/")
            .eq_ignore_ascii_case(&relative.replace('\\', "/"))
    };
    waiting.retain(|path| !same(path));
    if waiting.len() == before {
        return false;
    }
    remember_waiting_files(journal, grant_id, &waiting);
    if !take_quick_recheck(journal, grant_id, current_time_ms()) {
        return false;
    }
    let retry_key = mount_repair_retry_key(grant_id);
    let attempts = journal
        .config(&retry_key)
        .ok()
        .flatten()
        .and_then(|value| serde_json::from_str::<MountRepairRetry>(&value).ok())
        .map(|retry| retry.attempts)
        .unwrap_or_default();
    let now = current_time_ms();
    let retry = MountRepairRetry { attempts, retry_at_ms: now.saturating_add(2_000), scheduled_at_ms: now };
    serde_json::to_string(&retry)
        .ok()
        .is_some_and(|value| journal.set_config(&retry_key, &value).is_ok())
}

/// Quick folder rechecks allowed per folder in each window. A file that keeps
/// changing while a pass leaves it waiting (still uploading, or rewritten by
/// another app) would otherwise recheck the whole folder every two seconds
/// for as long as it changes; past this, the normal repair schedule takes over.
const QUICK_RECHECKS_PER_WINDOW: u32 = 3;
const QUICK_RECHECK_WINDOW_MS: u64 = 10 * 60 * 1_000;

fn take_quick_recheck(journal: &Journal, grant_id: &str, now: u64) -> bool {
    let key = format!("mount_quick_recheck:{grant_id}");
    let (started, used) = journal
        .config(&key)
        .ok()
        .flatten()
        .and_then(|value| serde_json::from_str::<(u64, u32)>(&value).ok())
        .filter(|(started, _)| *started <= now && now - *started < QUICK_RECHECK_WINDOW_MS)
        .unwrap_or((now, 0));
    if used >= QUICK_RECHECKS_PER_WINDOW {
        return false;
    }
    serde_json::to_string(&(started, used + 1))
        .ok()
        .is_some_and(|value| journal.set_config(&key, &value).is_ok())
}

fn clear_mount_repair_retry(journal: &Journal, grant_id: &str) -> Result<(), String> {
    journal
        .delete_config(&mount_repair_retry_key(grant_id))
        .map_err(|error| error.to_string())
}

fn mount_repair_retry_due(journal: &Journal, grant_id: &str) -> bool {
    journal
        .config(&mount_repair_retry_key(grant_id))
        .ok()
        .flatten()
        .and_then(|value| serde_json::from_str::<MountRepairRetry>(&value).ok())
        .is_some_and(|retry| {
            let now = current_time_ms();
            // A due time beyond any repair delay was scheduled before the wall
            // clock was set back; do not wait out the size of the jump.
            if retry.scheduled_at_ms > 0 {
                return retry.retry_at_ms <= now
                    || retry.scheduled_at_ms > now.saturating_add(60_000)
                    || retry.retry_at_ms > now.saturating_add(LONGEST_REPAIR_WAIT_MS);
            }
            retry.retry_at_ms <= now
                || retry.retry_at_ms
                    > now.saturating_add(
                        spectra_bridge_core::retry::retry_schedule_horizon().as_millis() as u64,
                    )
        })
}

fn display_retry_delay(delay_ms: u64) -> String {
    if delay_ms < 60_000 {
        let seconds = delay_ms.saturating_add(999) / 1_000;
        format!("{seconds} seconds")
    } else if delay_ms > 90 * 60_000 {
        format!("{} hours", delay_ms.saturating_add(30 * 60_000) / (60 * 60_000))
    } else {
        let minutes = delay_ms.saturating_add(59_999) / 60_000;
        format!("{minutes} minutes")
    }
}

fn schedule_mount_repair_retry(
    journal: &Journal,
    grant_id: &str,
    detail: &str,
    synced: usize,
    total: usize,
) -> Result<u64, String> {
    let delay_ms = record_mount_repair_retry(journal, grant_id)?;
    let base_detail = detail.chars().take(500).collect::<String>();
    let status_detail = format!(
        "{base_detail} Automatic repair is scheduled in {}.",
        display_retry_delay(delay_ms),
    );
    set_mount_status(journal, grant_id, "waiting", &status_detail, synced, total)?;
    Ok(delay_ms)
}

/// Schedules the next full repair pass without touching the folder's status,
/// for a pass that synced the folder but left individual files behind.
fn record_mount_repair_retry(journal: &Journal, grant_id: &str) -> Result<u64, String> {
    let key = mount_repair_retry_key(grant_id);
    let previous = journal
        .config(&key)
        .map_err(|error| error.to_string())?
        .and_then(|value| serde_json::from_str::<MountRepairRetry>(&value).ok());
    let attempts = previous
        .map(|retry| retry.attempts)
        .unwrap_or_default()
        .saturating_add(1);
    let delay_ms = mount_repair_delay_ms(attempts, grant_id);
    let now = current_time_ms();
    let retry = MountRepairRetry { attempts, retry_at_ms: now.saturating_add(delay_ms), scheduled_at_ms: now };
    let value = serde_json::to_string(&retry).map_err(|error| error.to_string())?;
    journal
        .set_config(&key, &value)
        .map_err(|error| error.to_string())?;
    Ok(delay_ms)
}

fn mount_root_key(grant: &Grant) -> String {
    let normalized = grant
        .selection_path()
        .to_string_lossy()
        .trim_start_matches(r"\\?\")
        .replace('/', "\\")
        .to_ascii_lowercase();
    hex::encode(sha2::Sha256::digest(normalized.as_bytes()))
}

const UNKNOWN_DEPLOYMENT: &str = "Spectra for desktop does not know which Spectra to sync with yet. Connect this computer again from Devices in Spectra.";

fn configured_deployment_url(value: Option<String>) -> Result<String, String> {
    let url = value
        .map(|value| value.trim().trim_end_matches('/').to_owned())
        .filter(|value| !value.is_empty())
        .ok_or_else(|| UNKNOWN_DEPLOYMENT.to_string())?;
    let parsed = reqwest::Url::parse(&url).map_err(|_| {
        "Spectra's sync address must be a complete http:// or https:// URL.".to_string()
    })?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err(
            "Spectra's sync address must be a complete http:// or https:// URL.".to_string(),
        );
    }
    Ok(url)
}

/// Where this Bridge syncs. A launch override (`SPECTRA_CONVEX_URL`, set by
/// the local stack or baked into a release) wins; otherwise the deployment
/// learned from the Spectra page this computer paired with.
fn resolve_deployment_url(
    launch: Option<String>,
    stored: Option<String>,
) -> Result<String, String> {
    match launch.filter(|value| !value.trim().is_empty()) {
        Some(value) => configured_deployment_url(Some(value)),
        None => configured_deployment_url(stored),
    }
}

fn deployment_url(journal: &Journal) -> Result<String, String> {
    let stored = journal
        .config("deployment_url")
        .map_err(|error| error.to_string())?;
    let url = resolve_deployment_url(std::env::var("SPECTRA_CONVEX_URL").ok(), stored.clone())?;
    guard_paired_deployment(journal, &url)?;
    if stored.as_deref() != Some(url.as_str()) {
        journal
            .set_config("deployment_url", &url)
            .map_err(|error| error.to_string())?;
    }
    Ok(url)
}

/// Resolve an offer without changing the live pairing. Cancelled or failed
/// handshakes must leave the current sync destination intact.
fn deployment_for_offer(journal: &Journal, offer: &PairingOffer) -> Result<String, String> {
    resolve_pairing_deployment(
        journal,
        std::env::var("SPECTRA_CONVEX_URL").ok(),
        offer.deployment_url.clone(),
    )
}

fn resolve_pairing_deployment(
    journal: &Journal,
    launch: Option<String>,
    offered: Option<String>,
) -> Result<String, String> {
    let stored = journal
        .config("deployment_url")
        .map_err(|error| error.to_string())?;
    let url = resolve_deployment_url(launch, offered.or(stored))?;
    guard_paired_deployment(journal, &url)?;
    Ok(url)
}

fn guard_paired_deployment(journal: &Journal, proposed: &str) -> Result<(), String> {
    if journal
        .config("device_id")
        .map_err(|error| error.to_string())?
        .is_some()
    {
        let stored = journal
            .config("deployment_url")
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "This computer's original Spectra connection could not be identified. Choose Disconnect this computer from the Spectra menu near the clock (or in the menu bar on a Mac), then connect here. Your files will stay on this computer.".to_string())?;
        if reqwest::Url::parse(&stored).ok() != reqwest::Url::parse(proposed).ok() {
            return Err("This computer is connected to another Spectra. Choose Disconnect this computer from the Spectra menu near the clock (or in the menu bar on a Mac), then connect here. Your files will stay on this computer.".into());
        }
    }
    Ok(())
}

async fn run_replica_migration(
    journal: &Journal,
    deployment: &str,
    credential: &str,
) -> Result<(), String> {
    if journal
        .config("replica_migration_complete")
        .map_err(|error| error.to_string())?
        .is_some()
    {
        return Ok(());
    }

    async fn pass(
        deployment: &str,
        credential: &str,
        dry_run: bool,
    ) -> Result<ReplicaMigrationPage, String> {
        let mut cursor: Option<String> = None;
        let mut total = ReplicaMigrationPage::default();
        loop {
            let page =
                migrate_cloud_replica_page(deployment, credential, cursor.as_deref(), dry_run)
                    .await
                    .map_err(|error| error.to_string())?;
            total.scanned += page.scanned;
            total.missing += page.missing;
            total.inserted += page.inserted;
            total.duplicates += page.duplicates;
            total.local_only += page.local_only;
            if page.is_done {
                break;
            }
            cursor = page.continue_cursor;
        }
        total.is_done = true;
        Ok(total)
    }

    let dry_run = pass(deployment, credential, true).await?;
    journal
        .set_config(
            "replica_migration_dry_run",
            &serde_json::to_string(&dry_run).map_err(|error| error.to_string())?,
        )
        .map_err(|error| error.to_string())?;
    if dry_run.duplicates != 0.0 {
        return Err("replica migration found duplicate cloud replicas".into());
    }

    let cutover = pass(deployment, credential, false).await?;
    journal
        .set_config(
            "replica_migration_cutover",
            &serde_json::to_string(&cutover).map_err(|error| error.to_string())?,
        )
        .map_err(|error| error.to_string())?;

    let verify = pass(deployment, credential, true).await?;
    journal
        .set_config(
            "replica_migration_verify",
            &serde_json::to_string(&verify).map_err(|error| error.to_string())?,
        )
        .map_err(|error| error.to_string())?;
    if verify.missing != 0.0 || verify.duplicates != 0.0 {
        return Err("replica migration invariants did not hold".into());
    }
    journal
        .set_config("replica_migration_complete", "v1")
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn native_format(path: &std::path::Path) -> String {
    path.extension()
        .and_then(|value| value.to_str())
        .unwrap_or("file")
        .to_ascii_lowercase()
}

fn carries_native_payload(format: &str) -> bool {
    spectra_bridge_core::native_formats::carries_native_payload(format)
}

/// A file Spectra reads from the folder: an Office file that syncs both ways,
/// or a PDF or picture that comes in as it is (never written back).
fn travels_to_spectra(format: &str) -> bool {
    spectra_bridge_core::native_formats::travels_to_spectra(format)
}

/// The rules new PDFs and pictures of a folder pass, with what Spectra has of
/// it and the set-aside folders the person asked for.
fn kept_as_is_gate(grant: &Grant, journal: &Journal, records: &[ResourceRecord]) -> KeptAsIsGate {
    let inside = records
        .iter()
        .filter(|record| record.available && spectra_bridge_core::native_formats::is_kept_as_is(&native_format(std::path::Path::new(&record.path_key))))
        .map(|record| grant.device_root().join(&record.path_key));
    KeptAsIsGate::new(grant.device_root(), kept_as_is_count(records)).knowing(chosen_aside(journal, &grant.id), inside)
}

/// Set-aside folders the person asked for, as Spectra last said.
fn chosen_aside(journal: &Journal, grant_id: &str) -> Vec<String> {
    journal
        .config(&format!("aside_chosen:{grant_id}"))
        .ok()
        .flatten()
        .and_then(|value| serde_json::from_str(&value).ok())
        .unwrap_or_default()
}

/// Tells Spectra which folders stayed out, when that changed since last time
/// or some still wait for an answer. True when the person asked for one this
/// computer didn't know about: the folder is read again.
async fn report_aside_folders(
    journal: &Journal,
    grant: &Grant,
    deployment: &str,
    credential: &str,
    mount_id: &str,
    folders: &[spectra_bridge_core::folder_rules::AsideFolder],
    complete: bool,
) -> bool {
    let known = chosen_aside(journal, &grant.id);
    let told_key = format!("aside_told:{}", grant.id);
    let told = journal.config(&told_key).ok().flatten().is_some_and(|value| value == "true");
    if folders.is_empty() && !told {
        return false;
    }
    let Ok(chosen) = spectra_bridge_core::sync::report_aside(deployment, credential, mount_id, folders, complete).await else {
        return false;
    };
    let _ = journal.set_config(&told_key, if folders.is_empty() { "false" } else { "true" });
    if chosen == known {
        return false;
    }
    let _ = journal.set_config(&format!("aside_chosen:{}", grant.id), &serde_json::json!(chosen).to_string());
    chosen.iter().any(|path| !known.contains(path))
}

/// How many PDFs and pictures from this folder Spectra already has.
fn kept_as_is_count<'a>(records: impl IntoIterator<Item = &'a ResourceRecord>) -> usize {
    records
        .into_iter()
        .filter(|record| record.available && spectra_bridge_core::native_formats::is_kept_as_is(&native_format(std::path::Path::new(&record.path_key))))
        .count()
}

fn media_type(format: &str) -> &'static str {
    spectra_bridge_core::native_formats::media_type(format)
}

fn derived_change_key(
    grant_id: &str,
    resource_id: &str,
    previous_path: Option<&str>,
    path: &str,
    before: Option<&str>,
    after: Option<&str>,
    op: &str,
) -> String {
    let mut digest = sha2::Sha256::new();
    for value in [
        "spectra-bridge-change-v1",
        grant_id,
        resource_id,
        previous_path.unwrap_or(""),
        path,
        before.unwrap_or(""),
        after.unwrap_or(""),
        op,
    ] {
        digest.update(value.as_bytes());
        digest.update([0]);
    }
    hex::encode(digest.finalize())
}

fn adoption_candidate(resource: &ResourceRecord) -> AdoptionCandidate {
    AdoptionCandidate {
        local_resource_id: resource.local_resource_id.clone(),
        path_key: resource.path_key.clone(),
        content_hash: resource.content_hash.clone().unwrap_or_default(),
        os_identity: record_identity(resource),
        available: resource.available,
        last_seen_generation: resource.last_seen_generation,
    }
}

fn record_identity(resource: &ResourceRecord) -> Option<OsFileIdentity> {
    match (resource.volume, resource.file_index) {
        (Some(volume), Some(file_index)) => Some(OsFileIdentity { volume, file_index }),
        _ => None,
    }
}

/// The journal is written per file, so each file of a scan adopts against
/// every earlier one of the same scan.
fn adopt_resource_record(
    grant: &Grant,
    journal: &Journal,
    path: &std::path::Path,
    hash: &str,
    os_identity: &OsFileIdentity,
    generation: u64,
) -> anyhow::Result<(ResourceRecord, Option<ResourceRecord>)> {
    let relative_path = relative_key(grant.device_root(), path);
    anyhow::ensure!(!relative_path.is_empty(), "changed path is the mount root");
    let candidates = journal
        .adoption_records(
            &grant.id,
            Some((os_identity.volume, os_identity.file_index)),
            &relative_path,
            hash,
        )?
        .iter()
        .map(adoption_candidate)
        .collect::<Vec<_>>();
    let adopted = adopt(
        &candidates,
        Some(os_identity),
        &relative_path,
        hash,
        generation,
    )
    .map(|candidate| candidate.local_resource_id.clone());
    let adopted_id = match adopted {
        Some(id) => id,
        None => {
            let id = local_resource_id(os_identity);
            // Not that file by its disk id, place or bytes, yet the id is taken: it stays the other's.
            match journal.resource_by_id(&id)? {
                Some(other) if other.grant_id == grant.id && other.path_key != relative_path => {
                    distinct_resource_id(&id, &relative_path)
                }
                _ => id,
            }
        }
    };
    let previous = journal.resource_by_id(&adopted_id)?;
    Ok((
        ResourceRecord {
            local_resource_id: adopted_id,
            grant_id: grant.id.clone(),
            path_key: relative_path,
            volume: Some(os_identity.volume),
            file_index: Some(os_identity.file_index),
            content_hash: Some(hash.to_owned()),
            revision: previous
                .as_ref()
                .and_then(|resource| resource.revision.clone()),
            available: true,
            unavailable_reason: None,
            last_seen_generation: generation,
        },
        previous,
    ))
}

fn enqueue_stable_change(
    grant: &Grant,
    journal: &Journal,
    path: &std::path::Path,
    hash: &str,
    generation: u64,
) -> anyhow::Result<bool> {
    if !travels_to_spectra(&native_format(path)) {
        return Ok(false);
    }
    let snapshot = stable_file_snapshot(path)?
        .ok_or_else(|| anyhow::anyhow!("file writer is still active"))?;
    anyhow::ensure!(
        snapshot.fingerprint == hash,
        "file changed after its quiescence proof"
    );
    let (resource, previous) = adopt_resource_record(
        grant,
        journal,
        path,
        hash,
        &snapshot.os_identity,
        generation,
    )?;
    let unchanged = previous.as_ref().is_some_and(|candidate| {
        candidate.available
            && candidate.path_key == resource.path_key
            && candidate.content_hash.as_deref() == Some(hash)
            && candidate.revision.as_deref() == Some(hash)
    });
    journal.upsert_resource(&resource)?;
    if let Some(stat) = snapshot.verified_stat() {
        let _ = journal.record_verified_stat(&resource.local_resource_id, &stat);
    }
    if unchanged {
        let _ = enqueue_unlocked_path(grant, journal, path);
        return Ok(false);
    }
    let _ = journal.delete_config(&lock_hold_key(&grant.id, &resource.local_resource_id));
    let mount_id = journal
        .config(&format!("cloud_mount:{}", grant.id))?
        .ok_or_else(|| anyhow::anyhow!("cloud mount is not registered yet"))?;
    let before = previous.as_ref().and_then(|candidate| {
        candidate
            .content_hash
            .as_deref()
            .or(candidate.revision.as_deref())
    });
    let previous_path = previous
        .as_ref()
        .filter(|candidate| candidate.path_key != resource.path_key)
        .map(|candidate| candidate.path_key.as_str());
    let key = derived_change_key(
        &grant.id,
        &resource.local_resource_id,
        previous_path,
        &resource.path_key,
        before,
        Some(hash),
        "upsert",
    );
    let mut operation = journal.begin_intent(
        &key,
        "cloud.report-change",
        Some(&resource.local_resource_id),
        before,
        Some(hash),
    )?;
    if operation.state == OpState::Verified {
        // The same change was sent once before (a file put back as it was, then
        // edited again). This is a new one, so it needs its own operation.
        operation = journal.begin_intent(
            &format!("{key}:{generation}"),
            "cloud.report-change",
            Some(&resource.local_resource_id),
            before,
            Some(hash),
        )?;
    }
    if operation.state != OpState::Verified {
        let envelope = QueuedChangeEnvelope {
            grant_id: grant.id.clone(),
            mount_id,
            change: ReportedChange {
                journal_id: operation.op_id.clone(),
                resource_id: resource.local_resource_id,
                op: "upsert".into(),
                relative_path: Some(resource.path_key),
                previous_relative_path: previous_path.map(str::to_owned),
                hash: Some(hash.to_owned()),
                revision_before: before.map(str::to_owned),
                size: Some(snapshot.size),
                native_format: Some(native_format(path)),
            },
        };
        journal.enqueue(
            &operation.op_id,
            "outbound-change",
            &serde_json::to_string(&envelope)?,
        )?;
    }
    Ok(true)
}

fn enqueue_missing_path(
    grant: &Grant,
    journal: &Journal,
    path: &std::path::Path,
    generation: u64,
) -> anyhow::Result<usize> {
    let relative_path = relative_key(grant.device_root(), path);
    let mount_id = journal
        .config(&format!("cloud_mount:{}", grant.id))?
        .ok_or_else(|| anyhow::anyhow!("cloud mount is not registered yet"))?;
    let mut queued = 0;
    for resource in journal.resources_with_path_prefix(&grant.id, &relative_path)? {
        if !resource.available {
            continue;
        }
        journal.mark_resource_unavailable(
            &resource.local_resource_id,
            "missing-on-disk",
            generation,
        )?;
        let key = derived_change_key(
            &grant.id,
            &resource.local_resource_id,
            None,
            &resource.path_key,
            resource
                .content_hash
                .as_deref()
                .or(resource.revision.as_deref()),
            None,
            "unavailable",
        );
        let before = resource.content_hash.as_deref().or(resource.revision.as_deref());
        let mut operation =
            journal.begin_intent(&key, "cloud.report-change", Some(&resource.local_resource_id), before, None)?;
        if operation.state == OpState::Verified {
            // Deleted, put back and deleted again: this one is news too.
            operation = journal.begin_intent(
                &format!("{key}:{generation}"),
                "cloud.report-change",
                Some(&resource.local_resource_id),
                before,
                None,
            )?;
        }
        if operation.state != OpState::Verified {
            let envelope = QueuedChangeEnvelope {
                grant_id: grant.id.clone(),
                mount_id: mount_id.clone(),
                change: ReportedChange {
                    journal_id: operation.op_id.clone(),
                    resource_id: resource.local_resource_id,
                    op: "unavailable".into(),
                    relative_path: Some(resource.path_key),
                    previous_relative_path: None,
                    hash: None,
                    revision_before: resource.content_hash.or(resource.revision),
                    size: None,
                    native_format: None,
                },
            };
            journal.enqueue(
                &operation.op_id,
                "outbound-change",
                &serde_json::to_string(&envelope)?,
            )?;
            queued += 1;
        }
    }
    Ok(queued)
}

fn lock_hold_key(grant_id: &str, resource_id: &str) -> String {
    format!("lock_held:{grant_id}:{resource_id}")
}

fn enqueue_lock_report(
    grant: &Grant,
    journal: &Journal,
    path: &std::path::Path,
    op: &str,
) -> anyhow::Result<usize> {
    let relative_path = relative_key(grant.device_root(), path);
    let mount_id = journal
        .config(&format!("cloud_mount:{}", grant.id))?
        .ok_or_else(|| anyhow::anyhow!("cloud mount is not registered yet"))?;
    let mut queued = 0;
    for resource in journal.resources_with_path_prefix(&grant.id, &relative_path)? {
        if !resource.available {
            continue;
        }
        let hold_key = lock_hold_key(&grant.id, &resource.local_resource_id);
        if op == "locked" && journal.config(&hold_key)?.is_some() {
            continue;
        }
        if op == "unlocked" && journal.config(&hold_key)?.is_none() {
            continue;
        }
        let before = resource
            .content_hash
            .as_deref()
            .or(resource.revision.as_deref());
        let mut key = derived_change_key(
            &grant.id,
            &resource.local_resource_id,
            None,
            &resource.path_key,
            before,
            None,
            op,
        );
        let mut operation = journal.begin_intent(
            &key,
            "cloud.report-change",
            Some(&resource.local_resource_id),
            before,
            None,
        )?;
        // Lock transitions can repeat without changing the native revision.
        // A completed report belongs to the previous Office session; both
        // its next lock and its next unlock need a fresh durable operation.
        if operation.state == OpState::Verified {
            key = derived_change_key(
                &grant.id,
                &resource.local_resource_id,
                None,
                &resource.path_key,
                before,
                None,
                &format!("{op}:{}", uuid::Uuid::new_v4().simple()),
            );
            operation = journal.begin_intent(
                &key,
                "cloud.report-change",
                Some(&resource.local_resource_id),
                before,
                None,
            )?;
        }
        if operation.state != OpState::Verified {
            let envelope = QueuedChangeEnvelope {
                grant_id: grant.id.clone(),
                mount_id: mount_id.clone(),
                change: ReportedChange {
                    journal_id: operation.op_id.clone(),
                    resource_id: resource.local_resource_id.clone(),
                    op: op.into(),
                    relative_path: Some(resource.path_key),
                    previous_relative_path: None,
                    hash: None,
                    revision_before: resource.content_hash.or(resource.revision),
                    size: None,
                    native_format: None,
                },
            };
            journal.enqueue(
                &operation.op_id,
                "outbound-change",
                &serde_json::to_string(&envelope)?,
            )?;
            queued += 1;
        }
        if op == "locked" {
            journal.set_config(&hold_key, "1")?;
        } else {
            let _ = journal.delete_config(&hold_key);
        }
    }
    Ok(queued)
}

fn enqueue_locked_path(
    grant: &Grant,
    journal: &Journal,
    path: &std::path::Path,
) -> anyhow::Result<usize> {
    enqueue_lock_report(grant, journal, path, "locked")
}

fn enqueue_unlocked_path(
    grant: &Grant,
    journal: &Journal,
    path: &std::path::Path,
) -> anyhow::Result<usize> {
    enqueue_lock_report(grant, journal, path, "unlocked")
}

/// One file of a pass, listed as moving while its bytes go.
async fn upload_in_pass<'a>(
    deployment: &str,
    credential: &str,
    grant: &Grant,
    resource: &'a DiscoveredResource,
    registration: &DiscoveredRegistration,
) -> (&'a DiscoveredResource, bool, anyhow::Result<()>) {
    let carries = registration.needs_payload && travels_to_spectra(&resource.native_format);
    let _moving = carries.then(|| moving(&grant.id, &grant.label, &resource.relative_path, Way::ToSpectra));
    let outcome = upload_discovered_resource(deployment, credential, grant, resource, registration).await;
    (resource, carries, outcome)
}

async fn upload_discovered_resource(
    deployment: &str,
    credential: &str,
    grant: &Grant,
    resource: &DiscoveredResource,
    registration: &DiscoveredRegistration,
) -> anyhow::Result<()> {
    if !registration.needs_payload || !travels_to_spectra(&resource.native_format) {
        return Ok(());
    }
    let replica_id = registration
        .replica_id
        .as_deref()
        .ok_or_else(|| anyhow::anyhow!("Bridge registration returned no replica id"))?;
    let relative = std::path::Path::new(&resource.relative_path);
    let candidate = grant.device_root().join(relative);
    anyhow::ensure!(candidate.exists(), "file disappeared before payload upload");
    anyhow::ensure!(
        !office_lock_exists(&candidate),
        "Office is still saving this file"
    );
    let canonical = candidate.canonicalize()?;
    anyhow::ensure!(
        grant.permits_path(&canonical),
        "payload path escaped its selected folder"
    );
    // One that waits, or that nobody can take now, isn't read for nothing.
    if resource.content_hash.as_deref().is_some_and(|hash| uploads::held(hash, resource.size).is_some()) {
        return Err(UploadHeld.into());
    }
    anyhow::ensure!(cloud_can_be_used(deployment), "Spectra can't be reached just now");
    let _room = room_for(&BULK_ROOM, BULK_STEP, resource.size).await;
    let mut snapshot = stable_file_snapshot(&canonical)?
        .ok_or_else(|| anyhow::anyhow!("file writer is still active"))?;
    let bytes = snapshot.read_bytes()?;
    let hash = hex::encode(sha2::Sha256::digest(&bytes));
    drop(snapshot);
    anyhow::ensure!(
        resource.content_hash.as_deref() == Some(hash.as_str()),
        "file changed before payload upload"
    );
    upload_resource_payload(
        deployment,
        credential,
        replica_id,
        bytes,
        &hash,
        media_type(&resource.native_format),
    )
    .await?;
    Ok(())
}

/// Files being read and sent at once, over all folders: many small ones or a
/// few large ones, so an import never fills the computer's memory. The
/// person's own changes have room of their own and never wait for a bulk import.
static BULK_ROOM: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(BULK_PERMITS as usize);
const BULK_PERMITS: u32 = 16;
const BULK_STEP: u64 = 8 * 1024 * 1024;
static CHANGE_ROOM: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(CHANGE_PERMITS as usize);
const CHANGE_PERMITS: u32 = 8;
const CHANGE_STEP: u64 = 16 * 1024 * 1024;

/// How much of the room a file of this size takes: the largest leaves some for a small one.
fn share_of_room(step: u64, size: u64) -> u32 {
    1 + (size.min(MAX_NATIVE_PAYLOAD_BYTES) / step) as u32
}

async fn room_for(room: &'static tokio::sync::Semaphore, step: u64, size: u64) -> Option<tokio::sync::SemaphorePermit<'static>> {
    room.acquire_many(share_of_room(step, size)).await.ok()
}

/// False while calls to Spectra aren't let through (`cloud_gate`).
fn cloud_can_be_used(deployment: &str) -> bool {
    cloud_gate::closed_for(deployment).is_none_or(|wait| wait.is_zero())
}

/// Keeps a change whose bytes did not go. A cloud that can't be used, or a
/// file that waits its turn, says nothing against the change itself.
fn keep_for_later(
    journal: &Journal,
    deployment: &str,
    item: &spectra_bridge_core::journal::QueueItem,
    hash: &str,
    size: u64,
    unavailable: bool,
) -> anyhow::Result<()> {
    if unavailable {
        let wait = cloud_gate::closed_for(deployment).unwrap_or_default();
        return journal.postpone_queue(item.id, wait.clamp(OUTAGE_RETRY, HELD_RETRY));
    }
    if let Some(wait) = uploads::held(hash, size) {
        return journal.postpone_queue(item.id, wait.min(HELD_RETRY));
    }
    journal.retry_queue(item.id, Backoff::delay_for_attempt(item.attempts, &item.op_id))
}

const OUTAGE_RETRY: std::time::Duration = std::time::Duration::from_secs(5);
/// A queued change is never put further ahead than this (`retry_schedule_horizon`).
const HELD_RETRY: std::time::Duration = std::time::Duration::from_secs(15 * 60);

async fn finish_delivered_change(
    grants: &Arc<GrantRegistry>,
    journal: &Arc<Journal>,
    deployment: &str,
    credential: &str,
    delivery: DeliveredChange,
) -> anyhow::Result<()> {
    let post_hash = delivery.envelope.change.hash.as_deref();
    let grant_id = delivery.envelope.grant_id.as_str();
    let folder = grant_label(grants, grant_id);
    // Said only once it is true: nothing is called sent before Spectra has it.
    let tell = |kind: &str, path: &str, detail: &str| log_sync_in(journal, Some(grant_id), Some(path), &folder, kind, detail);
    let upsert = delivery.envelope.change.op == "upsert";
    let moved = upsert
        .then_some(delivery.envelope.change.previous_relative_path.as_deref())
        .flatten()
        .filter(|before| Some(*before) != delivery.envelope.change.relative_path.as_deref());
    if !delivery.result.needs_payload {
        journal.acknowledge_change(
            &delivery.item,
            &delivery.envelope.change.resource_id,
            post_hash,
        )?;
        if let (Some(before), Some(path)) = (moved, delivery.envelope.change.relative_path.as_deref()) {
            tell("toSpectra", path, &format!("Moved from {before}"));
        }
        return Ok(());
    }
    let Some(replica_id) = delivery.result.replica_id.as_deref() else {
        return journal.fail_queue(
            &delivery.item,
            "payload-target-missing",
            "The cloud did not return a payload target",
        );
    };
    let Some(grant) = grants
        .device_grants()
        .into_iter()
        .find(|grant| grant.id == delivery.envelope.grant_id)
    else {
        return journal.fail_queue(
            &delivery.item,
            "grant-unavailable",
            "The selected folder is no longer available",
        );
    };
    let Some(relative_path) = delivery.envelope.change.relative_path.as_deref() else {
        return journal.fail_queue(
            &delivery.item,
            "payload-path-missing",
            "The queued payload path is missing",
        );
    };
    let target = match grants.resolve(&grant.id, std::path::Path::new(relative_path)) {
        Ok(path) => path,
        Err(error) => {
            return journal.fail_queue(&delivery.item, "payload-path-invalid", &error.to_string());
        }
    };
    if !target.exists() {
        journal.fail_queue(
            &delivery.item,
            "file-missing-before-upload",
            "The file was removed before its bytes could be uploaded",
        )?;
        let generation = journal.next_generation(&grant.id)?;
        let _ = enqueue_missing_path(&grant, journal, &target, generation);
        return Ok(());
    }
    if office_lock_exists(&target) {
        return journal.retry_queue(
            delivery.item.id,
            Backoff::delay_for_attempt(delivery.item.attempts, &delivery.item.op_id),
        );
    }
    if delivery
        .envelope
        .change
        .size
        .is_some_and(|size| size > MAX_NATIVE_PAYLOAD_BYTES)
    {
        // Retrying cannot shrink the file; it would re-read it forever.
        tell("error", relative_path, &format!("Couldn't send {relative_path}: {OVERSIZED_FILE_DETAIL}"));
        return journal.fail_queue(&delivery.item, "payload-too-large", OVERSIZED_FILE_DETAIL);
    }
    let size = delivery.envelope.change.size.unwrap_or_default();
    let unavailable = !cloud_can_be_used(deployment);
    if let Some(hash) = post_hash
        && (unavailable || uploads::held(hash, size).is_some())
    {
        return keep_for_later(journal, deployment, &delivery.item, hash, size, unavailable);
    }
    let _room = room_for(&CHANGE_ROOM, CHANGE_STEP, size).await;
    let mut snapshot = match stable_file_snapshot(&target) {
        Ok(Some(snapshot)) => snapshot,
        Ok(None) => {
            return journal.retry_queue(
                delivery.item.id,
                Backoff::delay_for_attempt(delivery.item.attempts, &delivery.item.op_id),
            );
        }
        Err(_) => {
            return journal.retry_queue(
                delivery.item.id,
                Backoff::delay_for_attempt(delivery.item.attempts, &delivery.item.op_id),
            );
        }
    };
    let bytes = match snapshot.read_bytes() {
        Ok(bytes) => bytes,
        Err(_) => {
            return journal.retry_queue(
                delivery.item.id,
                Backoff::delay_for_attempt(delivery.item.attempts, &delivery.item.op_id),
            );
        }
    };
    let hash = hex::encode(sha2::Sha256::digest(&bytes));
    drop(snapshot);
    if post_hash != Some(hash.as_str()) {
        return journal.fail_queue(
            &delivery.item,
            "file-changed-before-upload",
            "The file changed again before its queued bytes could be uploaded",
        );
    }
    let format = delivery
        .envelope
        .change
        .native_format
        .as_deref()
        .unwrap_or("file");
    let _moving = moving(grant_id, &folder, relative_path, Way::ToSpectra);
    let unreadable = !spectra_bridge_core::sync::bytes_open_as(media_type(format), &bytes);
    match upload_resource_payload(
        deployment,
        credential,
        replica_id,
        bytes,
        &hash,
        media_type(format),
    )
    .await
    {
        Ok(_) => {
            journal.acknowledge_change(
                &delivery.item,
                &delivery.envelope.change.resource_id,
                Some(&hash),
            )?;
            forget_left_out(journal, grant_id, relative_path);
            tell("toSpectra", relative_path, &format!("Sent the change to {relative_path} to Spectra"));
            Ok(())
        }
        // The cloud said no to these exact bytes; asking again gets the same
        // answer. The file stays on disk and its next change is a new upload.
        Err(error) if upload_is_over(&error) => {
            if unreadable {
                tell("error", relative_path, &format!("{relative_path} can't be opened any more, so Spectra kept the last version that opens."));
            } else {
                tell("error", relative_path, &format!("Couldn't send {relative_path}: Spectra did not accept this version. Saving the file again sends the new one."));
            }
            journal.fail_queue(
                &delivery.item,
                "upload-refused",
                "Spectra did not accept this version of the file, so it is no longer being sent. Saving the file again sends the new version.",
            )
        }
        Err(error) => {
            // Full storage or the day's room: said once, by the file that asked.
            if let Some(CloudRefused(message)) = error.downcast_ref()
                && let Some((code, sentence)) = message.split_once(": ")
                && (code.contains("UPLOAD_BUDGET") || code.contains("STORAGE_LIMIT_REACHED"))
            {
                tell("error", relative_path, &format!("{relative_path} waits on this computer. {sentence}"));
            }
            keep_for_later(journal, deployment, &delivery.item, &hash, size, cloud_gate::is_unavailable(&error))
        }
    }
}

/// A change Spectra declined: said where the person looks, and kept among the
/// files left out, rather than dropped without a word.
fn note_declined_change(grants: &GrantRegistry, journal: &Journal, envelope: &QueuedChangeEnvelope, code: &str) {
    let Some(path) = envelope.change.relative_path.as_deref().filter(|_| envelope.change.op == "upsert") else {
        return;
    };
    let said = match code {
        "approval-required" => format!("{path} is new and waits for your answer"),
        "artifact-access-revoked" => format!("{path} was deleted in Spectra, so it stays only on this computer"),
        "filtered" | "explicit-only" | "ignored-by-user" => format!("{path} was left out by this folder's settings"),
        _ => format!("{path} could not be added to Spectra; renaming or moving it may help"),
    };
    if let Some(reason) = left_out_reason(Some(code)) {
        remember_one_left_out(journal, &envelope.grant_id, path, reason);
    }
    log_sync_in(journal, Some(&envelope.grant_id), Some(path), &grant_label(grants, &envelope.grant_id), "scan", &said);
}

/// What one full pass found on disk before asking the cloud about it.
#[derive(Debug, Default)]
struct LocalScan {
    files: Vec<DiscoveredResource>,
    /// Files Office holds open or a writer is still changing.
    held: Vec<String>,
    /// Files (or folders) that could not be read or recorded.
    failed: Vec<String>,
    /// False when a file went unseen: reconciling missing files would then
    /// mistake it for deleted.
    complete: bool,
    double_sync_risk: bool,
    online_only: usize,
    /// Files whose bytes this pass read and hashed.
    hashed: usize,
    /// Unchanged files the cloud already has at this content.
    reported: HashSet<String>,
    /// The walk found anything at all, files or folders.
    saw_entries: bool,
    /// New files a cloud drive made as conflict copies, left out until renamed.
    conflict_copies: Vec<String>,
    /// Every folder the walk found, with its file system id.
    folders: Vec<ReportedFolder>,
    /// Folders of source material set aside (folder_rules.rs).
    aside: Vec<spectra_bridge_core::folder_rules::AsideFolder>,
}

/// The recorded hash of a file that has not moved since it was hashed: same
/// path, same OS identity, same size and modification time.
fn unchanged_hash(journal: &Journal, record: &ResourceRecord, entry: &ScanEntry) -> Option<String> {
    let identity = record_identity(record)?;
    if local_resource_id(&identity) != entry.local_resource_id {
        return None;
    }
    let stat = journal
        .verified_stat(&record.local_resource_id)
        .ok()
        .flatten()?;
    reusable_hash(
        &stat,
        record.content_hash.as_deref(),
        entry.size,
        entry.modified_ns,
    )
}

/// Whether the folder lists this name with exactly this spelling. On a
/// case-insensitive disk an old spelling still opens the renamed file.
fn listed_with_this_case(path: &std::path::Path) -> bool {
    let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else {
        return true;
    };
    match std::fs::read_dir(parent) {
        Ok(entries) => entries.flatten().any(|entry| entry.file_name() == name),
        Err(_) => true,
    }
}

/// Whether a file missing from this grant's folder can be called deleted: the
/// folder must be there and, for a folder grant, not come back empty.
fn folder_can_say_gone(grant: &Grant) -> bool {
    if !grant.is_available() {
        return false;
    }
    grant.selected_file().is_some()
        || std::fs::read_dir(grant.device_root()).is_ok_and(|mut entries| entries.next().is_some())
}

#[derive(Debug, Clone, Copy)]
struct ScanSight {
    complete: bool,
    online_only: usize,
    saw_entries: bool,
    /// One chosen file rather than a folder.
    selection: bool,
}

/// The files a scan can say are gone. Only a full look can: an unreadable
/// entry or an online-only file would look deleted. A folder that comes back
/// with nothing in it while it held files before is treated as not available
/// (an unplugged drive, an unmounted share), never as everything deleted.
fn missing_after_scan(
    sight: ScanSight,
    records: &[ResourceRecord],
    generation: u64,
) -> Vec<String> {
    if !sight.complete || sight.online_only > 0 {
        return Vec::new();
    }
    let missing = records
        .iter()
        .filter(|record| {
            record.available
                && record.last_seen_generation < generation
                && travels_to_spectra(&native_format(std::path::Path::new(&record.path_key)))
        })
        .map(|record| record.local_resource_id.clone())
        .collect::<Vec<_>>();
    if !missing.is_empty() && !sight.saw_entries && !sight.selection {
        eprintln!(
            "[sync] a folder came back empty; treating it as not available rather than deleting {} files",
            missing.len()
        );
        return Vec::new();
    }
    missing
}

/// Reads the folder for a full repair pass. A file whose size, modification
/// time and identity still match the stat its hash was taken under keeps that
/// hash without being read again; every other file is read and hashed.
/// Online-only files are never opened (`scan_mount` skips them).
fn scan_local_files(
    grant: &Grant,
    journal: &Journal,
    generation: u64,
) -> Result<LocalScan, String> {
    let scan = scan_selection(&HostPlatform, grant.device_root(), grant.selected_file())
        .map_err(|error| error.to_string())?;
    let mut local = LocalScan {
        saw_entries: !scan.entries.is_empty() || scan.online_only > 0,
        complete: scan.failures.is_empty(),
        online_only: scan.online_only,
        failed: scan
            .failures
            .into_iter()
            .map(|failure| failure.relative_path)
            .collect(),
        ..LocalScan::default()
    };
    let records = journal
        .resources_for_grant(&grant.id)
        .map_err(|error| error.to_string())?;
    // New PDFs and pictures pass the folder rules; what Spectra already has keeps syncing.
    let mut kept_as_is = (grant.selected_file().is_none())
        .then(|| kept_as_is_gate(grant, journal, &records));
    let by_path = records
        .into_iter()
        .filter(|record| record.available)
        .map(|record| (record.path_key.clone(), record))
        .collect::<HashMap<_, _>>();
    let mut seen = Vec::new();
    for entry in scan.entries {
        if entry.is_directory {
            if local.folders.len() < MAX_REPORTED_FOLDERS {
                local.folders.push(ReportedFolder {
                    path: entry.relative_path.replace('\\', "/"),
                    folder_id: entry.local_resource_id,
                });
            }
            continue;
        }
        let native_format = native_format(std::path::Path::new(&entry.relative_path));
        // Spectra works with Office files, and takes PDFs and pictures as they
        // are. Anything else in the folder is never read, hashed or sent.
        if !travels_to_spectra(&native_format) {
            continue;
        }
        if let Some(gate) = kept_as_is.as_mut() {
            let entry_path = grant.device_root().join(&entry.relative_path);
            if spectra_bridge_core::native_formats::is_kept_as_is(&native_format)
                && !by_path.contains_key(&relative_key(grant.device_root(), &entry_path))
                && gate.check(&entry_path, entry.size).is_err()
            {
                continue;
            }
        }
        local.double_sync_risk |= entry.double_sync_risk;
        let entry_path = grant.device_root().join(&entry.relative_path);
        if file_held_by_office(&entry_path) {
            local.held.push(entry.relative_path);
            local.complete = false;
            let _ = enqueue_locked_path(grant, journal, &entry_path);
            continue;
        }
        let path_key = relative_key(grant.device_root(), &entry_path);
        if entry.double_sync_risk
            && !by_path.contains_key(&path_key)
            && is_provider_conflict_copy(&entry.relative_path, |sibling| {
                grant.device_root().join(sibling).is_file()
            })
        {
            local.conflict_copies.push(entry.relative_path);
            continue;
        }
        let reused = by_path.get(&path_key).and_then(|record| {
            unchanged_hash(journal, record, &entry).map(|hash| (record.clone(), hash))
        });
        let as_it_was = reused.is_some();
        let (record, size, content_hash, stat) = match reused {
            Some((record, hash)) => {
                if record.revision.as_deref() == Some(hash.as_str()) {
                    local.reported.insert(record.local_resource_id.clone());
                }
                (record, entry.size, hash, None)
            }
            None => {
                let snapshot = match stable_file_snapshot(&entry_path) {
                    Ok(Some(snapshot)) => snapshot,
                    Ok(None) => {
                        local.held.push(entry.relative_path);
                        local.complete = false;
                        continue;
                    }
                    Err(_) => {
                        local.failed.push(entry.relative_path);
                        local.complete = false;
                        continue;
                    }
                };
                local.hashed += 1;
                let record = match adopt_resource_record(
                    grant,
                    journal,
                    &entry_path,
                    &snapshot.fingerprint,
                    &snapshot.os_identity,
                    generation,
                ) {
                    Ok((record, _)) => record,
                    Err(_) => {
                        local.failed.push(entry.relative_path);
                        local.complete = false;
                        continue;
                    }
                };
                let stat = snapshot.verified_stat();
                (record, snapshot.size, snapshot.fingerprint.clone(), stat)
            }
        };
        if as_it_was {
            seen.push(record.local_resource_id.clone());
        } else if journal.upsert_resource(&record).is_err() {
            local.failed.push(entry.relative_path);
            local.complete = false;
            continue;
        }
        if let Some(stat) = stat {
            let _ = journal.record_verified_stat(&record.local_resource_id, &stat);
        }
        local.files.push(DiscoveredResource {
            local_resource_id: record.local_resource_id,
            relative_path: entry.relative_path,
            size,
            content_hash: Some(content_hash),
            native_format,
            modified_at: entry.modified_ns.map(|ns| ns / 1_000_000),
        });
    }
    journal.mark_resources_seen(&seen, generation).map_err(|error| error.to_string())?;
    if let Some(gate) = kept_as_is {
        local.aside = gate.aside();
    }
    Ok(local)
}

/// Whether the watcher took a file over since the scan of `generation` read it:
/// what it is now travels as a change of its own, ahead of the bulk.
fn taken_over(journal: &Journal, file: &DiscoveredResource, generation: u64) -> Option<ResourceRecord> {
    journal
        .resource_by_id(&file.local_resource_id)
        .ok()
        .flatten()
        .filter(|record| record.last_seen_generation > generation)
}

/// A file changed or went away while Spectra was being told how the scan had
/// found it, so Spectra may now hold the older of the two. Says it again.
/// `false` when that could not be queued and needs another pass.
fn tell_again(grant: &Grant, journal: &Journal, file: &DiscoveredResource, now: ResourceRecord) -> bool {
    let told = ResourceRecord { content_hash: file.content_hash.clone(), available: true, ..now.clone() };
    let path = grant.device_root().join(std::path::Path::new(&now.path_key));
    let queued = || -> anyhow::Result<()> {
        journal.upsert_resource(&told)?;
        journal.mark_resource_reported(&told.local_resource_id, told.content_hash.as_deref())?;
        let generation = journal.next_generation(&grant.id)?;
        if !now.available {
            enqueue_missing_path(grant, journal, &path, generation)?;
        } else if let Some(hash) = now.content_hash.as_deref() {
            enqueue_stable_change(grant, journal, &path, hash, generation)?;
        }
        Ok(())
    };
    queued().is_ok()
}

/// Files of one folder uploaded side by side.
const UPLOADS_AT_ONCE: usize = 4;
/// Progress is written to disk this often at most.
const PROGRESS_EVERY: std::time::Duration = std::time::Duration::from_millis(500);
const MAKING_AVAILABLE: &str = "Making files available in Spectra…";
/// Up to this many files a pass sent are named in the log one by one.
const SENT_LISTED: usize = 12;

const FULL_VERIFY_EVERY_MS: u64 = 7 * 24 * 60 * 60 * 1000;
/// Folders told to Spectra per synced folder; the rest come in with their files.
const MAX_REPORTED_FOLDERS: usize = 5_000;

/// Tells Spectra the folders in a synced folder when they changed since the
/// last time, so a folder renamed or moved here stays the same folder there.
/// A server from before this has no `bridgeFolders`: files still come in, and
/// a renamed folder arrives as a new one, as it always did.
async fn report_folders_if_changed(
    journal: &Journal,
    grant: &Grant,
    deployment: &str,
    credential: &str,
    mount_id: &str,
    folders: &[ReportedFolder],
    complete: bool,
) {
    use sha2::Digest;
    let mut digest = sha2::Sha256::new();
    digest.update(mount_id.as_bytes());
    digest.update([u8::from(complete)]);
    for folder in folders {
        digest.update(folder.path.as_bytes());
        digest.update([0]);
        digest.update(folder.folder_id.as_bytes());
        digest.update([0]);
    }
    let fingerprint = hex::encode(digest.finalize());
    let key = format!("folders_reported:{}", grant.id);
    if journal.config(&key).ok().flatten().as_deref() == Some(fingerprint.as_str()) {
        return;
    }
    // `again` means Spectra kept a gone folder because files are still in it;
    // the next report retries once those files have been dealt with.
    if let Ok(answer) = report_folders(deployment, credential, mount_id, folders, complete).await
        && answer.get("again").and_then(serde_json::Value::as_bool) != Some(true)
    {
        let _ = journal.set_config(&key, &fingerprint);
    }
}

/// Whether an error means "try again soon" rather than "this can't be done":
/// something has the folder open, or the disk said no for a moment.
fn folder_error_is_transient(error: &std::io::Error) -> bool {
    matches!(
        error.kind(),
        std::io::ErrorKind::PermissionDenied | std::io::ErrorKind::WouldBlock | std::io::ErrorKind::Interrupted
    ) || matches!(error.raw_os_error(), Some(32 | 33))
}

fn folder_id_at(path: &std::path::Path) -> Option<String> {
    let handle = spectra_bridge_core::platform::open_for_identity(path).ok()?;
    let identity = HostPlatform.file_identity(&handle).ok()?;
    Some(format!("dir_{}", &local_resource_id(&identity)[3..]))
}

/// A free name for a folder: "Unit 1.2" stays whole, so a taken name becomes
/// "Unit 1.2 (Spectra 2)" rather than splitting at the dot as a file would.
fn folder_collision_path(root: &std::path::Path, requested: &std::path::Path) -> std::path::PathBuf {
    if !root.join(requested).exists() {
        return requested.to_owned();
    }
    let parent = requested.parent().unwrap_or_else(|| std::path::Path::new(""));
    let name = requested.file_name().and_then(|name| name.to_str()).unwrap_or("Folder");
    for index in 2..10_000 {
        let candidate = parent.join(format!("{name} (Spectra {index})"));
        if !root.join(&candidate).exists() {
            return candidate;
        }
    }
    requested.to_owned()
}

enum FolderOpResult {
    Done { actual: Option<String>, folder_id: Option<String> },
    Waiting(String),
    Failed(String),
}

/// Makes one folder change from Spectra on this computer: a new folder, a
/// rename, a move inside the synced folder, or a folder sent to the Recycle
/// Bin. Nothing is ever deleted outright, and a name that is taken gets
/// "(Spectra 2)" rather than replacing what is there.
fn apply_folder_op(grants: &GrantRegistry, root: &std::path::Path, op: &ClaimedFolderOp) -> FolderOpResult {
    let relative = std::path::Path::new(&op.path);
    let source = match grants.resolve(&op.grant_id, relative) {
        Ok(path) => path,
        Err(error) => return FolderOpResult::Failed(error.to_string()),
    };
    let io = |error: std::io::Error| {
        if folder_error_is_transient(&error) {
            FolderOpResult::Waiting(error.to_string())
        } else {
            FolderOpResult::Failed(error.to_string())
        }
    };
    match op.kind.as_str() {
        "create" => {
            if let Err(error) = std::fs::create_dir_all(&source) {
                return io(error);
            }
            FolderOpResult::Done { actual: Some(op.path.clone()), folder_id: folder_id_at(&source) }
        }
        "trash" => {
            if !source.exists() {
                return FolderOpResult::Done { actual: None, folder_id: None };
            }
            match HostPlatform.recycle(&source) {
                Ok(()) => FolderOpResult::Done { actual: None, folder_id: None },
                Err(error) => FolderOpResult::Waiting(error.to_string()),
            }
        }
        "rename" | "move" => {
            let Some(target) = op.target_path.as_deref() else {
                return FolderOpResult::Failed("The new place is missing.".into());
            };
            if let Err(error) = grants.resolve(&op.grant_id, std::path::Path::new(target)) {
                return FolderOpResult::Failed(error.to_string());
            }
            if !source.is_dir() {
                // Done already (a retry after the answer was lost), or gone.
                return if root.join(target).is_dir() {
                    FolderOpResult::Done { actual: Some(target.to_owned()), folder_id: folder_id_at(&root.join(target)) }
                } else {
                    FolderOpResult::Failed("The folder isn't on this computer any more.".into())
                };
            }
            let actual = folder_collision_path(root, std::path::Path::new(target));
            let destination = root.join(&actual);
            if let Some(parent) = destination.parent()
                && let Err(error) = std::fs::create_dir_all(parent)
            {
                return io(error);
            }
            match std::fs::rename(&source, &destination) {
                Ok(()) => FolderOpResult::Done {
                    actual: Some(actual.to_string_lossy().replace('\\', "/")),
                    folder_id: folder_id_at(&destination),
                },
                Err(error) => io(error),
            }
        }
        _ => FolderOpResult::Failed("Spectra asked for something this version can't do.".into()),
    }
}

async fn drain_folder_ops(
    claims: &mut WorkClaims<'_>,
    grants: &Arc<GrantRegistry>,
    deployment: &str,
    credential: &str,
    paused_grants: &HashSet<String>,
) -> anyhow::Result<usize> {
    let mut handled = 0;
    for _ in 0..20 {
        let Some(op) = claims.folder().await? else { break };
        let grant = grants.device_grants().into_iter().find(|grant| grant.id == op.grant_id);
        let result = match grant {
            _ if paused_grants.contains(&op.grant_id) => FolderOpResult::Waiting("This folder is paused on this computer.".into()),
            None => FolderOpResult::Failed("The synced folder isn't on this computer any more.".into()),
            Some(grant) => apply_folder_op(grants, grant.device_root(), &op),
        };
        match result {
            FolderOpResult::Done { actual, folder_id } => {
                complete_folder_op(deployment, credential, &op, "done", actual.as_deref(), folder_id.as_deref(), None).await?
            }
            FolderOpResult::Waiting(message) => {
                complete_folder_op(deployment, credential, &op, "waiting", None, None, Some(&message)).await?
            }
            FolderOpResult::Failed(message) => {
                complete_folder_op(deployment, credential, &op, "failed", None, None, Some(&message)).await?
            }
        }
        handled += 1;
    }
    Ok(handled)
}

/// How a pass treats a file the cloud declined to register.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DiscoverySkip {
    /// The folder's rules or the user's choice; nothing to retry.
    Policy,
    /// Office holds the file on some device; retry once it is closed.
    Held,
    /// The file cannot be registered as it is; a rename or move may fix it.
    Unsyncable,
    /// Anything else is retried with the next repair pass.
    Retry,
}

fn classify_discovery_skip(reason: Option<&str>) -> DiscoverySkip {
    match reason {
        Some(
            "approval-required"
            | "filtered"
            | "explicit-only"
            | "ignored-by-user"
            | "artifact-access-revoked",
        ) => DiscoverySkip::Policy,
        Some("office-lock") => DiscoverySkip::Held,
        Some("resource-metadata-invalid" | REFUSED_ALONE) => DiscoverySkip::Unsyncable,
        _ => DiscoverySkip::Retry,
    }
}

/// A failed payload upload goes to the outbound queue, which retries that one
/// file with its own backoff while the rest of the folder carries on. Returns
/// false when the file could not be queued and needs a repair pass instead.
fn hand_off_failed_upload(
    grant: &Grant,
    journal: &Journal,
    resource: &DiscoveredResource,
    generation: u64,
) -> bool {
    let Some(hash) = resource.content_hash.as_deref() else {
        return false;
    };
    let path = grant.device_root().join(&resource.relative_path);
    matches!(
        enqueue_stable_change(grant, journal, &path, hash, generation),
        Ok(true)
    )
}

/// Per-file results of one full pass. Files are named so the folder status
/// can say which one is behind instead of calling the whole folder stuck.
#[derive(Debug, Default)]
struct MountPass {
    scanned: usize,
    /// Files the scan never handed to the cloud (held or unreadable).
    unscanned: usize,
    /// Scanned files the cloud did not take in this pass.
    unsynced: usize,
    held: Vec<String>,
    failed: Vec<String>,
    retrying: Vec<String>,
    unsyncable: Vec<String>,
    conflict_copies: Vec<String>,
    oversized: usize,
    online_only: usize,
    complete: bool,
    /// Files this pass left on the computer, each with why (`NotIncludedFile`).
    left_out: Vec<(String, &'static str)>,
}

impl MountPass {
    fn needs_repair(&self) -> bool {
        !self.held.is_empty() || !self.failed.is_empty() || !self.complete
    }
}

fn file_word(count: usize) -> &'static str {
    if count == 1 { "file" } else { "files" }
}

fn name_files(paths: &[String]) -> String {
    let first = paths.first().map(String::as_str).unwrap_or_default();
    match paths.len() {
        0 | 1 => format!("\u{201c}{first}\u{201d}"),
        count => format!(
            "\u{201c}{first}\u{201d} and {} more {}",
            count - 1,
            file_word(count - 1)
        ),
    }
}

/// The folder's status after a pass that reached the cloud. The folder stays
/// active: files that did sync are usable, and each one that did not is named.
fn mount_pass_status(pass: &MountPass, repair_delay_ms: Option<u64>) -> (String, usize, usize) {
    let mut detail = "Available in Spectra".to_owned();
    if pass.oversized > 0 {
        detail = format!(
            "{detail}, except {} {} over 100 MB. {OVERSIZED_FILE_DETAIL}",
            pass.oversized,
            file_word(pass.oversized),
        );
    }
    let mut notes = Vec::new();
    let one = |paths: &[String]| paths.len() == 1;
    if !pass.held.is_empty() {
        notes.push(format!(
            "{} {} open or still being saved and will sync once {} closed.",
            name_files(&pass.held),
            if one(&pass.held) { "is" } else { "are" },
            if one(&pass.held) { "it is" } else { "they are" },
        ));
    }
    if !pass.failed.is_empty() {
        notes.push(format!(
            "{} could not be synced yet.",
            name_files(&pass.failed)
        ));
    }
    if !pass.retrying.is_empty() {
        notes.push(format!(
            "Spectra is retrying the upload of {}.",
            name_files(&pass.retrying)
        ));
    }
    if !pass.conflict_copies.is_empty() {
        notes.push(format!(
            "{} {} a copy your cloud drive made when two edits met, so Spectra left {} out. Rename {} to add {}.",
            name_files(&pass.conflict_copies),
            if one(&pass.conflict_copies) { "looks like" } else { "look like" },
            if one(&pass.conflict_copies) { "it" } else { "them" },
            if one(&pass.conflict_copies) { "it" } else { "them" },
            if one(&pass.conflict_copies) { "it" } else { "them" },
        ));
    }
    if !pass.unsyncable.is_empty() {
        notes.push(format!(
            "{} could not be added to Spectra; renaming or moving {} may help.",
            name_files(&pass.unsyncable),
            if one(&pass.unsyncable) { "it" } else { "them" },
        ));
    }
    if let Some(delay_ms) = repair_delay_ms {
        notes.push(format!(
            "Spectra will check again in {}.",
            display_retry_delay(delay_ms)
        ));
    }
    if pass.online_only > 0 {
        notes.push(format!(
            "{} online-only {} will sync once {} on this device.",
            pass.online_only,
            file_word(pass.online_only),
            if pass.online_only == 1 {
                "it is"
            } else {
                "they are"
            },
        ));
    }
    if !notes.is_empty() {
        if !detail.ends_with('.') {
            detail.push('.');
        }
        for note in notes {
            detail.push(' ');
            detail.push_str(&note);
        }
    }
    let synced = pass
        .scanned
        .saturating_sub(pass.oversized)
        .saturating_sub(pass.unsynced);
    (detail, synced, pass.scanned + pass.unscanned)
}

async fn run_sync(grant: &Grant, journal: &Journal) -> Result<(), String> {
    let device_id = grant_device_id(journal, grant).map_err(|error| error.to_string())?;
    set_mount_status(
        journal,
        &grant.id,
        "scanning",
        "Reading folder metadata…",
        0,
        0,
    )?;
    let credential = HostPlatform
        .read_credential(&device_id)
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "Bridge credential is unavailable".to_string())?;
    let deployment = deployment_url(journal)?;
    let generation = journal
        .next_generation(&grant.id)
        .map_err(|error| error.to_string())?;
    let owner_lock_paths = if grant.selected_file().is_some() {
        Vec::new()
    } else {
        office_lock_paths(grant.device_root(), 500)
    };
    let scan_id = uuid::Uuid::new_v4().to_string();
    let mut scan = heavy(|| scan_local_files(grant, journal, generation))?;
    journal
        .set_config(
            &format!("mount_double_sync:{}", grant.id),
            if scan.double_sync_risk { "true" } else { "false" },
        )
        .map_err(|error| error.to_string())?;
    let mount_id = register_mount(
        &deployment,
        &credential,
        &grant.label,
        &grant.id,
        &mount_root_key(grant),
        &scan_id,
        scan.files.len(),
        scan.double_sync_risk,
        &owner_lock_paths,
        grant.selected_file().and_then(|name| name.to_str()),
        spectra_bridge_core::cloud_drive::cloud_place(&grant.selection_path()).as_ref(),
    )
    .await
    .map_err(|error| error.to_string())?;
    let same_mount = journal
        .config(&format!("cloud_mount:{}", grant.id))
        .ok()
        .flatten()
        .as_deref()
        == Some(mount_id.as_str());
    journal
        .set_config(&format!("cloud_mount:{}", grant.id), &mount_id)
        .map_err(|error| error.to_string())?;
    // Folders of source material that stayed out; one the person asked for since comes in with this pass.
    if grant.selected_file().is_none()
        && report_aside_folders(journal, grant, &deployment, &credential, &mount_id, &scan.aside, scan.complete).await
    {
        scan = heavy(|| scan_local_files(grant, journal, generation))?;
    }
    let LocalScan {
        files,
        held,
        failed,
        complete,
        online_only,
        reported,
        saw_entries,
        conflict_copies,
        folders,
        ..
    } = scan;
    let mut pass = MountPass {
        conflict_copies,
        scanned: files.len(),
        unscanned: held.len() + failed.len(),
        held,
        failed,
        online_only,
        complete,
        ..MountPass::default()
    };
    if grant.selected_file().is_none() {
        report_folders_if_changed(journal, grant, &deployment, &credential, &mount_id, &folders, complete).await;
    }
    // An unchanged file costs the cloud nothing. Once a week everything is sent
    // anyway, so a difference that crept in some other way still gets repaired.
    let verified_key = format!("mount_verified_at:{}", grant.id);
    let verified_recently = journal
        .config(&verified_key)
        .ok()
        .flatten()
        .and_then(|value| value.parse::<u64>().ok())
        .is_some_and(|at| current_time_ms().saturating_sub(at) < FULL_VERIFY_EVERY_MS);
    let trust_reported = same_mount && verified_recently;
    let total = files.len();
    // A first import or weekly check cut short (the app closed, Spectra away,
    // one failed step) carries on after what it already sent.
    let pass_key = format!("mount_pass:{}", grant.id);
    let unfinished = journal
        .config(&pass_key)
        .ok()
        .flatten()
        .and_then(|value| serde_json::from_str::<(String, u64)>(&value).ok())
        .is_some_and(|(mount, started)| mount == mount_id && current_time_ms().saturating_sub(started) < FULL_VERIFY_EVERY_MS);
    if !trust_reported && !unfinished {
        journal.end_pass(&grant.id, true).map_err(|error| error.to_string())?;
        journal
            .set_config(&pass_key, &serde_json::json!([mount_id, current_time_ms()]).to_string())
            .map_err(|error| error.to_string())?;
    }
    let in_pass = journal.reported_in_pass(&grant.id).map_err(|error| error.to_string())?;
    let mut to_report = Vec::new();
    for file in &files {
        match in_pass.get(&file.local_resource_id) {
            // Spectra can't take it as it is, and it is as it was.
            Some(Some(hash)) if Some(hash.as_str()) == file.content_hash.as_deref() => {
                pass.unsynced += 1;
                pass.unsyncable.push(file.relative_path.clone());
                pass.left_out.push((file.relative_path.clone(), "unsupported"));
            }
            Some(None) if reported.contains(&file.local_resource_id) => {}
            _ if trust_reported && reported.contains(&file.local_resource_id) => {}
            _ => to_report.push(file.clone()),
        }
    }
    let mut processed = total - to_report.len();
    // A pass with nothing to send is only a check, and is never shown as syncing.
    if !to_report.is_empty() && (trust_reported || !same_mount) {
        set_mount_status(
            journal,
            &grant.id,
            "syncing",
            MAKING_AVAILABLE,
            processed,
            total,
        )?;
    }
    let mut sent = Vec::new();
    let refused_alone = RefusedAlone::default();
    let mut progress_shown = std::time::Instant::now();
    for page in to_report.chunks(100) {
        // What changed since it was read goes as a change of its own.
        let still = page.iter().filter(|file| taken_over(journal, file, generation).is_none()).cloned().collect::<Vec<_>>();
        processed += page.len() - still.len();
        if still.is_empty() {
            continue;
        }
        let page = still.as_slice();
        let registrations = discover_split(&deployment, &credential, &mount_id, page, 2, &refused_alone)
            .await
            .map_err(|error| if cloud_gate::is_unavailable(&error) { CLOUD_AWAY_DETAIL.into() } else { error.to_string() })?;
        let mut uploads = Vec::new();
        let mut there = Vec::new();
        for (resource, registration) in page.iter().zip(registrations.iter()) {
            let name = || resource.relative_path.clone();
            if let Some(now) = taken_over(journal, resource, generation) {
                if !tell_again(grant, journal, resource, now) {
                    pass.unsynced += 1;
                    pass.failed.push(name());
                }
            } else if registration.skipped {
                if registration.reason.as_deref() == Some(REFUSED_ALONE) {
                    let _ = journal.note_refused_in_pass(&grant.id, &resource.local_resource_id, resource.content_hash.as_deref());
                }
                if let Some(reason) = left_out_reason(registration.reason.as_deref()) {
                    pass.left_out.push((name(), reason));
                }
                match classify_discovery_skip(registration.reason.as_deref()) {
                    DiscoverySkip::Policy => {}
                    DiscoverySkip::Held => {
                        pass.unsynced += 1;
                        pass.held.push(name());
                    }
                    DiscoverySkip::Unsyncable => {
                        pass.unsynced += 1;
                        pass.unsyncable.push(name());
                    }
                    DiscoverySkip::Retry => {
                        pass.unsynced += 1;
                        pass.failed.push(name());
                    }
                }
            } else if registration.needs_payload
                && travels_to_spectra(&resource.native_format)
                && resource.size > MAX_NATIVE_PAYLOAD_BYTES
            {
                // A repair retry cannot shrink the file; say so once instead
                // of re-reading it on every repair scan.
                pass.oversized += 1;
                pass.left_out.push((name(), "too-large"));
                there.push((resource.local_resource_id.as_str(), resource.content_hash.as_deref()));
            } else if registration.needs_payload && travels_to_spectra(&resource.native_format) {
                uploads.push((resource, registration));
                continue;
            } else {
                // Spectra has these bytes already.
                there.push((resource.local_resource_id.as_str(), resource.content_hash.as_deref()));
            }
            processed += 1;
        }
        journal
            .mark_resources_reported(&grant.id, &there, !trust_reported)
            .map_err(|error| error.to_string())?;
        // A few at once: one slow or large file never holds the others back.
        let mut waiting = uploads.into_iter();
        let mut uploading = futures_util::stream::FuturesUnordered::new();
        for (resource, registration) in waiting.by_ref().take(UPLOADS_AT_ONCE) {
            uploading.push(upload_in_pass(&deployment, &credential, grant, resource, registration));
        }
        while let Some((resource, carried, outcome)) = uploading.next().await {
            if let Some((resource, registration)) = waiting.next() {
                uploading.push(upload_in_pass(&deployment, &credential, grant, resource, registration));
            }
            processed += 1;
            let name = || resource.relative_path.clone();
            if outcome.is_err() && !cloud_can_be_used(&deployment) {
                // The rest would fail too. The next pass carries on from here.
                return Err(CLOUD_AWAY_DETAIL.into());
            }
            if outcome.is_err() {
                // One file's upload must not hold the folder back: it retries
                // on its own schedule, and only a file that cannot be queued
                // waits for the next repair pass. A file Office holds open is
                // named as such, so the student knows closing it is the fix.
                pass.unsynced += 1;
                let path = grant.device_root().join(&resource.relative_path);
                let held_by_office = file_held_by_office(&path) || office_lock_exists(&path);
                let handed_off = hand_off_failed_upload(grant, journal, resource, generation);
                if held_by_office {
                    pass.held.push(name());
                } else if handed_off {
                    pass.retrying.push(name());
                } else {
                    pass.failed.push(name());
                }
            } else {
                let _ = journal.mark_resources_reported(
                    &grant.id,
                    &[(resource.local_resource_id.as_str(), resource.content_hash.as_deref())],
                    !trust_reported,
                );
                if carried {
                    sent.push(name());
                }
            }
            if progress_shown.elapsed() >= PROGRESS_EVERY {
                progress_shown = std::time::Instant::now();
                set_mount_status(journal, &grant.id, "syncing", MAKING_AVAILABLE, processed, total)?;
            }
        }
        if !to_report.is_empty() && progress_shown.elapsed() >= PROGRESS_EVERY && total > page.len() {
            progress_shown = std::time::Instant::now();
            set_mount_status(journal, &grant.id, "syncing", MAKING_AVAILABLE, processed, total)?;
        }
    }
    if sent.len() <= SENT_LISTED {
        for path in &sent {
            log_sync_in(journal, Some(&grant.id), Some(path), &grant.label, "toSpectra", &format!("Sent {path} to Spectra"));
        }
    } else {
        log_sync_in(journal, Some(&grant.id), None, &grant.label, "toSpectra", &format!("Sent {} files to Spectra", sent.len()));
    }
    if pass.complete && pass.online_only == 0 {
        let records = journal
            .resources_for_grant(&grant.id)
            .map_err(|error| error.to_string())?;
        let missing = missing_after_scan(
            ScanSight {
                complete: pass.complete,
                online_only: pass.online_only,
                saw_entries,
                selection: grant.selected_file().is_some(),
            },
            &records,
            generation,
        );
        for page in missing.chunks(100) {
            report_missing_resources(&deployment, &credential, &mount_id, page)
                .await
                .map_err(|error| error.to_string())?;
            for id in page {
                let _ = journal.mark_resource_unavailable(id, "missing-on-disk", generation);
            }
        }
    }
    // Every file this pass could read was sent, so the next pass can trust
    // them. Files it couldn't read were never marked reported and still go.
    if !trust_reported {
        let _ = journal.set_config(&verified_key, &current_time_ms().to_string());
        let _ = journal.end_pass(&grant.id, false);
        let _ = journal.delete_config(&pass_key);
    }
    let repair_delay_ms = if pass.needs_repair() {
        Some(record_mount_repair_retry(journal, &grant.id)?)
    } else {
        clear_mount_repair_retry(journal, &grant.id)?;
        None
    };
    let (detail, synced, total) = mount_pass_status(&pass, repair_delay_ms);
    set_mount_status(journal, &grant.id, "active", &detail, synced, total)?;
    log_sync_in(journal, Some(&grant.id), None, &grant.label, "scan", &format!("Checked {total} {}. {detail}", file_word(total)));
    remember_left_out(journal, &grant.id, &pass.left_out, !trust_reported, &files);
    remember_waiting_files(
        journal,
        &grant.id,
        &pass
            .held
            .iter()
            .chain(pass.retrying.iter())
            .cloned()
            .collect::<Vec<_>>(),
    );
    let _ = journal.set_config(
        &mount_synced_at_key(&grant.id),
        &current_time_ms().to_string(),
    );
    Ok(())
}

/// What the Devices page calls a file the cloud declined, when it stays out
/// for good rather than waiting on something.
fn left_out_reason(reason: Option<&str>) -> Option<&'static str> {
    match reason? {
        "filtered" => Some("excluded"),
        "ignored-by-user" => Some("ignored"),
        "explicit-only" => Some("waiting"),
        "resource-metadata-invalid" | REFUSED_ALONE => Some("unsupported"),
        _ => None,
    }
}

const LEFT_OUT_LIMIT: usize = 200;

/// Keeps the folder's list of files left out. A pass that read every file
/// replaces it; a pass that trusted unchanged files keeps the earlier entries
/// for files still in the folder, since it did not look at them again.
fn remember_left_out(
    journal: &Journal,
    grant_id: &str,
    found: &[(String, &'static str)],
    whole: bool,
    files: &[DiscoveredResource],
) {
    let mut list: Vec<NotIncludedFile> = found
        .iter()
        .map(|(path, reason)| NotIncludedFile { path: path.replace('\\', "/"), reason: (*reason).to_owned() })
        .collect();
    if !whole {
        let present = files.iter().map(|file| file.relative_path.replace('\\', "/")).collect::<HashSet<_>>();
        for earlier in read_left_out(journal, grant_id) {
            if present.contains(&earlier.path) && !list.iter().any(|entry| entry.path == earlier.path) {
                list.push(earlier);
            }
        }
    }
    list.sort_by(|left, right| left.path.cmp(&right.path));
    list.truncate(LEFT_OUT_LIMIT);
    write_left_out(journal, grant_id, &list);
}

fn write_left_out(journal: &Journal, grant_id: &str, list: &[NotIncludedFile]) {
    let key = format!("mount_left_out:{grant_id}");
    let _ = if list.is_empty() {
        journal.delete_config(&key)
    } else {
        journal.set_config(&key, &serde_json::to_string(list).unwrap_or_default())
    };
}

fn remember_one_left_out(journal: &Journal, grant_id: &str, path: &str, reason: &str) {
    let path = path.replace('\\', "/");
    let mut list = read_left_out(journal, grant_id);
    list.retain(|entry| entry.path != path);
    list.push(NotIncludedFile { path, reason: reason.to_owned() });
    list.sort_by(|left, right| left.path.cmp(&right.path));
    list.truncate(LEFT_OUT_LIMIT);
    write_left_out(journal, grant_id, &list);
}

fn forget_left_out(journal: &Journal, grant_id: &str, path: &str) {
    let path = path.replace('\\', "/");
    let mut list = read_left_out(journal, grant_id);
    let before = list.len();
    list.retain(|entry| entry.path != path);
    if list.len() != before {
        write_left_out(journal, grant_id, &list);
    }
}

fn read_left_out(journal: &Journal, grant_id: &str) -> Vec<NotIncludedFile> {
    journal
        .config(&format!("mount_left_out:{grant_id}"))
        .ok()
        .flatten()
        .and_then(|value| serde_json::from_str(&value).ok())
        .unwrap_or_default()
}

const OVERSIZED_FILE_DETAIL: &str = "Files over 100 MB stay on this computer only; compress their pictures and videos to sync them.";

/// One client for every download, so a run of them shares its connection.
fn download_client() -> reqwest::Result<reqwest::Client> {
    static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    if let Some(client) = CLIENT.get() {
        return Ok(client.clone());
    }
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(3))
        .build()?;
    Ok(CLIENT.get_or_init(|| client).clone())
}

/// Downloads a queued native package. The headers must arrive within the
/// ordinary request budget; the body then gets a budget sized to the package,
/// so a large deck on a slow school network finishes instead of timing out
/// and being re-downloaded forever.
async fn download_write_payload(url: &str) -> Result<Vec<u8>, (&'static str, String)> {
    let client = download_client().map_err(|error| ("request", error.to_string()))?;
    let response = tokio::time::timeout(
        spectra_bridge_core::retry::bridge_payload_timeout(),
        client.get(url).send(),
    )
    .await
    .map_err(|_| {
        (
            "timeout",
            "payload download did not start in time".to_owned(),
        )
    })?
    .and_then(reqwest::Response::error_for_status)
    .map_err(|error| ("request", error.to_string()))?;
    let budget = spectra_bridge_core::retry::bridge_payload_transfer_timeout(
        response
            .content_length()
            .unwrap_or(MAX_NATIVE_PAYLOAD_BYTES),
    );
    let bytes = tokio::time::timeout(budget, response.bytes())
        .await
        .map_err(|_| ("timeout", "payload download stalled".to_owned()))?
        .map_err(|error| ("body-read", error.to_string()))?;
    Ok(bytes.to_vec())
}

async fn process_write_request(
    grants: &Arc<GrantRegistry>,
    journal: &Arc<Journal>,
    deployment: &str,
    credential: &str,
    request: ClaimedWrite,
) -> anyhow::Result<bool> {
    if request.is_change_set() || onenote_sync::is_onenote_grant(journal, &request.grant_id) {
        return onenote_sync::process_write(journal, deployment, credential, request).await;
    }
    record_write_progress(journal, "resolving-target", Some(&request), None);
    let _moving = moving(&request.grant_id, &grant_label(grants, &request.grant_id), &request.relative_path, Way::FromSpectra);
    let relative = std::path::Path::new(&request.relative_path);
    let target = match resolve_write_target(
        grants,
        journal,
        &request.grant_id,
        &request.local_resource_id,
        relative,
    ) {
        Ok(target) => target,
        Err(error) => {
            record_write_progress(journal, "target-unavailable", Some(&request), None);
            complete_claimed_write(
                deployment,
                credential,
                journal,
                &request,
                "failed",
                None,
                Some(("target-unavailable", &error.to_string())),
            )
            .await?;
            return Ok(true);
        }
    };
    record_write_progress(journal, "checking-source", Some(&request), None);
    let actual_revision = match inspect_write_target(
        &HostPlatform,
        &target,
        &request.base_revision,
        Some(&request.content_hash),
    ) {
        ClaimPrecondition::Ready { revision } => {
            record_write_progress(journal, "source-ready", Some(&request), None);
            revision
        }
        ClaimPrecondition::Missing => {
            record_write_progress(journal, "source-missing", Some(&request), None);
            complete_claimed_write(
                deployment,
                credential,
                journal,
                &request,
                "conflicted",
                None,
                Some((
                    "externally-deleted",
                    "The file was removed outside Spectra; it was not recreated.",
                )),
            )
            .await?;
            return Ok(true);
        }
        ClaimPrecondition::Locked => {
            record_write_progress(journal, "source-locked", Some(&request), None);
            complete_claimed_write(
                deployment,
                credential,
                journal,
                &request,
                "waiting",
                None,
                Some(("office-locked", "Waiting for Office to finish saving")),
            )
            .await?;
            return Ok(false);
        }
        ClaimPrecondition::Stale { revision } => {
            record_write_progress(journal, "source-changed", Some(&request), None);
            complete_claimed_write(
                deployment,
                credential,
                journal,
                &request,
                "conflicted",
                Some(&revision),
                Some((
                    "stale-revision",
                    "The file changed before Spectra could write it.",
                )),
            )
            .await?;
            return Ok(true);
        }
        ClaimPrecondition::Unreadable { message } => {
            record_write_progress(journal, "source-unreadable", Some(&request), None);
            complete_claimed_write(
                deployment,
                credential,
                journal,
                &request,
                "waiting",
                None,
                Some(("file-read-failed", &message)),
            )
            .await?;
            return Ok(false);
        }
    };
    // The file already holds exactly this (an acknowledgement was lost, or the
    // same content was saved here): nothing to bring down, only to confirm.
    let already_here = actual_revision == request.content_hash;
    record_write_progress(journal, if already_here { "already-here" } else { "downloading-payload" }, Some(&request), None);
    let payload = match if already_here { Ok(Vec::new()) } else { download_write_payload(&request.payload_url).await } {
        Ok(bytes) => {
            record_write_progress(journal, "payload-downloaded", Some(&request), None);
            bytes
        }
        Err((phase, message)) => {
            record_write_progress(
                journal,
                "payload-download-failed",
                Some(&request),
                Some(phase),
            );
            complete_claimed_write(
                deployment,
                credential,
                journal,
                &request,
                "waiting",
                None,
                Some(("payload-download-failed", &message)),
            )
            .await?;
            return Ok(false);
        }
    };
    let payload_hash = hex::encode(sha2::Sha256::digest(&payload));
    if !already_here && payload_hash != request.content_hash {
        record_write_progress(journal, "payload-hash-mismatch", Some(&request), None);
        complete_claimed_write(
            deployment,
            credential,
            journal,
            &request,
            "failed",
            None,
            Some((
                "payload-hash-mismatch",
                "downloaded payload did not match its verified hash",
            )),
        )
        .await?;
        return Ok(true);
    }
    if !refresh_write_claim(deployment, credential, &request).await? {
        record_write_progress(journal, "claim-no-longer-current", Some(&request), None);
        return Ok(true);
    }
    let writer = SafeWriter::new(grants.clone(), journal.clone(), Arc::new(HostPlatform));
    record_write_progress(journal, "safe-writer-started", Some(&request), None);
    let result = writer.write_with_readback(WriteRequest {
        grant_id: &request.grant_id,
        relative_path: relative,
        resource_id: &request.local_resource_id,
        base_revision: &request.base_revision,
        known_revision: &actual_revision,
        bytes: &payload,
        expected_hash: &request.content_hash,
        idempotency_key: &request.idempotency_key,
    });
    match result {
        Ok(write_result) => {
            record_write_progress(journal, "safe-writer-verified", Some(&request), None);
            log_sync_in(journal, Some(&request.grant_id), Some(&request.relative_path), &grant_label(grants, &request.grant_id), "fromSpectra", &format!("Saved Spectra's changes to {}", request.relative_path));
            let completion = complete_claimed_write(
                deployment,
                credential,
                journal,
                &request,
                "verified",
                Some(&write_result.verified_revision),
                None,
            )
            .await?;
            if completion.is_some_and(|completion| !completion.ignored && completion.state == "verified")
                && let Err(error) = remember_written(grants, journal, &request)
            {
                eprintln!("[write] {} is told to Spectra once more: {error:#}", request.relative_path);
            }
            Ok(true)
        }
        Err(FsError::FileLocked) => {
            record_write_progress(journal, "safe-writer-locked", Some(&request), None);
            complete_claimed_write(
                deployment,
                credential,
                journal,
                &request,
                "waiting",
                Some(&actual_revision),
                Some(("office-locked", "Waiting for Office to finish saving")),
            )
            .await?;
            Ok(false)
        }
        Err(FsError::StaleRevision) => {
            record_write_progress(journal, "safe-writer-stale", Some(&request), None);
            log_sync_in(journal, Some(&request.grant_id), Some(&request.relative_path), &grant_label(grants, &request.grant_id), "conflict", &format!("{} changed here and in Spectra at once; both versions are kept", request.relative_path));
            complete_claimed_write(
                deployment,
                credential,
                journal,
                &request,
                "conflicted",
                Some(&actual_revision),
                Some((
                    "stale-revision",
                    "Word changed this file before Spectra could write it",
                )),
            )
            .await?;
            Ok(true)
        }
        // It changed in the moment since it was looked at: looked at again on the next try.
        Err(error) if already_here => {
            record_write_progress(journal, "source-changed", Some(&request), None);
            complete_claimed_write(deployment, credential, journal, &request, "waiting", None, Some(("file-read-failed", &error.to_string()))).await?;
            Ok(false)
        }
        Err(error) => {
            record_write_progress(journal, "safe-writer-failed", Some(&request), None);
            log_sync_in(journal, Some(&request.grant_id), Some(&request.relative_path), &grant_label(grants, &request.grant_id), "error", &format!("Couldn't save {}: {error}", request.relative_path));
            complete_claimed_write(
                deployment,
                credential,
                journal,
                &request,
                "failed",
                Some(&actual_revision),
                Some(("write-failed", &error.to_string())),
            )
            .await?;
            Ok(true)
        }
    }
}

/// Spectra has just been told that this file holds what it sent. Noted here
/// too, so the watcher seeing the file change has nothing to send back. A file
/// this computer didn't know yet is still told, which ties it to its work.
fn remember_written(grants: &GrantRegistry, journal: &Journal, request: &ClaimedWrite) -> anyhow::Result<()> {
    let Some(known) = journal.resource_by_id(&request.local_resource_id)?.filter(|known| known.available) else {
        return Ok(());
    };
    let path = resolve_write_target(
        grants,
        journal,
        &request.grant_id,
        &request.local_resource_id,
        std::path::Path::new(&request.relative_path),
    )?;
    // Saved again here in the meantime: that is a change of its own.
    let Some(snapshot) = stable_file_snapshot(&path)?.filter(|snapshot| snapshot.fingerprint == request.content_hash) else {
        return Ok(());
    };
    journal.upsert_resource(&ResourceRecord {
        volume: Some(snapshot.os_identity.volume),
        file_index: Some(snapshot.os_identity.file_index),
        content_hash: Some(request.content_hash.clone()),
        ..known
    })?;
    journal.mark_resource_reported(&request.local_resource_id, Some(&request.content_hash))?;
    if let Some(stat) = snapshot.verified_stat() {
        journal.record_verified_stat(&request.local_resource_id, &stat)?;
    }
    Ok(())
}

async fn drain_pending_payload_uploads(
    claims: &mut WorkClaims<'_>,
    grants: &Arc<GrantRegistry>,
    journal: &Arc<Journal>,
    deployment: &str,
    credential: &str,
    paused_grants: &HashSet<String>,
) -> anyhow::Result<usize> {
    let mut uploaded = 0usize;
    let mut notebook_pages = 0usize;
    for _ in 0..10 {
        // OneNote reads these one by one: a few at a time, the rest on the next pass.
        if notebook_pages >= 3 {
            break;
        }
        let page = claims.payload().await?;
        let Some(request) = page.request else {
            if page.has_more {
                continue;
            }
            break;
        };
        if paused_grants.contains(&request.grant_id) {
            // A paused folder sends nothing. Spectra asks for this file again
            // on a later pass, after the folder resumes; other folders go on.
            continue;
        }
        if onenote_sync::is_onenote_grant(journal, &request.grant_id) {
            notebook_pages += 1;
        }
        // One file that can't be read now never holds back the ones after it.
        if finish_pending_payload_upload(grants, journal, deployment, credential, request).await? {
            uploaded += 1;
        }
    }
    Ok(uploaded)
}

async fn finish_pending_payload_upload(
    grants: &Arc<GrantRegistry>,
    journal: &Arc<Journal>,
    deployment: &str,
    credential: &str,
    request: ClaimedPayloadUpload,
) -> anyhow::Result<bool> {
    if onenote_sync::is_onenote_grant(journal, &request.grant_id) {
        return onenote_sync::upload_requested(journal, deployment, credential, &request).await;
    }
    let Some(grant) = grants
        .device_grants()
        .into_iter()
        .find(|grant| grant.id == request.grant_id)
    else {
        return Ok(false);
    };
    let target = match grants.resolve(
        &request.grant_id,
        std::path::Path::new(&request.relative_path),
    ) {
        Ok(path) => path,
        Err(_) => return Ok(false),
    };
    if !target.exists() || is_office_lock_file(&target) {
        return Ok(false);
    }
    if HostPlatform.is_locked(&target).unwrap_or(false) {
        let _ = enqueue_locked_path(&grant, journal, &target);
        return Ok(false);
    }
    if office_lock_exists(&target) {
        let _ = enqueue_locked_path(&grant, journal, &target);
    }
    let mut snapshot = match stable_file_snapshot(&target) {
        Ok(Some(snapshot)) => snapshot,
        Ok(None) | Err(_) => {
            let _ = enqueue_locked_path(&grant, journal, &target);
            return Ok(false);
        }
    };
    if !travels_to_spectra(&request.native_format) || snapshot.size > MAX_NATIVE_PAYLOAD_BYTES {
        return Ok(false);
    }
    if uploads::held(&snapshot.fingerprint, snapshot.size).is_some() {
        return Ok(false);
    }
    let _room = room_for(&BULK_ROOM, BULK_STEP, snapshot.size).await;
    let Ok(bytes) = snapshot.read_bytes() else { return Ok(false) };
    let hash = hex::encode(sha2::Sha256::digest(&bytes));
    drop(snapshot);
    match upload_resource_payload(
        deployment,
        credential,
        &request.replica_id,
        bytes,
        &hash,
        media_type(&request.native_format),
    )
    .await
    {
        Ok(_) => Ok(true),
        // The way to Spectra failed: the ones after it would too.
        Err(error) if cloud_gate::is_unavailable(&error) || should_repair_pairing(&error.to_string()) => Err(error),
        // Spectra asks for this one again later.
        Err(error) => {
            eprintln!("[sync] a file Spectra asked for was not taken: {error:#}");
            Ok(false)
        }
    }
}

async fn drain_write_requests(
    claims: &mut WorkClaims<'_>,
    grants: &Arc<GrantRegistry>,
    journal: &Arc<Journal>,
    deployment: &str,
    credential: &str,
    paused_grants: &HashSet<String>,
) -> anyhow::Result<usize> {
    let mut by_replica = BTreeMap::<String, Vec<ClaimedWrite>>::new();
    // Bound simultaneous payload memory and time spent prefetching leases.
    for _ in 0..4 {
        let request = match claims.write().await {
            Ok(Some(request)) => request,
            Ok(None) => break,
            Err(error) => {
                let error_text = error.to_string();
                let error_hint = error_text.split("; body=").next().unwrap_or(&error_text);
                record_write_progress(journal, "claim-failed", None, Some(error_hint));
                return Err(error);
            }
        };
        record_write_progress(journal, "claimed", Some(&request), None);
        if paused_grants.contains(&request.grant_id) {
            // A paused folder takes no writes; Spectra offers this one again later.
            complete_claimed_write(
                deployment,
                credential,
                journal,
                &request,
                "waiting",
                None,
                Some(("folder-paused", "This folder is paused on this computer.")),
            )
            .await?;
            continue;
        }
        by_replica
            .entry(request.replica_id.clone())
            .or_default()
            .push(request);
    }
    let mut tasks = tokio::task::JoinSet::new();
    for requests in by_replica.into_values() {
        let grants = grants.clone();
        let journal = journal.clone();
        let deployment = deployment.to_owned();
        let credential = credential.to_owned();
        tasks.spawn(async move {
            let mut handled = 0;
            let mut requests = requests.into_iter();
            while let Some(request) = requests.next() {
                if process_write_request(&grants, &journal, &deployment, &credential, request)
                    .await?
                {
                    handled += 1;
                } else {
                    // Preserve ordering for one file: a parked write must be
                    // retried before a later revision for the same replica.
                    for blocked in requests {
                        complete_claimed_write(
                            &deployment,
                            &credential,
                            &journal,
                            &blocked,
                            "waiting",
                            None,
                            Some((
                                "prior-write-pending",
                                "Waiting for an earlier save to finish",
                            )),
                        )
                        .await?;
                    }
                    break;
                }
            }
            Ok::<usize, anyhow::Error>(handled)
        });
    }
    let mut handled = 0;
    while let Some(result) = tasks.join_next().await {
        handled += result??;
    }
    Ok(handled)
}

fn collision_path(root: &std::path::Path, requested: &std::path::Path) -> std::path::PathBuf {
    if !root.join(requested).exists() {
        return requested.to_owned();
    }
    let parent = requested
        .parent()
        .unwrap_or_else(|| std::path::Path::new(""));
    let name = requested
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("file");
    let dot = name.rfind('.');
    let (stem, extension) = match dot {
        Some(index) if index > 0 => (&name[..index], &name[index..]),
        _ => (name, ""),
    };
    for index in 2..10_000 {
        let candidate = parent.join(format!("{stem} (Spectra {index}){extension}"));
        if !root.join(&candidate).exists() {
            return candidate;
        }
    }
    requested.to_owned()
}

async fn drain_structure_requests(
    claims: &mut WorkClaims<'_>,
    grants: &Arc<GrantRegistry>,
    journal: &Arc<Journal>,
    deployment: &str,
    credential: &str,
    paused_grants: &HashSet<String>,
) -> anyhow::Result<usize> {
    let mut handled = 0;
    for _ in 0..20 {
        let Some(request) = claims.structure().await? else {
            break;
        };
        if paused_grants.contains(&request.grant_id) {
            // A paused folder is not reorganized; Spectra offers this change
            // again later, as it does a paused folder's writes.
            complete_claimed_structure(
                deployment,
                credential,
                journal,
                &request,
                "waiting",
                None,
                Some(("folder-paused", "This folder is paused on this computer.")),
            )
            .await?;
            continue;
        }
        if onenote_sync::is_onenote_grant(journal, &request.grant_id) {
            if refresh_structure_claim(deployment, credential, &request).await? {
                onenote_sync::process_structure(journal, deployment, credential, &request).await?;
            }
            handled += 1;
            continue;
        }
        let relative_source = std::path::Path::new(&request.source_relative_path);
        let target_candidate = request
            .target_relative_path
            .as_deref()
            .map(std::path::Path::new);
        let grant = grants
            .device_grants()
            .into_iter()
            .find(|grant| grant.id == request.grant_id);
        let Some(grant) = grant else {
            complete_claimed_structure(
                deployment,
                credential,
                journal,
                &request,
                "failed",
                None,
                Some((
                    "grant-unavailable",
                    "The selected folder is no longer available.",
                )),
            )
            .await?;
            handled += 1;
            continue;
        };
        if !refresh_structure_claim(deployment, credential, &request).await? {
            continue;
        }
        let writer = SafeWriter::new(grants.clone(), journal.clone(), Arc::new(HostPlatform));
        let result = match request.kind.as_str() {
            "delete" => writer
                .recycle_with_base(
                    &request.grant_id,
                    relative_source,
                    &request.local_resource_id,
                    &request.idempotency_key,
                    request.base_revision.as_deref(),
                )
                .map(|_| None),
            "move" | "rename" => match target_candidate {
                Some(target) => (|| -> Result<Option<String>, FsError> {
                    // Validate before creating parents; a symlink in the
                    // selected folder must not authorize directories outside it.
                    grants.resolve(&request.grant_id, target)?;
                    let candidate = collision_path(grant.device_root(), target);
                    let actual = journal.reserve_structure_target(
                        &request.idempotency_key,
                        &candidate.to_string_lossy().replace('\\', "/"),
                    )?;
                    writer.relocate_with_base(
                        &request.grant_id,
                        relative_source,
                        std::path::Path::new(&actual),
                        &request.local_resource_id,
                        &request.idempotency_key,
                        request.base_revision.as_deref(),
                    )?;
                    Ok(Some(actual))
                })(),
                None => Err(FsError::Other(anyhow::anyhow!("structure target missing"))),
            },
            _ => Err(FsError::Other(anyhow::anyhow!(
                "unknown structure operation"
            ))),
        };
        match result {
            Ok(actual) => {
                complete_claimed_structure(
                    deployment,
                    credential,
                    journal,
                    &request,
                    "verified",
                    actual.as_deref(),
                    None,
                )
                .await?
            }
            Err(FsError::FileLocked) => {
                complete_claimed_structure(
                    deployment,
                    credential,
                    journal,
                    &request,
                    "waiting",
                    None,
                    Some(("office-locked", "The file is open in another application.")),
                )
                .await?
            }
            Err(error) => {
                complete_claimed_structure(
                    deployment,
                    credential,
                    journal,
                    &request,
                    if matches!(error, FsError::StaleRevision) {
                        "conflicted"
                    } else if matches!(error, FsError::Io(_)) {
                        "waiting"
                    } else {
                        "failed"
                    },
                    None,
                    Some((
                        if matches!(error, FsError::StaleRevision) {
                            "stale-revision"
                        } else {
                            "structure-operation-failed"
                        },
                        &error.to_string(),
                    )),
                )
                .await?
            }
        }
        handled += 1;
    }
    Ok(handled)
}

async fn complete_claimed_write(
    deployment: &str,
    credential: &str,
    journal: &Journal,
    request: &ClaimedWrite,
    outcome: &str,
    actual_revision: Option<&str>,
    error: Option<(&str, &str)>,
) -> anyhow::Result<Option<spectra_bridge_core::sync::WriteCompletion>> {
    record_write_progress(journal, "ack-enqueue", Some(request), Some(outcome));
    journal.enqueue_native_ack(
        &request.request_id,
        request.claim_generation,
        request.claim_token.as_deref(),
        outcome,
        actual_revision,
        error,
    )?;
    let ack = journal.due_native_acks(500)?.into_iter().find(|item| {
        item.kind == "write"
            && item.request_id == request.request_id
            && item.outcome == outcome
            && item.claim_generation == request.claim_generation
            && item.claim_token.as_deref() == request.claim_token.as_deref()
    });
    let Some(ack) = ack else {
        record_write_progress(journal, "ack-not-due", Some(request), None);
        return Ok(None);
    };
    let readback = (ack.outcome == "verified")
        .then(|| onenote_sync::readback_for(journal, &ack.request_id))
        .flatten();
    let result = complete_write_with_claim(
        deployment,
        credential,
        &ack.request_id,
        &ack.outcome,
        ack.actual_revision.as_deref(),
        match (ack.error_code.as_deref(), ack.error_message.as_deref()) {
            (Some(code), Some(message)) => Some((code, message)),
            _ => None,
        },
        ack.claim_generation,
        ack.claim_token.as_deref(),
        readback.as_ref(),
    )
    .await;
    match result {
        Ok(completion) => {
            record_write_progress(
                journal,
                if completion.ignored {
                    "ack-ignored"
                } else {
                    "acknowledged"
                },
                Some(request),
                completion
                    .reason
                    .as_deref()
                    .or(Some(completion.state.as_str())),
            );
            journal.acknowledge_native_ack(ack.id)?;
            onenote_sync::acknowledged(journal, &ack.request_id, &completion);
            Ok(Some(completion))
        }
        Err(error) => {
            record_write_progress(
                journal,
                "ack-retry",
                Some(request),
                Some(if error.to_string().contains("BRIDGE_CREDENTIAL_INVALID") {
                    "credential-invalid"
                } else {
                    "request-failed"
                }),
            );
            let retry_key = ack.id.to_string();
            journal
                .retry_native_ack(ack.id, Backoff::delay_for_attempt(ack.attempts, &retry_key))?;
            // The file operation has already reached its local durable state;
            // only the cloud acknowledgement remains to be retried.
            Ok(None)
        }
    }
}

/// Times an answer about finished work may be refused: about four hours.
const REFUSED_ACKS: u32 = 20;

async fn drain_native_ack_queue(
    journal: &Journal,
    deployment: &str,
    credential: &str,
) -> anyhow::Result<usize> {
    let mut handled = 0;
    for ack in journal.due_native_acks(100)? {
        let result = send_native_ack(journal, deployment, credential, &ack).await;
        match result {
            Ok(completion) => {
                journal.acknowledge_native_ack(ack.id)?;
                if ack.kind == "write" {
                    onenote_sync::acknowledged(journal, &ack.request_id, &completion);
                }
                handled += 1;
            }
            // None of the others would arrive either; they go once Spectra answers.
            Err(error) if cloud_gate::is_unavailable(&error) => return Err(error),
            // Refused for hours: Spectra has settled that request some other way,
            // or hands it out again and is answered afresh.
            Err(error) if ack.attempts >= REFUSED_ACKS && error.is::<CloudRefused>() => {
                eprintln!("[sync] an answer Spectra keeps refusing is no longer sent: {error:#}");
                journal.acknowledge_native_ack(ack.id)?;
            }
            Err(_) => {
                let retry_key = ack.id.to_string();
                journal.retry_native_ack(
                    ack.id,
                    Backoff::delay_for_attempt(ack.attempts, &retry_key),
                )?;
            }
        }
    }
    Ok(handled)
}

async fn send_native_ack(
    journal: &Journal,
    deployment: &str,
    credential: &str,
    ack: &NativeAckItem,
) -> anyhow::Result<WriteCompletion> {
    let error = match (ack.error_code.as_deref(), ack.error_message.as_deref()) {
        (Some(code), Some(message)) => Some((code, message)),
        _ => None,
    };
    match ack.kind.as_str() {
        "structure" => {
            complete_fs_request_with_claim(
                deployment,
                credential,
                &ack.request_id,
                &ack.outcome,
                ack.actual_relative_path.as_deref(),
                error,
                ack.claim_generation,
                ack.claim_token.as_deref(),
            )
            .await
        }
        "write" => {
            let readback = (ack.outcome == "verified")
                .then(|| onenote_sync::readback_for(journal, &ack.request_id))
                .flatten();
            complete_write_with_claim(
                deployment,
                credential,
                &ack.request_id,
                &ack.outcome,
                ack.actual_revision.as_deref(),
                error,
                ack.claim_generation,
                ack.claim_token.as_deref(),
                readback.as_ref(),
            )
            .await
        }
        _ => anyhow::bail!("unsupported native acknowledgement kind"),
    }
}

async fn complete_claimed_structure(
    deployment: &str,
    credential: &str,
    journal: &Journal,
    request: &ClaimedFsRequest,
    outcome: &str,
    actual_path: Option<&str>,
    error: Option<(&str, &str)>,
) -> anyhow::Result<()> {
    journal.enqueue_structure_ack(
        &request.request_id,
        request.claim_generation,
        request.claim_token.as_deref(),
        outcome,
        actual_path,
        error,
    )?;
    let ack = journal.due_native_acks(500)?.into_iter().find(|ack| {
        ack.kind == "structure"
            && ack.request_id == request.request_id
            && ack.claim_generation == request.claim_generation
            && ack.claim_token == request.claim_token
    });
    if let Some(ack) = ack {
        if send_native_ack(journal, deployment, credential, &ack).await.is_ok() {
            journal.acknowledge_native_ack(ack.id)?;
        } else {
            journal.retry_native_ack(
                ack.id,
                Backoff::delay_for_attempt(ack.attempts, &ack.id.to_string()),
            )?;
        }
    }
    Ok(())
}

/// The watcher's step while nothing is pending. A change is heard at once.
const IDLE_STEP: std::time::Duration = std::time::Duration::from_secs(2);
/// How long after the last change a folder counts as in use.
const IN_USE_FOR: std::time::Duration = std::time::Duration::from_secs(3 * 60);
const HOLD_LOOK: std::time::Duration = std::time::Duration::from_secs(2);
const HOLD_LOOK_IDLE: std::time::Duration = std::time::Duration::from_secs(60);

/// Files last seen open in Office: the ones closed since are free again.
fn release_closed_files(grant: &Grant, journal: &Journal) -> bool {
    let prefix = lock_hold_key(&grant.id, "");
    let mut queued = false;
    for (key, _) in journal.config_prefix(&prefix).unwrap_or_default() {
        let Some(resource) = key.strip_prefix(&prefix).and_then(|id| journal.resource_by_id(id).ok().flatten()) else {
            continue;
        };
        let path = grant.device_root().join(std::path::Path::new(&resource.path_key));
        if resource.available && !file_held_by_office(&path) {
            queued |= enqueue_unlocked_path(grant, journal, &path).is_ok_and(|queued| queued > 0);
        }
    }
    queued
}

/// What Spectra was told about a folder being there. A drive or network share
/// that comes and goes is told about less often, and only once it stays.
struct Availability {
    told_away: bool,
    away_since: Option<std::time::Instant>,
    /// Times it went away in the last hour or so.
    times_away: u32,
    last_away: Option<std::time::Instant>,
    failures: u32,
    next_try: Option<std::time::Instant>,
}

impl Availability {
    fn key(grant_id: &str) -> String {
        format!("mount_availability:{grant_id}")
    }

    fn new(journal: &Journal, grant_id: &str) -> Self {
        Self {
            told_away: journal.config(&Self::key(grant_id)).ok().flatten().as_deref() == Some("unavailable"),
            away_since: None,
            times_away: 0,
            last_away: None,
            failures: 0,
            next_try: None,
        }
    }

    /// A folder that keeps coming and going is given longer to settle: 0 s for
    /// the first times, then from half a minute up to a quarter of an hour.
    fn settle_first(&self) -> std::time::Duration {
        match self.times_away.checked_sub(3) {
            None | Some(0) => std::time::Duration::ZERO,
            Some(more) => std::time::Duration::from_secs(30 * (1 << (more - 1).min(5))).min(HELD_RETRY),
        }
    }

    /// `Some` when Spectra should be told now that the folder is there or not.
    fn news_now(&mut self, available: bool, now: std::time::Instant) -> Option<bool> {
        if available {
            self.away_since = None;
        } else if self.away_since.is_none() {
            if self.last_away.is_some_and(|at| now.saturating_duration_since(at) > std::time::Duration::from_secs(3_600)) {
                self.times_away = 0;
            }
            self.away_since = Some(now);
            self.last_away = Some(now);
            self.times_away = self.times_away.saturating_add(1);
        }
        let news = self.told_away == available;
        let settled = self.away_since.is_none_or(|at| now.saturating_duration_since(at) >= self.settle_first());
        (news && settled && self.next_try.is_none_or(|at| at <= now)).then_some(available)
    }

    fn told(&mut self, journal: &Journal, grant_id: &str, there: bool, heard: bool, now: std::time::Instant) {
        if !heard {
            self.failures = self.failures.saturating_add(1);
            let wait = bridge_mount_repair_delay_ms(self.failures, grant_id);
            self.next_try = Some(now + std::time::Duration::from_millis(wait));
            return;
        }
        (self.failures, self.next_try, self.told_away) = (0, None, !there);
        let _ = if there {
            journal.delete_config(&Self::key(grant_id))
        } else {
            journal.set_config(&Self::key(grant_id), "unavailable")
        };
    }
}

fn spawn_grant_watcher(
    grant: Grant,
    grants: Arc<GrantRegistry>,
    journal: Arc<Journal>,
    wake: PollWake,
    active_mount_syncs: ActiveMountSyncs,
) {
    // Capture before spawning: a queued old watcher must not acquire a lease
    // from a later owner when the executor eventually starts it.
    let Some(lease) = active_mount_syncs.pairing.lease() else {
        return;
    };
    let watch = async move {
        let config = WatcherConfig::for_root(std::path::Path::new(grant.device_root()));
        // Keep startup in the same path as reconnects.  A watcher can be
        // created immediately for a newly selected folder, but that does not
        // perform the initial repair scan; the `watcher.is_none()` branch
        // below owns both watcher creation and the first `sync_grant` call.
        // Starting with `Some` would leave a new mount at the initial
        // `scanning` status forever because no filesystem event is guaranteed
        // after selection.
        let mut watcher: Option<MountWatcher> = None;
        let mut stability = StabilityTracker::new(config.stability_window);
        let mut pacing = Pacing::default();
        let mut pending_files = HashSet::<std::path::PathBuf>::new();
        let mut pending_missing = HashMap::<std::path::PathBuf, std::time::Instant>::new();
        let mut last_reconciliation = std::time::Instant::now();
        let mut last_hold_scan = std::time::Instant::now();
        let mut hold_scan_cursor: Option<String> = None;
        let mut last_heard = std::time::Instant::now();
        let mut watcher_start_attempts = 0u32;
        let mut next_watcher_start = std::time::Instant::now();
        let mut availability = Availability::new(&journal, &grant.id);
        // A pass over the whole folder can take hours the first time. It runs
        // beside this loop, so what the person saves meanwhile goes first.
        let mut pass: Option<tauri::async_runtime::JoinHandle<()>> = None;
        let mut pass_due: Option<std::time::Instant> = None;
        let mut step = TICK;
        loop {
            match watcher.as_ref().map(MountWatcher::heard) {
                Some(heard) => {
                    tokio::select! {
                        // One save is several events, a copied folder thousands,
                        // and some programs never stop writing.
                        () = heard.notified() => {
                            let first = pending_files.is_empty() && last_heard.elapsed() > IDLE_STEP;
                            tokio::time::sleep(if first { TICK / 3 } else { TICK }).await;
                        }
                        () = tokio::time::sleep(step) => {}
                    }
                }
                None => tokio::time::sleep(step).await,
            }
            step = IDLE_STEP;
            if wake.is_shutdown() {
                break;
            }
            if !grants
                .device_grants()
                .iter()
                .any(|candidate| candidate.id == grant.id)
            {
                break;
            }
            let now = std::time::Instant::now();
            let available = grant.is_available();
            if let Some(there) = availability.news_now(available, now) {
                let told = match (deployment_url(&journal), grant_device_id(&journal, &grant)) {
                    (Ok(url), Ok(device_id)) if cloud_can_be_used(&url) => match HostPlatform.read_credential(&device_id) {
                        Ok(Some(credential)) => set_mount_availability(&url, &credential, &grant.id, there).await.is_ok(),
                        _ => false,
                    },
                    _ => false,
                };
                availability.told(&journal, &grant.id, there, told, now);
            }
            if !available {
                watcher = None;
                let _ = set_mount_status(
                    &journal,
                    &grant.id,
                    "unavailable",
                    "Folder is unavailable on this device; reconnect the drive to resume.",
                    0,
                    0,
                );
                continue;
            }
            if watcher.is_none() && now >= next_watcher_start {
                watcher = MountWatcher::start_selection(
                    grant.device_root(),
                    grant.selected_file(),
                    config.clone(),
                )
                .ok();
                if watcher.is_none() {
                    watcher_start_attempts = watcher_start_attempts.saturating_add(1);
                    let delay_ms = bridge_mount_repair_delay_ms(
                        watcher_start_attempts,
                        &format!("watcher:{}", grant.id),
                    );
                    next_watcher_start = now + std::time::Duration::from_millis(delay_ms);
                    let _ = set_mount_status(
                        &journal,
                        &grant.id,
                        "waiting",
                        &format!(
                            "Folder change monitoring could not start. Retrying in {}.",
                            display_retry_delay(delay_ms),
                        ),
                        0,
                        0,
                    );
                } else {
                    watcher_start_attempts = 0;
                    next_watcher_start = now;
                    // Back first: each file stands where it stood, then the
                    // pass reports what changed while the drive was away.
                    pass_due = Some(now + availability.settle_first());
                    stability = StabilityTracker::new(config.stability_window);
                    pending_files.clear();
                    pending_missing.clear();
                }
            }
            let pass_running = pass.as_ref().is_some_and(|pass| !pass.inner().is_finished())
                || active_mount_syncs.running(&grant.id);
            if !pass_running
                && (pass_due.is_some_and(|at| at <= now)
                    || last_reconciliation.elapsed() >= config.reconciliation_interval
                    || (pass_due.is_none() && !folder_paused(&journal, &grant.id) && mount_repair_retry_due(&journal, &grant.id)))
            {
                pass_due = None;
                last_reconciliation = now;
                let (grant, journal, active_mount_syncs, wake) = (grant.clone(), journal.clone(), active_mount_syncs.clone(), wake.clone());
                pass = Some(tauri::async_runtime::spawn(async move {
                    let _ = sync_grant(&grant, &journal, &active_mount_syncs).await;
                    // A file the pass could not send waits in the queue now.
                    wake.wake();
                }));
            }
            // While a pass runs, the folder's status is the pass's to tell.
            let note = |detail: &str| {
                if !active_mount_syncs.running(&grant.id) {
                    let _ = set_mount_file_note(&journal, &grant.id, detail);
                }
            };
            if watcher.is_none() {
                continue;
            }
            let batch = watcher
                .as_ref()
                .map(MountWatcher::drain_paths)
                .unwrap_or_default();
            let mut local_work_queued = false;
            let observed_at = std::time::Instant::now();
            if batch != Default::default() {
                last_heard = observed_at;
            }
            // `classify_changed_paths` already maps Office owner files to the
            // documents they lock, so neither list contains a `~$` path.
            for path in batch.existing_files {
                stability.mark_changed(&path);
                pacing.changed(&path, observed_at);
                pending_missing.remove(&path);
                pending_files.insert(path);
            }
            for path in batch.missing_paths {
                pending_files.remove(&path);
                pending_missing.entry(path).or_insert(observed_at);
            }
            if let Some(failure) = batch.failures.first() {
                note(&format!(
                    "{} could not be read yet; other files continue syncing.",
                    name_files(std::slice::from_ref(&failure.relative_path)),
                ));
            }
            // Spectra must know the folder before it can be told about a file.
            if pass_running && journal.config(&format!("cloud_mount:{}", grant.id)).is_ok_and(|mount| mount.is_none()) {
                continue;
            }

            let mut generation = None;
            let mut failed_paths: Vec<std::path::PathBuf> = Vec::new();
            let mut kept_as_is: Option<KeptAsIsGate> = None;
            for path in pending_files.clone() {
                if !pacing.ready(&path, observed_at) {
                    continue;
                }
                let format = native_format(&path);
                if !travels_to_spectra(&format) {
                    pending_files.remove(&path);
                    pacing.settled(&path);
                    continue;
                }
                // A new PDF or picture passes the folder rules (folder_rules.rs).
                if spectra_bridge_core::native_formats::is_kept_as_is(&format)
                    && grant.selected_file().is_none()
                    && journal
                        .resource_by_path(&grant.id, &relative_key(grant.device_root(), &path))
                        .is_ok_and(|record| record.is_none_or(|record| !record.available))
                {
                    let gate = kept_as_is.get_or_insert_with(|| {
                        kept_as_is_gate(&grant, &journal, &journal.resources_for_grant(&grant.id).unwrap_or_default())
                    });
                    let size = std::fs::metadata(&path).map(|metadata| metadata.len()).unwrap_or(0);
                    if path.is_file() && gate.check(&path, size).is_err() {
                        pending_files.remove(&path);
                        continue;
                    }
                }
                if grant.selected_file().is_some()
                    && path
                        .canonicalize()
                        .is_ok_and(|canonical| !grant.permits_path(&canonical))
                {
                    pending_files.remove(&path);
                    failed_paths.push(path);
                    continue;
                }
                if !path.exists() {
                    pending_files.remove(&path);
                    pending_missing.entry(path).or_insert(observed_at);
                    continue;
                }
                if !listed_with_this_case(&path) {
                    // A case-only rename: the old spelling still opens the
                    // file on Windows and macOS. Its new spelling carries it.
                    pending_files.remove(&path);
                    continue;
                }
                if is_held_back_conflict_copy(grant.device_root(), &path)
                    && journal
                        .resource_by_path(&grant.id, &relative_key(grant.device_root(), &path))
                        .is_ok_and(|record| record.is_none())
                {
                    pending_files.remove(&path);
                    note(&format!(
                        "{} looks like a copy your cloud drive made when two edits met, so Spectra left it out. Rename it to add it.",
                        name_files(&[relative_key(grant.device_root(), &path)]),
                    ));
                    continue;
                }
                if is_online_only(&path) {
                    // Hashing a cloud placeholder downloads it again right
                    // after the student chose 'Free up space'. It syncs once
                    // the provider brings its bytes back to this device.
                    pending_files.remove(&path);
                    continue;
                }
                if file_held_by_office(&path) {
                    if enqueue_locked_path(&grant, &journal, &path)
                        .map(|queued| queued > 0)
                        .unwrap_or(false)
                    {
                        local_work_queued = true;
                        note(&format!(
                            "{} is open in Office. Spectra will sync it after Office finishes saving.",
                            name_files(&[relative_key(grant.device_root(), &path)]),
                        ));
                    }
                    pacing.held(&path, observed_at);
                    continue;
                }
                if recheck_when_waiting_file_frees(
                    &journal,
                    &grant.id,
                    &relative_key(grant.device_root(), &path),
                ) {
                    local_work_queued = true;
                }
                if enqueue_unlocked_path(&grant, &journal, &path)
                    .map(|queued| queued > 0)
                    .unwrap_or(false)
                {
                    local_work_queued = true;
                }
                match heavy(|| stability.observe(&path, observed_at)) {
                    Ok(Some(hash)) => {
                        let current_generation = match generation {
                            Some(value) => value,
                            None => match journal.next_generation(&grant.id) {
                                Ok(value) => {
                                    generation = Some(value);
                                    value
                                }
                                Err(_) => {
                                    failed_paths.push(path.clone());
                                    continue;
                                }
                            },
                        };
                        match heavy(|| enqueue_stable_change(
                            &grant,
                            &journal,
                            &path,
                            &hash,
                            current_generation,
                        )) {
                            Ok(changed) => {
                                local_work_queued |= changed;
                                pending_files.remove(&path);
                                if changed {
                                    let size = std::fs::metadata(&path).map_or(0, |metadata| metadata.len());
                                    pacing.sent(&path, size, observed_at);
                                } else {
                                    pacing.settled(&path);
                                }
                            }
                            Err(_) => failed_paths.push(path.clone()),
                        }
                    }
                    Ok(None) => {}
                    Err(_) => failed_paths.push(path.clone()),
                }
            }
            // Files vanishing with their folder (a drive unplugged, a share
            // unmounted) wait for the folder: they are not available, not gone.
            let settled_missing = if folder_can_say_gone(&grant) {
                pending_missing
                    .iter()
                    .filter(|(_, first_seen)| {
                        observed_at.duration_since(**first_seen) >= config.stability_window
                    })
                    .map(|(path, _)| path.clone())
                    .collect::<Vec<_>>()
            } else {
                Vec::new()
            };
            for path in settled_missing {
                let current_generation = match generation {
                    Some(value) => value,
                    None => match journal.next_generation(&grant.id) {
                        Ok(value) => {
                            generation = Some(value);
                            value
                        }
                        Err(_) => {
                            failed_paths.push(path.clone());
                            continue;
                        }
                    },
                };
                match enqueue_missing_path(&grant, &journal, &path, current_generation) {
                    Ok(queued) => {
                        local_work_queued |= queued > 0;
                        pending_missing.remove(&path);
                    }
                    Err(_) => failed_paths.push(path.clone()),
                }
            }
            if !failed_paths.is_empty() {
                // The file stays pending and is tried again, less often each
                // time; the folder itself is not stuck, so it stays active.
                for path in &failed_paths {
                    pacing.failed(path, observed_at);
                }
                let names = failed_paths
                    .iter()
                    .map(|path| relative_key(grant.device_root(), path))
                    .collect::<Vec<_>>();
                note(&format!(
                    "{} could not be synced yet; Spectra keeps retrying and other files continue.",
                    name_files(&names),
                ));
            } else if generation.is_some() {
                note("Changes queued safely");
            }
            // Opening a document in Office is heard, so the folder is only gone
            // through file by file while something happens in it, and now and then.
            let in_use = last_heard.elapsed() < IN_USE_FOR;
            if last_hold_scan.elapsed() >= if in_use { HOLD_LOOK } else { HOLD_LOOK_IDLE } {
                last_hold_scan = std::time::Instant::now();
                local_work_queued |= heavy(|| release_closed_files(&grant, &journal));
                if let Ok(resources) =
                    journal.resource_probe_page(&grant.id, hold_scan_cursor.as_deref(), 100)
                {
                    hold_scan_cursor = if resources.len() == 100 {
                        resources
                            .last()
                            .map(|resource| resource.local_resource_id.clone())
                    } else {
                        None
                    };
                    for resource in resources {
                        if !resource.available {
                            continue;
                        }
                        let held_path = grant
                            .device_root()
                            .join(std::path::Path::new(&resource.path_key));
                        if file_held_by_office(&held_path) {
                            if enqueue_locked_path(&grant, &journal, &held_path)
                                .map(|queued| queued > 0)
                                .unwrap_or(false)
                            {
                                local_work_queued = true;
                            }
                        } else if enqueue_unlocked_path(&grant, &journal, &held_path)
                            .map(|queued| queued > 0)
                            .unwrap_or(false)
                        {
                            local_work_queued = true;
                        }
                    }
                }
            }
            pacing.forget_calm(observed_at);
            if !pending_missing.is_empty() {
                step = TICK;
            } else if let Some(wait) = pacing.next_look(&pending_files, observed_at) {
                step = wait.min(IDLE_STEP);
            }
            if local_work_queued {
                // The journal is the idempotent side-effect boundary. This is
                // only a wake hint; a worker retry never replays a completed
                // native write because claims and receipts remain durable.
                wake.wake();
            }
        }
    };
    tauri::async_runtime::spawn(async move {
        lease.run(watch).await;
    });
}

/// The folder's status before a pass, put back if the pass never says how it went.
struct PassStatus<'a> {
    journal: &'a Journal,
    key: String,
    before: Option<String>,
}

impl<'a> PassStatus<'a> {
    fn watch(journal: &'a Journal, grant_id: &str) -> Self {
        let key = format!("mount_status:{grant_id}");
        let before = journal.config(&key).ok().flatten().filter(|value| !is_mid_pass(value));
        Self { journal, key, before }
    }
}

impl Drop for PassStatus<'_> {
    fn drop(&mut self) {
        let mid_pass = self.journal.config(&self.key).ok().flatten().is_some_and(|value| is_mid_pass(&value));
        if !mid_pass {
            return;
        }
        let _ = match &self.before {
            Some(value) => self.journal.set_config(&self.key, value),
            None => self.journal.delete_config(&self.key),
        };
    }
}

fn is_mid_pass(status: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(status)
        .ok()
        .and_then(|value| value.get("state").and_then(|state| state.as_str()).map(|state| state == "scanning" || state == "syncing"))
        .unwrap_or(false)
}

/// A pass that was running when the app last closed is not running now.
fn settle_interrupted_passes(journal: &Journal) {
    for (key, value) in journal.config_prefix("mount_status:").unwrap_or_default() {
        if is_mid_pass(&value) {
            let _ = journal.delete_config(&key);
        }
    }
}

const CLOUD_AWAY_DETAIL: &str = "Spectra can't be reached just now. Your files are safe here and sync once it can.";

/// The pass goes on once Spectra can be used, which makes it due at once. That
/// is nothing wrong with the folder, so it doesn't count as a failed try.
fn pass_waits_for_cloud(journal: &Journal, grant_id: &str) -> Result<MountSyncOutcome, String> {
    let key = mount_repair_retry_key(grant_id);
    let attempts = journal
        .config(&key)
        .ok()
        .flatten()
        .and_then(|value| serde_json::from_str::<MountRepairRetry>(&value).ok())
        .map_or(0, |retry| retry.attempts);
    let now = current_time_ms();
    let wait = deployment_url(journal)
        .ok()
        .and_then(|url| cloud_gate::closed_for(&url))
        .unwrap_or_default()
        .clamp(OUTAGE_RETRY, HELD_RETRY);
    let retry = MountRepairRetry { attempts, retry_at_ms: now + wait.as_millis() as u64, scheduled_at_ms: now };
    serde_json::to_string(&retry)
        .map_err(|error| error.to_string())
        .and_then(|value| journal.set_config(&key, &value).map_err(|error| error.to_string()))?;
    set_mount_status(journal, grant_id, "waiting", CLOUD_AWAY_DETAIL, 0, 0)?;
    Ok(MountSyncOutcome::RetryScheduled)
}

async fn sync_grant(
    grant: &Grant,
    journal: &Journal,
    active_mount_syncs: &ActiveMountSyncs,
) -> Result<MountSyncOutcome, String> {
    let Some(lease) = active_mount_syncs.pairing.lease() else {
        return Ok(MountSyncOutcome::Paused);
    };
    let Some(_active_mount_sync) = ActiveMountSyncGuard::acquire(active_mount_syncs, &grant.id)
    else {
        return Ok(MountSyncOutcome::AlreadyRunning);
    };
    // A scan registers files with Spectra and uploads their bytes, so a
    // paused folder is not scanned: its watcher keeps changes in the journal.
    if folder_paused(journal, &grant.id) {
        return Ok(MountSyncOutcome::Paused);
    }
    if !grant.is_available() {
        set_mount_status(
            journal,
            &grant.id,
            "unavailable",
            "Folder is unavailable on this device; reconnect the drive to resume.",
            0,
            0,
        )?;
        return Ok(MountSyncOutcome::Completed);
    }
    // Reading the whole folder for a Spectra that can't be told is for nothing.
    if deployment_url(journal).is_ok_and(|url| !cloud_can_be_used(&url)) {
        return pass_waits_for_cloud(journal, &grant.id);
    }
    // A pass cut short (paused, unpaired, quitting) leaves no "syncing" behind.
    let _status = PassStatus::watch(journal, &grant.id);
    match lease.run(run_sync(grant, journal)).await {
        None => Ok(MountSyncOutcome::Paused),
        Some(Ok(())) => Ok(MountSyncOutcome::Completed),
        Some(Err(error)) if error == CLOUD_AWAY_DETAIL => pass_waits_for_cloud(journal, &grant.id),
        Some(Err(error)) => {
            record_runtime_error(journal, "Mount repair scan failed", &error);
            log_sync_in(journal, Some(&grant.id), None, &grant.label, "error", &format!("Sync stopped: {error}"));
            match schedule_mount_repair_retry(journal, &grant.id, &error, 0, 0) {
                Ok(_) => Ok(MountSyncOutcome::RetryScheduled),
                Err(schedule_error) => {
                    let detail =
                        format!("{error}. Automatic retry could not be saved: {schedule_error}");
                    let _ = set_mount_status(journal, &grant.id, "error", &detail, 0, 0);
                    Err(detail)
                }
            }
        }
    }
}

/// The signed-in web account supplies the challenge. Switching accounts retires
/// old sessions and restores only that account's remembered file permissions.
async fn complete_pairing_offer(
    control: &SpectraLocalControl,
    offer: &PairingOffer,
) -> Result<(), String> {
    let SpectraLocalControl {
        state,
        journal,
        grants,
        active_mount_syncs,
        wake,
        ..
    } = control;
    let deployment = deployment_for_offer(journal, offer)?;
    let changes = state.relay_changes();
    let generation = *changes.borrow();
    let still_connecting = || {
        if *changes.borrow() == generation {
            Ok(())
        } else {
            Err("This connection was cancelled. Connect this computer again.".to_string())
        }
    };
    let device_name = this_device_name();
    let installation_id = match journal
        .config("installation_id")
        .map_err(|error| error.to_string())?
    {
        Some(value) => value,
        None => {
            let value = uuid::Uuid::new_v4().to_string();
            journal
                .set_config("installation_id", &value)
                .map_err(|error| error.to_string())?;
            value
        }
    };
    // A key the system won't hand back (a Mac's Keychain after an update)
    // pairs afresh: the same installation keeps its device in Spectra.
    let existing = match journal.config("device_id").map_err(|error| error.to_string())? {
        Some(device_id) => HostPlatform.read_credential(&device_id).unwrap_or_else(|error| {
            eprintln!("[pairing] saved key unreadable, pairing afresh: {error:#}");
            None
        }),
        None => None,
    };
    let resumed = if let Some(credential) = existing {
        match resume_pairing(
            &deployment,
            &credential,
            offer,
            &device_name,
            &installation_id,
        )
        .await
        {
            Ok(exchange) => Some((
                exchange.device_id,
                exchange.browser_origin,
                exchange.account_id,
                exchange.account_name,
                credential,
            )),
            Err(error) if should_repair_pairing(&error.to_string()) => None,
            Err(error) => return Err(error.to_string()),
        }
    } else {
        None
    };
    let resuming = resumed.is_some();
    let (device_id, browser_origin, account_id, account_name, credential) =
        if let Some(exchange) = resumed {
            exchange
        } else {
            still_connecting()?;
            let exchange = exchange_pairing(&deployment, offer, &device_name, &installation_id)
                .await
                .map_err(|error| error.to_string())?;
            still_connecting()?;
            HostPlatform
                .store_credential(&exchange.device_id, &exchange.device_credential)
                .map_err(|error| error.to_string())?;
            (
                exchange.device_id,
                exchange.browser_origin,
                exchange.account_id,
                exchange.account_name,
                exchange.device_credential,
            )
        };
    still_connecting()?;
    let switching = !resuming
        || journal
            .config("device_id")
            .map_err(|error| error.to_string())?
            .is_some_and(|previous| previous != device_id);
    if switching {
        active_mount_syncs.pairing.retire();
        for grant in grants.device_grants() {
            grants.remove(&grant.id);
        }
    }
    // A fresh credential retires old authority even if cloud repair reuses
    // the device ID. A verified resume leaves active CLI/room channels alive.
    if !resuming {
        state.forget_pairing();
    }
    state.set_device_id(device_id.clone());
    let session_token = state.prepare_pairing_session(&browser_origin);
    // Every browser origin stays joined across restarts, not only the newest.
    let browser_sessions = state.sessions_json_with(&browser_origin, &session_token);
    journal
        .set_configs(&[
            ("deployment_url", &deployment),
            ("device_id", &device_id),
            ("browser_origin", &browser_origin),
            ("browser_session_token", &session_token),
            ("browser_sessions", &browser_sessions),
            ("account_name", account_name.as_deref().unwrap_or_default()),
        ])
        .map_err(|error| error.to_string())?;
    let identity = state
        .pairing_identity()
        .ok_or("This computer is no longer paired")?;
    prepare_work_account(
        state,
        journal,
        &identity,
        &deployment,
        &credential,
        &account_id,
    )
    .await
    .map_err(|error| error.to_string())?;
    if switching {
        restore_current_grants(grants, journal).map_err(|error| error.to_string())?;
    }
    state
        .complete_pairing_with_session_for(
            &identity,
            offer.challenge.clone(),
            browser_origin,
            &session_token,
        )
        .map_err(|error| error.to_string())?;
    if switching {
        active_mount_syncs.pairing.resume();
        for grant in grants.device_grants() {
            spawn_grant_watcher(
                grant,
                grants.clone(),
                journal.clone(),
                wake.clone(),
                active_mount_syncs.clone(),
            );
        }
    }
    Ok(())
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkAccountBinding {
    device_id: String,
    deployment: String,
    account_id: String,
    credential_hash: String,
}

async fn prepare_work_account(
    state: &ServerState,
    journal: &Journal,
    identity: &spectra_bridge_core::server::LocalRelayIdentity,
    deployment: &str,
    credential: &str,
    account: &str,
) -> anyhow::Result<()> {
    anyhow::ensure!(state.is_listening(), "Bridge's local listener is not ready");
    let deployment = deployment.trim_end_matches('/');
    anyhow::ensure!(
        state.pairing_identity().as_ref() == Some(identity),
        "Pairing changed while preparing local work"
    );
    if state
        .work_account()
        .as_ref()
        .is_some_and(|(cloud, owner)| cloud == deployment && owner == account)
    {
        return Ok(());
    }
    let current = || {
        state.pairing_identity().as_ref() == Some(identity)
            && journal.config("device_id").ok().flatten().as_deref()
                == Some(identity.device_id.as_str())
            && journal
                .config("deployment_url")
                .ok()
                .flatten()
                .as_deref()
                .map(|value| value.trim_end_matches('/'))
                == Some(deployment)
            && HostPlatform
                .read_credential(&identity.device_id)
                .ok()
                .flatten()
                .as_deref()
                == Some(credential)
    };
    anyhow::ensure!(current(), "Pairing changed while preparing local work");
    let path = spectra_bridge_core::works::default_store_path()
        .ok_or_else(|| anyhow::anyhow!("Local work directory is unavailable"))?;
    // Old isolated profiles used the normal work store. Only verified ids are
    // copied from it; the new store still lives inside the configured profile.
    let legacy = if path.try_exists()? {
        path.clone()
    } else {
        std::env::var_os("LOCALAPPDATA")
            .or_else(|| std::env::var_os("HOME"))
            .map(std::path::PathBuf::from)
            .map(|root| root.join(edition::FOLDER).join("works/works.db"))
            .unwrap_or_else(|| path.clone())
    };
    state
        .prepare_work_rooms(
            identity,
            path,
            legacy,
            deployment.into(),
            credential.into(),
            account.into(),
        )
        .await?;
    anyhow::ensure!(current(), "Pairing changed while preparing local work");
    let binding = WorkAccountBinding {
        device_id: identity.device_id.clone(),
        deployment: deployment.into(),
        account_id: account.into(),
        credential_hash: format!("{:x}", sha2::Sha256::digest(credential.as_bytes())),
    };
    journal.set_config("work_account", &serde_json::to_string(&binding)?)?;
    Ok(())
}

/// What the Bridge is doing that an update restart would cut off.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
struct BridgeActivity {
    runs: usize,
    syncs: usize,
    open_works: usize,
    /// A Spectra window is open and the person has not asked to restart.
    window_open: bool,
}

#[derive(Debug, PartialEq, Eq)]
enum UpdateGate {
    Install,
    /// Works stay open in a tab for days; past the wait they are saved first.
    SaveOpenWorksThenInstall,
    Wait,
    /// Ready, and held until the window closes or the person restarts: a page
    /// never disappears under someone's cursor.
    WaitForWindow,
}

/// How long an update waits for open works to close before saving them and going ahead.
const UPDATE_OPEN_WORK_WAIT: std::time::Duration = std::time::Duration::from_secs(6 * 60 * 60);
const UPDATE_IDLE_POLL: std::time::Duration = std::time::Duration::from_secs(30);
/// How often an installed app looks for a new version.
const UPDATE_CHECK_EVERY: std::time::Duration = std::time::Duration::from_secs(30 * 60);
/// After a check that could not reach the release (offline, at login before the network).
const UPDATE_RETRY_AFTER: std::time::Duration = std::time::Duration::from_secs(10 * 60);
/// A window coming to the front checks early, at most this often.
const UPDATE_NUDGE_SPACING: std::time::Duration = std::time::Duration::from_secs(10 * 60);

const UPDATE_TRIES_KEY: &str = "update_tries";
/// The longest a version that keeps failing to download or install waits before it is tried again.
const UPDATE_TRY_LONGEST_MS: u64 = 24 * 60 * 60 * 1_000;

/// How often one version failed here. Kept across starts: an installer that
/// ends without replacing this app starts the old one again.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, serde::Deserialize)]
struct UpdateTries {
    version: String,
    tries: u32,
    last_ms: u64,
}

fn update_tries(journal: &Journal, version: &str) -> UpdateTries {
    journal
        .config(UPDATE_TRIES_KEY)
        .ok()
        .flatten()
        .and_then(|value| serde_json::from_str::<UpdateTries>(&value).ok())
        .filter(|tried| tried.version == version)
        .unwrap_or_else(|| UpdateTries { version: version.to_owned(), ..UpdateTries::default() })
}

/// Counted when a download fails and just before an install: one that works ends this version.
fn count_update_try(journal: &Journal, version: &str, now_ms: u64) {
    let mut tried = update_tries(journal, version);
    (tried.tries, tried.last_ms) = (tried.tries.saturating_add(1), now_ms);
    if let Ok(value) = serde_json::to_string(&tried) {
        let _ = journal.set_config(UPDATE_TRIES_KEY, &value);
    }
}

/// An update is a whole download each time, so one that keeps failing is tried
/// after half an hour, two hours, eight, then once a day. A person asking skips this.
fn update_is_due(tried: &UpdateTries, now_ms: u64) -> bool {
    let Some(before) = tried.tries.checked_sub(1) else {
        return true;
    };
    let wait = (UPDATE_CHECK_EVERY.as_millis() as u64).saturating_mul(4_u64.saturating_pow(before)).min(UPDATE_TRY_LONGEST_MS);
    // A check a few seconds early still counts; a clock set back never holds it.
    now_ms < tried.last_ms || now_ms - tried.last_ms + 60_000 >= wait
}

/// A run or a sync is never interrupted. Open works are waited for, then saved.
fn update_gate(activity: BridgeActivity, waited: std::time::Duration) -> UpdateGate {
    if activity.runs > 0 || activity.syncs > 0 {
        UpdateGate::Wait
    } else if activity.window_open {
        UpdateGate::WaitForWindow
    } else if activity.open_works == 0 {
        UpdateGate::Install
    } else if waited >= UPDATE_OPEN_WORK_WAIT {
        UpdateGate::SaveOpenWorksThenInstall
    } else {
        UpdateGate::Wait
    }
}

fn bridge_activity(app: &tauri::AppHandle) -> BridgeActivity {
    let syncs = app
        .try_state::<BridgeRuntime>()
        .map(|runtime| {
            runtime
                .active_mount_syncs
                .mounts
                .lock()
                .map_or(1, |mounts| mounts.len())
        })
        .unwrap_or(0);
    let open_works = app
        .try_state::<Arc<ServerState>>()
        .and_then(|state| state.work_rooms())
        .map(|rooms| rooms.open_count())
        .unwrap_or(0);
    BridgeActivity {
        runs: spectra_bridge_core::agent_relay::live_sessions(),
        syncs,
        open_works,
        window_open: desktop::any_open(app)
            && !UPDATE_RESTART_NOW.load(std::sync::atomic::Ordering::Acquire),
    }
}

static UPDATE_INSTALLING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// The person asked to restart into the waiting update.
static UPDATE_RESTART_NOW: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn check_nudge() -> &'static tokio::sync::Notify {
    static NUDGE: std::sync::OnceLock<tokio::sync::Notify> = std::sync::OnceLock::new();
    NUDGE.get_or_init(tokio::sync::Notify::new)
}

fn install_nudge() -> &'static tokio::sync::Notify {
    static NUDGE: std::sync::OnceLock<tokio::sync::Notify> = std::sync::OnceLock::new();
    NUDGE.get_or_init(tokio::sync::Notify::new)
}

/// A window came to the front: look for an update if the last look was a while ago.
fn nudge_update_check() {
    check_nudge().notify_one();
}

/// A window closed or the person asked to restart: a waiting update may go now.
fn nudge_update_install() {
    install_nudge().notify_one();
}

const UPDATE_NOTE_KEY: &str = "update_note";

/// What the last update attempt needs to tell the person, shown on the Devices page.
fn note_update(app: &tauri::AppHandle, note: Option<String>) {
    let Some(runtime) = app.try_state::<BridgeRuntime>() else {
        return;
    };
    let _ = match note {
        Some(note) => runtime.journal.set_config(UPDATE_NOTE_KEY, &note),
        None => runtime.journal.delete_config(UPDATE_NOTE_KEY),
    };
}

/// What a note from before this start still has to say. Windows' installer ends
/// this process before it could take back "Installing…", and a note about a
/// version this already is has nothing left to say.
fn note_still_stands(note: &str, version: &str) -> bool {
    let numbers = |value: &str| -> Vec<u32> {
        value.split('.').filter_map(|part| part.parse().ok()).collect()
    };
    note.contains("could not be installed")
        && note
            .strip_prefix("Spectra ")
            .and_then(|rest| rest.split_whitespace().next())
            .is_some_and(|about| numbers(about) > numbers(version))
}

fn drop_finished_update_note(journal: &Journal) {
    if let Ok(Some(note)) = journal.config(UPDATE_NOTE_KEY)
        && !note_still_stands(&note, env!("CARGO_PKG_VERSION"))
    {
        let _ = journal.delete_config(UPDATE_NOTE_KEY);
    }
}

/// The version downloaded and waiting for a restart, which pages show as a Restart pill.
fn set_update_ready(app: &tauri::AppHandle, version: Option<&str>) {
    if let Some(state) = app.try_state::<Arc<ServerState>>() {
        state.set_update_ready(version.map(str::to_owned));
    }
}

fn manual_update_hint() -> &'static str {
    if cfg!(target_os = "macos") {
        "Download the latest Spectra from spectra.ink and drag it into Applications, replacing the old one."
    } else {
        "Download the latest Spectra from spectra.ink and run the installer."
    }
}

/// Downloads `update` at once and installs it once nothing would be cut off by the restart.
async fn install_when_idle(app: tauri::AppHandle, update: tauri_plugin_updater::Update) {
    use std::sync::atomic::Ordering;
    if UPDATE_INSTALLING.swap(true, Ordering::AcqRel) {
        return;
    }
    let version = update.version.clone();
    let bytes = match update.download(|_, _| {}, || {}).await {
        Ok(bytes) => bytes,
        Err(error) => {
            eprintln!("[update] download failed: {error}");
            if let Some(runtime) = app.try_state::<BridgeRuntime>() {
                count_update_try(&runtime.journal, &version, current_time_ms());
            }
            UPDATE_RESTART_NOW.store(false, Ordering::Release);
            UPDATE_INSTALLING.store(false, Ordering::Release);
            return;
        }
    };
    let started = std::time::Instant::now();
    loop {
        match update_gate(bridge_activity(&app), started.elapsed()) {
            UpdateGate::Wait => {
                tokio::select! {
                    _ = tokio::time::sleep(UPDATE_IDLE_POLL) => {}
                    _ = install_nudge().notified() => {}
                }
            }
            UpdateGate::WaitForWindow => {
                set_update_ready(&app, Some(&version));
                note_update(
                    &app,
                    Some(format!(
                        "Spectra {version} is ready. Restart Spectra to finish, or it finishes when you close its window."
                    )),
                );
                tokio::select! {
                    _ = tokio::time::sleep(UPDATE_IDLE_POLL) => {}
                    _ = install_nudge().notified() => {}
                }
            }
            gate => {
                if gate == UpdateGate::SaveOpenWorksThenInstall {
                    let saved = app
                        .try_state::<Arc<ServerState>>()
                        .and_then(|state| state.work_rooms())
                        .map_or(Ok(()), |rooms| rooms.finish_open());
                    if let Err(error) = saved {
                        eprintln!("[update] open works could not be saved, waiting: {error:#}");
                        tokio::time::sleep(UPDATE_IDLE_POLL).await;
                        continue;
                    }
                }
                note_update(&app, Some(format!("Installing Spectra {version}…")));
                if let Some(runtime) = app.try_state::<BridgeRuntime>() {
                    count_update_try(&runtime.journal, &version, current_time_ms());
                }
                match update.install(&bytes) {
                    // Windows' installer restarts the app itself. Elsewhere the
                    // new app is in place but this process is still the old
                    // one: restart into it, or the update never takes effect.
                    Ok(()) => {
                        note_update(&app, None);
                        app.restart();
                    }
                    Err(error) => {
                        eprintln!("[update] {error}");
                        note_update(
                            &app,
                            Some(format!(
                                "Spectra {version} could not be installed: {error}. {}",
                                manual_update_hint()
                            )),
                        );
                    }
                }
                break;
            }
        }
    }
    set_update_ready(&app, None);
    UPDATE_RESTART_NOW.store(false, Ordering::Release);
    UPDATE_INSTALLING.store(false, Ordering::Release);
}

/// The person pressed Restart on a waiting update (the page's pill or the tray).
fn restart_for_update(app: &tauri::AppHandle) -> Result<String, String> {
    let ready = app
        .try_state::<Arc<ServerState>>()
        .and_then(|state| state.update_ready());
    if ready.is_none() {
        return Err("No update is waiting.".into());
    }
    UPDATE_RESTART_NOW.store(true, std::sync::atomic::Ordering::Release);
    nudge_update_install();
    Ok(
        if update_gate(bridge_activity(app), std::time::Duration::ZERO) == UpdateGate::Install {
            "Spectra is restarting to finish the update.".into()
        } else {
            "Spectra restarts to finish the update as soon as the work in progress finishes.".into()
        },
    )
}

/// "Check for updates": an update someone asked for does not wait for the window.
async fn request_bridge_update(app: &tauri::AppHandle) -> Result<String, String> {
    if spectra_bridge_core::development_build() {
        return Ok("This is a development build. Build from source to update it.".into());
    }
    if UPDATE_INSTALLING.load(std::sync::atomic::Ordering::Acquire) {
        return restart_for_update(app).or_else(|_| Ok("Spectra is downloading an update.".into()));
    }
    let updater = match app.updater() {
        Ok(updater) => updater,
        // A build from source has no updater; it is kept current by building it again.
        Err(_) => return Ok("This Spectra was built from source, so it doesn't update itself.".into()),
    };
    match updater.check().await {
        Ok(Some(update)) => {
            UPDATE_RESTART_NOW.store(true, std::sync::atomic::Ordering::Release);
            let waits =
                update_gate(bridge_activity(app), std::time::Duration::ZERO) != UpdateGate::Install;
            tauri::async_runtime::spawn(install_when_idle(app.clone(), update));
            Ok(if waits {
                "Spectra will update as soon as the work in progress finishes.".into()
            } else {
                "Spectra is installing the update and will restart.".into()
            })
        }
        // A check is what the button asks for, so its answer is said plainly.
        Ok(None) => {
            note_update(app, None);
            Ok("Spectra is up to date.".into())
        }
        Err(error) => {
            eprintln!("[update] check failed: {error}");
            Ok("Spectra couldn't check for an update just now. It tries again by itself.".into())
        }
    }
}

/// A look every half hour, sooner after waking from sleep or when a
/// window comes to the front. What it finds downloads and installs quietly
/// when nothing is in progress and no window is open. Source builds are left alone.
fn start_update_checks(app: tauri::AppHandle) {
    if spectra_bridge_core::development_build() {
        return;
    }
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(60)).await;
        loop {
            let checked_at = std::time::Instant::now();
            let reached = match app.updater() {
                Ok(updater) => match updater.check().await {
                    // Updates install by themselves, once nothing would be cut
                    // off by the restart; there is nothing to ask the person.
                    Ok(Some(update)) => {
                        let due = app.try_state::<BridgeRuntime>().is_none_or(|runtime| {
                            update_is_due(&update_tries(&runtime.journal, &update.version), current_time_ms())
                        });
                        if due {
                            tauri::async_runtime::spawn(install_when_idle(app.clone(), update));
                        }
                        true
                    }
                    Ok(None) => {
                        note_update(&app, None);
                        true
                    }
                    Err(error) => {
                        eprintln!("[update] check failed: {error}");
                        false
                    }
                },
                Err(_) => false,
            };
            let wait = if reached { UPDATE_CHECK_EVERY } else { UPDATE_RETRY_AFTER };
            loop {
                let wall_before = std::time::SystemTime::now();
                let tick_started = std::time::Instant::now();
                let nudged = tokio::select! {
                    _ = tokio::time::sleep(std::time::Duration::from_secs(60)) => false,
                    _ = check_nudge().notified() => true,
                };
                if checked_at.elapsed() >= wait
                    || (nudged && checked_at.elapsed() >= UPDATE_NUDGE_SPACING)
                {
                    break;
                }
                // The monotonic clock stands still while the computer sleeps on
                // some systems; the wall clock does not. A jump means it just woke.
                let wall = wall_before.elapsed().unwrap_or_default();
                if wall > tick_started.elapsed() + std::time::Duration::from_secs(120) {
                    break;
                }
            }
        }
    });
}

#[cfg(test)]
mod update_tests {
    use super::{
        BridgeActivity, UPDATE_OPEN_WORK_WAIT, UpdateGate, update_gate,
    };
    use std::time::Duration;

    fn activity(runs: usize, syncs: usize, open_works: usize) -> BridgeActivity {
        BridgeActivity {
            runs,
            syncs,
            open_works,
            window_open: false,
        }
    }

    #[test]
    fn an_update_waits_for_runs_syncs_and_open_work() {
        assert_eq!(
            update_gate(activity(0, 0, 0), Duration::ZERO),
            UpdateGate::Install
        );
        assert_eq!(
            update_gate(activity(1, 0, 0), Duration::ZERO),
            UpdateGate::Wait
        );
        assert_eq!(
            update_gate(activity(0, 1, 0), Duration::ZERO),
            UpdateGate::Wait
        );
        assert_eq!(
            update_gate(activity(0, 0, 2), Duration::ZERO),
            UpdateGate::Wait
        );
        // A run is never cut off, however long the update has waited.
        assert_eq!(
            update_gate(activity(1, 0, 0), UPDATE_OPEN_WORK_WAIT * 4),
            UpdateGate::Wait
        );
        // A tab left open for days does not hold updates back forever; its work is saved first.
        assert_eq!(
            update_gate(activity(0, 0, 2), UPDATE_OPEN_WORK_WAIT),
            UpdateGate::SaveOpenWorksThenInstall
        );
    }

    #[test]
    fn an_open_window_holds_a_ready_update_until_it_closes_or_restarts() {
        let open = BridgeActivity { window_open: true, ..activity(0, 0, 0) };
        assert_eq!(update_gate(open, Duration::ZERO), UpdateGate::WaitForWindow);
        assert_eq!(update_gate(open, UPDATE_OPEN_WORK_WAIT * 4), UpdateGate::WaitForWindow);
        // Work in progress still comes first.
        let busy = BridgeActivity { window_open: true, ..activity(0, 1, 0) };
        assert_eq!(update_gate(busy, Duration::ZERO), UpdateGate::Wait);
    }

    #[test]
    fn a_note_about_an_update_that_happened_is_dropped_at_the_next_start() {
        let stands = |note| super::note_still_stands(note, "0.2.0");
        assert!(!stands("Installing Spectra 0.2.0…"));
        assert!(!stands("Installing Spectra 0.3.0…"));
        assert!(!stands("Spectra 0.2.0 is ready. Restart Spectra to finish, or it finishes when you close its window."));
        assert!(!stands("Spectra 0.2.0 could not be installed: denied."));
        assert!(stands("Spectra 0.10.0 could not be installed: denied."));
    }

    #[test]
    fn updates_are_looked_for_within_the_hour() {
        assert!(super::UPDATE_CHECK_EVERY <= Duration::from_secs(60 * 60));
        assert!(super::UPDATE_RETRY_AFTER < super::UPDATE_CHECK_EVERY);
    }
}

fn should_repair_pairing(error: &str) -> bool {
    error.contains("BRIDGE_CREDENTIAL_INVALID")
}

/// The queues Spectra answered this pass; any refusal of the key is a removal to confirm.
const CLOUD_QUEUE_ERRORS: [&str; 5] = [
    "native_ack_queue_error",
    "outbound_queue_error",
    "structure_queue_error",
    "payload_queue_error",
    "write_queue_error",
];

fn credential_refused(journal: &Journal) -> bool {
    CLOUD_QUEUE_ERRORS.iter().any(|key| {
        journal
            .config(key)
            .ok()
            .flatten()
            .is_some_and(|error| should_repair_pairing(&error))
    })
}

#[cfg(test)]
mod pairing_tests {
    use super::{resolve_pairing_deployment, should_repair_pairing};
    use spectra_bridge_core::journal::Journal;

    #[test]
    fn resolving_a_new_offer_does_not_retarget_the_current_journal() {
        let journal = Journal::in_memory().unwrap();
        journal
            .set_config("deployment_url", "https://old.convex.cloud")
            .unwrap();
        assert_eq!(
            resolve_pairing_deployment(&journal, None, Some("https://new.convex.cloud/".into()))
                .unwrap(),
            "https://new.convex.cloud"
        );
        assert_eq!(
            journal.config("deployment_url").unwrap().as_deref(),
            Some("https://old.convex.cloud")
        );
        assert!(
            resolve_pairing_deployment(&journal, None, Some("file:///invalid".into())).is_err()
        );
        assert_eq!(
            journal.config("deployment_url").unwrap().as_deref(),
            Some("https://old.convex.cloud")
        );
    }

    #[test]
    fn a_paired_device_never_sends_its_key_to_another_deployment() {
        let journal = Journal::in_memory().unwrap();
        journal
            .set_config("deployment_url", "https://old.convex.cloud")
            .unwrap();
        journal.set_config("device_id", "existing-device").unwrap();
        let error =
            resolve_pairing_deployment(&journal, None, Some("https://new.convex.cloud".into()))
                .unwrap_err();
        assert!(error.contains("Disconnect this computer"));
        assert!(
            resolve_pairing_deployment(&journal, Some("https://new.convex.cloud".into()), None)
                .is_err()
        );
        assert_eq!(
            resolve_pairing_deployment(&journal, None, Some("https://old.convex.cloud/".into()))
                .unwrap(),
            "https://old.convex.cloud"
        );
        assert_eq!(
            journal.config("device_id").unwrap().as_deref(),
            Some("existing-device")
        );
        journal.delete_config("deployment_url").unwrap();
        let error =
            resolve_pairing_deployment(&journal, None, Some("https://new.convex.cloud".into()))
                .unwrap_err();
        assert!(error.contains("Disconnect this computer"));
    }

    #[test]
    fn a_fresh_offer_respects_a_nonblank_launch_override() {
        let journal = Journal::in_memory().unwrap();
        assert_eq!(
            resolve_pairing_deployment(
                &journal,
                Some("http://127.0.0.1:3002".into()),
                Some("https://offered.convex.cloud".into())
            )
            .unwrap(),
            "http://127.0.0.1:3002"
        );
        assert_eq!(
            resolve_pairing_deployment(
                &journal,
                Some(" ".into()),
                Some("https://offered.convex.cloud".into())
            )
            .unwrap(),
            "https://offered.convex.cloud"
        );
        assert_eq!(journal.config("deployment_url").unwrap(), None);
    }

    #[test]
    fn only_invalid_credentials_trigger_device_repair() {
        assert!(should_repair_pairing("bridge: BRIDGE_CREDENTIAL_INVALID"));
        let journal = Journal::in_memory().unwrap();
        assert!(!super::credential_refused(&journal));
        journal.set_config("structure_queue_error", "network timeout").unwrap();
        assert!(!super::credential_refused(&journal));
        journal
            .set_config("payload_queue_error", "bridge: BRIDGE_CREDENTIAL_INVALID")
            .unwrap();
        assert!(super::credential_refused(&journal));
        assert!(!should_repair_pairing("network timeout"));
        assert!(!should_repair_pairing("PAIRING_CHALLENGE_INVALID"));
    }
}

/// Pickers belong to the Spectra window when it is open, so they open in front
/// of it. Without one (the app closed to the tray, a browser asking), on Windows
/// a picker would open behind the browser that asked: a one-pixel always-on-top
/// window owns it instead and closes with it.
struct PickerOwner {
    window: Option<tauri::WebviewWindow>,
    owned: bool,
}

impl PickerOwner {
    fn new(app: &tauri::AppHandle) -> Self {
        // Asked from the Spectra window itself: the picker sits on it. Asked
        // from a browser, the app stays where it is and a tiny window of its
        // own holds the picker.
        if let Some(window) = app.get_webview_window(desktop::MAIN_LABEL)
            && window.is_visible().unwrap_or(false)
            && !window.is_minimized().unwrap_or(false)
            && window.is_focused().unwrap_or(false)
        {
            return Self { window: Some(window), owned: false };
        }
        #[cfg(target_os = "macos")]
        mac::come_to_front(app);
        if !cfg!(windows) {
            return Self { window: None, owned: false };
        }
        static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let label = format!("picker-{}", NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
        let Ok(url) = "about:blank".parse() else { return Self { window: None, owned: false } };
        let builder = tauri::WebviewWindowBuilder::new(app, label, tauri::WebviewUrl::External(url))
            .title(edition::NAME)
            .inner_size(1.0, 1.0)
            .decorations(false)
            .resizable(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .center()
            .focused(true);
        // Every webview of the app shares one WebView2 environment, so one set of arguments.
        #[cfg(windows)]
        let builder = builder
            .transparent(true)
            .background_color(tauri::webview::Color(0, 0, 0, 0))
            .shadow(false)
            .additional_browser_args(desktop::BROWSER_ARGS);
        let window = builder.build().ok();
        if let Some(window) = &window {
            let _ = window.set_focus();
        }
        Self { window, owned: true }
    }

    fn file(&self, app: &tauri::AppHandle) -> tauri_plugin_dialog::FileDialogBuilder<tauri::Wry> {
        let builder = app.dialog().file();
        match &self.window {
            Some(window) => builder.set_parent(window),
            None => builder,
        }
    }
}

impl Drop for PickerOwner {
    fn drop(&mut self) {
        if let Some(window) = self.window.take()
            && self.owned {
                let _ = window.close();
            }
    }
}

async fn select_mount_impl(
    app: &tauri::AppHandle,
    grants: &Arc<GrantRegistry>,
    journal: &Arc<Journal>,
    wake: &PollWake,
    active_mount_syncs: &ActiveMountSyncs,
) -> Result<Option<SyncedFile>, String> {
    let (selection_tx, selection_rx) = tokio::sync::oneshot::channel();
    let owner = PickerOwner::new(app);
    owner.file(app).pick_folder(move |selection| {
        let _ = selection_tx.send(selection);
    });
    let selection = selection_rx
        .await
        .map_err(|_| "Folder picker closed before returning a selection".to_string())?;
    drop(owner);
    let Some(selection) = selection else {
        return Ok(None);
    };
    let path = selection.into_path().map_err(|error| error.to_string())?;
    add_folder_at(&path, grants, journal, wake, active_mount_syncs).map(Some)
}

/// Spectra AI named something on this computer. It only comes in if the person
/// says so here: the app, a tab or a server cannot answer this prompt for them.
async fn sync_named_impl(
    relative: &str,
    app: &tauri::AppHandle,
    grants: &Arc<GrantRegistry>,
    journal: &Arc<Journal>,
    wake: &PollWake,
    active_mount_syncs: &ActiveMountSyncs,
) -> Result<Option<SyncedFile>, String> {
    let path = spectra_bridge_core::computer_names::resolve(relative)
        .map_err(|error| error.to_string())?;
    let words = format!(
        "Spectra AI asked to sync this with your Spectra Library:

{relative}

It stays on this computer and stays in step with Spectra. Spectra AI can't run anything on this computer or delete your files."
    );
    let confirmed = agreed(app, words, "Sync with Spectra", "Sync").await;
    if !confirmed {
        return Ok(None);
    }
    if path.is_dir() {
        return add_folder_at(&path, grants, journal, wake, active_mount_syncs).map(Some);
    }
    let files = add_files_at(&[path], grants, journal, wake, active_mount_syncs)?;
    Ok(files.added.into_iter().chain(files.existing).next())
}

/// Asks on this computer, in front of whatever is there.
async fn agreed(app: &tauri::AppHandle, words: String, title: &str, yes: &str) -> bool {
    loop {
        let shown = std::time::Instant::now();
        let confirmed = asked_once(app, words.clone(), title, yes).await;
        if !(confirmed && shown.elapsed() < TOO_SOON_TO_HAVE_READ) {
            return confirmed;
        }
    }
}

/// The window comes in front with Yes ready for Enter. A yes this soon was a key
/// meant for the window before it, so it is asked again.
const TOO_SOON_TO_HAVE_READ: std::time::Duration = std::time::Duration::from_millis(900);

async fn asked_once(app: &tauri::AppHandle, words: String, title: &str, yes: &str) -> bool {
    let (answer_tx, answer_rx) = tokio::sync::oneshot::channel();
    let owner = PickerOwner::new(app);
    let message = app.dialog().message(words);
    let message = match &owner.window {
        Some(window) => message.parent(window),
        None => message,
    };
    message
        .title(title)
        .buttons(MessageDialogButtons::OkCancelCustom(yes.into(), "Not now".into()))
        .show(move |confirmed| {
            let _ = answer_tx.send(confirmed);
        });
    let confirmed = matches!(answer_rx.await, Ok(true));
    drop(owner);
    confirmed
}

const BRING_IN_AT_MOST: usize = 20;
const COPY_BYTES: u64 = 10 * 1024 * 1024;
const COPIES_BYTES: u64 = 24 * 1024 * 1024;

/// Office files and folders start to sync; any other file is read and given
/// over as a copy. All of it behind one question.
async fn bring_in_impl(
    paths: &[String],
    app: &tauri::AppHandle,
    grants: &Arc<GrantRegistry>,
    journal: &Arc<Journal>,
    wake: &PollWake,
    active_mount_syncs: &ActiveMountSyncs,
) -> Result<Option<Vec<BroughtIn>>, String> {
    if paths.is_empty() || paths.len() > BRING_IN_AT_MOST {
        return Err(format!("Name between 1 and {BRING_IN_AT_MOST} files or folders."));
    }
    let named: Vec<(String, Result<std::path::PathBuf, String>)> = paths
        .iter()
        .map(|path| {
            let real = spectra_bridge_core::computer_names::resolve(path);
            (path.clone(), real.map_err(|error| error.to_string()))
        })
        .collect();
    let stays_in_step = |path: &std::path::Path| path.is_dir() || carries_native_payload(&native_format(path));
    let found: Vec<(&str, bool)> = named
        .iter()
        .filter_map(|(path, real)| Some((path.as_str(), stays_in_step(real.as_ref().ok()?))))
        .collect();
    if !found.is_empty() {
        let what = match (found.iter().any(|item| item.1), found.iter().any(|item| !item.1)) {
            (true, false) => "It stays on this computer and stays in step with Spectra.",
            (true, true) => "Folders and Office files stay in step with Spectra. Other files come in as copies.",
            _ => "Spectra gets a copy. Nothing on this computer changes.",
        };
        let list = found.iter().map(|item| item.0).collect::<Vec<_>>().join("\n");
        let words = format!(
            "Spectra AI asked to bring this into your Spectra Library:

{list}

{what} Spectra AI can't run anything on this computer or delete your files."
        );
        if !agreed(app, words, "Bring into Spectra", "Bring in").await {
            return Ok(None);
        }
    }
    let mut copied = 0;
    let mut brought = Vec::new();
    for (path, real) in named {
        let mut item = BroughtIn { path, ..BroughtIn::default() };
        match real {
            Err(error) => item.error = Some(error),
            Ok(real) if real.is_dir() => {
                match add_folder_at(&real, grants, journal, wake, active_mount_syncs) {
                    Ok(synced) => {
                        item.synced = Some(synced);
                        item.other_files = files_that_do_not_sync(&real);
                    }
                    Err(error) => item.error = Some(error),
                }
            }
            Ok(real) if stays_in_step(&real) => {
                match add_files_at(&[real], grants, journal, wake, active_mount_syncs) {
                    Ok(files) => item.synced = files.added.into_iter().chain(files.existing).next(),
                    Err(error) => item.error = Some(error),
                }
            }
            Ok(real) => match copy_of(&real, COPIES_BYTES - copied).await {
                Ok(bytes) => {
                    copied += bytes.len() as u64;
                    item.name = real.file_name().map(|name| name.to_string_lossy().into_owned());
                    item.data_base64 = Some(base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &bytes));
                }
                Err(error) => item.error = Some(error),
            },
        }
        brought.push(item);
    }
    Ok(Some(brought))
}

async fn copy_of(path: &std::path::Path, left: u64) -> Result<Vec<u8>, String> {
    let size = tokio::fs::metadata(path).await.map_err(|error| error.to_string())?.len();
    if size > COPY_BYTES {
        return Err("It is larger than 10 MB. Add it in the Library instead.".into());
    }
    if size > left {
        return Err("Too much at once. Bring it in on its own.".into());
    }
    tokio::fs::read(path).await.map_err(|error| error.to_string())
}

fn files_that_do_not_sync(folder: &std::path::Path) -> Vec<String> {
    let Ok(listing) = std::fs::read_dir(folder) else {
        return Vec::new();
    };
    let mut names: Vec<String> = listing
        .flatten()
        .take(2_000)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_file()))
        .filter(|entry| !travels_to_spectra(&native_format(&entry.path())))
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| !name.starts_with('.') && !name.starts_with("~$") && !name.eq_ignore_ascii_case("desktop.ini"))
        .collect();
    names.sort_by_key(|name| name.to_lowercase());
    names.truncate(60);
    names
}

fn add_folder_at(
    path: &std::path::Path,
    grants: &Arc<GrantRegistry>,
    journal: &Arc<Journal>,
    wake: &PollWake,
    active_mount_syncs: &ActiveMountSyncs,
) -> Result<SyncedFile, String> {
    let label = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("Selected folder")
        .to_owned();
    let already_synced = grants
        .device_grants()
        .into_iter()
        .map(|grant| grant.id)
        .collect::<HashSet<_>>();
    let grant = grants
        .add_native_selection(label.clone(), path)
        .map_err(|error| error.to_string())?;
    // Already here: the same folder, or a folder inside one. Its watcher runs.
    if already_synced.contains(&grant.id) {
        wake.wake();
        return Ok(SyncedFile { relative_path: GrantRegistry::place_within(&grant, path), grant_id: grant.id });
    }
    if let Err(error) = persist_folder_grant(journal, &grant) {
        grants.remove(&grant.id);
        return Err(error.to_string());
    }
    // Anything chosen earlier inside this folder now comes through it: their
    // grants retire here, and the scan carries each work over by file identity
    // rather than bringing a second copy in.
    for taken in grants.take_over_selections_within(&grant) {
        forget_mount_config(journal, &taken.id)?;
    }
    // Persist and expose the grant before doing any network or payload work.
    // Selection must remain responsive even when Cloud is slow/offline; the
    // watcher owns the asynchronous scan and updates the durable status.
    set_mount_status(
        journal,
        &grant.id,
        "scanning",
        "Reading folder metadata…",
        0,
        0,
    )?;
    spawn_grant_watcher(
        grant.clone(),
        grants.clone(),
        journal.clone(),
        wake.clone(),
        active_mount_syncs.clone(),
    );
    wake.wake();
    Ok(SyncedFile { grant_id: grant.id, relative_path: String::new() })
}

fn persist_file_grant(journal: &Journal, grant: &Grant) -> anyhow::Result<()> {
    anyhow::ensure!(
        grant.selected_file().is_some(),
        "A file grant requires a selected file"
    );
    // Older binaries restore mount: keys only and must not see a parent grant.
    let device_id = journal
        .config("device_id")?
        .filter(|id| !id.is_empty())
        .ok_or_else(|| anyhow::anyhow!("Connect this computer before selecting files"))?;
    journal.set_config(
        &format!("file-mount:{}", grant.id),
        &serde_json::json!({
            "label": grant.label, "path": grant.device_root(), "selectedFile": grant.selected_file(), "deviceId": device_id
        })
        .to_string(),
    )
}

fn persist_folder_grant(journal: &Journal, grant: &Grant) -> anyhow::Result<()> {
    let device_id = journal
        .config("device_id")?
        .filter(|id| !id.is_empty())
        .ok_or_else(|| anyhow::anyhow!("Connect this computer before selecting a folder"))?;
    journal.set_config(
        &format!("mount:{}", grant.id),
        &serde_json::json!({ "label": grant.label, "path": grant.device_root(), "deviceId": device_id }).to_string(),
    )
}

fn bind_legacy_folder_grant(
    journal: &Journal,
    key: &str,
    config: &mut serde_json::Value,
) -> anyhow::Result<()> {
    if key.starts_with("mount:") && config.get("deviceId").is_none() && config.is_object()
        && let Some(device_id) = journal.config("device_id")?.filter(|id| !id.is_empty()) {
            config["deviceId"] = serde_json::Value::String(device_id);
            journal.set_config(key, &config.to_string())?;
        }
    Ok(())
}

fn grant_config_matches_pairing(journal: &Journal, config: &serde_json::Value) -> bool {
    // Older binaries cannot clear file-mount: keys when unpairing. Never
    // revive them for another pairing/account after an upgrade.
    config
        .get("deviceId")
        .and_then(|value| value.as_str())
        .is_some_and(|id| {
            !id.is_empty() && journal.config("device_id").ok().flatten().as_deref() == Some(id)
        })
}

/// Rehydrate only the current device's saved permissions; other accounts stay
/// on disk for their next connection and never enter the active registry.
fn restore_current_grants(grants: &GrantRegistry, journal: &Journal) -> anyhow::Result<()> {
    settle_interrupted_passes(journal);
    let mut persisted = journal.config_prefix("mount:")?;
    persisted.extend(journal.config_prefix("file-mount:")?);
    for (key, value) in persisted {
        let Ok(config) = serde_json::from_str::<serde_json::Value>(&value) else {
            continue;
        };
        if !grant_config_matches_pairing(journal, &config) {
            continue;
        }
        if let (Some(label), Some(path)) = (
            config.get("label").and_then(|value| value.as_str()),
            config.get("path").and_then(|value| value.as_str()),
        ) {
            let (scope, id) = key.split_once(':').expect("persisted grant prefix");
            if scope == "file-mount" {
                let Some(name) = config.get("selectedFile").and_then(|value| value.as_str()) else {
                    continue;
                };
                let _ = grants.restore_file_grant(
                    id.to_owned(),
                    label.to_owned(),
                    std::path::Path::new(path),
                    std::path::Path::new(name),
                );
            } else {
                let _ = grants.restore_device_grant(
                    id.to_owned(),
                    label.to_owned(),
                    std::path::Path::new(path),
                );
            }
        }
    }
    Ok(())
}

/// A watcher retains its original grant. It must never borrow the credential
/// of a later pairing just because the journal's current device changed.
fn grant_device_id(journal: &Journal, grant: &Grant) -> anyhow::Result<String> {
    let prefix = if grant.selected_file().is_some() {
        "file-mount"
    } else {
        "mount"
    };
    let binding = journal
        .config(&format!("{prefix}:{}", grant.id))?
        .ok_or_else(|| anyhow::anyhow!("This selection is no longer paired to this computer."))?;
    let config: serde_json::Value = serde_json::from_str(&binding)?;
    anyhow::ensure!(
        grant_config_matches_pairing(journal, &config),
        "This selection belongs to a different pairing."
    );
    Ok(config["deviceId"]
        .as_str()
        .expect("validated grant owner")
        .to_owned())
}

async fn select_files_impl(
    app: &tauri::AppHandle,
    grants: &Arc<GrantRegistry>,
    journal: &Arc<Journal>,
    wake: &PollWake,
    active_mount_syncs: &ActiveMountSyncs,
) -> Result<FilesSelected, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let owner = PickerOwner::new(app);
    owner.file(app).pick_files(move |selection| {
        let _ = tx.send(selection);
    });
    let selection = rx
        .await
        .map_err(|_| "File picker closed before returning a selection".to_string())?;
    drop(owner);
    let Some(selection) = selection else {
        return Ok(FilesSelected::default());
    };
    let paths = selection
        .into_iter()
        .map(|path| path.into_path().map_err(|error| error.to_string()))
        .collect::<Result<Vec<_>, _>>()?;
    add_files_at(&paths, grants, journal, wake, active_mount_syncs)
}

fn add_files_at(
    paths: &[std::path::PathBuf],
    grants: &Arc<GrantRegistry>,
    journal: &Arc<Journal>,
    wake: &PollWake,
    active_mount_syncs: &ActiveMountSyncs,
) -> Result<FilesSelected, String> {
    let selection = grants
        .add_native_file_selections(paths)
        .map_err(|error| error.to_string())?;
    // Persist the whole selection before starting watchers. Failed persistence
    // revokes only newly-created grants and leaves existing selections alone.
    for grant in &selection.added {
        if let Err(error) = persist_file_grant(journal, grant) {
            for added in &selection.added {
                grants.remove(&added.id);
                let _ = journal.delete_config(&format!("file-mount:{}", added.id));
            }
            return Err(error.to_string());
        }
    }
    for grant in &selection.added {
        set_mount_status(
            journal,
            &grant.id,
            "scanning",
            "Reading selected file…",
            0,
            1,
        )?;
        spawn_grant_watcher(
            grant.clone(),
            grants.clone(),
            journal.clone(),
            wake.clone(),
            active_mount_syncs.clone(),
        );
    }
    wake.wake();
    Ok(FilesSelected {
        selected: selection.added.len(),
        added: selection
            .added
            .iter()
            .map(|grant| SyncedFile {
                grant_id: grant.id.clone(),
                relative_path: grant.label.clone(),
            })
            .collect(),
        existing: selection.already_synced,
    })
}

/// How often one folder can be looked through again on request. It syncs on
/// its own anyway: these only stop a held-down button from keeping the
/// computer (and OneNote) busy.
const MANUAL_RESYNC_GAP: std::time::Duration = std::time::Duration::from_secs(30);
const MANUAL_RESYNCS_PER_WINDOW: usize = 10;
const MANUAL_RESYNC_WINDOW: std::time::Duration = std::time::Duration::from_secs(10 * 60);

enum ResyncAllowed {
    Yes,
    /// Asked moments ago: that one is still on its way.
    JustAsked,
    Wait,
}

fn manual_resync_allowed(grant_id: &str) -> ResyncAllowed {
    static ASKED: std::sync::OnceLock<Mutex<HashMap<String, std::collections::VecDeque<std::time::Instant>>>> = std::sync::OnceLock::new();
    let mut asked = ASKED.get_or_init(Default::default).lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let now = std::time::Instant::now();
    let times = asked.entry(grant_id.to_owned()).or_default();
    times.retain(|at| now.duration_since(*at) < MANUAL_RESYNC_WINDOW);
    if times.back().is_some_and(|at| now.duration_since(*at) < MANUAL_RESYNC_GAP) {
        return ResyncAllowed::JustAsked;
    }
    if times.len() >= MANUAL_RESYNCS_PER_WINDOW {
        return ResyncAllowed::Wait;
    }
    times.push_back(now);
    ResyncAllowed::Yes
}

async fn retry_mount_impl(
    grant_id: &str,
    grants: &Arc<GrantRegistry>,
    journal: &Arc<Journal>,
    wake: &PollWake,
    active_mount_syncs: &ActiveMountSyncs,
) -> Result<(), String> {
    match manual_resync_allowed(grant_id) {
        ResyncAllowed::Yes => {}
        ResyncAllowed::JustAsked => return Ok(()),
        ResyncAllowed::Wait => {
            return Err("This was looked through many times just now. It keeps syncing on its own; try again in a few minutes.".into());
        }
    }
    // A notebook is looked through again by the OneNote worker alone: the
    // folders' poll has nothing to do with it.
    if onenote_sync::is_onenote_grant(journal, grant_id) {
        onenote_sync::resync(journal, grant_id);
        return Ok(());
    }
    let lease = active_mount_syncs
        .pairing
        .lease()
        .ok_or_else(|| "Connect this computer before retrying synchronization.".to_string())?;
    let grant = grants
        .device_grants()
        .into_iter()
        .find(|grant| grant.id == grant_id)
        .ok_or_else(|| "Folder grant not found".to_string())?;
    let already_running = active_mount_syncs
        .mounts
        .lock()
        .expect("mount sync gate is not poisoned")
        .contains(&grant.id);
    if already_running {
        return Ok(());
    }
    person_asked(journal, wake);
    clear_mount_repair_retry(journal, &grant.id)?;
    set_mount_status(
        journal,
        &grant.id,
        "scanning",
        "Repair scan queued; existing changes remain safe.",
        0,
        0,
    )?;
    let grant_for_scan = grant.clone();
    let journal_for_scan = journal.clone();
    let active_mount_syncs_for_scan = active_mount_syncs.clone();
    let wake_for_scan = wake.clone();
    let scan = async move {
        if let Err(error) = sync_grant(
            &grant_for_scan,
            &journal_for_scan,
            &active_mount_syncs_for_scan,
        )
        .await
        {
            record_runtime_error(&journal_for_scan, "Repair scan failed", &error);
        }
        wake_for_scan.wake();
    };
    tauri::async_runtime::spawn(async move {
        lease.run(scan).await;
    });
    wake.wake();
    Ok(())
}

const PENDING_DETACHES_KEY: &str = "pending_detaches";

fn pending_detaches(journal: &Journal) -> Vec<String> {
    journal
        .config(PENDING_DETACHES_KEY)
        .ok()
        .flatten()
        .and_then(|value| serde_json::from_str(&value).ok())
        .unwrap_or_default()
}

fn set_pending_detaches(journal: &Journal, pending: &[String]) {
    let _ = if pending.is_empty() {
        journal.delete_config(PENDING_DETACHES_KEY)
    } else {
        journal.set_config(PENDING_DETACHES_KEY, &serde_json::to_string(pending).expect("grant ids serialise"))
    };
}

/// Stopping a folder or notebook takes effect here at once, whatever the
/// cloud says: Spectra is told now, or by the next poll that reaches it.
async fn remove_mount_impl(
    grant_id: &str,
    grants: &Arc<GrantRegistry>,
    journal: &Arc<Journal>,
    wake: &PollWake,
) -> Result<(), String> {
    grants.remove(grant_id);
    onenote_sync::remove_grant(journal, grant_id)?;
    forget_mount_config(journal, grant_id)?;
    let mut pending = pending_detaches(journal);
    if !pending.iter().any(|id| id == grant_id) {
        pending.push(grant_id.to_owned());
        set_pending_detaches(journal, &pending);
    }
    if let (Ok(deployment), Ok(Some(device_id))) = (deployment_url(journal), journal.config("device_id"))
        && let Ok(Some(credential)) = HostPlatform.read_credential(&device_id)
    {
        detach_pending(journal, &deployment, &credential).await;
    }
    wake.wake();
    Ok(())
}

/// Tells Spectra about folders stopped here that it has not heard of yet.
async fn detach_pending(journal: &Journal, deployment: &str, credential: &str) {
    let pending = pending_detaches(journal);
    if pending.is_empty() {
        return;
    }
    let mut told = HashSet::new();
    for grant_id in pending {
        match detach_mount(deployment, credential, &grant_id).await {
            Ok(_) => {
                told.insert(grant_id);
            }
            Err(error) => eprintln!("[remove] detach later: {error:#}"),
        }
    }
    // Read again: a folder stopped while these were on their way stays listed.
    let mut now = pending_detaches(journal);
    now.retain(|id| !told.contains(id));
    set_pending_detaches(journal, &now);
}

fn office_document_for(app: &str, path: &std::path::Path) -> bool {
    let extension = path.extension().and_then(|ext| ext.to_str()).unwrap_or_default().to_ascii_lowercase();
    if let Some(format) = spectra_bridge_core::native_formats::native_format(&extension) {
        return matches!((app, format.family), ("word", "docx") | ("excel", "xlsx") | ("powerpoint", "pptx"));
    }
    // Office can also open these older and interchangeable formats locally.
    match app {
        "word" => matches!(extension.as_str(), "doc" | "dot" | "rtf" | "odt"),
        "excel" => matches!(extension.as_str(), "xls" | "xlsb" | "xlt" | "csv" | "ods"),
        "powerpoint" => matches!(extension.as_str(), "ppt" | "pot" | "pps" | "odp"),
        _ => false,
    }
}

fn open_office_document(app: &str, path: &std::path::Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use winreg::{RegKey, enums::HKEY_LOCAL_MACHINE};
        let exe = match app {
            "word" => "WINWORD.EXE",
            "excel" => "EXCEL.EXE",
            "powerpoint" => "POWERPNT.EXE",
            _ => return Err(std::io::ErrorKind::InvalidInput.into()),
        };
        let key = format!(r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{exe}");
        if let Ok(installed) = RegKey::predef(HKEY_LOCAL_MACHINE)
            .open_subkey(key)
            .and_then(|key| key.get_value::<String, _>(""))
        {
            let installed = std::path::Path::new(installed.trim_matches('"'));
            if installed.is_absolute() && installed.is_file() {
                std::process::Command::new(installed).arg(path).creation_flags(WINDOWS_CREATE_NO_WINDOW).spawn()?;
                return Ok(());
            }
        }
    }
    #[cfg(not(windows))]
    let _ = app;
    open_with_system(path.as_os_str())
}

fn open_with_system(path: &std::ffi::OsStr) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        // Handed to the shell as it is: explorer.exe reads a link with "=" or ","
        // in it as a folder, and opens Documents instead.
        desktop::shell_open(path)?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open").arg(path).spawn()?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open").arg(path).spawn()?;
    }
    Ok(())
}

/// A file in a selected folder that a work page asks to open or show. The
/// path must stay inside the folder (no `..`, no absolute path, no link out)
/// and name a file that is there.
fn local_document(
    grants: &GrantRegistry,
    grant_id: &str,
    relative_path: &str,
) -> Result<std::path::PathBuf, String> {
    let path = grants
        .resolve(grant_id, std::path::Path::new(relative_path))
        .map_err(|_| {
            "This file is not in a folder Spectra can reach on this computer.".to_string()
        })?;
    if !path.is_file() {
        return Err("This file is no longer in its folder on this computer.".into());
    }
    Ok(path)
}

/// Only the Office documents Spectra keeps a desktop copy of open from a web
/// page. A program or a script in the same folder is never launched.
fn opens_in_desktop_app(path: &std::path::Path) -> bool {
    let format = native_format(path);
    format != "spectra-pkg" && carries_native_payload(&format)
}

/// Explorer does not understand the `\\?\` form a resolved Windows path has.
fn shell_path(path: &std::path::Path) -> std::path::PathBuf {
    let raw = path.to_string_lossy();
    if let Some(share) = raw.strip_prefix(r"\\?\UNC\") {
        return std::path::PathBuf::from(format!(r"\\{share}"));
    }
    match raw.strip_prefix(r"\\?\") {
        Some(local) => std::path::PathBuf::from(local),
        None => path.to_path_buf(),
    }
}

/// Shows a file selected in the system's file manager.
fn reveal_in_file_manager(path: &std::path::Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("explorer.exe")
            .arg("/select,")
            .arg(path)
            .creation_flags(WINDOWS_CREATE_NO_WINDOW)
            .spawn()?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("-R")
            .arg(path)
            .spawn()?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(path.parent().unwrap_or(path))
            .spawn()?;
    }
    Ok(())
}

async fn run_sync_iteration(
    grants: &Arc<GrantRegistry>,
    journal: &Arc<Journal>,
    state: &Arc<ServerState>,
    active_mount_syncs: &ActiveMountSyncs,
    restored_grants_reconciled: &mut HashSet<String>,
    last_compaction: &mut Option<std::time::Instant>,
    deployment: &mut Option<String>,
    configuration_dirty: &mut bool,
    health: &mut HealthReporter,
    wake: &PollWake,
    looks: Looks,
) -> PollResult {
    if *configuration_dirty || deployment.is_none() {
        match deployment_url(journal) {
            Ok(url) => {
                *deployment = Some(url);
                *configuration_dirty = false;
            }
            Err(error) => {
                let _ = journal.set_config("deployment_error", &error);
                return PollResult::FailedConfiguration;
            }
        }
    }
    let Some(deployment) = deployment.as_deref() else {
        return PollResult::FailedConfiguration;
    };
    let device_id = match journal.config("device_id") {
        Ok(Some(device_id)) => device_id,
        Ok(None) => return PollResult::Disconnected,
        Err(error) => {
            let _ = journal.set_config("device_error", &error.to_string());
            return PollResult::FailedConfiguration;
        }
    };
    let credential = match HostPlatform.read_credential(&device_id) {
        Ok(Some(credential)) => credential,
        Ok(None) => return PollResult::Unauthenticated,
        Err(error) => {
            let _ = journal.set_config("credential_error", &error.to_string());
            return PollResult::Unauthenticated;
        }
    };

    let paused = sync_paused(journal);
    let paused_grants = paused_mounts(grants, journal);
    let report = health_report(grants, journal, paused);
    if health.due(&report, std::time::Instant::now()) {
        let work_identity = state.pairing_identity();
        match report_health(deployment, &credential, &report).await {
            Ok(account) => {
                health.sent(report);
                state.mark_cloud_seen();
                let _ = journal.delete_config("health_report_error");
                if let Some(identity) = work_identity {
                    match prepare_work_account(
                        state,
                        journal,
                        &identity,
                        deployment,
                        &credential,
                        &account,
                    )
                    .await
                    {
                        Ok(()) => {
                            let _ = journal.delete_config("work_store_error");
                        }
                        Err(error) => {
                            let _ = journal.set_config("work_store_error", &error.to_string());
                        }
                    }
                }
            }
            Err(error) if should_repair_pairing(&error.to_string()) => {
                // Spectra removed this computer (from the Devices page here or
                // on another device). Forget it, unless pairing replaced the
                // key while this report was in flight.
                let still_current = journal.config("device_id").ok().flatten().as_deref()
                    == Some(device_id.as_str())
                    && HostPlatform
                        .read_credential(&device_id)
                        .ok()
                        .flatten()
                        .as_deref()
                        == Some(credential.as_str());
                if still_current
                    && unpair_this_computer(grants, journal, &active_mount_syncs.pairing).is_ok()
                {
                    state.forget_pairing();
                    // Removed on purpose: pages here wait to be told to connect again.
                    mark_disconnected_here(state, journal, true);
                }
                return PollResult::Unauthenticated;
            }
            Err(error) => {
                let _ = journal.set_config("health_report_error", &error.to_string());
            }
        }
    }
    // Folders stopped here while Spectra could not be told: tell it now.
    detach_pending(journal, deployment, &credential).await;
    forget_paused_reconciles(restored_grants_reconciled, paused, &paused_grants);
    if paused {
        // Changes found on disk wait in the journal until syncing resumes.
        return PollResult::SuccessfulIdle;
    }
    if spectra_hold() != spectra_bridge_core::sync::Hold::None {
        // Spectra asked this computer to hold: nothing is claimed or sent,
        // and what changes here waits in the journal until the hold lifts.
        return PollResult::SuccessfulIdle;
    }

    if let Err(error) = run_replica_migration(journal, deployment, &credential).await {
        let _ = journal.set_config("replica_migration_error", &error);
        return PollResult::FailedMigration;
    }
    let _ = journal.delete_config("replica_migration_error");

    let mut failed = false;
    let mut cloud_request_succeeded = false;
    let native_ack_handled = match drain_native_ack_queue(journal, deployment, &credential).await {
        Ok(handled) => {
            cloud_request_succeeded |= handled > 0;
            let _ = journal.delete_config("native_ack_queue_error");
            handled
        }
        Err(error) => {
            failed = true;
            let _ = journal.set_config("native_ack_queue_error", &error.to_string());
            0
        }
    };
    let changes_wait = match drain_cloud_queue_holding(journal, deployment, &credential, &paused_grants).await {
        Ok(drained) => {
            cloud_request_succeeded |= !drained.delivered.is_empty() || !drained.declined.is_empty();
            for (envelope, code) in &drained.declined {
                note_declined_change(grants, journal, envelope, code);
            }
            let mut delivery_failed = false;
            let mut delivery_tasks = tokio::task::JoinSet::new();
            for delivery in drained.delivered {
                let grants = grants.clone();
                let journal = journal.clone();
                let deployment = deployment.to_owned();
                let device_credential = credential.clone();
                delivery_tasks.spawn(async move {
                    finish_delivered_change(
                        &grants,
                        &journal,
                        &deployment,
                        &device_credential,
                        delivery,
                    )
                    .await
                });
            }
            while let Some(result) = delivery_tasks.join_next().await {
                if !matches!(result, Ok(Ok(()))) {
                    delivery_failed = true;
                }
            }
            if delivery_failed {
                failed = true;
                let _ = journal.set_config(
                    "outbound_queue_error",
                    "One file change will retry; unrelated files continued.",
                );
            } else if drained.waiting.is_none() {
                let _ = journal.delete_config("outbound_queue_error");
            }
            drained.waiting
        }
        Err(error) => Some(error.to_string()),
    };
    if let Some(message) = changes_wait {
        failed = true;
        let _ = journal.set_config("outbound_queue_error", &message);
        // Re-registering means a full pass over every folder, so it runs
        // at most every few minutes: a folder Spectra keeps refusing
        // would otherwise rescan them all on every retry of the queue.
        let resync_due = journal
            .config("mount_not_active_resync_at")
            .ok()
            .flatten()
            .and_then(|value| value.parse::<u64>().ok())
            .is_none_or(|at| {
                let now = current_time_ms();
                at > now || now - at >= MOUNT_NOT_ACTIVE_RESYNC_GAP_MS
            });
        if message.contains("MOUNT_NOT_ACTIVE") && resync_due {
            let _ = journal.set_config("mount_not_active_resync_at", &current_time_ms().to_string());
            // Re-register cloud mounts for local grants so
            // LibreOffice/Office disk edits can upload again.
            let folders = grants.device_grants();
            restored_grants_reconciled.extend(folders.iter().map(|grant| grant.id.clone()));
            let (journal, active_mount_syncs, wake) = (journal.clone(), active_mount_syncs.clone(), wake.clone());
            tauri::async_runtime::spawn(async move {
                for grant in folders {
                    let _ = sync_grant(&grant, &journal, &active_mount_syncs).await;
                }
                wake.wake();
            });
        }
    }

    if looks == Looks::OnlyOutbound {
        // A file was due another try; nothing new is asked of Spectra for it.
        if cloud_request_succeeded && journal.config("health_report_error").ok().flatten().is_none() {
            state.mark_cloud_seen();
        }
        return if failed { PollResult::FailedRequest } else { PollResult::SuccessfulIdle };
    }

    let device_grants = grants.device_grants();
    retain_current_mounts(
        restored_grants_reconciled,
        device_grants.iter().map(|grant| grant.id.clone()),
    );
    for grant in device_grants {
        if restored_grants_reconciled.contains(&grant.id) || paused_grants.contains(&grant.id) {
            continue;
        }
        // A folder that finished a pass moments ago is not rescanned just
        // because the connection blinked; its watcher kept every change since.
        if synced_within(journal, &grant.id, RESTORE_RESCAN_MIN_MS)
            && !mount_repair_retry_due(journal, &grant.id)
        {
            restored_grants_reconciled.insert(grant.id);
            continue;
        }
        // On its own: a large folder never holds back the files waiting in the others.
        restored_grants_reconciled.insert(grant.id.clone());
        let (journal, active_mount_syncs, wake) = (journal.clone(), active_mount_syncs.clone(), wake.clone());
        tauri::async_runtime::spawn(async move {
            let _ = sync_grant(&grant, &journal, &active_mount_syncs).await;
            wake.wake();
        });
    }

    if looks == Looks::WithoutClaims {
        // Spectra says at once when it has something for this computer, and
        // it has nothing: this pass only sent what changed here.
        if !failed {
            record_clean_pass(grants, journal, &paused_grants, current_time_ms());
        }
        return if failed {
            PollResult::FailedRequest
        } else if native_ack_handled > 0 {
            PollResult::WorkCompleted
        } else {
            PollResult::SuccessfulIdle
        };
    }

    let mut claims = WorkClaims::new(deployment, &credential);
    let structure_handled =
        match drain_structure_requests(&mut claims, grants, journal, deployment, &credential, &paused_grants)
            .await
        {
            Ok(handled) => {
                cloud_request_succeeded = true;
                let _ = journal.delete_config("structure_queue_error");
                handled
            }
            Err(error) => {
                failed = true;
                let _ = journal.set_config("structure_queue_error", &error.to_string());
                0
            }
        };
    let folders_handled = match drain_folder_ops(&mut claims, grants, deployment, &credential, &paused_grants).await {
        Ok(handled) => {
            cloud_request_succeeded |= handled > 0;
            handled
        }
        Err(_) => 0,
    };
    let payload_handled = match drain_pending_payload_uploads(
        &mut claims,
        grants,
        journal,
        deployment,
        &credential,
        &paused_grants,
    )
    .await
    {
        Ok(handled) => {
            cloud_request_succeeded = true;
            let _ = journal.delete_config("payload_queue_error");
            handled
        }
        Err(error) => {
            failed = true;
            let _ = journal.set_config("payload_queue_error", &error.to_string());
            0
        }
    };
    let write_handled = match drain_write_requests(
        &mut claims,
        grants,
        journal,
        deployment,
        &credential,
        &paused_grants,
    )
    .await
    {
        Ok(handled) => {
            cloud_request_succeeded = true;
            let _ = journal.delete_config("write_queue_error");
            handled
        }
        Err(error) => {
            failed = true;
            let _ = journal.set_config("write_queue_error", &error.to_string());
            0
        }
    };

    if cloud_request_succeeded && journal.config("health_report_error").ok().flatten().is_none() {
        // Cloud-connected status is evidence that at least one actual cloud
        // request returned successfully, not merely that local config exists.
        state.mark_cloud_seen();
    }
    // Also soon after a start: a computer switched off every evening may never
    // run for six hours.
    if last_compaction.is_none_or(|at| at.elapsed() >= std::time::Duration::from_secs(6 * 60 * 60)) {
        let older_than = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64
            - 7 * 24 * 60 * 60 * 1_000;
        match journal.compact_verified(older_than) {
            Ok(_) => {
                let _ = journal.delete_config("journal_compaction_error");
            }
            Err(error) => {
                let _ = journal.set_config("journal_compaction_error", &error.to_string());
            }
        }
        *last_compaction = Some(std::time::Instant::now());
    }

    if !failed {
        record_clean_pass(grants, journal, &paused_grants, current_time_ms());
    }
    if failed && credential_refused(journal) {
        // Removed in Spectra: say so on the next pass rather than after the
        // quarter-hour report, so Bridge stops showing itself connected.
        health.recheck();
    }
    if failed {
        PollResult::FailedRequest
    } else if native_ack_handled + structure_handled + folders_handled + payload_handled + write_handled > 0 {
        PollResult::WorkCompleted
    } else {
        PollResult::SuccessfulIdle
    }
}

async fn agent_hub_ticket_for(
    journal: &Journal,
    state: &ServerState,
) -> anyhow::Result<Option<spectra_bridge_core::agent_relay::HubTicket>> {
    let deployment = journal
        .config("deployment_url")?
        .ok_or_else(|| anyhow::anyhow!("not paired"))?;
    let device_id = journal
        .config("device_id")?
        .ok_or_else(|| anyhow::anyhow!("not paired"))?;
    let credential = HostPlatform
        .read_credential(&device_id)?
        .ok_or_else(|| anyhow::anyhow!("no device credential"))?;
    anyhow::ensure!(
        state
            .local_relay_identity()
            .as_ref()
            .is_some_and(|identity| identity.device_id == device_id)
            && state
                .work_account()
                .as_ref()
                .is_some_and(|(cloud, _)| cloud == deployment.trim_end_matches('/')),
        "Work account is not ready"
    );
    spectra_bridge_core::sync::agent_hub_ticket(&deployment, &credential).await
}

static SPECTRA_HOLD: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);

/// What Spectra last said about holding this computer's syncing; returns the one before.
fn set_spectra_hold(hold: spectra_bridge_core::sync::Hold) -> spectra_bridge_core::sync::Hold {
    use spectra_bridge_core::sync::Hold;
    let code = match hold {
        Hold::None => 0,
        Hold::Stopped => 1,
        Hold::Update => 2,
    };
    hold_from(SPECTRA_HOLD.swap(code, std::sync::atomic::Ordering::Relaxed))
}

fn spectra_hold() -> spectra_bridge_core::sync::Hold {
    hold_from(SPECTRA_HOLD.load(std::sync::atomic::Ordering::Relaxed))
}

fn hold_from(code: u8) -> spectra_bridge_core::sync::Hold {
    use spectra_bridge_core::sync::Hold;
    match code {
        1 => Hold::Stopped,
        2 => Hold::Update,
        _ => Hold::None,
    }
}

/// How much of a pass there is reason for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Looks {
    Everything,
    /// The work signal stands and says nothing waits in Spectra: not asked.
    WithoutClaims,
    /// Something here was due another try, and nothing else.
    OnlyOutbound,
}

#[derive(Default)]
struct WorkSignal {
    live: std::sync::atomic::AtomicBool,
    busy: std::sync::atomic::AtomicBool,
    /// Spectra has something for this computer to claim.
    claims: std::sync::atomic::AtomicBool,
    /// When Spectra's first waiting save may be tried again (Unix ms); 0 for none.
    retry_at: std::sync::atomic::AtomicU64,
}

/// A save Spectra says is due is asked for at most this often, whatever this
/// computer's clock says.
const CLAIM_RETRY_FLOOR: std::time::Duration = std::time::Duration::from_secs(10);
/// What waits here is looked at again no more often than this.
const OUTBOUND_RETRY_FLOOR: std::time::Duration = std::time::Duration::from_secs(1);

/// Least time between full re-registrations after Spectra says a folder isn't active.
const MOUNT_NOT_ACTIVE_RESYNC_GAP_MS: u64 = 10 * 60 * 1_000;

const CLOUD_CHECK_EVERY: std::time::Duration = std::time::Duration::from_secs(30);
/// A signal that can't be had (a network that blocks its connection, Spectra
/// refusing) is tried again after this long, then twice as long each time.
const SIGNAL_AGAIN_FIRST: std::time::Duration = CLOUD_CHECK_EVERY;
const SIGNAL_AGAIN_LONGEST: std::time::Duration = std::time::Duration::from_secs(15 * 60);

/// Cuts short the wait for the next try at the work signal.
static SIGNAL_NOW: tokio::sync::Notify = tokio::sync::Notify::const_new();

fn signal_again_after(failures: u32) -> std::time::Duration {
    let nominal = SIGNAL_AGAIN_FIRST.saturating_mul(1 << failures.saturating_sub(1).min(8)).min(SIGNAL_AGAIN_LONGEST);
    nominal + nominal.mul_f64((uuid::Uuid::new_v4().as_u128() % 200) as f64 / 1_000.0)
}

/// The person did something here that needs Spectra: waits chosen while it
/// could not be used are over, for the calls as for the files.
fn person_asked(journal: &Journal, wake: &PollWake) {
    if let Ok(Some(deployment)) = journal.config("deployment_url") {
        cloud_gate::reopen(&deployment);
    }
    uploads::try_now();
    let _ = journal.retry_waiting_now();
    make_mount_repairs_due(journal);
    SIGNAL_NOW.notify_one();
    wake.wake();
}

/// Spectra can be used again after it could not: what waited goes now.
async fn resume_when_cloud_is_back(journal: Arc<Journal>, wake: PollWake) {
    let mut openings = cloud_gate::openings();
    while openings.changed().await.is_ok() {
        if wake.is_shutdown() {
            break;
        }
        uploads::cloud_back();
        let _ = journal.retry_waiting_now();
        make_mount_repairs_due(&journal);
        SIGNAL_NOW.notify_one();
        wake.wake();
    }
}

/// Folder passes put off while Spectra could not be reached are due now. How
/// often each was tried stays known, so one that keeps failing still waits longer.
fn make_mount_repairs_due(journal: &Journal) {
    let now = current_time_ms();
    for (key, value) in journal.config_prefix(MOUNT_REPAIR_RETRY).unwrap_or_default() {
        if let Ok(mut retry) = serde_json::from_str::<MountRepairRetry>(&value)
            && retry.retry_at_ms > now
        {
            (retry.retry_at_ms, retry.scheduled_at_ms) = (now, now);
            let _ = journal.set_config(&key, &serde_json::to_string(&retry).unwrap_or(value));
        }
    }
}

/// Whether Spectra can be reached, asked without running any function. A
/// signal that stands proves it. True the moment it can again.
async fn look_for_cloud(journal: &Journal, state: &ServerState, deployment: &str, connected: bool, reached: &mut bool) -> bool {
    // Turned away is not reached, whatever its front door answers.
    let reaches = connected
        || (cloud_gate::outage(deployment) != Some(cloud_gate::Outage::Refused)
            && spectra_bridge_core::sync::cloud_reachable(deployment).await);
    // Reaching Spectra is not being heard by it: while this computer's reports
    // are refused, Devices lists it offline, so the tray must not say it is connected.
    if reaches && journal.config("health_report_error").ok().flatten().is_none() {
        state.mark_cloud_seen();
    }
    let back = reaches && !*reached;
    *reached = reaches;
    if back {
        cloud_gate::network_back(deployment);
    }
    back
}

/// Subscribes to this computer's work signal, which replaces asking Spectra for
/// work on a timer, and keeps "connected" true without running any function.
async fn run_work_signal(
    journal: Arc<Journal>,
    state: Arc<ServerState>,
    wake: PollWake,
    signal: Arc<WorkSignal>,
    works: tokio::sync::watch::Sender<spectra_bridge_core::work_keeper::WorksSignal>,
) {
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    let mut failures = 0_u32;
    let mut reached = true;
    let asked_at = AtomicU64::new(u64::MAX);
    loop {
        if wake.is_shutdown() {
            break;
        }
        let mut again = CLOUD_CHECK_EVERY;
        let device_id = journal.config("device_id").ok().flatten();
        let deployment = journal.config("deployment_url").ok().flatten();
        let credential = device_id
            .as_deref()
            .and_then(|id| HostPlatform.read_credential(id).ok().flatten());
        if let (Some(device_id), Some(deployment), Some(credential)) =
            (device_id, deployment, credential)
        {
            let connected = AtomicBool::new(false);
            let mut stood = false;
            let watched = spectra_bridge_core::sync::watch_work_signal(
                &deployment,
                &credential,
                |now| {
                    let SignalNow { busy, claims, changed, exports, retry_at, hold, .. } = now;
                    signal.retry_at.store(retry_at.unwrap_or(0), Ordering::Relaxed);
                    signal.claims.store(claims, Ordering::Relaxed);
                    let was_live = signal.live.swap(true, Ordering::Relaxed);
                    signal.busy.store(busy, Ordering::Relaxed);
                    if !was_live {
                        // It answers this computer, so calls go through again.
                        cloud_gate::heard(&deployment);
                    }
                    // "Sync now" was pressed in Spectra since the last word.
                    let asked = now.asked_at.unwrap_or(0);
                    let before = asked_at.swap(asked, Ordering::Relaxed);
                    if before != u64::MAX && asked > before {
                        person_asked(&journal, &wake);
                    }
                    let held_before = set_spectra_hold(hold);
                    if hold == spectra_bridge_core::sync::Hold::Update
                        && held_before != spectra_bridge_core::sync::Hold::Update
                    {
                        nudge_update_check();
                    }
                    // Heard again after a gap: the worker may be in a long
                    // wait meant for a computer with no signal, so it looks now.
                    // A hold lifted sends what waited.
                    if !was_live {
                        let _ = journal.retry_waiting_now();
                    }
                    if changed || !was_live || held_before != hold {
                        wake.wake();
                    }
                    if exports && let Some(one) = onenote_sync::here() {
                        one.exports_requested();
                    }
                },
                |now| {
                    works.send_if_modified(|known| {
                        let changed = *known != now;
                        *known = now;
                        changed
                    });
                },
                |up| connected.store(up, Ordering::Relaxed),
            );
            let watching = async {
                loop {
                    look_for_cloud(&journal, &state, &deployment, connected.load(Ordering::Relaxed), &mut reached).await;
                    tokio::time::sleep(CLOUD_CHECK_EVERY).await;
                    if wake.is_shutdown()
                        || journal.config("device_id").ok().flatten().as_deref()
                            != Some(device_id.as_str())
                    {
                        break;
                    }
                }
            };
            tokio::select! {
                _ = watched => {}
                _ = watching => {}
            }
            stood |= signal.live.swap(false, Ordering::Relaxed);
            // Nothing is moved on what was last heard.
            works.send_replace(Default::default());
            if stood {
                failures = 0;
                // Without the signal the worker asks for itself, starting now.
                wake.wake();
            }
            failures += 1;
            again = signal_again_after(failures);
            // Until then Spectra is looked for as before, and one that comes
            // back is subscribed to at once.
            let looking = async {
                loop {
                    if look_for_cloud(&journal, &state, &deployment, false, &mut reached).await
                        || wake.is_shutdown()
                        || journal.config("device_id").ok().flatten().as_deref() != Some(device_id.as_str())
                    {
                        break;
                    }
                    tokio::time::sleep(CLOUD_CHECK_EVERY).await;
                }
            };
            tokio::select! {
                _ = looking => {}
                _ = tokio::time::sleep(again) => {}
                _ = SIGNAL_NOW.notified() => {}
            }
            // Never in a tight circle, whatever says to hurry.
            again = std::time::Duration::from_secs(2);
        }
        tokio::select! {
            _ = tokio::time::sleep(again) => {}
            _ = SIGNAL_NOW.notified(), if again > SIGNAL_AGAIN_FIRST / 2 => {}
        }
    }
}

async fn run_sync_worker(
    grants: Arc<GrantRegistry>,
    journal: Arc<Journal>,
    state: Arc<ServerState>,
    wake: PollWake,
    active_mount_syncs: ActiveMountSyncs,
    signal: Arc<WorkSignal>,
) {
    // UUID v4 supplies an independent per-process component. The scheduler
    // folds the persisted device ID into it once pairing is available.
    let process_seed = uuid::Uuid::new_v4().as_u128() as u64;
    let mut scheduler = PollScheduler::new(process_seed);
    let mut device_id = None;
    let mut restored_grants_reconciled = HashSet::new();
    let mut last_compaction = None;
    let mut deployment = None;
    let mut configuration_dirty = true;
    let mut health = HealthReporter::default();
    let mut outbound_only = false;
    // Work claimed before a restart is absent from the live work signal.
    // Recheck once after those leases have expired, even on a quiet device.
    let startup_claim_check = std::time::Instant::now()
        + spectra_bridge_core::retry::bridge_claim_lease()
        + std::time::Duration::from_secs(1);
    let mut last_claim: Option<std::time::Instant> = None;

    loop {
        if wake.is_shutdown() {
            break;
        }
        let before_startup_claim_check = std::time::Instant::now() < startup_claim_check;
        // Spectra can't be used now. What changes here is kept in the journal
        // by the folders' watchers; a pass would find nothing it can do.
        if !configuration_dirty
            && let Some(wait) = deployment.as_deref().and_then(cloud_gate::closed_for).filter(|wait| !wait.is_zero())
            && journal.config("device_id").is_ok_and(|current| current == device_id)
        {
            match wake.wait(wait).await {
                WaitResult::Shutdown => break,
                WaitResult::Woken => configuration_dirty |= wake.take_configuration_changed(),
                WaitResult::TimedOut => {}
            }
            continue;
        }
        if let Ok(current_device_id) = journal.config("device_id")
            && device_id != current_device_id {
                scheduler.set_device_id(current_device_id.as_deref());
                device_id = current_device_id;
                last_claim = None;
                health = HealthReporter::default();
                restored_grants_reconciled.clear();
                configuration_dirty = true;
            }
        let looks = if outbound_only {
            Looks::OnlyOutbound
        } else if claims_are_due(&signal, last_claim, startup_claim_check, std::time::Instant::now()) {
            Looks::Everything
        } else {
            Looks::WithoutClaims
        };
        let result = if let Some(lease) = active_mount_syncs.pairing.lease() {
            lease
                .run(run_sync_iteration(
                    &grants,
                    &journal,
                    &state,
                    &active_mount_syncs,
                    &mut restored_grants_reconciled,
                    &mut last_compaction,
                    &mut deployment,
                    &mut configuration_dirty,
                    &mut health,
                    &wake,
                    looks,
                ))
                .await
                .unwrap_or(PollResult::Disconnected)
        } else {
            PollResult::Disconnected
        };
        if result == PollResult::Disconnected || result == PollResult::Unauthenticated {
            restored_grants_reconciled.clear();
        }
        if looks == Looks::Everything && matches!(result, PollResult::SuccessfulIdle | PollResult::WorkCompleted) {
            last_claim = Some(std::time::Instant::now());
        }
        scheduler.record(result);
        outbound_only = false;
        let mut delay = if signal.live.load(std::sync::atomic::Ordering::Relaxed) {
            scheduler.next_delay_signalled(signal.busy.load(std::sync::atomic::Ordering::Relaxed))
        } else {
            scheduler.next_delay()
        };
        if before_startup_claim_check {
            delay = delay.min(startup_claim_check.saturating_duration_since(std::time::Instant::now()));
        }
        if result == PollResult::SuccessfulIdle && !sync_paused(&journal) {
            let now = current_time_ms();
            // A file due another try is tried when it is due, not on the next
            // hourly look: that is what kept files waiting for hours.
            let retry_at = signal.retry_at.load(std::sync::atomic::Ordering::Relaxed);
            if signal.live.load(std::sync::atomic::Ordering::Relaxed) && retry_at > 0 {
                let wait = std::time::Duration::from_millis(retry_at.saturating_sub(now));
                delay = delay.min(wait.max(CLAIM_RETRY_FLOOR));
            }
            if let Some(due) = next_outbound_at(&journal, &paused_mounts(&grants, &journal)) {
                let wait = std::time::Duration::from_millis(due.saturating_sub(now)).max(OUTBOUND_RETRY_FLOOR);
                if wait < delay {
                    delay = wait;
                    outbound_only = true;
                }
            }
        }
        match wake.wait(delay).await {
            WaitResult::Shutdown => break,
            WaitResult::Woken => {
                outbound_only = false;
                // A wake may represent pairing, a credential/config change,
                // or local journal work. Only the first two require re-reading
                // deployment config; repeated signals are coalesced by PollWake.
                if wake.take_configuration_changed() {
                    configuration_dirty = true;
                    SIGNAL_NOW.notify_one();
                }
            }
            WaitResult::TimedOut => {}
        }
    }
}

/// Whether Spectra is asked for work in this pass. While the signal stands and
/// says there is none, only once an hour, and once after a start.
fn claims_are_due(
    signal: &WorkSignal,
    last_claim: Option<std::time::Instant>,
    startup_claim_check: std::time::Instant,
    now: std::time::Instant,
) -> bool {
    use std::sync::atomic::Ordering;
    let said_nothing_waits = signal.live.load(Ordering::Relaxed)
        && !signal.busy.load(Ordering::Relaxed)
        && !signal.claims.load(Ordering::Relaxed);
    !said_nothing_waits
        || last_claim.is_none_or(|at| {
            now.saturating_duration_since(at) >= polling::SIGNALLED_IDLE_DELAY.mul_f64(0.9) || (at < startup_claim_check && now >= startup_claim_check)
        })
}

/// A person started Spectra (not the login task, not an updater restart into the tray).
fn launched_by_person() -> bool {
    !std::env::args().any(|argument| argument == "--autostart")
}

/// The app as tauri.conf.json describes it; the development app under its own name.
fn app_context() -> tauri::Context {
    let mut context = tauri::generate_context!();
    if edition::DEVELOPMENT {
        context.config_mut().identifier = edition::IDENTIFIER.into();
        context.config_mut().product_name = Some(edition::NAME.into());
        context.package_info_mut().name = edition::NAME.into();
        if let Some(icon) = context.default_window_icon() {
            let icon = tauri::image::Image::new_owned(development_colours(icon.rgba()), icon.width(), icon.height());
            context.set_default_window_icon(Some(icon));
        }
    }
    context
}

fn main() {
    configure_embedded_release_environment();
    // Started again after a crash: the old app lets go of its single-instance lock first.
    if std::env::args().any(|argument| argument == "--after-crash") {
        std::thread::sleep(std::time::Duration::from_secs(3));
    }
    restart_after_crash();
    record_process_start();
    let sync_wake = PollWake::new();
    let shutdown_wake = sync_wake.clone();
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            // Starting Spectra again while it runs brings its window to the
            // front. A login start stays quiet.
            if !args.iter().any(|argument| argument == "--autostart") {
                open_spectra(app, None);
            }
        }))
        .invoke_handler(tauri::generate_handler![
            page_bridge::bridge_request,
            page_bridge::bridge_socket_open,
            page_bridge::bridge_socket_send,
            page_bridge::bridge_socket_close,
            overlay::overlay_open,
            overlay::overlay_hide,
            overlay::overlay_shortcut,
            overlay::overlay_set_shortcut
        ])
        .plugin(overlay::plugin())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .arg("--autostart")
                .build(),
        )
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(move |app| {
            start_update_checks(app.handle().clone());
            let sync_wake = sync_wake.clone();
            // One journal per app: the installed Spectra's, or the development
            // app's own (edition.rs). Another place is only ever chosen by
            // SPECTRA_BRIDGE_DATA_DIR; deriving one silently would create
            // duplicate devices and leave queued writes with an offline Bridge.
            let isolated_runtime = std::env::var_os("SPECTRA_BRIDGE_DATA_DIR");
            // A build run from where it was compiled never starts itself: the
            // login entry belongs to the installed Spectra.
            if isolated_runtime.is_none() && !spectra_bridge_core::development_build() {
                // Starting at login must never stop Spectra starting now. Where
                // there is no logon task (or none can be made), it is the plain
                // login entry.
                let task = desktop::start_at_logon();
                if let Err(error) = &task {
                    eprintln!("[autostart] logon task could not be made: {error:#}");
                }
                if !matches!(task, Ok(true))
                    && let Err(error) = app.autolaunch().enable()
                {
                    eprintln!("[autostart] login entry could not be set: {error}");
                }
            }
            let data_dir = resolve_bridge_data_dir(isolated_runtime, app.path().app_data_dir()?)?;
            std::fs::create_dir_all(&data_dir)?;
            let journal = Arc::new(Journal::open(&data_dir.join("bridge.sqlite"))?);
            drop_finished_update_note(&journal);
            onenote_sync::initialize_ink_cache(&data_dir.join("onenote-ink-cache.sqlite"), &journal);
            let active_mount_syncs: ActiveMountSyncs = Arc::new(MountSyncs::default());
            let state = Arc::new(ServerState::unpaired());
            state.set_disconnected_here(journal.config(DISCONNECTED_HERE_KEY)?.is_some());
            let credential_ready = if let Some(device_id) = journal.config("device_id")? {
                match HostPlatform.read_credential(&device_id) {
                    Ok(Some(_)) => true,
                    Ok(None) => {
                        // A deleted OS key cannot authorize remembered folders.
                        // Leave files intact and let Devices make a fresh pairing.
                        unpair_this_computer(&GrantRegistry::default(), &journal, &active_mount_syncs.pairing)?;
                        false
                    }
                    // An unavailable keyring may recover; preserve its settings.
                    Err(_) => false,
                }
            } else {
                false
            };
            if credential_ready {
                if let (Some(origin), Some(token)) = (
                    journal.config("browser_origin")?,
                    journal.config("browser_session_token")?,
                ) {
                    let _ = state.restore_pairing(origin, &token);
                }
                if let Some(sessions) = journal.config("browser_sessions")? {
                    state.restore_sessions(&sessions);
                }
            }
            if credential_ready
                && let Some(device_id) = journal.config("device_id")? {
                    state.set_device_id(device_id);
                }
            page_bridge::allow(app.handle(), &state.origins());
            overlay::allow(app.handle(), &state.origins());
            app.manage(state.clone());
            let grants = Arc::new(GrantRegistry::default());
            let mut persisted_mounts = journal.config_prefix("mount:")?;
            persisted_mounts.extend(journal.config_prefix("file-mount:")?);
            for (key, value) in persisted_mounts {
                if let Ok(mut config) = serde_json::from_str::<serde_json::Value>(&value) {
                    bind_legacy_folder_grant(&journal, &key, &mut config)?;
                }
            }
            if credential_ready { restore_current_grants(&grants, &journal)?; }
            let restored_grants = grants.device_grants();
            for grant in &restored_grants {
                if !grant.is_available() {
                    let _ = set_mount_status(
                        &journal,
                        &grant.id,
                        "unavailable",
                        "Folder is unavailable on this device; reconnect the drive to resume.",
                        0,
                        0,
                    );
                }
            }
            app.manage(BridgeRuntime {
                grants: grants.clone(),
                journal: journal.clone(),
                active_mount_syncs: active_mount_syncs.clone(),
            });
            let active_mount_syncs = app.state::<BridgeRuntime>().active_mount_syncs.clone();
            // Ctrl+Space, once the journal that keeps its setting is there.
            overlay::start(app.handle());
            at_work::start(app.handle());
            let local_control = Arc::new(SpectraLocalControl {
                app: app.handle().clone(),
                state: state.clone(),
                grants: grants.clone(),
                journal: journal.clone(),
                wake: sync_wake.clone(),
                active_mount_syncs: active_mount_syncs.clone(),
                selection_gate: Arc::new(tokio::sync::Mutex::new(())),
                office_handles: Arc::new(Mutex::new(HashMap::new())),
                found: Arc::new(Mutex::new(HashMap::new())),
            });
            state.install_local_control(local_control.clone());
            for grant in restored_grants {
                spawn_grant_watcher(
                    grant,
                    grants.clone(),
                    journal.clone(),
                    sync_wake.clone(),
                    active_mount_syncs.clone(),
                );
            }
            let sync_journal = app.state::<BridgeRuntime>().journal.clone();
            let sync_grants = app.state::<BridgeRuntime>().grants.clone();
            let sync_state = state.clone();
            let hub_journal = sync_journal.clone();
            let hub_state = state.clone();
            tauri::async_runtime::spawn(spectra_bridge_core::agent_relay::run_hub(state.clone(), move || {
                let journal = hub_journal.clone();
                let state = hub_state.clone();
                async move { agent_hub_ticket_for(&journal, &state).await }
            }));
            // Their own Codex and Claude Code stay current, so new models show up.
            tauri::async_runtime::spawn(spectra_bridge_core::agent_relay::run_cli_updates());
            let work_signal = Arc::new(WorkSignal::default());
            {
                let journal = sync_journal.clone();
                let wake = sync_wake.clone();
                let signal = work_signal.clone();
                tauri::async_runtime::spawn(async move {
                    onenote_sync::run_worker(
                        journal,
                        move || wake.is_shutdown(),
                        move || signal.live.load(std::sync::atomic::Ordering::Relaxed),
                    )
                    .await;
                });
            }
            let (works_signal, works_asked) = tokio::sync::watch::channel(Default::default());
            tauri::async_runtime::spawn(resume_when_cloud_is_back(journal.clone(), sync_wake.clone()));
            tauri::async_runtime::spawn(run_work_signal(
                sync_journal.clone(),
                sync_state.clone(),
                sync_wake.clone(),
                work_signal.clone(),
                works_signal,
            ));
            let (paused_journal, told_journal, keeper_wake) = (sync_journal.clone(), sync_journal.clone(), sync_wake.clone());
            tauri::async_runtime::spawn(spectra_bridge_core::work_keeper::run(
                sync_state.clone(),
                works_asked,
                move || sync_paused(&paused_journal),
                move || keeper_wake.is_shutdown(),
                move |event| log_works(&told_journal, event),
            ));
            tauri::async_runtime::spawn(run_sync_worker(
                sync_grants,
                sync_journal,
                sync_state,
                sync_wake.clone(),
                active_mount_syncs,
                work_signal,
            ));
            let server_journal = journal.clone();
            let work_journal = journal.clone();
            let work_state = state.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(error) = serve(state).await {
                    record_runtime_error(&server_journal, "Bridge server stopped", &error);
                }
            });
            tauri::async_runtime::spawn(async move {
                // Never inspect/copy the legacy store while another Bridge
                // owns the fixed listener and may still be writing it.
                for _ in 0..50 {
                    if work_state.is_listening() { break; }
                    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                }
                if !work_state.is_listening() { return; }
                let restored = async {
                    let Some(value) = work_journal.config("work_account")? else { return Ok::<_, anyhow::Error>(()); };
                    let binding: WorkAccountBinding = serde_json::from_str(&value)?;
                    let Some(identity) = work_state.pairing_identity().filter(|identity| identity.device_id == binding.device_id) else { return Ok(()); };
                    let Some(credential) = HostPlatform.read_credential(&identity.device_id)? else { return Ok(()); };
                    anyhow::ensure!(format!("{:x}", sha2::Sha256::digest(credential.as_bytes())) == binding.credential_hash, "Saved work account does not match the device key");
                    prepare_work_account(&work_state, &work_journal, &identity, &binding.deployment, &credential, &binding.account_id).await
                }.await;
                if let Err(error) = restored { let _ = work_journal.set_config("work_store_error", &error.to_string()); }
            });
            // Connection recovery must remain available without access to the
            // previously paired account's Devices page.
            let open = MenuItem::with_id(app, "open", format!("Open {}", edition::NAME), true, None::<&str>)?;
            let account = MenuItem::with_id(app, "account", "Not connected to Spectra", false, None::<&str>)?;
            let pause = MenuItem::with_id(app, "pause", "Pause syncing", true, None::<&str>)?;
            let log = MenuItem::with_id(app, "log", "Show sync log", true, None::<&str>)?;
            let reload = MenuItem::with_id(app, "reload", "Reload Spectra", true, None::<&str>)?;
            let check = MenuItem::with_id(
                app,
                "update",
                if spectra_bridge_core::development_build() {
                    "Development build".to_owned()
                } else {
                    format!("Check for updates (version {})", spectra_bridge_core::app_version())
                },
                !spectra_bridge_core::development_build(),
                None::<&str>,
            )?;
            let disconnect = MenuItem::with_id(app, "disconnect", "Disconnect this computer", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", format!("Quit {}", edition::NAME), true, None::<&str>)?;
            let separator = tauri::menu::PredefinedMenuItem::separator(app)?;
            let separator_end = tauri::menu::PredefinedMenuItem::separator(app)?;
            let menu = Menu::with_items(
                app,
                &[&account, &separator, &open, &reload, &pause, &log, &check, &separator_end, &disconnect, &quit],
            )?;
            let tray_journal = journal.clone();
            let tray_wake = sync_wake.clone();
            TrayIconBuilder::with_id(TRAY_ID)
                .menu(&menu)
                .tooltip(edition::NAME)
                // A click opens Spectra; the menu is on the other button.
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    if let tauri::tray::TrayIconEvent::Click {
                        button: tauri::tray::MouseButton::Left,
                        button_state: tauri::tray::MouseButtonState::Up,
                        ..
                    } = event
                    {
                        open_spectra(tray.app_handle(), None);
                    }
                })
                .icon(tray_image(taskbar_is_light(), TrayDot::Grey, 32)?)
                .on_menu_event(move |app, event| match event.id().as_ref() {
                    "open" => open_spectra(app, None),
                    "reload" => {
                        open_spectra(app, None);
                        desktop::reload_windows(app);
                    }
                    "log" => {
                        if let Err(error) = open_sync_log(app) {
                            app.dialog().message(error).title("Could not show the sync log").show(|_| {});
                        }
                    }
                    "update" => {
                        let app = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let message = request_bridge_update(&app)
                                .await
                                .unwrap_or_else(|error| error);
                            app.dialog().message(message).title("Spectra updates").show(|_| {});
                        });
                    }
                    "pause" => {
                        let paused = !sync_paused(&tray_journal);
                        if let Err(error) = set_sync_paused(&tray_journal, paused) {
                            record_runtime_error(&tray_journal, "Could not change syncing", &error);
                        }
                        if paused {
                            tray_wake.wake();
                        } else {
                            person_asked(&tray_journal, &tray_wake);
                        }
                        refresh_tray(app);
                    }
                    "disconnect" => {
                        let control = local_control.clone();
                        app.dialog()
                            .message("Spectra will forget this computer's connection and its selected files and folders. Your files stay on this computer. Choose them again after reconnecting.")
                            .title("Disconnect this computer?")
                            .buttons(MessageDialogButtons::OkCancelCustom("Disconnect".into(), "Keep connected".into()))
                            .show(move |confirmed| {
                                if confirmed {
                                    tauri::async_runtime::spawn(async move {
                                        if let Err(error) = control.unpair().await {
                                            control.app.dialog().message(error).title("Could not disconnect").show(|_| {});
                                        }
                                    });
                                }
                            });
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            app.manage(TrayHandles {
                account,
                pause,
                shown: Mutex::new(None),
            });
            let tray_app = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    refresh_tray(&tray_app);
                    tokio::time::sleep(TRAY_REFRESH).await;
                }
            });
            desktop::retire_bridge_install(&journal);
            desktop::ensure_start_menu_entry(&journal);
            // A person opening Spectra gets its window; a login start lives in the tray.
            if launched_by_person() {
                open_spectra(app.handle(), None);
            } else {
                desktop::set_dock_presence(app.handle());
            }
            #[cfg(target_os = "macos")]
            mac::offer_applications(app.handle(), &journal);
            Ok(())
        })
        .build(app_context())
        .expect("Spectra failed to start")
        .run(move |_app, event| match event {
            // `code: None` means the last window closed. Spectra lives on in the tray with
            // the Bridge, so closing its window (or a picker's one-pixel owner) must not
            // end the app. Quit (`app.exit(0)`) and the update restart carry a code.
            tauri::RunEvent::ExitRequested {
                code: None, api, ..
            } => api.prevent_exit(),
            // The Dock icon on macOS.
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => open_spectra(_app, None),
            tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. } => {
                shutdown_wake.shutdown();
            }
            _ => {}
        });
}

#[cfg(test)]
mod missing_folder_tests {
    use super::{ScanSight, missing_after_scan};
    use spectra_bridge_core::journal::ResourceRecord;

    fn record(id: &str, path: &str) -> ResourceRecord {
        ResourceRecord {
            local_resource_id: id.into(),
            grant_id: "g".into(),
            path_key: path.into(),
            volume: None,
            file_index: None,
            content_hash: None,
            revision: None,
            available: true,
            unavailable_reason: None,
            last_seen_generation: 1,
        }
    }

    #[test]
    fn a_folder_that_is_not_there_marks_nothing_missing() {
        let records = [record("a", "essay.docx"), record("b", "notes.docx")];
        let sight = |complete, saw_entries, selection| ScanSight {
            complete,
            online_only: 0,
            saw_entries,
            selection,
        };
        // An unreadable root is an incomplete scan.
        assert!(missing_after_scan(sight(false, false, false), &records, 2).is_empty());
        // A folder that came back empty (an unmounted share) is not everything deleted.
        assert!(missing_after_scan(sight(true, false, false), &records, 2).is_empty());
        // Online-only files would look deleted.
        assert!(
            missing_after_scan(
                ScanSight {
                    online_only: 1,
                    ..sight(true, true, false)
                },
                &records,
                2
            )
            .is_empty()
        );
        // A folder still holding other things says these two are gone.
        assert_eq!(
            missing_after_scan(sight(true, true, false), &records, 2),
            vec!["a", "b"]
        );
        // One chosen file that was deleted is reported, as before.
        assert_eq!(
            missing_after_scan(sight(true, false, true), &records[..1], 2),
            vec!["a"]
        );
    }

    #[test]
    fn a_crash_starts_the_app_again_but_a_run_of_them_does_not() {
        let now = 100_000;
        assert!(super::crash_restart_allowed("", now).1);
        let (recent, allowed) = super::crash_restart_allowed("99500 boom
1000 old
", now);
        assert_eq!(recent, vec![99500]);
        assert!(allowed);
        assert!(!super::crash_restart_allowed("99500 a
99800 b
", now).1);
    }

    #[test]
    fn only_the_new_spelling_of_a_case_rename_is_followed() {
        let folder = std::env::temp_dir().join(format!("spectra-case-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("essay.docx"), b"x").unwrap();
        std::fs::rename(folder.join("essay.docx"), folder.join("Essay.docx")).unwrap();
        assert!(super::listed_with_this_case(&folder.join("Essay.docx")));
        assert!(!super::listed_with_this_case(&folder.join("essay.docx")));
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn files_that_vanish_with_their_folder_wait_for_it() {
        let place =
            std::env::temp_dir().join(format!("spectra-folder-gone-{}", std::process::id()));
        let folder = place.join("School");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("essay.docx"), b"x").unwrap();
        let grants = spectra_bridge_core::fs::GrantRegistry::default();
        let grant = grants
            .add_native_selection("School".into(), &folder)
            .unwrap();
        assert!(super::folder_can_say_gone(&grant));
        std::fs::remove_file(folder.join("essay.docx")).unwrap();
        // An emptied folder looks like an unmounted one.
        assert!(!super::folder_can_say_gone(&grant));
        std::fs::remove_dir(&folder).unwrap();
        assert!(!super::folder_can_say_gone(&grant));
        let _ = std::fs::remove_dir_all(&place);
    }
}

#[cfg(test)]
mod release_environment_tests {
    use super::embedded_setting;

    #[test]
    fn a_release_build_ignores_origins_from_the_environment() {
        let baked = Some("https://spectra.ink");
        assert_eq!(
            embedded_setting(Some("http://evil.test".into()), baked, false).as_deref(),
            baked
        );
        assert_eq!(
            embedded_setting(Some("http://evil.test".into()), None, false),
            None
        );
        assert_eq!(
            embedded_setting(Some("http://localhost:3001".into()), baked, true).as_deref(),
            Some("http://localhost:3001")
        );
        assert_eq!(embedded_setting(None, baked, true).as_deref(), baked);
    }
}

#[cfg(test)]
mod devices_tests {
    use super::*;

    #[test]
    fn the_tray_names_the_connected_account() {
        assert_eq!(
            tray_account_line(true, Some("Andrew Freeman")),
            "Connected as Andrew Freeman"
        );
        assert_eq!(tray_account_line(true, Some("  ")), "Connected to Spectra");
        assert_eq!(tray_account_line(true, None), "Connected to Spectra");
        assert_eq!(
            tray_account_line(false, Some("Andrew Freeman")),
            "Not connected to Spectra"
        );
    }

    fn mount(label: &str, state: &str, paused: bool) -> LocalMountStatus {
        LocalMountStatus {
            id: format!("grant_{label}"),
            label: label.into(),
            selection_kind: None,
            friendly_path: format!("Documents \u{203a} {label}"),
            state: state.into(),
            detail: String::new(),
            synced: 0,
            total: 0,
            double_sync_risk: false,
            not_included: Vec::new(),
            paused,
            last_sync_at: None,
        }
    }

    fn temp_folder(name: &str) -> std::path::PathBuf {
        let path = std::env::temp_dir()
            .join(format!("spectra-bridge-{}", uuid::Uuid::new_v4()))
            .join(name);
        std::fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn the_tray_says_its_state_in_plain_words() {
        let three = [
            mount("Biology", "active", false),
            mount("History", "active", false),
            mount("Maths", "syncing", false),
        ];
        assert_eq!(
            tray_view(true, true, false, &three),
            TrayView {
                dot: TrayDot::None,
                tooltip: "Spectra \u{b7} Connected \u{b7} 3 folders".into()
            }
        );
        assert_eq!(
            tray_view(true, true, false, &three[..1]).tooltip,
            "Spectra \u{b7} Connected \u{b7} 1 folder"
        );
        assert_eq!(
            tray_view(true, false, false, &three),
            TrayView {
                dot: TrayDot::Grey,
                tooltip: "Spectra \u{b7} Disconnected".into()
            }
        );
        assert_eq!(tray_view(false, false, false, &[]).dot, TrayDot::Orange);
        let paused = tray_view(true, true, true, &three);
        assert_eq!(paused.dot, TrayDot::Grey);
        assert_eq!(
            paused.tooltip,
            "Spectra \u{b7} Paused \u{b7} 3 folders"
        );
    }

    #[test]
    fn a_folder_problem_turns_the_dot_red_unless_that_folder_is_paused() {
        let unreachable = [
            mount("Biology", "unavailable", false),
            mount("Maths", "active", false),
        ];
        let view = tray_view(true, true, false, &unreachable);
        assert_eq!(view.dot, TrayDot::Red);
        assert_eq!(view.tooltip, "Spectra \u{b7} Problem with Biology");
        let two = [
            mount("Biology", "error", false),
            mount("Maths", "unavailable", false),
        ];
        assert_eq!(
            tray_view(true, true, false, &two).tooltip,
            "Spectra \u{b7} Problem with 2 folders"
        );
        let paused_problem = [mount("Biology", "unavailable", true)];
        assert_eq!(
            tray_view(true, true, false, &paused_problem).dot,
            TrayDot::None
        );
    }

    #[test]
    fn every_tray_icon_is_embedded_at_its_size() {
        for light in [true, false] {
            for dot in [TrayDot::None, TrayDot::Grey, TrayDot::Orange, TrayDot::Red] {
                for (scale, size) in [(1.0, 16), (1.25, 20), (1.5, 24), (2.0, 32), (3.0, 32)] {
                    let png = tray_icon_png(light, dot, tray_icon_size(scale));
                    assert_eq!(&png[1..4], b"PNG");
                    let width = u32::from_be_bytes(png[16..20].try_into().unwrap());
                    let height = u32::from_be_bytes(png[20..24].try_into().unwrap());
                    assert_eq!((width, height), (size, size), "{light} {dot:?} {scale}");
                }
            }
        }
    }

    #[test]
    fn folders_show_with_their_parent() {
        let path = std::path::Path::new("/Users/sam/Documents/Biology");
        assert_eq!(friendly_path(path), "Documents \u{203a} Biology");
        assert_eq!(friendly_path(std::path::Path::new("Biology")), "Biology");
    }

    #[test]
    fn pausing_is_remembered_per_computer_and_per_folder() {
        let journal = Journal::in_memory().unwrap();
        let grants = GrantRegistry::default();
        let grant = grants
            .add_native_selection("Biology".into(), &temp_folder("Biology"))
            .unwrap();
        assert!(!sync_paused(&journal));
        set_sync_paused(&journal, true).unwrap();
        assert!(sync_paused(&journal));
        assert!(control_snapshot(&grants, &journal).paused);
        set_sync_paused(&journal, false).unwrap();
        assert!(!sync_paused(&journal));

        set_mount_paused(&grants, &journal, &grant.id, true).unwrap();
        assert_eq!(
            paused_mounts(&grants, &journal),
            HashSet::from([grant.id.clone()])
        );
        let snapshot = control_snapshot(&grants, &journal);
        assert!(snapshot.mounts[0].paused);
        assert_eq!(
            snapshot.mounts[0].friendly_path.split(" \u{203a} ").last(),
            Some("Biology")
        );
        assert!(set_mount_paused(&grants, &journal, "grant_gone", true).is_err());
    }

    #[test]
    fn a_work_page_reaches_only_documents_inside_a_selected_folder() {
        let grants = GrantRegistry::default();
        let root = temp_folder("Biology");
        let grant = grants
            .add_native_selection("Biology".into(), &root)
            .unwrap();
        std::fs::create_dir_all(root.join("Essays")).unwrap();
        std::fs::write(root.join("Essays").join("Cells.docx"), b"doc").unwrap();
        std::fs::write(root.join("setup.exe"), b"exe").unwrap();
        std::fs::write(root.parent().unwrap().join("outside.docx"), b"doc").unwrap();

        let essay = local_document(&grants, &grant.id, "Essays/Cells.docx").unwrap();
        assert!(essay.ends_with(std::path::Path::new("Essays").join("Cells.docx")));
        assert!(opens_in_desktop_app(&essay));
        // A program in the folder can be shown, never launched.
        let program = local_document(&grants, &grant.id, "setup.exe").unwrap();
        assert!(!opens_in_desktop_app(&program));
        for refused in [
            "../outside.docx",
            "Essays/Missing.docx",
            "Essays",
            "C:/Windows/notepad.exe",
        ] {
            assert!(
                local_document(&grants, &grant.id, refused).is_err(),
                "{refused}"
            );
        }
        assert!(local_document(&grants, "grant_gone", "Essays/Cells.docx").is_err());
    }

    #[test]
    fn explorer_gets_a_plain_windows_path() {
        assert_eq!(
            shell_path(std::path::Path::new(r"\\?\C:\Users\Ana\Biology\Cells.docx")),
            std::path::PathBuf::from(r"C:\Users\Ana\Biology\Cells.docx")
        );
        assert_eq!(
            shell_path(std::path::Path::new(r"\\?\UNC\server\share\Cells.docx")),
            std::path::PathBuf::from(r"\\server\share\Cells.docx")
        );
        assert_eq!(
            shell_path(std::path::Path::new("/home/ana/Cells.docx")),
            std::path::PathBuf::from("/home/ana/Cells.docx")
        );
    }

    #[tokio::test]
    async fn a_paused_folder_is_never_scanned_to_spectra() {
        let journal = Arc::new(Journal::in_memory().unwrap());
        let grants = GrantRegistry::default();
        let biology = grants
            .add_native_selection("Biology".into(), &temp_folder("Biology"))
            .unwrap();
        let maths = grants
            .add_native_selection("Maths".into(), &temp_folder("Maths"))
            .unwrap();
        let active: ActiveMountSyncs = Arc::new(MountSyncs::default());

        set_mount_paused(&grants, &journal, &biology.id, true).unwrap();
        assert!(folder_paused(&journal, &biology.id));
        assert!(!folder_paused(&journal, &maths.id));
        // The scan returns before it reads the folder or calls Spectra, and
        // leaves the folder's status as it was.
        assert!(matches!(
            sync_grant(&biology, &journal, &active).await,
            Ok(MountSyncOutcome::Paused)
        ));
        assert!(active.mounts.lock().unwrap().is_empty());

        // Pausing every folder holds the other one too.
        set_sync_paused(&journal, true).unwrap();
        assert!(folder_paused(&journal, &maths.id));
        assert!(matches!(
            sync_grant(&maths, &journal, &active).await,
            Ok(MountSyncOutcome::Paused)
        ));
    }

    #[test]
    fn a_clean_pass_dates_active_folders_but_not_paused_ones() {
        let journal = Journal::in_memory().unwrap();
        let grants = GrantRegistry::default();
        let active = grants
            .add_native_selection("Biology".into(), &temp_folder("Biology"))
            .unwrap();
        let paused = grants
            .add_native_selection("Maths".into(), &temp_folder("Maths"))
            .unwrap();
        set_mount_status(&journal, &active.id, "active", "Up to date", 2, 2).unwrap();
        set_mount_status(&journal, &paused.id, "active", "Up to date", 1, 1).unwrap();
        record_clean_pass(
            &grants,
            &journal,
            &HashSet::from([paused.id.clone()]),
            1_000,
        );
        let snapshot = control_snapshot(&grants, &journal);
        assert_eq!(snapshot.last_sync_at, Some(1_000));
        let synced_at = |id: &str| {
            snapshot
                .mounts
                .iter()
                .find(|mount| mount.id == id)
                .unwrap()
                .last_sync_at
        };
        assert_eq!(synced_at(&active.id), Some(1_000));
        assert_eq!(synced_at(&paused.id), None);
    }

    #[test]
    fn office_files_name_the_file_and_its_folder() {
        let journal = Journal::in_memory().unwrap();
        let grants = GrantRegistry::default();
        let grant = grants
            .add_native_selection("Biology".into(), &temp_folder("Biology"))
            .unwrap();
        journal
            .upsert_resource(&ResourceRecord {
                local_resource_id: "lr_essay".into(),
                grant_id: grant.id.clone(),
                path_key: "Term 1/Essay.docx".into(),
                volume: None,
                file_index: None,
                content_hash: None,
                revision: None,
                available: true,
                unavailable_reason: None,
                last_seen_generation: 0,
            })
            .unwrap();
        journal
            .set_config(&lock_hold_key(&grant.id, "lr_essay"), "1")
            .unwrap();
        journal
            .set_config(&lock_hold_key("grant_other", "lr_essay"), "1")
            .unwrap();
        assert_eq!(
            office_files(&grants, &journal),
            vec![LocalOfficeFile {
                folder: "Biology".into(),
                name: "Essay.docx".into()
            }]
        );
    }

    #[test]
    fn switching_back_restores_only_the_accounts_saved_files_and_folders() {
        let journal = Journal::in_memory().unwrap();
        let grants = GrantRegistry::default();
        let dir = temp_folder("account-grants");
        std::fs::write(dir.join("Chosen.docx"), b"chosen").unwrap();
        journal.set_config("device_id", "a").unwrap();
        let folder = grants
            .add_native_selection("A folder".into(), &dir)
            .unwrap();
        persist_folder_grant(&journal, &folder).unwrap();
        grants.remove(&folder.id);
        journal.set_config("device_id", "b").unwrap();
        let file = grants
            .add_native_file_selection(&dir.join("Chosen.docx"))
            .unwrap();
        persist_file_grant(&journal, &file).unwrap();
        grants.remove(&file.id);
        restore_current_grants(&grants, &journal).unwrap();
        assert_eq!(grants.device_grants().len(), 1);
        assert_eq!(grants.device_grants()[0].id, file.id);
        grants.remove(&file.id);
        journal.set_config("device_id", "a").unwrap();
        restore_current_grants(&grants, &journal).unwrap();
        assert_eq!(grants.device_grants().len(), 1);
        assert_eq!(grants.device_grants()[0].id, folder.id);
        assert_eq!(std::fs::read(dir.join("Chosen.docx")).unwrap(), b"chosen");
        assert_eq!(journal.config_prefix("mount:").unwrap().len(), 1);
        assert_eq!(journal.config_prefix("file-mount:").unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn file_grants_are_invisible_to_older_folder_restore_and_forgotten_on_removal() {
        let journal = Journal::in_memory().unwrap();
        let grants = GrantRegistry::default();
        let dir = temp_folder("file-scope");
        let file = dir.join("Chosen.docx");
        std::fs::write(&file, b"chosen").unwrap();
        let grant = grants.add_native_file_selection(&file).unwrap();
        assert!(persist_file_grant(&journal, &grant).is_err());
        journal.set_config("device_id", "device-original").unwrap();
        persist_file_grant(&journal, &grant).unwrap();
        assert!(journal.config_prefix("mount:").unwrap().is_empty());
        let saved = journal.config_prefix("file-mount:").unwrap();
        assert_eq!(saved.len(), 1);
        let config: serde_json::Value = serde_json::from_str(&saved[0].1).unwrap();
        assert_eq!(config["selectedFile"], "Chosen.docx");
        assert!(grant_config_matches_pairing(&journal, &config));
        assert_eq!(
            grant_device_id(&journal, &grant).unwrap(),
            "device-original"
        );
        journal
            .set_config("device_id", "device-another-account")
            .unwrap();
        assert!(!grant_config_matches_pairing(&journal, &config));
        assert!(grant_device_id(&journal, &grant).is_err());
        forget_mount_config(&journal, &grant.id).unwrap();
        assert!(grant_device_id(&journal, &grant).is_err());
        assert!(journal.config_prefix("file-mount:").unwrap().is_empty());
        assert_eq!(std::fs::read(file).unwrap(), b"chosen");
    }

    #[test]
    fn folder_permissions_stay_bound_to_the_pairing_including_after_upgrade() {
        let journal = Journal::in_memory().unwrap();
        let grants = GrantRegistry::default();
        let grant = grants
            .add_native_selection("Biology".into(), &temp_folder("bound-folder"))
            .unwrap();
        assert!(persist_folder_grant(&journal, &grant).is_err());
        journal.set_config("device_id", "original").unwrap();
        persist_folder_grant(&journal, &grant).unwrap();
        assert_eq!(grant_device_id(&journal, &grant).unwrap(), "original");
        let key = format!("mount:{}", grant.id);
        let mut legacy = serde_json::json!({ "label": "Biology", "path": grant.device_root() });
        bind_legacy_folder_grant(&journal, &key, &mut legacy).unwrap();
        assert!(grant_config_matches_pairing(&journal, &legacy));
        journal.set_config("device_id", "different").unwrap();
        assert!(grant_device_id(&journal, &grant).is_err());
        bind_legacy_folder_grant(&journal, &key, &mut legacy).unwrap();
        assert!(
            !grant_config_matches_pairing(&journal, &legacy),
            "upgrade binding cannot move to a later account"
        );
        let mut unowned = serde_json::json!({ "label": "Unknown" });
        journal.delete_config("device_id").unwrap();
        bind_legacy_folder_grant(&journal, "mount:unknown", &mut unowned).unwrap();
        assert!(!grant_config_matches_pairing(&journal, &unowned));
    }

    #[test]
    fn unpairing_forgets_folders_and_the_browser_session_but_not_the_installation() {
        let journal = Journal::in_memory().unwrap();
        let grants = GrantRegistry::default();
        let folder = temp_folder("Biology");
        std::fs::write(folder.join("Essay.docx"), b"kept").unwrap();
        let grant = grants
            .add_native_selection("Biology".into(), &folder)
            .unwrap();
        journal
            .set_config(&format!("mount:{}", grant.id), "{}")
            .unwrap();
        journal
            .set_config(&mount_paused_key(&grant.id), "true")
            .unwrap();
        journal
            .set_config("browser_origin", "https://spectra.school")
            .unwrap();
        journal
            .set_config("browser_session_token", "token")
            .unwrap();
        journal.set_config("browser_sessions", "{}").unwrap();
        journal.set_config("installation_id", "install-1").unwrap();
        journal.set_config("file-mount:unavailable", "{}").unwrap();
        journal.set_config("mount:unrestored", "{}").unwrap();
        set_sync_paused(&journal, true).unwrap();
        unpair_this_computer(&grants, &journal, &PairingWork::default()).unwrap();
        assert!(grants.device_grants().is_empty());
        assert!(journal.config_prefix("mount:").unwrap().is_empty());
        assert!(journal.config_prefix("file-mount:").unwrap().is_empty());
        assert_eq!(
            journal.config(&format!("mount:{}", grant.id)).unwrap(),
            None
        );
        assert_eq!(journal.config(&mount_paused_key(&grant.id)).unwrap(), None);
        assert_eq!(journal.config("browser_session_token").unwrap(), None);
        assert_eq!(journal.config("browser_sessions").unwrap(), None);
        assert!(!sync_paused(&journal));
        assert_eq!(
            journal.config("installation_id").unwrap().as_deref(),
            Some("install-1")
        );
        // Removing the device stops syncing; the person's files stay.
        assert_eq!(std::fs::read(folder.join("Essay.docx")).unwrap(), b"kept");
    }

    #[test]
    fn health_is_reported_on_change_and_at_the_heartbeat_interval() {
        let mut reporter = HealthReporter::default();
        let report = DeviceHealthReport {
            folders: 2,
            last_sync_at: Some(1),
            ..DeviceHealthReport::default()
        };
        assert!(reporter.due(&report, std::time::Instant::now()));
        reporter.sent(report.clone());
        let sent_at = reporter.last.as_ref().unwrap().1;
        let later = DeviceHealthReport {
            last_sync_at: Some(2),
            ..report.clone()
        };
        assert!(!reporter.due(&later, sent_at), "a newer sync time alone waits");
        let problem = DeviceHealthReport {
            problem: Some("folder-unavailable".into()),
            ..report.clone()
        };
        assert!(reporter.due(&problem, sent_at));
        assert!(reporter.due(&report, sent_at + HEALTH_REPORT_INTERVAL));
        reporter.recheck();
        assert!(reporter.due(&report, sent_at), "a refused key is confirmed on the next pass");
    }

    #[test]
    fn health_names_the_first_unreachable_folder_that_is_not_paused() {
        let journal = Journal::in_memory().unwrap();
        let grants = GrantRegistry::default();
        let paused = grants
            .add_native_selection("Art".into(), &temp_folder("Art"))
            .unwrap();
        let missing = grants
            .add_native_selection("Biology".into(), &temp_folder("Biology"))
            .unwrap();
        set_mount_status(&journal, &paused.id, "unavailable", "", 0, 0).unwrap();
        set_mount_paused(&grants, &journal, &paused.id, true).unwrap();
        set_mount_status(&journal, &missing.id, "unavailable", "", 0, 0).unwrap();
        let report = health_report(&grants, &journal, false);
        assert_eq!(report.folders, 2);
        assert_eq!(report.problem.as_deref(), Some("folder-unavailable"));
        assert_eq!(report.problem_folder.as_deref(), Some("Biology"));
    }

    #[test]
    fn health_says_a_folder_waits_to_retry_but_not_a_closed_onenote() {
        let journal = Journal::in_memory().unwrap();
        let grants = GrantRegistry::default();
        let notebook = grants
            .add_native_selection("Notebook".into(), &temp_folder("Notebook"))
            .unwrap();
        set_mount_status(&journal, &notebook.id, "waiting", "OneNote is closed", 0, 0).unwrap();
        assert_eq!(health_report(&grants, &journal, false).problem, None);
        let retrying = grants
            .add_native_selection("History".into(), &temp_folder("History"))
            .unwrap();
        set_mount_status(&journal, &retrying.id, "waiting", "Couldn't reach Spectra", 0, 0).unwrap();
        let report = health_report(&grants, &journal, false);
        assert_eq!(report.problem.as_deref(), Some("folder-waiting"));
        assert_eq!(report.problem_folder.as_deref(), Some("History"));
        // Something that can't be reached at all is said first.
        set_mount_status(&journal, &notebook.id, "error", "", 0, 0).unwrap();
        assert_eq!(health_report(&grants, &journal, false).problem.as_deref(), Some("folder-error"));
    }
}

#[cfg(test)]
mod tests {
    use super::{
        ActiveMountSyncGuard, MountRepairRetry, MountSyncs, clear_mount_repair_retry,
        configured_deployment_url, current_time_ms, forget_paused_reconciles,
        mount_repair_retry_due, mount_repair_retry_key, resolve_bridge_data_dir,
        resolve_deployment_url, retain_current_mounts, schedule_mount_repair_retry,
    };
    use spectra_bridge_core::journal::Journal;
    use std::collections::HashSet;
    use std::sync::Arc;

    #[test]
    fn without_a_deployment_it_asks_to_connect_again() {
        let error = configured_deployment_url(None).unwrap_err();
        assert!(error.contains("Connect this computer again from Devices"));
        assert!(configured_deployment_url(Some("   ".into())).is_err());
    }

    #[test]
    fn launch_override_wins_over_the_paired_deployment() {
        let stored = Some("https://paired.convex.cloud".to_string());
        assert_eq!(
            resolve_deployment_url(Some("http://127.0.0.1:3002/".into()), stored.clone()).unwrap(),
            "http://127.0.0.1:3002"
        );
        assert_eq!(
            resolve_deployment_url(None, stored.clone()).unwrap(),
            "https://paired.convex.cloud"
        );
        assert_eq!(
            resolve_deployment_url(Some(" ".into()), stored).unwrap(),
            "https://paired.convex.cloud"
        );
        assert!(resolve_deployment_url(None, None).is_err());
    }

    #[test]
    fn bridge_accepts_the_parameterized_local_convex_url() {
        assert_eq!(
            configured_deployment_url(Some(" http://127.0.0.1:3042/ ".into())).unwrap(),
            "http://127.0.0.1:3042"
        );
        assert!(configured_deployment_url(Some("file:///tmp/convex".into())).is_err());
    }

    #[test]
    fn bridge_data_dir_defaults_to_per_user_app_data() {
        let app_data =
            std::path::PathBuf::from(r"C:\Users\test\AppData\Roaming\com.spectra.bridge");
        assert_eq!(
            resolve_bridge_data_dir(None, app_data.clone()).unwrap(),
            app_data
        );
    }

    #[test]
    fn bridge_data_dir_accepts_only_explicit_absolute_isolation() {
        let app_data =
            std::path::PathBuf::from(r"C:\Users\test\AppData\Roaming\com.spectra.bridge");
        let isolated = std::ffi::OsString::from(r"C:\fixtures\spectra-bridge");
        assert_eq!(
            resolve_bridge_data_dir(Some(isolated), app_data).unwrap(),
            std::path::PathBuf::from(r"C:\fixtures\spectra-bridge")
        );
    }

    #[test]
    fn bridge_data_dir_rejects_relative_isolation() {
        let app_data =
            std::path::PathBuf::from(r"C:\Users\test\AppData\Roaming\com.spectra.bridge");
        let error = resolve_bridge_data_dir(Some(".tmp-bridge".into()), app_data).unwrap_err();
        assert!(error.to_string().contains("must be absolute"));
    }

    #[test]
    fn active_mount_sync_gate_releases_when_scan_returns() {
        let active = Arc::new(MountSyncs::default());
        let guard = ActiveMountSyncGuard::acquire(&active, "grant-1");
        assert!(guard.is_some());
        assert!(ActiveMountSyncGuard::acquire(&active, "grant-1").is_none());
        drop(guard);
        assert!(ActiveMountSyncGuard::acquire(&active, "grant-1").is_some());
    }

    #[tokio::test]
    async fn active_mount_sync_gate_releases_when_scan_panics() {
        let active = Arc::new(MountSyncs::default());
        let task_active = active.clone();
        let task = tokio::spawn(async move {
            let _guard = ActiveMountSyncGuard::acquire(&task_active, "grant-1")
                .expect("test scan should acquire the gate");
            panic!("simulated repair scan panic");
        });
        assert!(task.await.is_err());
        assert!(ActiveMountSyncGuard::acquire(&active, "grant-1").is_some());
    }

    #[tokio::test]
    async fn disconnect_cancels_a_pending_scan_and_releases_its_mount_gate() {
        let active = Arc::new(MountSyncs::default());
        let lease = active.pairing.lease().unwrap();
        let task_active = active.clone();
        let (started, ready) = tokio::sync::oneshot::channel();
        let task = tokio::spawn(lease.run(async move {
            let _guard = ActiveMountSyncGuard::acquire(&task_active, "grant-1").unwrap();
            started.send(()).unwrap();
            std::future::pending::<()>().await;
        }));
        ready.await.unwrap();
        active.pairing.retire();
        assert!(task.await.unwrap().is_none());
        assert!(ActiveMountSyncGuard::acquire(&active, "grant-1").is_some());
    }

    #[test]
    fn successful_mounts_are_not_rescanned_when_another_mount_needs_retry() {
        let mut reconciled = HashSet::new();
        reconciled.insert("healthy".to_owned());

        let current_mounts = ["healthy", "offline"];
        retain_current_mounts(
            &mut reconciled,
            current_mounts.into_iter().map(str::to_owned),
        );
        let retry_mounts = current_mounts
            .into_iter()
            .filter(|mount_id| !reconciled.contains(*mount_id))
            .collect::<Vec<_>>();

        assert_eq!(retry_mounts, ["offline"]);
        reconciled.insert("offline".to_owned());
        retain_current_mounts(
            &mut reconciled,
            ["healthy", "offline"].into_iter().map(str::to_owned),
        );
        assert_eq!(reconciled.len(), 2);
    }

    #[test]
    fn resuming_a_folder_scans_it_again_in_full() {
        let mut reconciled = HashSet::from(["paused".to_owned(), "running".to_owned()]);
        let paused = HashSet::from(["paused".to_owned()]);
        forget_paused_reconciles(&mut reconciled, false, &paused);
        assert_eq!(reconciled, HashSet::from(["running".to_owned()]));
        forget_paused_reconciles(&mut reconciled, true, &HashSet::new());
        assert!(reconciled.is_empty());
    }

    #[test]
    fn removed_mounts_are_dropped_from_reconciliation_state() {
        let mut reconciled = HashSet::from(["removed".to_owned(), "current".to_owned()]);
        retain_current_mounts(&mut reconciled, ["current".to_owned()]);
        assert_eq!(reconciled, HashSet::from(["current".to_owned()]));
    }

    #[test]
    fn mount_repair_retry_is_durable_backed_off_and_cleared_on_success() {
        let journal = Journal::in_memory().unwrap();
        let first_delay =
            schedule_mount_repair_retry(&journal, "grant-safe", "Cloud unavailable.", 0, 2)
                .unwrap();
        let retry_key = mount_repair_retry_key("grant-safe");
        let first =
            serde_json::from_str::<MountRepairRetry>(&journal.config(&retry_key).unwrap().unwrap())
                .unwrap();
        assert_eq!(first.attempts, 1);
        assert!(!mount_repair_retry_due(&journal, "grant-safe"));
        let status: serde_json::Value =
            serde_json::from_str(&journal.config("mount_status:grant-safe").unwrap().unwrap())
                .unwrap();
        assert_eq!(status["state"], "waiting");
        assert!(
            status["detail"]
                .as_str()
                .unwrap()
                .contains("Automatic repair")
        );

        let due = MountRepairRetry {
            attempts: first.attempts,
            retry_at_ms: 0,
            scheduled_at_ms: 0,
        };
        journal
            .set_config(&retry_key, &serde_json::to_string(&due).unwrap())
            .unwrap();
        assert!(mount_repair_retry_due(&journal, "grant-safe"));

        let second_delay =
            schedule_mount_repair_retry(&journal, "grant-safe", "Still offline.", 0, 2).unwrap();
        assert!(second_delay > first_delay);
        let second =
            serde_json::from_str::<MountRepairRetry>(&journal.config(&retry_key).unwrap().unwrap())
                .unwrap();
        assert_eq!(second.attempts, 2);
        let skewed = MountRepairRetry {
            attempts: second.attempts,
            retry_at_ms: current_time_ms() + 24 * 60 * 60 * 1_000,
            scheduled_at_ms: 0,
        };
        journal
            .set_config(&retry_key, &serde_json::to_string(&skewed).unwrap())
            .unwrap();
        assert!(
            mount_repair_retry_due(&journal, "grant-safe"),
            "a retry scheduled before the clock was set back must not wait out the jump"
        );
        clear_mount_repair_retry(&journal, "grant-safe").unwrap();
        assert!(!mount_repair_retry_due(&journal, "grant-safe"));
        assert_eq!(journal.config(&retry_key).unwrap(), None);
    }

    mod per_file_repair {
        use super::super::{
            DiscoveredResource, DiscoverySkip, MountPass, MountRepairRetry,
            classify_discovery_skip, current_time_ms, hand_off_failed_upload, mount_pass_status,
            mount_repair_retry_due, mount_repair_retry_key, recheck_when_waiting_file_frees,
            record_mount_repair_retry, remember_waiting_files, scan_local_files,
            take_quick_recheck, QUICK_RECHECKS_PER_WINDOW, QUICK_RECHECK_WINDOW_MS,
            set_mount_file_note, set_mount_status,
        };
        use spectra_bridge_core::fs::{Grant, GrantRegistry};
        use spectra_bridge_core::journal::Journal;
        use std::time::{Duration, SystemTime};

        struct Folder(std::path::PathBuf);

        impl Folder {
            fn new() -> Self {
                let path = std::env::temp_dir().join(format!(
                    "spectra-bridge-repair-{}",
                    uuid::Uuid::new_v4().simple()
                ));
                std::fs::create_dir_all(&path).unwrap();
                Self(path)
            }

            fn grant(&self) -> Grant {
                GrantRegistry::default()
                    .add_native_selection("Coursework".into(), &self.0)
                    .unwrap()
            }

            /// Writes a file whose last write is well in the past, as a file
            /// that has been sitting in the folder since the last pass.
            fn settled(&self, name: &str, bytes: &[u8]) -> std::path::PathBuf {
                let path = self.0.join(name);
                std::fs::create_dir_all(path.parent().unwrap()).unwrap();
                std::fs::write(&path, bytes).unwrap();
                set_mtime(&path, SystemTime::now() - Duration::from_secs(3_600));
                path
            }
        }

        impl Drop for Folder {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }

        #[test]
        fn a_disk_id_given_to_a_new_file_leaves_the_file_that_had_it_alone() {
            use crate::adopt_resource_record;
            use spectra_bridge_core::platform::OsFileIdentity;
            let folder = Folder::new();
            let grant = folder.grant();
            let journal = Journal::in_memory().unwrap();
            let id = |file_index| OsFileIdentity { volume: 7, file_index };
            let take = |name: &str, bytes: &str, disk: &OsFileIdentity| {
                let (record, _) = adopt_resource_record(&grant, &journal, &grant.device_root().join(name), bytes, disk, 1).unwrap();
                journal.upsert_resource(&record).unwrap();
                record.local_resource_id
            };
            let essay = take("Essay.docx", "one", &id(10));
            assert_eq!(take("Essay.docx", "two", &id(11)), essay, "saved anew, it is still the essay");
            let notes = take("Notes.docx", "three", &id(10));
            assert_ne!(notes, essay);
            assert_eq!(journal.resource_by_id(&essay).unwrap().unwrap().path_key, "Essay.docx");
            assert_eq!(take("Notes.docx", "four", &id(12)), notes);
            assert_eq!(take("Final.docx", "two", &id(11)), essay, "renamed, it is still the essay");
        }

        fn set_mtime(path: &std::path::Path, time: SystemTime) {
            std::fs::File::options()
                .write(true)
                .open(path)
                .unwrap()
                .set_modified(time)
                .unwrap();
        }

        fn hash_of(files: &[DiscoveredResource], name: &str) -> Option<String> {
            files
                .iter()
                .find(|file| file.relative_path == name)
                .and_then(|file| file.content_hash.clone())
        }

        #[test]
        fn repeated_office_sessions_report_each_unlock_without_a_new_file_revision() {
            let folder = Folder::new();
            folder.settled("essay.docx", b"unchanged native revision");
            let grant = folder.grant();
            let journal = Journal::in_memory().unwrap();
            let path = grant.device_root().join("essay.docx");
            scan_local_files(&grant, &journal, 1).unwrap();
            journal
                .set_config(&format!("cloud_mount:{}", grant.id), "mount-test")
                .unwrap();
            let resource = journal.resources_for_grant(&grant.id).unwrap().remove(0);
            let mut delivered_operations = std::collections::HashSet::new();

            for session in 1..=3 {
                for op in ["locked", "unlocked"] {
                    assert_eq!(
                        super::super::enqueue_lock_report(&grant, &journal, &path, op).unwrap(),
                        1,
                        "session {session} must report {op} even with unchanged file bytes"
                    );
                    assert_eq!(
                        super::super::enqueue_lock_report(&grant, &journal, &path, op).unwrap(),
                        0,
                        "repeated probes must not duplicate an undelivered transition"
                    );
                    let queued = journal.due_queue(10).unwrap();
                    assert_eq!(queued.len(), 1);
                    let envelope: super::super::QueuedChangeEnvelope =
                        serde_json::from_str(&queued[0].payload).unwrap();
                    assert_eq!(envelope.change.op, op);
                    assert!(delivered_operations.insert(queued[0].op_id.clone()));
                    journal
                        .acknowledge_change(&queued[0], &resource.local_resource_id, None)
                        .unwrap();
                    assert_eq!(
                        super::super::enqueue_lock_report(&grant, &journal, &path, op).unwrap(),
                        0,
                        "repeated probes must not replay a delivered transition"
                    );
                }
            }
            assert_eq!(delivered_operations.len(), 6);
        }

        #[test]
        fn a_repair_pass_reuses_the_hash_of_every_file_that_has_not_moved() {
            let folder = Folder::new();
            folder.settled("essay.docx", b"first draft");
            folder.settled("notes.xlsx", b"notes");
            folder.settled("backup.zip", b"never read");
            let grant = folder.grant();
            let journal = Journal::in_memory().unwrap();
            let first = scan_local_files(&grant, &journal, 1).unwrap();
            assert_eq!(first.hashed, 2);
            assert!(first.complete);

            // Before: every repair pass read and hashed every file again.
            let second = scan_local_files(&grant, &journal, 2).unwrap();
            assert_eq!(second.hashed, 0);
            assert_eq!(second.files.len(), 2);
            for name in ["essay.docx", "notes.xlsx"] {
                assert_eq!(hash_of(&second.files, name), hash_of(&first.files, name));
            }
            let ids = |files: &[DiscoveredResource]| {
                let mut ids = files
                    .iter()
                    .map(|file| file.local_resource_id.clone())
                    .collect::<Vec<_>>();
                ids.sort();
                ids
            };
            assert_eq!(ids(&second.files), ids(&first.files));
            for resource in journal.resources_for_grant(&grant.id).unwrap() {
                assert_eq!(resource.last_seen_generation, 2);
            }
        }

        #[test]
        fn pdfs_and_pictures_come_in_but_not_from_code_or_tool_folders() {
            let folder = Folder::new();
            folder.settled("History/essay.docx", b"draft");
            folder.settled("History/sources.pdf", b"%PDF-1.7");
            folder.settled("History/map.PNG", b"png");
            folder.settled("History/backup.zip", b"zip");
            folder.settled("History/node_modules/pkg/logo.png", b"png");
            folder.settled("Physics/sim/package.json", b"{}");
            folder.settled("Physics/sim/figure.png", b"png");
            folder.settled("Physics/sim/report.docx", b"report");
            let grant = folder.grant();
            let journal = Journal::in_memory().unwrap();
            let scan = scan_local_files(&grant, &journal, 1).unwrap();
            let mut names = scan
                .files
                .iter()
                .map(|file| file.relative_path.replace('\\', "/"))
                .collect::<Vec<_>>();
            names.sort();
            assert_eq!(
                names,
                ["History/essay.docx", "History/map.PNG", "History/sources.pdf", "Physics/sim/report.docx"],
                "an Office file in a code project still syncs; its pictures stay out"
            );
            let pdf = scan.files.iter().find(|file| file.relative_path.ends_with("sources.pdf")).unwrap();
            assert_eq!(pdf.native_format, "pdf");
        }

        #[test]
        fn a_picture_spectra_has_keeps_syncing_when_its_folder_turns_into_a_project() {
            let folder = Folder::new();
            folder.settled("Art/sketch.jpg", b"jpg");
            let grant = folder.grant();
            let journal = Journal::in_memory().unwrap();
            assert_eq!(scan_local_files(&grant, &journal, 1).unwrap().files.len(), 1);
            folder.settled("Art/Cargo.toml", b"[package]");
            folder.settled("Art/second.jpg", b"jpg");
            let later = scan_local_files(&grant, &journal, 2).unwrap();
            let names = later.files.iter().map(|file| file.relative_path.replace('\\', "/")).collect::<Vec<_>>();
            assert_eq!(names, ["Art/sketch.jpg"]);
        }

        #[test]
        fn a_moved_stat_or_a_missing_hash_is_read_again() {
            let folder = Folder::new();
            let essay = folder.settled("essay.docx", b"first draft");
            folder.settled("notes.xlsx", b"notes");
            let grant = folder.grant();
            let journal = Journal::in_memory().unwrap();
            let first = scan_local_files(&grant, &journal, 1).unwrap();

            // Same size, new bytes, new modification time.
            std::fs::write(&essay, b"final draft").unwrap();
            set_mtime(&essay, SystemTime::now() - Duration::from_secs(60));
            let edited = scan_local_files(&grant, &journal, 2).unwrap();
            assert_eq!(edited.hashed, 1);
            assert_ne!(
                hash_of(&edited.files, "essay.docx"),
                hash_of(&first.files, "essay.docx")
            );

            // Size and mtime still match, but the store holds no hash.
            let mut notes = journal
                .resources_for_grant(&grant.id)
                .unwrap()
                .into_iter()
                .find(|resource| resource.path_key.ends_with("notes.xlsx"))
                .unwrap();
            notes.content_hash = None;
            journal.upsert_resource(&notes).unwrap();
            let unhashed = scan_local_files(&grant, &journal, 3).unwrap();
            assert_eq!(unhashed.hashed, 1);
            assert_eq!(
                hash_of(&unhashed.files, "notes.xlsx"),
                hash_of(&first.files, "notes.xlsx")
            );
        }

        #[test]
        fn a_file_hashed_right_after_its_write_is_hashed_again_next_pass() {
            let folder = Folder::new();
            std::fs::write(folder.0.join("live.docx"), b"just saved").unwrap();
            let grant = folder.grant();
            let journal = Journal::in_memory().unwrap();
            assert_eq!(scan_local_files(&grant, &journal, 1).unwrap().hashed, 1);
            // A second write inside the timestamp granularity could keep this
            // size and mtime, so the stat does not vouch for these bytes yet.
            assert_eq!(scan_local_files(&grant, &journal, 2).unwrap().hashed, 1);
        }

        #[test]
        fn folder_rules_are_not_sync_failures() {
            for reason in [
                "approval-required",
                "filtered",
                "explicit-only",
                "ignored-by-user",
                "artifact-access-revoked",
            ] {
                assert_eq!(classify_discovery_skip(Some(reason)), DiscoverySkip::Policy);
            }
            assert_eq!(
                classify_discovery_skip(Some("office-lock")),
                DiscoverySkip::Held
            );
            assert_eq!(
                classify_discovery_skip(Some("resource-metadata-invalid")),
                DiscoverySkip::Unsyncable
            );
            assert_eq!(classify_discovery_skip(None), DiscoverySkip::Retry);
            assert_eq!(
                classify_discovery_skip(Some("new-server-reason")),
                DiscoverySkip::Retry
            );
        }

        #[test]
        fn a_failed_upload_retries_that_file_on_its_own_queue() {
            let folder = Folder::new();
            folder.settled("essay.docx", b"draft");
            let grant = folder.grant();
            let journal = Journal::in_memory().unwrap();
            journal
                .set_config(&format!("cloud_mount:{}", grant.id), "mount-1")
                .unwrap();
            let scan = scan_local_files(&grant, &journal, 1).unwrap();
            assert!(journal.due_queue(10).unwrap().is_empty());
            // Before: the file only came back with a full-folder repair pass.
            assert!(hand_off_failed_upload(&grant, &journal, &scan.files[0], 1));
            let queued = journal.due_queue(10).unwrap();
            assert_eq!(queued.len(), 1);
            assert_eq!(queued[0].direction, "outbound-change");
            assert!(queued[0].payload.contains("essay.docx"));
            // A file that is gone cannot be queued; it needs a repair pass.
            let gone = DiscoveredResource {
                relative_path: "missing.docx".into(),
                ..scan.files[0].clone()
            };
            assert!(!hand_off_failed_upload(&grant, &journal, &gone, 1));
        }

        #[test]
        fn one_behind_file_is_named_and_the_folder_stays_active() {
            let clean = MountPass {
                scanned: 3,
                complete: true,
                ..MountPass::default()
            };
            assert!(!clean.needs_repair());
            assert_eq!(
                mount_pass_status(&clean, None),
                ("Available in Spectra".to_owned(), 3, 3)
            );

            let retrying = MountPass {
                scanned: 3,
                unsynced: 1,
                retrying: vec!["Physics/lab.docx".into()],
                complete: true,
                ..MountPass::default()
            };
            // The queue retries it; the folder needs no repair pass for it.
            assert!(!retrying.needs_repair());
            let (detail, synced, total) = mount_pass_status(&retrying, None);
            assert_eq!(
                detail,
                "Available in Spectra. Spectra is retrying the upload of \u{201c}Physics/lab.docx\u{201d}."
            );
            assert_eq!((synced, total), (2, 3));

            let held = MountPass {
                scanned: 2,
                unscanned: 2,
                held: vec!["essay.docx".into(), "deck.pptx".into()],
                unsyncable: vec!["bad:name.docx".into()],
                unsynced: 1,
                ..MountPass::default()
            };
            assert!(held.needs_repair());
            let (detail, synced, total) = mount_pass_status(&held, Some(30_000));
            assert!(detail.contains(
                "\u{201c}essay.docx\u{201d} and 1 more file are open or still being saved"
            ));
            assert!(detail.contains("\u{201c}bad:name.docx\u{201d} could not be added"));
            assert!(detail.ends_with("Spectra will check again in 30 seconds."));
            assert_eq!((synced, total), (1, 4));
        }

        #[test]
        fn a_file_freed_by_office_rechecks_the_folder_soon() {
            let journal = Journal::in_memory().unwrap();
            assert!(!recheck_when_waiting_file_frees(
                &journal,
                "g",
                "essay.docx"
            ));
            remember_waiting_files(&journal, "g", &["Biology\\Essay.docx".into()]);
            assert!(!recheck_when_waiting_file_frees(
                &journal,
                "g",
                "other.docx"
            ));
            assert!(!mount_repair_retry_due(&journal, "g"));
            assert!(recheck_when_waiting_file_frees(
                &journal,
                "g",
                "biology/essay.docx"
            ));
            let retry: MountRepairRetry = serde_json::from_str(
                &journal
                    .config(&mount_repair_retry_key("g"))
                    .unwrap()
                    .unwrap(),
            )
            .unwrap();
            assert!(retry.retry_at_ms <= current_time_ms() + 2_000);
            // Once per waiting file: the list is now empty.
            assert!(!recheck_when_waiting_file_frees(
                &journal,
                "g",
                "biology/essay.docx"
            ));
        }

        #[test]
        fn a_file_that_keeps_changing_stops_quick_rechecks() {
            let journal = Journal::in_memory().unwrap();
            let mut quick = 0;
            for _ in 0..10 {
                // Each pass leaves the same file waiting; each change frees it.
                remember_waiting_files(&journal, "g", &["upload.mp4".into()]);
                if recheck_when_waiting_file_frees(&journal, "g", "upload.mp4") {
                    quick += 1;
                }
            }
            assert_eq!(quick, QUICK_RECHECKS_PER_WINDOW);
            let later = current_time_ms() + QUICK_RECHECK_WINDOW_MS + 1;
            assert!(take_quick_recheck(&journal, "g", later));
        }

        #[test]
        fn a_file_note_keeps_the_folder_active_and_its_counts() {
            let journal = Journal::in_memory().unwrap();
            set_mount_status(&journal, "grant-a", "active", "Available in Spectra", 7, 8).unwrap();
            record_mount_repair_retry(&journal, "grant-a").unwrap();
            set_mount_file_note(
                &journal,
                "grant-a",
                "\u{201c}a.docx\u{201d} could not be read yet.",
            )
            .unwrap();
            let status: serde_json::Value =
                serde_json::from_str(&journal.config("mount_status:grant-a").unwrap().unwrap())
                    .unwrap();
            assert_eq!(status["state"], "active");
            assert_eq!(status["synced"], 7);
            assert_eq!(status["total"], 8);
        }
    }
}

#[cfg(test)]
mod folder_op_tests {
    use super::{FolderOpResult, apply_folder_op, folder_id_at};
    use spectra_bridge_core::fs::GrantRegistry;
    use spectra_bridge_core::sync::ClaimedFolderOp;

    fn folder(name: &str) -> std::path::PathBuf {
        let path = std::env::temp_dir().join(format!("spectra-folder-ops-{name}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&path).unwrap();
        path
    }

    fn op(grant_id: &str, kind: &str, path: &str, target: Option<&str>) -> ClaimedFolderOp {
        ClaimedFolderOp {
            op_id: "op".into(),
            grant_id: grant_id.into(),
            kind: kind.into(),
            path: path.into(),
            target_path: target.map(str::to_owned),
            claim_token: "t".into(),
        }
    }

    #[test]
    fn a_folder_keeps_its_id_through_a_rename_and_a_move() {
        let root = folder("identity");
        let grants = GrantRegistry::default();
        let grant = grants.add_native_selection("School".into(), &root).unwrap();
        let root = grant.device_root().to_owned();
        std::fs::create_dir_all(root.join("Biology")).unwrap();
        let before = folder_id_at(&root.join("Biology")).unwrap();
        assert!(before.starts_with("dir_"));

        let renamed = apply_folder_op(&grants, &root, &op(&grant.id, "rename", "Biology", Some("Bio HL")));
        assert!(matches!(renamed, FolderOpResult::Done { ref folder_id, .. } if folder_id.as_deref() == Some(before.as_str())));
        let moved = apply_folder_op(&grants, &root, &op(&grant.id, "move", "Bio HL", Some("Year 2/Bio HL")));
        let FolderOpResult::Done { actual, folder_id } = moved else { panic!("move failed") };
        assert_eq!(actual.as_deref(), Some("Year 2/Bio HL"));
        assert_eq!(folder_id.as_deref(), Some(before.as_str()));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_taken_name_gets_a_spectra_number_and_nothing_is_replaced() {
        let root = folder("collision");
        let grants = GrantRegistry::default();
        let grant = grants.add_native_selection("School".into(), &root).unwrap();
        let root = grant.device_root().to_owned();
        std::fs::create_dir_all(root.join("Unit 1.2")).unwrap();
        std::fs::create_dir_all(root.join("Notes")).unwrap();
        std::fs::write(root.join("Notes/keep.txt"), b"mine").unwrap();
        let result = apply_folder_op(&grants, &root, &op(&grant.id, "rename", "Unit 1.2", Some("Notes")));
        let FolderOpResult::Done { actual, .. } = result else { panic!("rename failed") };
        assert_eq!(actual.as_deref(), Some("Notes (Spectra 2)"));
        assert_eq!(std::fs::read(root.join("Notes/keep.txt")).unwrap(), b"mine");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_new_folder_is_made_and_an_escape_is_refused() {
        let root = folder("create");
        let grants = GrantRegistry::default();
        let grant = grants.add_native_selection("School".into(), &root).unwrap();
        let root = grant.device_root().to_owned();
        let made = apply_folder_op(&grants, &root, &op(&grant.id, "create", "Physics/Labs", None));
        assert!(matches!(made, FolderOpResult::Done { .. }));
        assert!(root.join("Physics/Labs").is_dir());
        let escaped = apply_folder_op(&grants, &root, &op(&grant.id, "create", "../outside", None));
        assert!(matches!(escaped, FolderOpResult::Failed(_)));
        // Already gone: a trash that finds nothing is done, not failed.
        let gone = apply_folder_op(&grants, &root, &op(&grant.id, "trash", "Nowhere", None));
        assert!(matches!(gone, FolderOpResult::Done { .. }));
        let _ = std::fs::remove_dir_all(&root);
    }
}

/// What keeps a computer quiet: nothing here may repeat for ever.
#[cfg(test)]
mod steady_tests {
    use super::*;
    use std::sync::atomic::Ordering;
    use std::time::{Duration, Instant};

    struct Folder(std::path::PathBuf);

    impl Folder {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("spectra-bridge-steady-{}", uuid::Uuid::new_v4().simple()));
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }

        /// A file last written an hour ago, so its size and time vouch for it.
        fn settled(&self, name: &str, bytes: &[u8]) {
            let path = self.0.join(name);
            std::fs::write(&path, bytes).unwrap();
            let file = std::fs::File::options().write(true).open(&path).unwrap();
            file.set_modified(std::time::SystemTime::now() - Duration::from_secs(3_600)).unwrap();
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// A folder whose files Spectra has as they are.
    fn synced(folder: &Folder) -> (Arc<GrantRegistry>, Grant, Journal, Vec<DiscoveredResource>) {
        let grants = Arc::new(GrantRegistry::default());
        let grant = grants.add_native_selection("Coursework".into(), &folder.0).unwrap();
        let journal = Journal::in_memory().unwrap();
        journal.set_config(&format!("cloud_mount:{}", grant.id), "mount-1").unwrap();
        let generation = journal.next_generation(&grant.id).unwrap();
        let files = scan_local_files(&grant, &journal, generation).unwrap().files;
        for file in &files {
            journal.mark_resource_reported(&file.local_resource_id, file.content_hash.as_deref()).unwrap();
        }
        (grants, grant, journal, files)
    }

    /// Delivers everything queued, and says what each change was.
    fn delivered(journal: &Journal) -> Vec<ReportedChange> {
        journal
            .due_queue(100)
            .unwrap()
            .into_iter()
            .map(|item| {
                let change = serde_json::from_str::<QueuedChangeEnvelope>(&item.payload).unwrap().change;
                journal.acknowledge_change(&item, &change.resource_id, change.hash.as_deref()).unwrap();
                change
            })
            .collect()
    }

    fn hash(bytes: &[u8]) -> String {
        hex::encode(sha2::Sha256::digest(bytes))
    }

    /// A cloud on this computer that answers each function with what `answer`
    /// says, a refusal when that is an error. Also how many files each call held.
    fn cloud(answer: impl Fn(&serde_json::Value) -> Result<serde_json::Value, String> + Send + 'static) -> (String, Arc<std::sync::Mutex<Vec<usize>>>) {
        use std::io::{BufRead, Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let asked = Arc::new(std::sync::Mutex::new(Vec::new()));
        let heard = asked.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let mut reader = std::io::BufReader::new(stream.try_clone().unwrap());
                let mut length = 0;
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                        break;
                    }
                    if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                        length = value.trim().parse().unwrap();
                    }
                }
                let mut body = vec![0; length];
                if reader.read_exact(&mut body).is_err() {
                    continue;
                }
                let request: serde_json::Value = serde_json::from_slice(&body).unwrap();
                heard.lock().unwrap().push(request["args"]["resources"].as_array().map_or(0, Vec::len));
                let reply = match answer(&request["args"]) {
                    Ok(value) => serde_json::json!({ "status": "success", "value": value }),
                    Err(message) => serde_json::json!({ "status": "error", "errorMessage": message }),
                }
                .to_string();
                let _ = write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{reply}",
                    reply.len()
                );
            }
        });
        (address, asked)
    }

    fn found(names: impl Iterator<Item = String>) -> Vec<DiscoveredResource> {
        names
            .map(|name| DiscoveredResource {
                local_resource_id: format!("lr_{}", hash(name.as_bytes())),
                relative_path: name,
                size: 1,
                content_hash: Some(hash(b"x")),
                native_format: "docx".into(),
                modified_at: None,
            })
            .collect()
    }

    fn takes(args: &serde_json::Value) -> serde_json::Value {
        let there = args["resources"].as_array().unwrap().iter().map(|_| serde_json::json!({ "needsPayload": false })).collect::<Vec<_>>();
        serde_json::json!({ "registrations": there })
    }

    #[tokio::test]
    async fn one_file_spectra_cannot_take_is_set_aside_and_the_rest_go() {
        let (deployment, asked) = cloud(|args| {
            if args.to_string().contains("poison") { Err("ArgumentValidationError: bad file".into()) } else { Ok(takes(args)) }
        });
        let files = found((0..100).map(|n| if n == 37 { "poison.docx".into() } else { format!("{n}.docx") }));
        let refused = RefusedAlone::default();
        let told = discover_split(&deployment, "dummy", "mount-1", &files, 2, &refused).await.unwrap();
        assert_eq!(told.len(), 100);
        let aside = told.iter().enumerate().filter(|(_, told)| told.reason.as_deref() == Some(REFUSED_ALONE)).map(|(at, _)| at).collect::<Vec<_>>();
        assert_eq!(aside, [37]);
        assert!(asked.lock().unwrap().len() <= 16, "found by halving: {:?}", asked.lock().unwrap());
        assert_eq!(left_out_reason(Some(REFUSED_ALONE)), Some("unsupported"));
        assert_eq!(classify_discovery_skip(Some(REFUSED_ALONE)), DiscoverySkip::Unsyncable);
    }

    #[tokio::test]
    async fn a_cloud_refusing_every_file_ends_the_pass_early() {
        let (deployment, asked) = cloud(|_| Err("ArgumentValidationError: bad everything".into()));
        let files = found((0..100).map(|n| format!("{n}.docx")));
        assert!(discover_split(&deployment, "dummy", "mount-1", &files, 2, &RefusedAlone::default()).await.is_err());
        assert!(asked.lock().unwrap().len() <= 16, "{:?}", asked.lock().unwrap());
        // A folder Spectra doesn't know is about the folder, never about a file.
        let (deployment, asked) = cloud(|_| Err("MOUNT_NOT_ACTIVE".into()));
        assert!(discover_split(&deployment, "dummy", "mount-1", &files, 2, &RefusedAlone::default()).await.is_err());
        assert_eq!(asked.lock().unwrap().len(), 1);
    }

    #[test]
    fn a_save_from_spectra_is_not_sent_back_to_it() {
        let folder = Folder::new();
        folder.settled("essay.docx", b"draft");
        let (grants, grant, journal, files) = synced(&folder);
        let path = grant.device_root().join("essay.docx");
        let request = |bytes: &[u8]| {
            serde_json::from_value::<ClaimedWrite>(serde_json::json!({
                "requestId": "write-1", "replicaId": "replica-1", "grantId": grant.id,
                "localResourceId": files[0].local_resource_id, "relativePath": "essay.docx",
                "baseRevision": hash(b"draft"), "targetRevision": hash(bytes), "contentHash": hash(bytes),
                "idempotencyKey": "key-1", "payloadUrl": "http://127.0.0.1:1/",
            }))
            .unwrap()
        };
        folder.settled("essay.docx", b"written by Spectra");
        remember_written(&grants, &journal, &request(b"written by Spectra")).unwrap();
        let generation = journal.next_generation(&grant.id).unwrap();
        assert!(!enqueue_stable_change(&grant, &journal, &path, &hash(b"written by Spectra"), generation).unwrap());
        assert!(delivered(&journal).is_empty());

        // The person's own save goes, and starts from what Spectra wrote.
        folder.settled("essay.docx", b"edited in Word");
        remember_written(&grants, &journal, &request(b"written by Spectra")).unwrap();
        assert!(enqueue_stable_change(&grant, &journal, &path, &hash(b"edited in Word"), generation + 1).unwrap());
        let sent = delivered(&journal);
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0].revision_before, Some(hash(b"written by Spectra")));
    }

    #[test]
    fn a_file_deleted_put_back_and_deleted_again_is_reported_each_time() {
        let folder = Folder::new();
        folder.settled("essay.docx", b"draft");
        let (_, grant, journal, _) = synced(&folder);
        let path = grant.device_root().join("essay.docx");
        for _ in 0..3 {
            std::fs::remove_file(&path).unwrap();
            let generation = journal.next_generation(&grant.id).unwrap();
            assert_eq!(enqueue_missing_path(&grant, &journal, &path, generation).unwrap(), 1);
            assert_eq!(enqueue_missing_path(&grant, &journal, &path, generation).unwrap(), 0);
            assert_eq!(delivered(&journal)[0].op, "unavailable");
            folder.settled("essay.docx", b"draft");
            let generation = journal.next_generation(&grant.id).unwrap();
            assert!(enqueue_stable_change(&grant, &journal, &path, &hash(b"draft"), generation).unwrap());
            assert_eq!(delivered(&journal)[0].op, "upsert");
        }
    }

    #[test]
    fn a_file_saved_while_its_folder_is_being_sent_ends_with_the_newer_bytes() {
        let folder = Folder::new();
        folder.settled("essay.docx", b"as the scan read it");
        folder.settled("notes.docx", b"left alone");
        let (_, grant, journal, files) = synced(&folder);
        let scanned = journal.resource_by_id(&files[0].local_resource_id).unwrap().unwrap().last_seen_generation;
        assert!(files.iter().all(|file| taken_over(&journal, file, scanned).is_none()));

        let path = grant.device_root().join("essay.docx");
        folder.settled("essay.docx", b"saved since");
        let generation = journal.next_generation(&grant.id).unwrap();
        assert!(enqueue_stable_change(&grant, &journal, &path, &hash(b"saved since"), generation).unwrap());
        delivered(&journal);
        let essay = files.iter().find(|file| file.relative_path == "essay.docx").unwrap();
        let now = taken_over(&journal, essay, scanned).expect("the watcher has it");
        assert!(tell_again(&grant, &journal, essay, now));
        let sent = delivered(&journal);
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0].hash, Some(hash(b"saved since")));
        let notes = files.iter().find(|file| file.relative_path == "notes.docx").unwrap();
        assert!(taken_over(&journal, notes, scanned).is_none());
    }

    #[test]
    fn spectra_is_asked_for_work_only_when_it_may_have_some() {
        let signal = WorkSignal::default();
        let start = Instant::now();
        let startup_check = start + Duration::from_secs(150);
        let soon = start + Duration::from_secs(5);
        assert!(claims_are_due(&signal, Some(start), startup_check, soon), "no signal: ask, as before");
        signal.live.store(true, Ordering::Relaxed);
        assert!(claims_are_due(&signal, None, startup_check, soon), "once after a start");
        assert!(!claims_are_due(&signal, Some(start), startup_check, soon));
        assert!(claims_are_due(&signal, Some(start), startup_check, startup_check), "what an earlier run had claimed is free by now");
        assert!(!claims_are_due(&signal, Some(startup_check), startup_check, startup_check + Duration::from_secs(600)));
        assert!(claims_are_due(&signal, Some(startup_check), startup_check, startup_check + Duration::from_secs(3_600)), "a safety net");
        signal.claims.store(true, Ordering::Relaxed);
        assert!(claims_are_due(&signal, Some(start), startup_check, soon));
    }

    #[test]
    fn a_signal_that_cannot_be_had_is_tried_less_and_less() {
        let mut waited = Duration::ZERO;
        let mut tries = 0;
        while waited < Duration::from_secs(24 * 3_600) {
            tries += 1;
            let wait = signal_again_after(tries);
            assert!(wait >= SIGNAL_AGAIN_FIRST && wait <= SIGNAL_AGAIN_LONGEST.mul_f64(1.2));
            waited += wait;
        }
        assert!(tries < 110, "{tries} tries in a day");
        assert!(signal_again_after(u32::MAX) >= SIGNAL_AGAIN_LONGEST);
    }

    #[test]
    fn a_folder_that_never_gets_whole_is_looked_through_a_few_times_a_day() {
        let (mut waited, mut passes) = (0, 0);
        while waited < 7 * 24 * 60 * 60 * 1_000 {
            passes += 1;
            let wait = mount_repair_delay_ms(passes, "grant-1");
            assert!(wait <= LONGEST_REPAIR_WAIT_MS);
            waited += wait;
        }
        assert!(passes < 50, "{passes} passes in a week");
        assert!(mount_repair_delay_ms(1, "grant-1") < 10_000, "the first one still comes at once");
    }

    #[test]
    fn a_long_wait_ends_when_spectra_is_back_and_the_count_stays() {
        let journal = Journal::in_memory().unwrap();
        for _ in 0..20 {
            record_mount_repair_retry(&journal, "grant-1").unwrap();
        }
        assert!(!mount_repair_retry_due(&journal, "grant-1"), "hours are a real wait, not a clock set back");
        make_mount_repairs_due(&journal);
        assert!(mount_repair_retry_due(&journal, "grant-1"));
        record_mount_repair_retry(&journal, "grant-1").unwrap();
        let kept: MountRepairRetry = serde_json::from_str(&journal.config(&mount_repair_retry_key("grant-1")).unwrap().unwrap()).unwrap();
        assert_eq!(kept.attempts, 21);
        journal
            .set_config(
                &mount_repair_retry_key("grant-1"),
                &serde_json::to_string(&MountRepairRetry { scheduled_at_ms: current_time_ms() + 3_600_000, ..kept }).unwrap(),
            )
            .unwrap();
        assert!(mount_repair_retry_due(&journal, "grant-1"), "chosen before the clock was set back");
    }

    #[test]
    fn a_drive_that_comes_and_goes_is_told_about_less_often() {
        let journal = Journal::in_memory().unwrap();
        let mut drive = Availability::new(&journal, "grant-1");
        let mut now = Instant::now();
        assert_eq!(drive.news_now(true, now), None, "there, as Spectra thinks");
        let mut told = 0;
        // Ten hours of a loose cable: away for ten seconds, back for ten.
        for _ in 0..1_800 {
            for available in [false, true] {
                if let Some(there) = drive.news_now(available, now) {
                    drive.told(&journal, "grant-1", there, true, now);
                    told += 1;
                }
                now += Duration::from_secs(10);
            }
        }
        assert!((1..=8).contains(&told), "told {told} times");
        // Gone for good is said, and known after a restart.
        let mut there = None;
        for _ in 0..200 {
            there = there.or(drive.news_now(false, now));
            now += Duration::from_secs(10);
        }
        assert_eq!(there, Some(false));
        drive.told(&journal, "grant-1", false, true, now);
        assert_eq!(Availability::new(&journal, "grant-1").news_now(true, now), Some(true));
    }

    #[test]
    fn news_about_a_folder_that_did_not_arrive_is_told_again_later() {
        let journal = Journal::in_memory().unwrap();
        journal.set_config(&Availability::key("grant-1"), "unavailable").unwrap();
        let mut folder = Availability::new(&journal, "grant-1");
        let now = Instant::now();
        assert_eq!(folder.news_now(true, now), Some(true));
        folder.told(&journal, "grant-1", true, false, now);
        assert_eq!(folder.news_now(true, now), None, "not at every step");
        let later = now + Duration::from_secs(60);
        assert_eq!(folder.news_now(true, later), Some(true));
        folder.told(&journal, "grant-1", true, true, later);
        assert_eq!(folder.news_now(true, later + Duration::from_secs(60)), None);
    }

    #[tokio::test]
    async fn an_answer_spectra_keeps_refusing_is_dropped_but_never_for_an_outage() {
        let journal = Journal::in_memory().unwrap();
        journal.enqueue_native_ack("write-1", Some(1), Some("token"), "failed", None, Some(("write-failed", "no"))).unwrap();
        let (deployment, asked) = cloud(|_| Err("ArgumentValidationError: old answer".into()));
        for _ in 0..60 {
            drain_native_ack_queue(&journal, &deployment, "dummy").await.unwrap();
            journal.retry_waiting_now().unwrap();
        }
        assert_eq!(asked.lock().unwrap().len(), REFUSED_ACKS as usize + 1);

        journal.enqueue_native_ack("write-2", Some(1), Some("token"), "failed", None, Some(("write-failed", "no"))).unwrap();
        for _ in 0..60 {
            // Nothing listens there.
            let _ = drain_native_ack_queue(&journal, "http://127.0.0.1:1", "dummy").await;
            journal.retry_waiting_now().unwrap();
        }
        assert_eq!(journal.due_native_acks(10).unwrap().len(), 1);
    }

    #[test]
    fn a_removed_folder_leaves_no_half_finished_pass_behind() {
        let folder = Folder::new();
        folder.settled("essay.docx", b"draft");
        let (_, grant, journal, files) = synced(&folder);
        journal.set_config(&format!("mount_pass:{}", grant.id), "[\"mount-1\",1]").unwrap();
        journal.note_refused_in_pass(&grant.id, &files[0].local_resource_id, files[0].content_hash.as_deref()).unwrap();
        forget_mount_config(&journal, &grant.id).unwrap();
        assert!(journal.config(&format!("mount_pass:{}", grant.id)).unwrap().is_none());
        assert!(journal.reported_in_pass(&grant.id).unwrap().is_empty());
    }

    #[test]
    fn a_version_that_never_installs_is_downloaded_a_few_times_not_every_half_hour() {
        let journal = Journal::in_memory().unwrap();
        let day = 24 * 60 * 60 * 1_000_u64;
        let (mut now, mut downloads) = (day, 0);
        // A look every half hour for a week.
        for _ in 0..7 * 48 {
            if update_is_due(&update_tries(&journal, "9.9.9"), now) {
                downloads += 1;
                count_update_try(&journal, "9.9.9", now);
            }
            now += UPDATE_CHECK_EVERY.as_millis() as u64;
        }
        assert!((7..=11).contains(&downloads), "{downloads} downloads");
        assert!(update_is_due(&update_tries(&journal, "9.9.10"), now), "a newer version starts afresh");
        assert!(update_is_due(&update_tries(&journal, "9.9.9"), 0), "a clock set back never holds it");
    }
}
