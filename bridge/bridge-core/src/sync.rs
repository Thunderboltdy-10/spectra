use crate::cloud_gate::{self, CloudUnavailable, Outage};
use crate::journal::{Journal, QueueItem, ResourceRecord};
use crate::platform::Platform;
use crate::protocol::PairingOffer;
use crate::retry::bridge_queue_retry_delay_ms;
use crate::uploads;
use crate::watcher::office_lock_exists_with;
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::path::Path;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

/// Whether Spectra's cloud answers at all. It runs no function, so it costs nothing.
pub async fn cloud_reachable(deployment_url: &str) -> bool {
    let Ok(client) = cloud_client() else { return false };
    client
        .get(format!("{}/version", deployment_url.trim_end_matches('/')))
        .timeout(CLOUD_REQUEST_TIMEOUT)
        .send()
        .await
        .is_ok_and(|response| response.status().is_success())
}

/// What the work signal says now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SignalNow {
    /// Queued work is waiting here.
    pub busy: bool,
    /// There is something to claim: a save, a move, a file to send.
    pub claims: bool,
    /// Something new to claim since the last word.
    pub changed: bool,
    /// Someone waits for a OneNote family's content.
    pub exports: bool,
    /// When Spectra's first waiting save may be tried again (Unix ms).
    pub retry_at: Option<u64>,
    /// When the person last asked for a sync now (Unix ms).
    pub asked_at: Option<u64>,
    pub hold: Hold,
}

/// How long the signal's first word may take. A network that blocks the
/// connection it needs would otherwise be dialled every few seconds all day.
const SIGNAL_FIRST_WORD: Duration = Duration::from_secs(30);
/// A lost connection comes back by itself within this long, or is given up on.
const SIGNAL_LOST_AFTER: Duration = Duration::from_secs(90);
/// A connection made this often in ten minutes is cut each time by something on the way.
const SIGNAL_CONNECTS: u32 = 20;
const SIGNAL_CONNECTS_WITHIN: Duration = Duration::from_secs(10 * 60);

/// Waits on this computer's work signal for as long as the subscription lasts,
/// calling back with each change. `on_works` hears of works to move between
/// this computer and online, `on_connected` whether the connection stands.
pub async fn watch_work_signal(
    deployment_url: &str,
    credential: &str,
    mut on_signal: impl FnMut(SignalNow),
    mut on_works: impl FnMut(crate::work_keeper::WorksSignal),
    mut on_connected: impl FnMut(bool),
) -> anyhow::Result<()> {
    use futures_util::StreamExt;
    let first_word_by = tokio::time::Instant::now() + SIGNAL_FIRST_WORD;
    let (state_sender, mut states) = tokio::sync::mpsc::channel(32);
    let mut client = convex::ConvexClientBuilder::new(deployment_url).with_on_state_change(state_sender).build().await?;
    let args = BTreeMap::from([("credential".to_string(), convex::Value::from(credential.to_string()))]);
    let mut subscription = tokio::time::timeout_at(first_word_by, client.subscribe("bridgeSync:workSignal", args))
        .await
        .map_err(|_| anyhow::anyhow!("the work signal did not connect"))??;
    let mut last: Option<convex::Value> = None;
    let mut give_up_at = Some(first_word_by);
    let (mut connects, mut connects_since) = (0_u32, Instant::now());
    loop {
        let result = tokio::select! {
            result = subscription.next() => match result {
                Some(result) => result,
                None => return Ok(()),
            },
            Some(state) = states.recv() => {
                let connected = matches!(state, convex::WebSocketState::Connected);
                if connected {
                    if connects_since.elapsed() > SIGNAL_CONNECTS_WITHIN {
                        (connects, connects_since) = (0, Instant::now());
                    }
                    connects += 1;
                    anyhow::ensure!(connects <= SIGNAL_CONNECTS, "the work signal's connection keeps dropping");
                }
                // Before the first word, being connected proves nothing yet.
                if last.is_some() {
                    give_up_at = (!connected).then(|| tokio::time::Instant::now() + SIGNAL_LOST_AFTER);
                    on_connected(connected);
                }
                continue;
            }
            _ = tokio::time::sleep_until(give_up_at.unwrap_or(first_word_by)), if give_up_at.is_some() => {
                anyhow::bail!("the work signal went quiet");
            }
        };
        let value = match result {
            convex::FunctionResult::Value(value) => value,
            convex::FunctionResult::ErrorMessage(message) => anyhow::bail!(message),
            convex::FunctionResult::ConvexError(error) => anyhow::bail!(error.message),
        };
        let field = |name: &str| match &value {
            convex::Value::Object(fields) => fields.get(name).cloned().unwrap_or(convex::Value::Null),
            _ => convex::Value::Null,
        };
        let busy = matches!(field("busy"), convex::Value::Boolean(true));
        let claims = ["write", "fs", "transition"].iter().any(|name| field(name) != convex::Value::Null);
        let exports = field("export") != convex::Value::Null;
        let hold = match field("hold") {
            convex::Value::String(reason) if reason == "update" => Hold::Update,
            convex::Value::String(_) => Hold::Stopped,
            // A server from before this never holds.
            _ => Hold::None,
        };
        let changed = (claims || exports) && last.as_ref() != Some(&value);
        // A server from before these says nothing, and retries wait their usual turn.
        let time = |name: &str| match field(name) {
            convex::Value::Float64(at) if at > 0.0 => Some(at as u64),
            _ => None,
        };
        let (retry_at, asked_at) = (time("retryAt"), time("askedAt"));
        // A server from before this says nothing of works, which reads as none.
        on_works(crate::work_keeper::WorksSignal {
            going: move_signal(&field("move")),
            awaiting: match field("awaiting") {
                convex::Value::String(id) => Some(id),
                _ => None,
            },
            shared: match field("shared") {
                convex::Value::String(id) => Some(id),
                _ => None,
            },
        });
        if last.replace(value).is_none() {
            give_up_at = None;
            on_connected(true);
        }
        on_signal(SignalNow { busy, claims, changed, exports, retry_at, asked_at, hold });
    }
}

/// Spectra asks this computer to hold its syncing: everything stopped for a
/// moment by the Spectra team, or this version is too old or known bad.
/// Changes found here wait in the journal either way.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Hold {
    None,
    Stopped,
    Update,
}

fn move_signal(value: &convex::Value) -> Option<crate::work_keeper::MoveSignal> {
    let convex::Value::Object(fields) = value else { return None };
    let text = |name: &str| match fields.get(name) {
        Some(convex::Value::String(text)) => Some(text.clone()),
        _ => None,
    };
    Some(crate::work_keeper::MoveSignal { key: text("key")?, to_device: text("to")? == "device", store_id: text("storeId") })
}

const CLOUD_CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
const CLOUD_REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
pub(crate) fn cloud_client() -> anyhow::Result<reqwest::Client> {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    if let Some(client) = CLIENT.get() {
        return Ok(client.clone());
    }
    let client = reqwest::Client::builder()
        .connect_timeout(CLOUD_CONNECT_TIMEOUT)
        .build()?;
    let _ = CLIENT.set(client.clone());
    Ok(CLIENT.get().cloned().unwrap_or(client))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloudResult {
    Applied,
    AlreadyApplied,
    StaleRevision,
    Retryable,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ClaimPrecondition {
    Ready { revision: String },
    Missing,
    Locked,
    Stale { revision: String },
    Unreadable { message: String },
}

pub fn inspect_claim_target<P: Platform>(
    platform: &P,
    path: &Path,
    base_revision: &str,
) -> ClaimPrecondition {
    inspect_write_target(platform, path, base_revision, None)
}

/// An exact target hash may be a write whose acknowledgement was lost. Let it
/// reach SafeWriter, which rechecks the durable bytes and never rewrites them.
pub fn inspect_write_target<P: Platform>(
    platform: &P,
    path: &Path,
    base_revision: &str,
    target_revision: Option<&str>,
) -> ClaimPrecondition {
    if !path.exists() {
        // A `new:<work-id>` base is the explicit sentinel written when
        // Spectra asks Bridge to create a second local copy. Absence is the
        // expected starting state for that request; any existing target still
        // hashes to a different revision and is refused below.
        if base_revision
            .strip_prefix("new:")
            .is_some_and(|work_id| !work_id.is_empty())
        {
            return ClaimPrecondition::Ready {
                revision: base_revision.to_owned(),
            };
        }
        return ClaimPrecondition::Missing;
    }
    if office_lock_exists_with(platform, path) {
        return ClaimPrecondition::Locked;
    }
    match platform.is_locked(path) {
        Ok(true) => return ClaimPrecondition::Locked,
        Err(error) => {
            return ClaimPrecondition::Unreadable {
                message: error.to_string(),
            };
        }
        Ok(false) => {}
    }
    match crate::fs::sha256_file(path) {
        Ok(revision) if revision == base_revision || target_revision == Some(revision.as_str()) => {
            ClaimPrecondition::Ready { revision }
        }
        Ok(revision) => ClaimPrecondition::Stale { revision },
        Err(error) => ClaimPrecondition::Unreadable {
            message: error.to_string(),
        },
    }
}

#[derive(Debug, Clone)]
pub struct Backoff {
    attempts: u32,
    floor: Duration,
    ceiling: Duration,
}

impl Default for Backoff {
    fn default() -> Self {
        Self {
            attempts: 0,
            floor: Duration::from_secs(1),
            ceiling: Duration::from_secs(60),
        }
    }
}

impl Backoff {
    pub fn success(&mut self) {
        self.attempts = 0;
    }
    pub fn next_delay(&mut self) -> Duration {
        let shift = self.attempts.min(16);
        self.attempts = self.attempts.saturating_add(1);
        self.floor.saturating_mul(1_u32 << shift).min(self.ceiling)
    }

    pub fn delay_for_attempt(attempts: u32, key: &str) -> Duration {
        Duration::from_millis(bridge_queue_retry_delay_ms(attempts, key))
    }
}

pub fn accept_cloud_result(result: CloudResult) -> anyhow::Result<bool> {
    match result {
        CloudResult::Applied | CloudResult::AlreadyApplied => Ok(true),
        CloudResult::Retryable => Ok(false),
        CloudResult::StaleRevision => anyhow::bail!("stale-revision-rejected"),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairingExchange {
    pub device_id: String,
    pub device_credential: String,
    pub browser_origin: String,
    pub account_id: String,
    /// Shown in the tray, so which account this computer serves is always visible.
    #[serde(default)]
    pub account_name: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairingResume {
    pub device_id: String,
    pub browser_origin: String,
    pub account_id: String,
    #[serde(default)]
    pub account_name: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConvexResponse<T> {
    status: String,
    value: Option<T>,
    error_message: Option<String>,
}

/// The cloud answered and said no: a function threw, or storage refused the
/// request itself. Sending the same request again gets the same answer, so a
/// queue holding it should give up instead of retrying forever. Network
/// failures, timeouts and server errors are never this.
#[derive(Debug)]
pub struct CloudRefused(pub String);

impl std::fmt::Display for CloudRefused {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl std::error::Error for CloudRefused {}

const CONVEX_FUNCTION_FAILED: u16 = 560;

/// Whether an answer is about the cloud as a whole rather than the request:
/// out of quota, too many requests, switched off, broken. `None` when it names
/// the request.
fn outage_in(status: reqwest::StatusCode, body: &str) -> Option<Outage> {
    if cloud_gate::says_switched_off(body) {
        return Some(Outage::Refused);
    }
    match status.as_u16() {
        401 | 402 | 403 | 429 => Some(Outage::Refused),
        404 | 408 | 425 => Some(Outage::Down),
        CONVEX_FUNCTION_FAILED => None,
        code if code >= 500 => Some(Outage::Down),
        _ => None,
    }
}

/// Seconds the answer asks callers to stay away for.
fn retry_after(headers: &reqwest::header::HeaderMap) -> Option<Duration> {
    let seconds = headers.get(reqwest::header::RETRY_AFTER)?.to_str().ok()?.trim().parse::<u64>().ok()?;
    Some(Duration::from_secs(seconds))
}

/// A 4xx other than those about the moment (`outage_in`) names the request.
fn status_refuses(status: reqwest::StatusCode) -> bool {
    status.is_client_error() && outage_in(status, "").is_none()
}

/// Pairing is a person waiting at the screen, so it always goes through.
fn always_asked(path: &str) -> bool {
    matches!(path, "bridge:confirmPairing" | "bridge:resumePairing")
}

async fn mutation<T: for<'de> Deserialize<'de>>(
    deployment_url: &str,
    path: &str,
    args: serde_json::Value,
) -> anyhow::Result<T> {
    cloud_request(deployment_url, "mutation", path, args).await
}

async fn cloud_request<T: for<'de> Deserialize<'de>>(
    deployment_url: &str,
    kind: &str,
    path: &str,
    args: serde_json::Value,
) -> anyhow::Result<T> {
    cloud_request_within(deployment_url, kind, path, args, CLOUD_REQUEST_TIMEOUT).await
}

pub(crate) async fn cloud_request_within<T: for<'de> Deserialize<'de>>(
    deployment_url: &str,
    kind: &str,
    path: &str,
    args: serde_json::Value,
    timeout: Duration,
) -> anyhow::Result<T> {
    let leave = if always_asked(path) { None } else { Some(cloud_gate::admit(deployment_url)?) };
    CLOUD_CALLS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    count_call(path);
    let work = work_units(path, &args);
    let answer = cloud_request_inner(deployment_url, kind, path, args, timeout).await;
    match (answer.as_ref().err().and_then(|error| error.downcast_ref::<CloudUnavailable>()), leave) {
        (Some(why), Some(leave)) => leave.failed(why),
        (None, Some(leave)) => leave.answered(),
        (None, None) => cloud_gate::heard(deployment_url),
        (Some(_), None) => {}
    }
    let value = answer?;
    if work > 0 {
        CLOUD_WORK.fetch_add(work, std::sync::atomic::Ordering::Relaxed);
    }
    Ok(value)
}

/// Files this computer actually moved: a file sent up, a write landed, a change
/// reported. Spectra weighs calls against these, so a busy folder is not
/// mistaken for a computer stuck asking.
fn work_units(path: &str, args: &serde_json::Value) -> u64 {
    match path {
        "bridgeSync:commitPayloadUpload" | "bridgeSync:completeWrite" => 1,
        "bridgeSync:reportChanges" => args["changes"].as_array().map_or(0, |changes| changes.len() as u64),
        _ => 0,
    }
}

fn count_call(path: &str) {
    let mut calls = CLOUD_CALLS_BY_PATH.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    // Function names are a fixed set; the cap only guards against a surprise.
    if calls.len() < 64 || calls.contains_key(path) {
        *calls.entry(path.to_owned()).or_insert(0) += 1;
    }
}

async fn cloud_request_inner<T: for<'de> Deserialize<'de>>(
    deployment_url: &str,
    kind: &str,
    path: &str,
    args: serde_json::Value,
    timeout: Duration,
) -> anyhow::Result<T> {
    let response = cloud_client()?
        .post(format!(
            "{}/api/{kind}",
            deployment_url.trim_end_matches('/')
        ))
        .timeout(timeout)
        .json(&serde_json::json!({ "path": path, "format": "json", "args": args }))
        .send()
        .await
        .map_err(|error| {
            let phase = if error.is_timeout() {
                "timed out"
            } else if error.is_connect() {
                "could not connect"
            } else {
                "failed"
            };
            CloudUnavailable { outage: Outage::Down, message: format!("{path} request {phase}: {error}"), retry_after: None }
        })?;
    // Convex answers a function that threw with 560 and the usual error body.
    let status = response.status();
    let function_failed = status.as_u16() == CONVEX_FUNCTION_FAILED;
    let asked_to_wait = retry_after(response.headers());
    let body = response.text().await.map_err(|error| CloudUnavailable {
        outage: Outage::Down,
        message: format!("{path} response could not be read: {error}"),
        retry_after: None,
    })?;
    if !status.is_success() {
        if let Some(outage) = outage_in(status, &body) {
            return Err(CloudUnavailable { outage, message: format!("{path} returned an HTTP error: {status}"), retry_after: asked_to_wait }.into());
        }
        anyhow::ensure!(function_failed, "{path} returned an HTTP error: {status}");
    }
    if function_failed {
        let message = serde_json::from_str::<ConvexResponse<serde_json::Value>>(&body)
            .ok()
            .and_then(|response| response.error_message)
            .unwrap_or_else(|| format!("{path} failed"));
        return Err(CloudRefused(message).into());
    }
    // Not the cloud's own answer at all: a network's sign-in page, or a proxy's.
    let Ok(response) = serde_json::from_str::<ConvexResponse<serde_json::Value>>(&body) else {
        return Err(CloudUnavailable { outage: Outage::Down, message: format!("{path} was answered by something other than Spectra"), retry_after: None }.into());
    };
    if response.status != "success" {
        if let Some(message) = response.error_message.as_deref().filter(|message| cloud_gate::says_switched_off(message)) {
            return Err(CloudUnavailable { outage: Outage::Refused, message: message.to_owned(), retry_after: None }.into());
        }
        return Err(CloudRefused(
            response
                .error_message
                .unwrap_or_else(|| format!("{path} failed")),
        )
        .into());
    }
    let value = response
        .value
        .ok_or_else(|| anyhow::anyhow!("{path} returned no value"))?;
    serde_json::from_value(value).map_err(|error| anyhow::anyhow!("{path} returned an invalid response: {error}"))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredResource {
    pub local_resource_id: String,
    pub relative_path: String,
    pub size: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content_hash: Option<String>,
    pub native_format: String,
    /// When the file was last edited, in milliseconds: it takes its place in
    /// the Library by this, not by when it came in.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modified_at: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredRegistration {
    #[serde(default)]
    pub work_id: Option<String>,
    #[serde(default)]
    pub replica_id: Option<String>,
    #[serde(default)]
    pub revision: Option<String>,
    pub payload_hash: Option<String>,
    #[serde(default)]
    pub needs_payload: bool,
    #[serde(default)]
    pub skipped: bool,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiscoveryPageResponse {
    registrations: Vec<DiscoveredRegistration>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReportedChange {
    pub journal_id: String,
    pub resource_id: String,
    pub op: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub relative_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous_relative_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revision_before: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub native_format: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueuedChangeEnvelope {
    pub grant_id: String,
    pub mount_id: String,
    pub change: ReportedChange,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReportChangeResult {
    pub journal_id: String,
    pub state: String,
    #[serde(default)]
    pub replica_id: Option<String>,
    #[serde(default)]
    pub needs_payload: bool,
    #[serde(default)]
    pub error_code: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReportChangesResponse {
    results: Vec<ReportChangeResult>,
}

#[derive(Debug, Clone)]
pub struct DeliveredChange {
    pub item: QueueItem,
    pub envelope: QueuedChangeEnvelope,
    pub result: ReportChangeResult,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PayloadUploadIntent {
    deduplicated: bool,
    upload_url: Option<String>,
    payload_ref: Option<String>,
}

fn deserialize_claim_generation<'de, D>(deserializer: D) -> Result<Option<u64>, D::Error>
where
    D: Deserializer<'de>,
{
    let Some(number) = Option::<serde_json::Number>::deserialize(deserializer)? else {
        return Ok(None);
    };
    if let Some(integer) = number.as_u64() {
        return Ok(Some(integer));
    }
    let Some(value) = number.as_f64() else {
        return Err(serde::de::Error::custom(
            "claimGeneration must be a nonnegative integer",
        ));
    };
    if value.is_finite()
        && value >= 0.0
        && value.fract() == 0.0
        && value < 18_446_744_073_709_551_616.0
    {
        Ok(Some(value as u64))
    } else {
        Err(serde::de::Error::custom(
            "claimGeneration must be a nonnegative integer",
        ))
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaimedWrite {
    pub request_id: String,
    #[serde(default)]
    pub operation_id: Option<String>,
    pub replica_id: String,
    pub grant_id: String,
    pub local_resource_id: String,
    pub relative_path: String,
    pub base_revision: String,
    pub target_revision: String,
    pub content_hash: String,
    pub idempotency_key: String,
    #[serde(default, deserialize_with = "deserialize_claim_generation")]
    pub claim_generation: Option<u64>,
    #[serde(default)]
    pub claim_token: Option<String>,
    #[serde(default)]
    pub native_receipt: Option<serde_json::Value>,
    pub payload_url: String,
    /// `"changeset"` when the payload is a change set to apply (OneNote)
    /// rather than the bytes to write. Absent for files.
    #[serde(default)]
    pub write_mode: Option<String>,
}

impl ClaimedWrite {
    pub fn is_change_set(&self) -> bool {
        self.write_mode.as_deref() == Some("changeset")
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteCompletion {
    pub state: String,
    #[serde(default)]
    pub ignored: bool,
    #[serde(default)]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaimedFsRequest {
    pub request_id: String,
    pub grant_id: String,
    pub local_resource_id: String,
    pub kind: String,
    pub source_relative_path: String,
    pub target_relative_path: Option<String>,
    pub idempotency_key: String,
    #[serde(default)]
    pub base_revision: Option<String>,
    #[serde(default, deserialize_with = "deserialize_claim_generation")]
    pub claim_generation: Option<u64>,
    #[serde(default)]
    pub claim_token: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ReplicaMigrationPage {
    pub continue_cursor: Option<String>,
    pub is_done: bool,
    pub scanned: f64,
    pub missing: f64,
    pub inserted: f64,
    pub duplicates: f64,
    pub local_only: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AgentHubTicketResponse {
    url: Option<String>,
    ticket: Option<String>,
    account_id: String,
}

/// A short-lived ticket for this device's account, or nothing when the deployment has no hub.
pub async fn agent_hub_ticket(
    deployment_url: &str,
    credential: &str,
) -> anyhow::Result<Option<crate::agent_relay::HubTicket>> {
    let response: AgentHubTicketResponse = mutation(
        deployment_url,
        "bridgeSync:agentHubTicket",
        serde_json::json!({ "credential": credential }),
    )
    .await?;
    Ok(match (response.url, response.ticket) {
        (Some(url), Some(ticket)) => Some(crate::agent_relay::HubTicket { url, ticket, account_id: response.account_id }),
        _ => None,
    })
}

pub async fn migrate_cloud_replica_page(
    deployment_url: &str,
    credential: &str,
    cursor: Option<&str>,
    dry_run: bool,
) -> anyhow::Result<ReplicaMigrationPage> {
    let mut args = serde_json::json!({
        "credential": credential,
        "numItems": 100,
        "dryRun": dry_run,
    });
    if let Some(cursor) = cursor {
        args.as_object_mut()
            .expect("migration args are an object")
            .insert("cursor".into(), cursor.into());
    }
    mutation(deployment_url, "bridgeSync:migrateCloudReplicaPage", args).await
}

pub async fn register_mount(
    deployment_url: &str,
    credential: &str,
    root_label: &str,
    grant_id: &str,
    root_key: &str,
    scan_id: &str,
    file_count: usize,
    double_sync_risk: bool,
    owner_lock_paths: &[String],
    selected_file: Option<&str>,
    cloud_place: Option<&crate::cloud_drive::CloudPlace>,
) -> anyhow::Result<String> {
    let mut args = serde_json::json!({ "credential": credential, "rootLabel": root_label, "grantId": grant_id, "rootKey": root_key, "scanId": scan_id, "fileCount": file_count, "doubleSyncRisk": double_sync_risk, "ownerLockPaths": owner_lock_paths });
    if let Some(name) = selected_file {
        args["selectedFile"] = name.into();
    }
    let mut drive_key = false;
    if let Some(place) = cloud_place {
        args["cloudKey"] = place.key.as_str().into();
        if let Some(account) = &place.account {
            args["cloudAccount"] = account.as_str().into();
        }
        if let Some(key) = &place.drive_key {
            args["driveKey"] = key.as_str().into();
            drive_key = true;
        }
    }
    match mutation(deployment_url, "bridgeSync:registerMount", args.clone()).await {
        // A Spectra from before drive keys: the folder registers without one.
        Err(error) if drive_key && refuses_field(&error) => {
            if let Some(fields) = args.as_object_mut() {
                fields.remove("driveKey");
            }
            mutation(deployment_url, "bridgeSync:registerMount", args).await
        }
        result => result,
    }
}

/// Registers a OneNote notebook as a mount. Its pages are families, not files,
/// so it has no owner locks and no double-sync risk.
#[allow(clippy::too_many_arguments)]
pub async fn register_provider_mount(
    deployment_url: &str,
    credential: &str,
    provider: &str,
    root_label: &str,
    grant_id: &str,
    root_key: &str,
    scan_id: &str,
    family_count: usize,
) -> anyhow::Result<String> {
    let args = serde_json::json!({ "credential": credential, "provider": provider, "rootLabel": root_label, "grantId": grant_id, "rootKey": root_key, "scanId": scan_id, "fileCount": family_count, "doubleSyncRisk": false, "ownerLockPaths": Vec::<String>::new() });
    mutation(deployment_url, "bridgeSync:registerMount", args).await
}

/// A family someone opened in Spectra before this computer had exported it.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestedExport {
    pub replica_id: String,
    pub grant_id: String,
    pub local_resource_id: String,
    pub relative_path: String,
}

pub async fn claim_exports(
    deployment_url: &str,
    credential: &str,
) -> anyhow::Result<Vec<RequestedExport>> {
    #[derive(Deserialize)]
    struct Response {
        exports: Vec<RequestedExport>,
    }
    let response: Response = mutation(
        deployment_url,
        "bridgeSync:claimExports",
        serde_json::json!({ "credential": credential }),
    )
    .await?;
    Ok(response.exports)
}

pub async fn discover_resources_page(
    deployment_url: &str,
    credential: &str,
    mount_id: &str,
    resources: &[DiscoveredResource],
) -> anyhow::Result<Vec<DiscoveredRegistration>> {
    anyhow::ensure!(
        !resources.is_empty() && resources.len() <= 100,
        "discovery page must contain 1..=100 resources"
    );
    let response: DiscoveryPageResponse = mutation(
        deployment_url,
        "bridgeSync:discoverResourcesPage",
        serde_json::json!({
            "credential": credential,
            "mountId": mount_id,
            "resources": resources,
        }),
    )
    .await?;
    anyhow::ensure!(
        response.registrations.len() == resources.len(),
        "discovery page response length did not match the request"
    );
    Ok(response.registrations)
}

pub async fn report_changes(
    deployment_url: &str,
    credential: &str,
    mount_id: &str,
    changes: &[ReportedChange],
) -> anyhow::Result<Vec<ReportChangeResult>> {
    anyhow::ensure!(
        !changes.is_empty() && changes.len() <= 100,
        "change batch must contain 1..=100 changes"
    );
    let response: ReportChangesResponse = mutation(
        deployment_url,
        "bridgeSync:reportChanges",
        serde_json::json!({
            "credential": credential,
            "mountId": mount_id,
            "changes": changes,
        }),
    )
    .await?;
    Ok(response.results)
}

/// Tells the cloud these files are gone from the folder. Only they are touched:
/// a pass over a folder where nothing went missing writes nothing.
/// Pages of a notebook no longer chosen to sync: Spectra puts its copy in the bin.
pub async fn report_left_out_resources(
    deployment_url: &str,
    credential: &str,
    mount_id: &str,
    local_resource_ids: &[String],
) -> anyhow::Result<()> {
    let _: serde_json::Value = mutation(
        deployment_url,
        "bridgeSync:reportMissingResources",
        serde_json::json!({
            "credential": credential,
            "mountId": mount_id,
            "localResourceIds": local_resource_ids,
            "leftOut": true,
        }),
    )
    .await?;
    Ok(())
}

pub async fn report_missing_resources(
    deployment_url: &str,
    credential: &str,
    mount_id: &str,
    local_resource_ids: &[String],
) -> anyhow::Result<()> {
    let _: serde_json::Value = mutation(
        deployment_url,
        "bridgeSync:reportMissingResources",
        serde_json::json!({
            "credential": credential,
            "mountId": mount_id,
            "localResourceIds": local_resource_ids,
        }),
    )
    .await?;
    Ok(())
}

/// The largest native package the cloud accepts (`bridgeSync.beginPayloadUpload`).
pub const MAX_NATIVE_PAYLOAD_BYTES: u64 = 100 * 1024 * 1024;

/// Bytes already in Spectra's storage, not yet bound to anything: a fresh
/// upload (`storage_id` in Convex storage, or `receipt`, the blob Worker's
/// signed word for bytes it put in R2) or a payload the account already keeps
/// (`payload_ref`). A change-set write hands this to `completeWrite`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StagedPayload {
    pub hash: String,
    pub bytes: u64,
    pub media_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub storage_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub receipt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payload_ref: Option<String>,
}

/// Where an upload's bytes landed, from the storage's own answer: a Convex
/// storage id, or a receipt from the blob Worker (R2).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StoredUpload {
    Convex(String),
    Blob(String),
}

impl StoredUpload {
    /// Reads either answer; anything else is an upload that did not land.
    pub fn from_answer(answer: &serde_json::Value) -> anyhow::Result<Self> {
        if let Some(receipt) = answer.get("receipt").and_then(|value| value.as_str()) {
            return Ok(Self::Blob(receipt.to_owned()));
        }
        answer
            .get("storageId")
            .and_then(|value| value.as_str())
            .map(|id| Self::Convex(id.to_owned()))
            .ok_or_else(|| anyhow::anyhow!("storage answered without a storage id or receipt"))
    }

    /// The field Spectra reads it from, for `record*`/`commit*` calls.
    pub fn put_into(&self, args: &mut serde_json::Value) {
        match self {
            Self::Convex(id) => args["storageId"] = id.clone().into(),
            Self::Blob(receipt) => args["receipt"] = receipt.clone().into(),
        }
    }
}

/// Asks for an upload address that may be the blob Worker's (`blobs: true`).
/// A Spectra from before R2 uploads refuses the field; it is asked again
/// without it and hands out a Convex storage address, as before.
pub(crate) async fn mutation_with_blobs<T: for<'de> Deserialize<'de>>(
    deployment_url: &str,
    path: &str,
    mut args: serde_json::Value,
) -> anyhow::Result<T> {
    args["blobs"] = true.into();
    match mutation(deployment_url, path, args.clone()).await {
        Err(error) if refuses_field(&error) => {
            if let Some(fields) = args.as_object_mut() {
                fields.remove("blobs");
            }
            mutation(deployment_url, path, args).await
        }
        other => other,
    }
}

/// Puts the bytes in storage without telling the replica about them.
pub async fn stage_payload(
    deployment_url: &str,
    credential: &str,
    replica_id: &str,
    bytes: Vec<u8>,
    hash: &str,
    media_type: &str,
) -> anyhow::Result<StagedPayload> {
    let size = bytes.len() as u64;
    anyhow::ensure!(
        size <= MAX_NATIVE_PAYLOAD_BYTES,
        "payload exceeds the 100 MB safety ceiling"
    );
    if uploads::held(hash, size).is_some() {
        return Err(UploadHeld.into());
    }
    let asked: anyhow::Result<PayloadUploadIntent> = mutation_with_blobs(
        deployment_url,
        "bridgeSync:beginPayloadUpload",
        serde_json::json!({
            "credential": credential,
            "replicaId": replica_id,
            "hash": hash,
            "bytes": bytes.len(),
            "mediaType": media_type,
        }),
    )
    .await;
    let intent = match asked {
        Ok(intent) => intent,
        Err(error) => {
            if let Some(CloudRefused(message)) = error.downcast_ref() {
                uploads::turned_away(hash, size, message);
            }
            return Err(error);
        }
    };
    let mut staged = StagedPayload {
        hash: hash.to_owned(),
        bytes: size,
        media_type: media_type.to_owned(),
        storage_id: None,
        receipt: None,
        payload_ref: None,
    };
    if intent.deduplicated {
        staged.payload_ref = Some(
            intent
                .payload_ref
                .ok_or_else(|| anyhow::anyhow!("deduplicated payload had no reference"))?,
        );
        return Ok(staged);
    }
    let upload_url = intent
        .upload_url
        .ok_or_else(|| anyhow::anyhow!("payload upload URL missing"))?;
    match send_bytes(&upload_url, bytes, media_type).await {
        Ok(StoredUpload::Convex(id)) => staged.storage_id = Some(id),
        Ok(StoredUpload::Blob(receipt)) => staged.receipt = Some(receipt),
        Err(error) => {
            uploads::sent_in_vain(hash);
            return Err(error);
        }
    }
    Ok(staged)
}

async fn send_bytes(upload_url: &str, bytes: Vec<u8>, media_type: &str) -> anyhow::Result<StoredUpload> {
    let response = cloud_client()?
        .post(upload_url)
        .timeout(crate::retry::bridge_payload_transfer_timeout(bytes.len() as u64))
        .header(reqwest::header::CONTENT_TYPE, media_type)
        .body(bytes)
        .send()
        .await?;
    if status_refuses(response.status()) {
        return Err(CloudRefused(format!(
            "storage refused the upload ({})",
            response.status()
        ))
        .into());
    }
    let stored: serde_json::Value = response.error_for_status()?.json().await?;
    StoredUpload::from_answer(&stored)
}

/// These bytes wait (`uploads`): nothing was asked of the cloud.
#[derive(Debug)]
pub struct UploadHeld;

impl std::fmt::Display for UploadHeld {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("this file waits before its bytes are sent again")
    }
}

impl std::error::Error for UploadHeld {}

/// Whether a failed upload is over for this version of the file: Spectra
/// said no to these exact bytes, not to the moment or the account.
pub fn upload_is_over(error: &anyhow::Error) -> bool {
    error.downcast_ref::<CloudRefused>().is_some_and(|CloudRefused(message)| !uploads::refused_for_now(message))
}

/// Whether bytes can be what their media type says. Office files and Spectra
/// packages are zip archives, so anything else (as ransomware leaves them)
/// can't be opened. An empty file is a new one Windows just made.
pub fn bytes_open_as(media_type: &str, bytes: &[u8]) -> bool {
    let zipped = media_type.starts_with("application/vnd.openxmlformats-officedocument.")
        || media_type.starts_with("application/vnd.ms-")
        || media_type.ends_with("+zip");
    !zipped || bytes.is_empty() || bytes.starts_with(b"PK\x03\x04") || bytes.starts_with(b"PK\x05\x06")
}

pub async fn upload_resource_payload(
    deployment_url: &str,
    credential: &str,
    replica_id: &str,
    bytes: Vec<u8>,
    hash: &str,
    media_type: &str,
) -> anyhow::Result<String> {
    if !bytes_open_as(media_type, &bytes) {
        // Spectra keeps the version that opens; telling it lets many at once be
        // held and said. A server from before this simply isn't told.
        let _ = mutation::<serde_json::Value>(
            deployment_url,
            "bridgeSync:noteUnreadable",
            serde_json::json!({ "credential": credential, "replicaId": replica_id, "hash": hash }),
        )
        .await;
        return Err(CloudRefused(
            "This version of the file can't be opened, so Spectra kept the last one that opens.".into(),
        )
        .into());
    }
    let size = bytes.len();
    // Stored by the last try, which then couldn't tell Spectra: only that is left.
    let staged = match uploads::staged(replica_id, hash) {
        Some(staged) => staged,
        None => stage_payload(deployment_url, credential, replica_id, bytes, hash, media_type).await?,
    };
    let mut args = serde_json::json!({
        "credential": credential,
        "replicaId": replica_id,
        "hash": hash,
        "bytes": size,
        "mediaType": media_type,
    });
    if let Some(storage_id) = &staged.storage_id {
        args["storageId"] = storage_id.as_str().into();
    }
    if let Some(receipt) = &staged.receipt {
        args["receipt"] = receipt.as_str().into();
    }
    if let Some(payload_ref) = &staged.payload_ref {
        args["payloadRef"] = payload_ref.as_str().into();
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct CommittedPayload {
        payload_ref: String,
    }
    match mutation::<CommittedPayload>(deployment_url, "bridgeSync:commitPayloadUpload", args).await {
        Ok(committed) => {
            uploads::arrived(hash);
            Ok(committed.payload_ref)
        }
        Err(error) => {
            if cloud_gate::is_unavailable(&error) {
                uploads::keep_staged(replica_id, staged);
            }
            Err(error)
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaimedPayloadUpload {
    pub replica_id: String,
    pub grant_id: String,
    pub local_resource_id: String,
    pub relative_path: String,
    pub native_format: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PayloadUploadPage {
    pub request: Option<ClaimedPayloadUpload>,
    #[serde(default)]
    pub has_more: bool,
}

/// What Spectra has for this computer, asked for in one call instead of one
/// for each kind of work. The kinds are taken in the order the methods stand
/// here; what the answer brings is handed to the one it belongs to, and the
/// ones before it learn that nothing waits for them. A Spectra from before
/// `claimWork` is asked for each kind on its own, as before.
pub struct WorkClaims<'a> {
    deployment: &'a str,
    credential: &'a str,
    next: Option<ClaimedWork>,
    /// Nothing waits from this kind on.
    none_from: usize,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum ClaimedWork {
    Structure { request: ClaimedFsRequest },
    Folder { request: ClaimedFolderOp },
    Payload(PayloadUploadPage),
    Write { request: Box<ClaimedWrite> },
}

impl ClaimedWork {
    fn place(&self) -> usize {
        match self {
            Self::Structure { .. } => 0,
            Self::Folder { .. } => 1,
            Self::Payload(_) => 2,
            Self::Write { .. } => 3,
        }
    }
}

const WORK_KINDS: [&str; 4] = ["structure", "folder", "payload", "write"];
/// How long a Spectra without `claimWork` is believed to be without it.
const CLAIM_WORK_MISSING_FOR: Duration = Duration::from_secs(6 * 60 * 60);
static CLAIM_WORK_MISSING: std::sync::Mutex<BTreeMap<String, Instant>> = std::sync::Mutex::new(BTreeMap::new());

/// Spectra's own words start with a CODE; in production a function that isn't
/// there, or an argument it doesn't know, reads only "Server Error".
fn may_be_missing(error: &anyhow::Error) -> bool {
    error.downcast_ref::<CloudRefused>().is_some_and(|CloudRefused(message)| {
        let code = message.split(':').next().unwrap_or_default().trim();
        code.is_empty() || !code.chars().all(|letter| letter.is_ascii_uppercase() || letter.is_ascii_digit() || letter == '_')
    })
}

impl<'a> WorkClaims<'a> {
    pub fn new(deployment: &'a str, credential: &'a str) -> Self {
        Self { deployment, credential, next: None, none_from: WORK_KINDS.len() }
    }

    /// Claims the next work of this kind or a later one. False when this kind
    /// must be asked for on its own.
    async fn look(&mut self, place: usize) -> anyhow::Result<bool> {
        let missing = || CLAIM_WORK_MISSING.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if missing().get(self.deployment).is_some_and(|since| since.elapsed() < CLAIM_WORK_MISSING_FOR) {
            return Ok(false);
        }
        if self.next.is_some() || place >= self.none_from {
            return Ok(true);
        }
        let answer: serde_json::Value = match mutation(
            self.deployment,
            "bridgeSync:claimWork",
            serde_json::json!({ "credential": self.credential, "want": &WORK_KINDS[place..] }),
        )
        .await
        {
            Ok(answer) => answer,
            Err(error) if may_be_missing(&error) => {
                missing().insert(self.deployment.to_owned(), Instant::now());
                return Ok(false);
            }
            Err(error) => return Err(error),
        };
        if answer["kind"].is_null() {
            self.none_from = place;
        } else {
            self.next = Some(serde_json::from_value(answer).map_err(|error| anyhow::anyhow!("bridgeSync:claimWork returned an invalid response: {error}"))?);
        }
        Ok(true)
    }

    fn take(&mut self, place: usize) -> Option<ClaimedWork> {
        self.next.take_if(|work| work.place() == place)
    }

    pub async fn structure(&mut self) -> anyhow::Result<Option<ClaimedFsRequest>> {
        if !self.look(0).await? {
            return claim_fs_request(self.deployment, self.credential).await;
        }
        Ok(self.take(0).and_then(|work| match work {
            ClaimedWork::Structure { request } => Some(request),
            _ => None,
        }))
    }

    pub async fn folder(&mut self) -> anyhow::Result<Option<ClaimedFolderOp>> {
        if !self.look(1).await? {
            return match claim_folder_op(self.deployment, self.credential).await {
                // A Spectra from before folder changes has none to hand out.
                Err(error) if may_be_missing(&error) => Ok(None),
                other => other,
            };
        }
        Ok(self.take(1).and_then(|work| match work {
            ClaimedWork::Folder { request } => Some(request),
            _ => None,
        }))
    }

    pub async fn payload(&mut self) -> anyhow::Result<PayloadUploadPage> {
        if !self.look(2).await? {
            return claim_pending_payload_upload(self.deployment, self.credential).await;
        }
        Ok(match self.take(2) {
            Some(ClaimedWork::Payload(page)) => page,
            _ => PayloadUploadPage { request: None, has_more: false },
        })
    }

    pub async fn write(&mut self) -> anyhow::Result<Option<ClaimedWrite>> {
        if !self.look(3).await? {
            return claim_write(self.deployment, self.credential).await;
        }
        Ok(self.take(3).and_then(|work| match work {
            ClaimedWork::Write { request } => Some(*request),
            _ => None,
        }))
    }
}

pub async fn claim_pending_payload_upload(
    deployment_url: &str,
    credential: &str,
) -> anyhow::Result<PayloadUploadPage> {
    mutation(
        deployment_url,
        "bridgeSync:claimPendingPayloadUpload",
        serde_json::json!({ "credential": credential }),
    )
    .await
}

pub async fn claim_write(
    deployment_url: &str,
    credential: &str,
) -> anyhow::Result<Option<ClaimedWrite>> {
    #[derive(Deserialize)]
    struct ClaimWriteResponse {
        request: Option<ClaimedWrite>,
    }
    let response: ClaimWriteResponse = mutation(
        deployment_url,
        "bridgeSync:claimWrite",
        serde_json::json!({ "credential": credential }),
    )
    .await?;
    Ok(response.request)
}

pub async fn refresh_write_claim(
    deployment_url: &str,
    credential: &str,
    request: &ClaimedWrite,
) -> anyhow::Result<bool> {
    #[derive(Deserialize)]
    struct Response {
        valid: bool,
    }
    let mut args = serde_json::json!({ "credential": credential, "requestId": request.request_id });
    if let Some(generation) = request.claim_generation {
        args["claimGeneration"] = generation.into();
    }
    if let Some(token) = request.claim_token.as_deref() {
        args["claimToken"] = token.into();
    }
    let result: Response = mutation(deployment_url, "bridgeSync:refreshWriteClaim", args).await?;
    Ok(result.valid)
}

pub async fn complete_write(
    deployment_url: &str,
    credential: &str,
    request_id: &str,
    outcome: &str,
    actual_revision: Option<&str>,
    error: Option<(&str, &str)>,
) -> anyhow::Result<WriteCompletion> {
    complete_write_with_claim(
        deployment_url,
        credential,
        request_id,
        outcome,
        actual_revision,
        error,
        None,
        None,
        None,
    )
    .await
}

pub async fn complete_write_with_claim(
    deployment_url: &str,
    credential: &str,
    request_id: &str,
    outcome: &str,
    actual_revision: Option<&str>,
    error: Option<(&str, &str)>,
    claim_generation: Option<u64>,
    claim_token: Option<&str>,
    readback: Option<&StagedPayload>,
) -> anyhow::Result<WriteCompletion> {
    let mut args = serde_json::json!({
        "credential": credential,
        "requestId": request_id,
        "outcome": outcome,
    });
    if let Some(readback) = readback {
        args["readback"] = serde_json::to_value(readback)?;
    }
    let object = args
        .as_object_mut()
        .expect("complete write args are an object");
    if let Some(actual_revision) = actual_revision {
        object.insert("actualRevision".into(), actual_revision.into());
    }
    if let Some((code, message)) = error {
        object.insert("errorCode".into(), code.into());
        object.insert(
            "errorMessage".into(),
            message.chars().take(500).collect::<String>().into(),
        );
    }
    if let Some(claim_generation) = claim_generation {
        args.as_object_mut()
            .expect("complete write args are an object")
            .insert("claimGeneration".into(), claim_generation.into());
    }
    if let Some(claim_token) = claim_token {
        args.as_object_mut()
            .expect("complete write args are an object")
            .insert("claimToken".into(), claim_token.into());
    }
    mutation(deployment_url, "bridgeSync:completeWrite", args).await
}

pub async fn claim_fs_request(
    deployment_url: &str,
    credential: &str,
) -> anyhow::Result<Option<ClaimedFsRequest>> {
    #[derive(Deserialize)]
    struct Response {
        request: Option<ClaimedFsRequest>,
    }
    let response: Response = mutation(
        deployment_url,
        "bridgeStructure:claim",
        serde_json::json!({ "credential": credential, "supportsFencing": true }),
    )
    .await?;
    Ok(response.request)
}

pub async fn complete_fs_request(
    deployment_url: &str,
    credential: &str,
    request_id: &str,
    outcome: &str,
    actual_relative_path: Option<&str>,
    error: Option<(&str, &str)>,
) -> anyhow::Result<()> {
    complete_fs_request_with_claim(
        deployment_url,
        credential,
        request_id,
        outcome,
        actual_relative_path,
        error,
        None,
        None,
    )
    .await?;
    Ok(())
}

pub async fn complete_fs_request_with_claim(
    deployment_url: &str,
    credential: &str,
    request_id: &str,
    outcome: &str,
    actual_relative_path: Option<&str>,
    error: Option<(&str, &str)>,
    claim_generation: Option<u64>,
    claim_token: Option<&str>,
) -> anyhow::Result<WriteCompletion> {
    let mut args = serde_json::json!({ "credential": credential, "requestId": request_id, "outcome": outcome });
    let object = args.as_object_mut().unwrap();
    if let Some(path) = actual_relative_path {
        object.insert("actualRelativePath".into(), path.into());
    }
    if let Some(generation) = claim_generation {
        object.insert("claimGeneration".into(), generation.into());
    }
    if let Some(token) = claim_token {
        object.insert("claimToken".into(), token.into());
    }
    if let Some((code, message)) = error {
        object.insert("errorCode".into(), code.into());
        object.insert(
            "errorMessage".into(),
            message.chars().take(500).collect::<String>().into(),
        );
    }
    mutation(deployment_url, "bridgeStructure:complete", args).await
}

pub async fn refresh_structure_claim(
    deployment_url: &str,
    credential: &str,
    request: &ClaimedFsRequest,
) -> anyhow::Result<bool> {
    #[derive(Deserialize)]
    struct Response {
        valid: bool,
    }
    let mut args = serde_json::json!({ "credential": credential, "requestId": request.request_id });
    if let Some(generation) = request.claim_generation {
        args["claimGeneration"] = generation.into();
    }
    if let Some(token) = request.claim_token.as_deref() {
        args["claimToken"] = token.into();
    }
    let result: Response = mutation(deployment_url, "bridgeStructure:refreshClaim", args).await?;
    Ok(result.valid)
}

pub async fn detach_mount(
    deployment_url: &str,
    credential: &str,
    grant_id: &str,
) -> anyhow::Result<bool> {
    mutation(
        deployment_url,
        "bridgeSync:detachGrant",
        serde_json::json!({ "credential": credential, "grantId": grant_id }),
    )
    .await
}

pub async fn set_mount_availability(
    deployment_url: &str,
    credential: &str,
    grant_id: &str,
    available: bool,
) -> anyhow::Result<()> {
    let _: serde_json::Value = mutation(deployment_url, "bridgeSync:setMountAvailability", serde_json::json!({ "credential": credential, "grantId": grant_id, "available": available })).await?;
    Ok(())
}

pub async fn exchange_pairing(
    deployment_url: &str,
    offer: &PairingOffer,
    device_name: &str,
    installation_id: &str,
) -> anyhow::Result<PairingExchange> {
    mutation(
        deployment_url,
        "bridge:confirmPairing",
        serde_json::json!({
                "challenge": offer.challenge, "shortCode": offer.short_code,
                "installationId": installation_id,
                "deviceName": device_name, "platform": std::env::consts::OS,
                "appVersion": crate::app_version(), "protocolVersion": crate::PROTOCOL_VERSION
        }),
    )
    .await
}

pub async fn resume_pairing(
    deployment_url: &str,
    credential: &str,
    offer: &PairingOffer,
    device_name: &str,
    installation_id: &str,
) -> anyhow::Result<PairingResume> {
    mutation(
        deployment_url,
        "bridge:resumePairing",
        serde_json::json!({
            "credential": credential,
            "challenge": offer.challenge,
            "shortCode": offer.short_code,
            "installationId": installation_id,
            "deviceName": device_name,
            "platform": std::env::consts::OS,
            "appVersion": crate::app_version(),
            "protocolVersion": crate::PROTOCOL_VERSION
        }),
    )
    .await
}

/// What this computer tells Spectra about itself, so other devices can show
/// it: whether syncing is paused, how many folders it serves, the problem it
/// has (a stable code, worded by Spectra) and when it last finished a pass.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct DeviceHealthReport {
    pub paused: bool,
    pub folders: usize,
    pub problem: Option<String>,
    /// The folder the problem is about, as the person names it.
    pub problem_folder: Option<String>,
    pub last_sync_at: Option<u64>,
    /// What else this computer can sync besides files (OneNote). Only a
    /// Bridge that knows providers sends them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub providers: Vec<ProviderAvailability>,
    /// The version of Codex and Claude Code here and how an update goes, so
    /// every open page hears of a change at once.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub programs: Vec<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderAvailability {
    pub key: String,
    pub available: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

/// Calls this process made to Spectra's cloud, not yet counted in a health report.
static CLOUD_CALLS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
/// Files moved since the last health report (see `work_units`).
static CLOUD_WORK: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
/// The same calls by function, so a computer asking too much says what it asks.
static CLOUD_CALLS_BY_PATH: std::sync::Mutex<BTreeMap<String, u64>> = std::sync::Mutex::new(BTreeMap::new());

/// The most-called functions since the last report, most first. The others
/// stay counted, and go once they are among the most called.
fn take_calls_by_path() -> Vec<(String, u64)> {
    let taken = std::mem::take(&mut *CLOUD_CALLS_BY_PATH.lock().unwrap_or_else(std::sync::PoisonError::into_inner));
    let mut calls: Vec<(String, u64)> = taken.into_iter().collect();
    calls.sort_by(|left, right| right.1.cmp(&left.1).then_with(|| left.0.cmp(&right.0)));
    put_back_calls_by_path(&calls.split_off(calls.len().min(HEALTH_CALL_PATHS)));
    calls
}

fn put_back_calls_by_path(calls: &[(String, u64)]) {
    let mut counted = CLOUD_CALLS_BY_PATH.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    for (path, times) in calls {
        *counted.entry(path.clone()).or_insert(0) += times;
    }
}

const HEALTH_CALL_PATHS: usize = 8;

/// Sends the report with how many calls this computer made since the last
/// one, so Spectra can see a computer that asks far more than it should.
pub async fn report_health(
    deployment_url: &str,
    credential: &str,
    report: &DeviceHealthReport,
) -> anyhow::Result<String> {
    use std::sync::atomic::Ordering;
    let calls = CLOUD_CALLS.swap(0, Ordering::Relaxed);
    let work = CLOUD_WORK.swap(0, Ordering::Relaxed);
    let by_path = take_calls_by_path();
    let mut args = health_args(credential, report);
    args["calls"] = calls.into();
    let mut counted = args.clone();
    counted["work"] = work.into();
    counted["callsByPath"] = by_path
        .iter()
        .map(|(path, calls)| serde_json::json!({ "path": path, "calls": calls }))
        .collect::<Vec<_>>()
        .into();
    // Each older Spectra refuses a field it does not know: step down until one is taken.
    let mut newest = counted.clone();
    if !report.programs.is_empty() {
        newest["programs"] = report.programs.clone().into();
    }
    let mut sent = mutation(deployment_url, "bridge:reportHealth", newest).await;
    if !report.programs.is_empty() && matches!(&sent, Err(error) if refuses_field(error)) {
        sent = mutation(deployment_url, "bridge:reportHealth", counted).await;
    }
    if matches!(&sent, Err(error) if refuses_field(error)) {
        sent = mutation(deployment_url, "bridge:reportHealth", args).await;
    }
    if matches!(&sent, Err(error) if refuses_field(error)) {
        sent = mutation(deployment_url, "bridge:reportHealth", health_args(credential, report)).await;
    }
    if sent.is_err() {
        CLOUD_CALLS.fetch_add(calls, Ordering::Relaxed);
        CLOUD_WORK.fetch_add(work, Ordering::Relaxed);
        put_back_calls_by_path(&by_path);
    }
    sent
}

/// This computer is leaving: Spectra forgets it, as if it were removed on the
/// Devices page. A Spectra too old to know the call refuses it; that is fine,
/// as the key is forgotten here either way.
pub async fn disconnect_self(deployment_url: &str, credential: &str) -> anyhow::Result<()> {
    let _: serde_json::Value = mutation(
        deployment_url,
        "bridge:disconnectSelf",
        serde_json::json!({ "credential": credential }),
    )
    .await?;
    Ok(())
}

/// Explicit legacy migration only; normal editing never needs this cloud read.
pub async fn owned_stored_works(
    deployment_url: &str,
    credential: &str,
    account_id: &str,
    artifact_ids: &[String],
) -> anyhow::Result<Vec<String>> {
    anyhow::ensure!(!account_id.is_empty() && artifact_ids.len() <= 100, "Stored-work ownership needs an account and at most 100 ids");
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Proof { account_id: String, artifact_ids: Vec<String> }
    let proof: Proof = cloud_request(deployment_url, "query", "bridgeSync:ownedStoredWorks", serde_json::json!({
        "credential": credential, "artifactIds": artifact_ids,
    })).await?;
    anyhow::ensure!(proof.account_id == account_id, "The stored-work account changed. Try again.");
    anyhow::ensure!(proof.artifact_ids.iter().all(|id| artifact_ids.contains(id)), "Stored-work ownership returned an unrequested id");
    Ok(proof.artifact_ids)
}

/// Convex optional arguments are absent, never null.
/// Convex refusing an argument it has no validator for.
pub(crate) fn refuses_field(error: &anyhow::Error) -> bool {
    let message = error.to_string();
    message.contains("extra field") || message.contains("ArgumentValidationError")
}

fn health_args(credential: &str, report: &DeviceHealthReport) -> serde_json::Value {
    let mut args = serde_json::json!({
        "credential": credential,
        "paused": report.paused,
        "folders": report.folders,
        "appVersion": crate::app_version(),
    });
    if let Some(problem) = &report.problem {
        args["problem"] = problem.clone().into();
    }
    if let Some(folder) = &report.problem_folder {
        args["problemFolder"] = folder.clone().into();
    }
    if let Some(last_sync_at) = report.last_sync_at {
        args["lastSyncAt"] = last_sync_at.into();
    }
    if !report.providers.is_empty() {
        args["providers"] = serde_json::to_value(&report.providers).unwrap_or_default();
    }
    args
}

/// A lock/unlock report has no content hash. Comparing it to the stored hash
/// would mark every Word-open event as superseded and Convex would never hear
/// that the file is held.
pub fn queued_change_still_current(
    change: &ReportedChange,
    resource: Option<&ResourceRecord>,
) -> bool {
    let Some(resource) = resource else {
        return false;
    };
    match change.op.as_str() {
        "unavailable" => !resource.available,
        "locked" | "unlocked" => {
            resource.available
                && change
                    .relative_path
                    .as_deref()
                    .map(|path| path == resource.path_key)
                    .unwrap_or(true)
        }
        _ => {
            resource.available
                && change.relative_path.as_deref() == Some(resource.path_key.as_str())
                && change.hash.as_deref() == resource.content_hash.as_deref()
        }
    }
}

pub async fn drain_cloud_queue(
    journal: &Journal,
    deployment_url: &str,
    credential: &str,
) -> anyhow::Result<Vec<DeliveredChange>> {
    Ok(drain_cloud_queue_holding(journal, deployment_url, credential, &HashSet::new()).await?.delivered)
}

/// How long a change whose bytes wait, or that met a cloud that can't be used,
/// goes before it is looked at again. Waits are cut short when the cloud is back.
const UPLOAD_RECHECK: Duration = Duration::from_secs(15 * 60);
const OUTAGE_RECHECK: Duration = Duration::from_secs(5);
/// Tries at a change Spectra refuses by itself before it is set aside: about an hour.
const REFUSED_TRIES: u32 = 12;
/// This many changes refused one after another is Spectra refusing anything, so the rest just wait.
const REFUSES_ANYTHING: u32 = 3;

/// Whether the cloud refused what a change says, rather than this computer or its folder.
fn names_a_change(error: &anyhow::Error) -> bool {
    error.downcast_ref::<CloudRefused>().is_some_and(|CloudRefused(message)| !uploads::refused_for_now(message))
}

/// How long a change from a paused folder waits before it is looked at again.
pub const PAUSED_FOLDER_RECHECK: Duration = Duration::from_secs(15);

/// What one drain of the queue came to.
#[derive(Debug, Default)]
pub struct DrainedChanges {
    /// Taken by the cloud, which may now want the bytes.
    pub delivered: Vec<DeliveredChange>,
    /// Declined by the cloud, each with why.
    pub declined: Vec<(QueuedChangeEnvelope, String)>,
    /// Why some changes could not be told and wait: `MOUNT_NOT_ACTIVE` when
    /// Spectra no longer knows their folder.
    pub waiting: Option<String>,
}

/// Drains outbound changes, keeping those of paused folders (by local grant)
/// in the journal untouched until the folder resumes.
pub async fn drain_cloud_queue_holding(
    journal: &Journal,
    deployment_url: &str,
    credential: &str,
    paused_grants: &HashSet<String>,
) -> anyhow::Result<DrainedChanges> {
    let mut grouped = BTreeMap::<String, Vec<(QueueItem, QueuedChangeEnvelope)>>::new();
    for item in journal.due_queue(100)? {
        if !paused_grants.is_empty()
            && serde_json::from_str::<QueuedChangeEnvelope>(&item.payload)
                .is_ok_and(|envelope| paused_grants.contains(&envelope.grant_id))
        {
            journal.defer_queue(item.id, PAUSED_FOLDER_RECHECK)?;
            continue;
        }
        // Spectra knows of this change, and its bytes wait: nothing to ask yet.
        if item.attempts > 0
            && let Ok(envelope) = serde_json::from_str::<QueuedChangeEnvelope>(&item.payload)
            && let Some(hash) = envelope.change.hash.as_deref()
            && let Some(wait) = uploads::held(hash, envelope.change.size.unwrap_or_default())
        {
            journal.defer_queue(item.id, wait.min(UPLOAD_RECHECK))?;
            continue;
        }
        if item.direction != "outbound-change" {
            journal.fail_queue(
                &item,
                "unknown-queue-direction",
                "Unsupported outbound journal entry",
            )?;
            continue;
        }
        match serde_json::from_str::<QueuedChangeEnvelope>(&item.payload) {
            Ok(envelope) => {
                let current = journal.resource_by_id(&envelope.change.resource_id)?;
                let still_current = queued_change_still_current(&envelope.change, current.as_ref());
                if !still_current {
                    journal.fail_queue(
                        &item,
                        "change-superseded",
                        "A newer local file event replaced this queued change",
                    )?;
                    continue;
                }
                grouped
                    .entry(envelope.mount_id.clone())
                    .or_default()
                    .push((item, envelope));
            }
            Err(error) => journal.fail_queue(
                &item,
                "invalid-queued-change",
                &error.to_string().chars().take(500).collect::<String>(),
            )?,
        }
    }
    let mut drained = DrainedChanges::default();
    let mut batches = grouped.into_iter().collect::<std::collections::VecDeque<_>>();
    // Changes refused on their own with none taken yet: then it isn't about them.
    let mut refused_alone = 0;
    while let Some((mount_id, mut batch)) = batches.pop_front() {
        let changes = batch
            .iter()
            .map(|(_, envelope)| envelope.change.clone())
            .collect::<Vec<_>>();
        let results = match report_changes(deployment_url, credential, &mount_id, &changes).await {
            Ok(results) => results,
            // The cloud can't be used: every change stays as it is, and
            // nothing is said against any of them.
            Err(error) if cloud_gate::is_unavailable(&error) => {
                let wait = cloud_gate::closed_for(deployment_url).unwrap_or_default().clamp(OUTAGE_RECHECK, UPLOAD_RECHECK);
                for (item, _) in batches.iter().flat_map(|(_, batch)| batch).chain(&batch) {
                    journal.postpone_queue(item.id, wait)?;
                }
                drained.waiting = Some(error.to_string());
                break;
            }
            // One change Spectra can't take doesn't hold up the others: halve
            // until it stands alone.
            Err(error) if batch.len() > 1 && refused_alone < REFUSES_ANYTHING && names_a_change(&error) => {
                let rest = batch.split_off(batch.len() / 2);
                batches.push_front((mount_id.clone(), rest));
                batches.push_front((mount_id, batch));
                continue;
            }
            Err(error) => {
                let message = error.to_string();
                if batch.len() == 1 && names_a_change(&error) {
                    refused_alone += 1;
                }
                // Set aside, not lost: the next look at the whole folder finds
                // the file unsent. A deletion has no such second chance and waits on.
                if batch.len() == 1 && names_a_change(&error) && batch[0].0.attempts >= REFUSED_TRIES && batch[0].1.change.op != "unavailable" {
                    let (item, envelope) = batch.remove(0);
                    journal.fail_queue(&item, "change-refused", &message.chars().take(500).collect::<String>())?;
                    drained.declined.push((envelope, "change-refused".into()));
                    continue;
                }
                for (item, _) in &batch {
                    journal.retry_queue(
                        item.id,
                        Backoff::delay_for_attempt(item.attempts, &item.op_id),
                    )?;
                }
                // Cloud mount revoked/detached while local grant still looks Ready.
                // Surface so the app loop can re-run registerMount via sync_grant
                // instead of silently backing off forever under "Changes queued safely".
                if message.contains("MOUNT_NOT_ACTIVE") {
                    drained.waiting = Some("MOUNT_NOT_ACTIVE".into());
                } else {
                    drained.waiting.get_or_insert(message);
                }
                continue;
            }
        };
        refused_alone = 0;
        let by_journal = results
            .into_iter()
            .map(|result| (result.journal_id.clone(), result))
            .collect::<BTreeMap<_, _>>();
        for (item, envelope) in batch {
            match by_journal.get(&envelope.change.journal_id) {
                Some(result) if result.error_code.is_none() => drained.delivered.push(DeliveredChange {
                    item,
                    envelope,
                    result: result.clone(),
                }),
                Some(result) => {
                    let code = result.error_code.as_deref().unwrap_or("change-rejected");
                    journal.fail_queue(&item, code, "The cloud rejected this file change")?;
                    drained.declined.push((envelope, code.to_owned()));
                }
                None => journal.retry_queue(
                    item.id,
                    Backoff::delay_for_attempt(item.attempts, &item.op_id),
                )?,
            }
        }
    }
    Ok(drained)
}

#[cfg(test)]
mod tests {

    #[test]
    fn an_upload_answer_is_read_as_a_receipt_or_a_convex_file() {
        let blob = StoredUpload::from_answer(&serde_json::json!({ "receipt": "r.sig", "bytes": 3 })).unwrap();
        let convex = StoredUpload::from_answer(&serde_json::json!({ "storageId": "kg2" })).unwrap();
        let mut recording = serde_json::json!({ "works": 1 });
        blob.put_into(&mut recording);
        assert_eq!(recording, serde_json::json!({ "works": 1, "receipt": "r.sig" }));
        let mut recording = serde_json::json!({ "works": 1 });
        convex.put_into(&mut recording);
        assert_eq!(recording, serde_json::json!({ "works": 1, "storageId": "kg2" }));
        assert!(StoredUpload::from_answer(&serde_json::json!({ "error": "exists" })).is_err());
    }
    #[test]
    fn office_bytes_that_are_not_a_zip_do_not_open() {
        let docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        assert!(bytes_open_as(docx, b"PK\x03\x04rest"));
        assert!(bytes_open_as(docx, b""), "a new empty file is fine");
        assert!(!bytes_open_as(docx, b"\x8f\x12encrypted"));
        assert!(!bytes_open_as("application/vnd.spectra.package+zip", b"garbage"));
        assert!(bytes_open_as("application/pdf", b"anything"), "other types aren't checked");
    }

    use super::*;

    #[tokio::test]
    async fn hub_tickets_carry_the_authenticated_account_and_refuse_old_missing_proofs() {
        let endpoint = answer_once("200 OK", r#"{"status":"success","value":{"url":"ws://fixture","ticket":"fixture-only","accountId":"account-a"}}"#).await;
        let ticket = agent_hub_ticket(&endpoint, "fixture-only").await.unwrap().unwrap();
        assert_eq!(ticket.account_id, "account-a");
        let endpoint = answer_once("200 OK", r#"{"status":"success","value":{"url":"ws://fixture","ticket":"fixture-only"}}"#).await;
        assert!(agent_hub_ticket(&endpoint, "fixture-only").await.is_err());
    }

    #[tokio::test]
    async fn stored_work_ownership_uses_the_bounded_query_endpoint() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let router = axum::Router::new().route("/api/query", axum::routing::post(|axum::Json(request): axum::Json<serde_json::Value>| async move {
            assert_eq!(request["path"], "bridgeSync:ownedStoredWorks");
            assert_eq!(request["args"], serde_json::json!({"credential":"dummy", "artifactIds":["one", "two"]}));
            axum::Json(serde_json::json!({"status":"success", "value":{"accountId":"account-a", "artifactIds":["one"]}}))
        }));
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap(); });
        let result = owned_stored_works(&endpoint, "dummy", "account-a", &["one".into(), "two".into()]).await;
        server.abort();
        assert_eq!(result.unwrap(), vec!["one"]);
    }

    #[tokio::test]
    async fn stored_work_ownership_never_accepts_a_different_account_or_extra_work() {
        for (body, message) in [
            (r#"{"status":"success","value":{"accountId":"account-b","artifactIds":["one"]}}"#, "account changed"),
            (r#"{"status":"success","value":{"accountId":"account-a","artifactIds":["private-other-work"]}}"#, "unrequested"),
            (r#"{"status":"error","errorMessage":"BRIDGE_CREDENTIAL_INVALID"}"#, "BRIDGE_CREDENTIAL_INVALID"),
        ] {
            let endpoint = answer_once("200 OK", body).await;
            let error = owned_stored_works(&endpoint, "dummy", "account-a", &["one".into()]).await.unwrap_err();
            assert!(error.to_string().contains(message));
        }
        let error = owned_stored_works("http://127.0.0.1:1", "dummy", "account-a", &vec!["one".into(); 101]).await.unwrap_err();
        assert!(error.to_string().contains("at most 100"));
    }

    #[tokio::test]
    async fn a_malformed_cloud_response_does_not_disclose_a_device_credential() {
        let endpoint = answer_once("200 OK", r#"{"status":"success","value":{"deviceCredential":"fixture-private-device-key"}}"#).await;
        let error = mutation::<PairingExchange>(&endpoint, "bridge:confirmPairing", serde_json::json!({})).await.unwrap_err();
        let message = error.to_string();
        assert!(message.contains("bridge:confirmPairing returned an invalid response"));
        assert!(!message.contains("fixture-private-device-key"));
        assert!(error.downcast_ref::<CloudRefused>().is_none());
    }

    /// Answers one request with `status` and `body`, then closes.
    async fn answer_once(status: &'static str, body: &'static str) -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = vec![0_u8; 16 * 1024];
            let _ = socket.read(&mut request).await;
            let response = format!(
                "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = socket.write_all(response.as_bytes()).await;
        });
        format!("http://{address}")
    }

    async fn refusal_of(deployment: &str) -> anyhow::Error {
        upload_resource_payload(deployment, "credential", "replica", b"x".to_vec(), "h", "text/plain")
            .await
            .unwrap_err()
    }

    #[tokio::test]
    async fn a_function_that_threw_is_a_refusal_with_its_own_message() {
        let deployment = answer_once(
            "560 Function Failed",
            r#"{"status":"error","errorMessage":"PAYLOAD_HASH_QUARANTINED"}"#,
        )
        .await;
        let error = refusal_of(&deployment).await;
        let refused = error.downcast_ref::<CloudRefused>().expect("a refusal");
        assert_eq!(refused.0, "PAYLOAD_HASH_QUARANTINED");
    }

    #[tokio::test]
    async fn server_errors_and_lost_connections_stay_retryable() {
        let deployment = answer_once("503 Service Unavailable", "{}").await;
        let error = refusal_of(&deployment).await;
        assert!(error.downcast_ref::<CloudRefused>().is_none());
        let error = refusal_of("http://127.0.0.1:1").await;
        assert!(error.downcast_ref::<CloudRefused>().is_none());
    }

    #[test]
    fn only_request_shaped_client_errors_refuse() {
        assert!(status_refuses(reqwest::StatusCode::PAYLOAD_TOO_LARGE));
        assert!(status_refuses(reqwest::StatusCode::BAD_REQUEST));
        // About the moment or the address, which is new each time: the file still goes.
        assert!(!status_refuses(reqwest::StatusCode::FORBIDDEN));
        assert!(!status_refuses(reqwest::StatusCode::PAYMENT_REQUIRED));
        assert!(!status_refuses(reqwest::StatusCode::TOO_MANY_REQUESTS));
        assert!(!status_refuses(reqwest::StatusCode::REQUEST_TIMEOUT));
        assert!(!status_refuses(reqwest::StatusCode::BAD_GATEWAY));
    }

    #[test]
    fn claimed_write_accepts_convex_float_encoded_integral_lease_generation() {
        let response = serde_json::json!({
            "requestId": "request-a",
            "replicaId": "replica-a",
            "grantId": "grant-a",
            "localResourceId": "resource-a",
            "relativePath": "file.docx",
            "baseRevision": "base",
            "targetRevision": "target",
            "contentHash": "target",
            "idempotencyKey": "write-a",
            "claimGeneration": 25.0,
            "claimToken": "lease-token",
            "nativeReceipt": null,
            "payloadUrl": "http://127.0.0.1:3002/api/storage/test"
        });
        let claimed: ClaimedWrite = serde_json::from_value(response).unwrap();
        assert_eq!(claimed.claim_generation, Some(25));
        assert_eq!(claimed.claim_token.as_deref(), Some("lease-token"));

        for generation in [25.5, -1.0] {
            let invalid = serde_json::json!({
                "requestId": "request-a",
                "replicaId": "replica-a",
                "grantId": "grant-a",
                "localResourceId": "resource-a",
                "relativePath": "file.docx",
                "baseRevision": "base",
                "targetRevision": "target",
                "contentHash": "target",
                "idempotencyKey": "write-a",
                "claimGeneration": generation,
                "claimToken": "lease-token",
                "nativeReceipt": null,
                "payloadUrl": "http://127.0.0.1:3002/api/storage/test"
            });
            assert!(serde_json::from_value::<ClaimedWrite>(invalid).is_err());
        }
    }

    #[test]
    fn stale_cloud_revision_is_a_conflict_not_last_write_wins() {
        assert!(accept_cloud_result(CloudResult::StaleRevision).is_err());
    }
    #[test]
    fn backoff_is_bounded_and_resets() {
        let mut b = Backoff::default();
        for _ in 0..30 {
            assert!(b.next_delay() <= Duration::from_secs(60));
        }
        b.success();
        assert_eq!(b.next_delay(), Duration::from_secs(1));
    }

    #[tokio::test]
    async fn superseded_queue_entry_is_failed_without_contacting_cloud() {
        let journal = Journal::in_memory().unwrap();
        let operation = journal
            .begin_intent(
                "superseded",
                "cloud.report-change",
                Some("lr_dead"),
                None,
                None,
            )
            .unwrap();
        let envelope = QueuedChangeEnvelope {
            grant_id: "grant_dead".into(),
            mount_id: "mount_dead".into(),
            change: ReportedChange {
                journal_id: operation.op_id.clone(),
                resource_id: "lr_dead".into(),
                op: "unavailable".into(),
                relative_path: Some("old.docx".into()),
                previous_relative_path: None,
                hash: None,
                revision_before: None,
                size: None,
                native_format: None,
            },
        };
        journal
            .enqueue(
                &operation.op_id,
                "outbound-change",
                &serde_json::to_string(&envelope).unwrap(),
            )
            .unwrap();

        let delivered = drain_cloud_queue(&journal, "http://127.0.0.1:1", "unused")
            .await
            .unwrap();
        assert!(delivered.is_empty());
        assert_eq!(
            journal.by_key("superseded").unwrap().unwrap().state,
            crate::journal::OpState::Failed
        );
    }

    #[test]
    fn health_report_omits_what_it_does_not_know() {
        let args = health_args(
            "credential",
            &DeviceHealthReport {
                paused: true,
                folders: 2,
                problem: None,
                problem_folder: None,
                last_sync_at: None,
                providers: Vec::new(),
                programs: Vec::new(),
            },
        );
        assert_eq!(args["paused"], true);
        assert_eq!(args["folders"], 2);
        assert!(args.get("problem").is_none());
        assert!(args.get("lastSyncAt").is_none());
        let args = health_args(
            "credential",
            &DeviceHealthReport {
                problem: Some("folder-unavailable".into()),
                problem_folder: Some("Documents › Biology".into()),
                last_sync_at: Some(5),
                ..DeviceHealthReport::default()
            },
        );
        assert_eq!(args["problem"], "folder-unavailable");
        assert_eq!(args["problemFolder"], "Documents › Biology");
        assert_eq!(args["lastSyncAt"], 5);
    }

    #[tokio::test]
    async fn a_paused_folder_keeps_its_changes_queued_without_counting_attempts() {
        let journal = Journal::in_memory().unwrap();
        let operation = journal
            .begin_intent("held", "cloud.report-change", Some("lr_held"), None, None)
            .unwrap();
        let envelope = QueuedChangeEnvelope {
            grant_id: "grant_paused".into(),
            mount_id: "mount_paused".into(),
            change: ReportedChange {
                journal_id: operation.op_id.clone(),
                resource_id: "lr_held".into(),
                op: "unavailable".into(),
                relative_path: Some("essay.docx".into()),
                previous_relative_path: None,
                hash: None,
                revision_before: None,
                size: None,
                native_format: None,
            },
        };
        journal
            .enqueue(
                &operation.op_id,
                "outbound-change",
                &serde_json::to_string(&envelope).unwrap(),
            )
            .unwrap();
        let paused = HashSet::from(["grant_paused".to_owned()]);
        let delivered =
            drain_cloud_queue_holding(&journal, "http://127.0.0.1:1", "unused", &paused)
                .await
                .unwrap();
        assert!(delivered.delivered.is_empty());
        assert!(journal.due_queue(10).unwrap().is_empty(), "held, not due");
        assert_ne!(
            journal.by_key("held").unwrap().unwrap().state,
            crate::journal::OpState::Failed,
            "a held change is not superseded or failed"
        );
    }

    #[test]
    fn locked_change_is_current_without_a_content_hash() {
        let resource = crate::journal::ResourceRecord {
            local_resource_id: "lr_word".into(),
            grant_id: "grant_word".into(),
            path_key: "Last-year essay.docx".into(),
            volume: None,
            file_index: None,
            content_hash: Some("ab".repeat(32)),
            revision: Some("ab".repeat(32)),
            available: true,
            unavailable_reason: None,
            last_seen_generation: 1,
        };
        let locked = ReportedChange {
            journal_id: "op_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa".into(),
            resource_id: "lr_word".into(),
            op: "locked".into(),
            relative_path: Some("Last-year essay.docx".into()),
            previous_relative_path: None,
            hash: None,
            revision_before: resource.content_hash.clone(),
            size: None,
            native_format: None,
        };
        assert!(queued_change_still_current(&locked, Some(&resource)));
        let upsert = ReportedChange {
            hash: Some("cd".repeat(32)),
            op: "upsert".into(),
            ..locked.clone()
        };
        assert!(!queued_change_still_current(&upsert, Some(&resource)));
    }

    type Asked = std::sync::Arc<std::sync::Mutex<Vec<(String, serde_json::Value)>>>;

    /// A cloud that answers each function, and each upload (`/up`), with what `answer` says.
    async fn cloud(answer: impl Fn(&str, &serde_json::Value) -> (u16, serde_json::Value) + Clone + Send + Sync + 'static) -> (String, Asked) {
        let asked: Asked = Default::default();
        let heard = asked.clone();
        let router = axum::Router::new().fallback(move |uri: axum::http::Uri, body: axum::body::Bytes| {
            let (answer, heard) = (answer.clone(), heard.clone());
            async move {
                let request = if uri.path() == "/up" { serde_json::json!({ "path": "/up" }) } else { serde_json::from_slice(&body).unwrap() };
                let path = request["path"].as_str().unwrap().to_owned();
                heard.lock().unwrap().push((path.clone(), request["args"].clone()));
                let (status, value) = answer(&path, &request["args"]);
                let body = match value["refuse"].as_str() {
                    Some(message) => serde_json::json!({ "status": "error", "errorMessage": message }),
                    None if path == "/up" => value,
                    None => serde_json::json!({ "status": "success", "value": value }),
                };
                (axum::http::StatusCode::from_u16(status).unwrap(), axum::Json(body))
            }
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        (endpoint, asked)
    }

    fn times(asked: &Asked, path: &str) -> usize {
        asked.lock().unwrap().iter().filter(|(called, _)| called == path).count()
    }

    #[tokio::test]
    async fn a_cloud_out_of_quota_is_asked_once_and_then_left_alone() {
        let (endpoint, asked) = cloud(|_, _| (402, serde_json::json!({}))).await;
        for _ in 0..50 {
            let error = claim_write(&endpoint, "dummy").await.unwrap_err();
            assert!(cloud_gate::is_unavailable(&error));
            assert!(error.downcast_ref::<CloudRefused>().is_none(), "nothing queued is given up on");
        }
        assert_eq!(asked.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn a_switched_off_deployment_is_an_outage_however_it_says_so() {
        for status in [200, 403, 560] {
            let (endpoint, _) = cloud(move |_, _| (status, serde_json::json!({ "refuse": "Your deployments have been disabled: free plan limits exceeded." }))).await;
            let error = claim_write(&endpoint, "dummy").await.unwrap_err();
            assert!(cloud_gate::is_unavailable(&error), "{status}");
            assert_eq!(cloud_gate::outage(&endpoint), Some(Outage::Refused), "{status}");
        }
        // Someone else answering in the cloud's place says nothing of what was sent.
        let page = answer_once("200 OK", "<html>Sign in to the school network</html>").await;
        assert!(cloud_gate::is_unavailable(&claim_write(&page, "dummy").await.unwrap_err()));
    }

    #[tokio::test]
    async fn a_refused_call_does_not_close_the_cloud_for_the_others() {
        let (endpoint, asked) = cloud(|_, _| (560, serde_json::json!({ "refuse": "WORK_NOT_FOUND" }))).await;
        for _ in 0..10 {
            assert!(claim_write(&endpoint, "dummy").await.unwrap_err().downcast_ref::<CloudRefused>().is_some());
        }
        assert_eq!(asked.lock().unwrap().len(), 10);
    }

    #[test]
    fn calls_not_told_are_counted_in_the_next_report() {
        // The counters are shared by every test here, so only these names are looked at.
        let names: Vec<String> = (0..12).map(|n| format!("test:told{n:02}")).collect();
        for name in &names {
            for _ in 0..1_000 {
                count_call(name);
            }
        }
        let mut told = BTreeMap::<String, u64>::new();
        let first = take_calls_by_path();
        assert_eq!(first.len(), HEALTH_CALL_PATHS);
        put_back_calls_by_path(&first);
        for _ in 0..4 {
            for (path, calls) in take_calls_by_path() {
                *told.entry(path).or_insert(0) += calls;
            }
        }
        for name in names {
            assert_eq!(told.get(&name), Some(&1_000), "{name}");
        }
    }

    fn a_write() -> serde_json::Value {
        serde_json::json!({
            "requestId": "w", "replicaId": "r", "grantId": "g", "localResourceId": "l", "relativePath": "a.docx",
            "baseRevision": "b", "targetRevision": "t", "contentHash": "h", "idempotencyKey": "k",
            "claimGeneration": 3.0, "claimToken": "token", "payloadUrl": "http://fixture",
        })
    }

    #[tokio::test]
    async fn one_call_claims_whatever_waits_and_a_quiet_pass_asks_once() {
        let left = std::sync::Arc::new(std::sync::Mutex::new(vec![
            serde_json::json!({ "kind": "write", "request": a_write() }),
            serde_json::json!({ "kind": "folder", "request": { "opId": "o", "grantId": "g", "kind": "create", "path": "New", "claimToken": "t" } }),
        ]));
        let (endpoint, asked) = cloud(move |_, _| (200, left.lock().unwrap().pop().unwrap_or(serde_json::json!({ "kind": null })))).await;
        let mut claims = WorkClaims::new(&endpoint, "dummy");
        assert!(claims.structure().await.unwrap().is_none());
        assert_eq!(claims.folder().await.unwrap().unwrap().op_id, "o");
        assert!(claims.folder().await.unwrap().is_none());
        assert!(claims.payload().await.unwrap().request.is_none());
        assert_eq!(claims.write().await.unwrap().unwrap().claim_generation, Some(3));
        assert!(claims.write().await.unwrap().is_none());
        assert_eq!(times(&asked, "bridgeSync:claimWork"), 3);
        let wanted: Vec<_> = asked.lock().unwrap().iter().map(|(_, args)| args["want"].as_array().unwrap().len()).collect();
        assert_eq!(wanted, vec![4, 3, 1], "only kinds not passed yet are asked for");
        let mut quiet = WorkClaims::new(&endpoint, "dummy");
        assert!(quiet.structure().await.unwrap().is_none() && quiet.folder().await.unwrap().is_none());
        assert!(quiet.payload().await.unwrap().request.is_none() && quiet.write().await.unwrap().is_none());
        assert_eq!(asked.lock().unwrap().len(), 4);
    }

    #[tokio::test]
    async fn an_older_cloud_is_asked_for_each_kind_and_not_for_the_new_call_again() {
        for missing in ["[Request ID: 1a2b] Server Error", "Could not find public function for 'bridgeSync:claimWork'."] {
            let (endpoint, asked) = cloud(move |path, _| match path {
                "bridgeSync:claimWork" | "bridgeFolders:claim" => (560, serde_json::json!({ "refuse": missing })),
                "bridgeSync:claimWrite" => (200, serde_json::json!({ "request": a_write() })),
                "bridgeSync:claimPendingPayloadUpload" => (200, serde_json::json!({ "request": null, "hasMore": false })),
                _ => (200, serde_json::json!({ "request": null })),
            })
            .await;
            for _ in 0..3 {
                let mut claims = WorkClaims::new(&endpoint, "dummy");
                assert!(claims.structure().await.unwrap().is_none());
                assert!(claims.folder().await.unwrap().is_none());
                assert!(claims.payload().await.unwrap().request.is_none());
                assert_eq!(claims.write().await.unwrap().unwrap().request_id, "w");
            }
            assert_eq!(times(&asked, "bridgeSync:claimWork"), 1, "{missing}");
        }
    }

    #[tokio::test]
    async fn a_refusal_in_spectras_own_words_is_not_taken_for_a_missing_call() {
        let (endpoint, asked) = cloud(|_, _| (560, serde_json::json!({ "refuse": "BRIDGE_CREDENTIAL_INVALID" }))).await;
        let error = WorkClaims::new(&endpoint, "dummy").structure().await.unwrap_err();
        assert!(error.to_string().contains("BRIDGE_CREDENTIAL_INVALID"));
        assert_eq!(times(&asked, "bridgeStructure:claim"), 0);
    }

    fn upload_answers(path: &str) -> (u16, serde_json::Value) {
        match path {
            "bridgeSync:beginPayloadUpload" => (200, serde_json::json!({ "deduplicated": false, "uploadUrl": "" })),
            "/up" => (200, serde_json::json!({ "storageId": "kept" })),
            other => panic!("{other}"),
        }
    }

    #[tokio::test]
    async fn bytes_that_arrived_are_not_sent_again_when_only_telling_spectra_failed() {
        let commits = std::sync::Arc::new(std::sync::atomic::AtomicU32::new(0));
        let up = answer_upload().await;
        let (endpoint, asked) = cloud(move |path, args| match path {
            "bridgeSync:commitPayloadUpload" if commits.fetch_add(1, std::sync::atomic::Ordering::SeqCst) == 0 => (503, serde_json::json!({})),
            "bridgeSync:commitPayloadUpload" => {
                assert_eq!(args["storageId"], "kept");
                (200, serde_json::json!({ "payloadRef": "p" }))
            }
            "bridgeSync:beginPayloadUpload" => (200, serde_json::json!({ "deduplicated": false, "uploadUrl": up.0 })),
            other => upload_answers(other),
        })
        .await;
        let send = || upload_resource_payload(&endpoint, "dummy", "replica", b"x".to_vec(), "hash-commit-lost", "text/plain");
        assert!(cloud_gate::is_unavailable(&send().await.unwrap_err()));
        assert_eq!(send().await.unwrap(), "p");
        assert_eq!(times(&asked, "bridgeSync:beginPayloadUpload"), 1);
    }

    /// An upload address that keeps what it is sent.
    async fn answer_upload() -> (String, Asked) {
        let (endpoint, asked) = cloud(|path, _| upload_answers(path)).await;
        (format!("{endpoint}/up"), asked)
    }

    #[tokio::test]
    async fn a_file_turned_away_for_the_day_is_neither_dropped_nor_asked_about_again() {
        let (endpoint, asked) = cloud(|_, _| (560, serde_json::json!({ "refuse": "UPLOAD_BUDGET: This computer sent 2 GB today." }))).await;
        let send = || upload_resource_payload(&endpoint, "dummy", "replica", b"x".to_vec(), "hash-budget", "text/plain");
        assert!(!upload_is_over(&send().await.unwrap_err()));
        for _ in 0..20 {
            let error = send().await.unwrap_err();
            assert!(error.is::<UploadHeld>() && !upload_is_over(&error));
        }
        assert_eq!(asked.lock().unwrap().len(), 1);
    }

    /// Queues one changed file per name, and returns the journal.
    fn queued(names: &[&str]) -> Journal {
        let journal = Journal::in_memory().unwrap();
        for name in names {
            journal
                .upsert_resource(&crate::journal::ResourceRecord {
                    local_resource_id: (*name).into(),
                    grant_id: "g".into(),
                    path_key: format!("{name}.docx"),
                    volume: None,
                    file_index: None,
                    content_hash: Some((*name).into()),
                    revision: None,
                    available: true,
                    unavailable_reason: None,
                    last_seen_generation: 1,
                })
                .unwrap();
            let operation = journal.begin_intent(name, "cloud.report-change", Some(name), None, Some(name)).unwrap();
            let envelope = QueuedChangeEnvelope {
                grant_id: "g".into(),
                mount_id: "m".into(),
                change: ReportedChange {
                    journal_id: operation.op_id.clone(),
                    resource_id: (*name).into(),
                    op: "upsert".into(),
                    relative_path: Some(format!("{name}.docx")),
                    previous_relative_path: None,
                    hash: Some((*name).into()),
                    revision_before: None,
                    size: Some(1),
                    native_format: Some("docx".into()),
                },
            };
            journal.enqueue(&operation.op_id, "outbound-change", &serde_json::to_string(&envelope).unwrap()).unwrap();
        }
        journal
    }

    /// Takes every change except those of files named `poison`.
    fn takes_all_but_poison(args: &serde_json::Value) -> (u16, serde_json::Value) {
        let changes = args["changes"].as_array().unwrap();
        if changes.iter().any(|change| change["resourceId"].as_str().unwrap().starts_with("poison")) {
            return (560, serde_json::json!({ "refuse": "[Request ID: 1] Server Error" }));
        }
        let results: Vec<_> = changes.iter().map(|change| serde_json::json!({ "journalId": change["journalId"], "state": "applied", "needsPayload": false })).collect();
        (200, serde_json::json!({ "results": results }))
    }

    #[tokio::test]
    async fn one_change_spectra_cannot_take_does_not_hold_up_the_others() {
        let journal = queued(&["a", "b", "c", "poison", "d", "e", "f", "g"]);
        let (endpoint, asked) = cloud(|_, args| takes_all_but_poison(args)).await;
        let drained = drain_cloud_queue_holding(&journal, &endpoint, "dummy", &HashSet::new()).await.unwrap();
        assert_eq!(drained.delivered.len(), 7);
        assert!(drained.waiting.is_some());
        assert_eq!(asked.lock().unwrap().len(), 7, "halved until it stood alone");
        let waiting = journal.queue_ahead(10).unwrap().into_iter().filter(|item| item.attempts > 0).collect::<Vec<_>>();
        assert_eq!(waiting.len(), 1);
        // Refused for an hour, it is set aside; the look at the whole folder tries it again.
        for _ in 0..REFUSED_TRIES {
            journal.retry_queue(waiting[0].id, Duration::ZERO).unwrap();
        }
        for delivery in &drained.delivered {
            journal.acknowledge_change(&delivery.item, &delivery.envelope.change.resource_id, None).unwrap();
        }
        let drained = drain_cloud_queue_holding(&journal, &endpoint, "dummy", &HashSet::new()).await.unwrap();
        assert_eq!(drained.declined.len(), 1);
        assert!(journal.queue_ahead(10).unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_cloud_refusing_every_change_is_not_asked_about_each() {
        let names: Vec<String> = (0..64).map(|n| format!("poison{n}")).collect();
        let journal = queued(&names.iter().map(String::as_str).collect::<Vec<_>>());
        let (endpoint, asked) = cloud(|_, args| takes_all_but_poison(args)).await;
        drain_cloud_queue_holding(&journal, &endpoint, "dummy", &HashSet::new()).await.unwrap();
        assert!(asked.lock().unwrap().len() < 16, "asked {} times", asked.lock().unwrap().len());
        assert_eq!(journal.queue_ahead(100).unwrap().len(), 64);
    }

    #[tokio::test]
    async fn an_outage_costs_one_call_and_no_change_its_tries() {
        let journal = queued(&["a", "b", "c"]);
        let (endpoint, asked) = cloud(|_, _| (402, serde_json::json!({}))).await;
        for _ in 0..30 {
            let drained = drain_cloud_queue_holding(&journal, &endpoint, "dummy", &HashSet::new()).await.unwrap();
            assert!(drained.waiting.is_some() || journal.due_queue(10).unwrap().is_empty());
            journal.retry_waiting_now().unwrap();
        }
        assert_eq!(asked.lock().unwrap().len(), 1);
        let items = journal.queue_ahead(10).unwrap();
        assert_eq!(items.len(), 3);
        assert!(items.iter().all(|item| item.attempts == 1));
    }

    #[tokio::test]
    async fn a_change_whose_bytes_wait_is_not_told_to_spectra_over_and_over() {
        let journal = queued(&["held-in-queue"]);
        let item = journal.due_queue(1).unwrap().remove(0);
        journal.retry_queue(item.id, Duration::ZERO).unwrap();
        uploads::turned_away("held-in-queue", 1, "UPLOAD_BUDGET: This computer sent 2 GB today.");
        let (endpoint, asked) = cloud(|_, args| takes_all_but_poison(args)).await;
        let drained = drain_cloud_queue_holding(&journal, &endpoint, "dummy", &HashSet::new()).await.unwrap();
        assert!(drained.delivered.is_empty() && asked.lock().unwrap().is_empty());
        uploads::arrived("held-in-queue");
        journal.retry_waiting_now().unwrap();
        assert_eq!(drain_cloud_queue_holding(&journal, &endpoint, "dummy", &HashSet::new()).await.unwrap().delivered.len(), 1);
    }

    #[tokio::test]
    async fn locked_queue_entry_is_not_dropped_as_superseded() {
        let journal = Journal::in_memory().unwrap();
        journal
            .upsert_resource(&crate::journal::ResourceRecord {
                local_resource_id: "lr_word".into(),
                grant_id: "grant_word".into(),
                path_key: "Last-year essay.docx".into(),
                volume: None,
                file_index: None,
                content_hash: Some("ab".repeat(32)),
                revision: Some("ab".repeat(32)),
                available: true,
                unavailable_reason: None,
                last_seen_generation: 1,
            })
            .unwrap();
        let operation = journal
            .begin_intent(
                "locked-hold",
                "cloud.report-change",
                Some("lr_word"),
                Some(&"ab".repeat(32)),
                None,
            )
            .unwrap();
        let envelope = QueuedChangeEnvelope {
            grant_id: "grant_word".into(),
            mount_id: "mount_word".into(),
            change: ReportedChange {
                journal_id: operation.op_id.clone(),
                resource_id: "lr_word".into(),
                op: "locked".into(),
                relative_path: Some("Last-year essay.docx".into()),
                previous_relative_path: None,
                hash: None,
                revision_before: Some("ab".repeat(32)),
                size: None,
                native_format: None,
            },
        };
        journal
            .enqueue(
                &operation.op_id,
                "outbound-change",
                &serde_json::to_string(&envelope).unwrap(),
            )
            .unwrap();

        let delivered = drain_cloud_queue(&journal, "http://127.0.0.1:1", "unused")
            .await
            .unwrap();
        assert!(delivered.is_empty());
        assert_eq!(
            journal.by_key("locked-hold").unwrap().unwrap().state,
            crate::journal::OpState::Intent
        );
        assert_ne!(
            journal
                .by_key("locked-hold")
                .unwrap()
                .unwrap()
                .error_code
                .as_deref(),
            Some("change-superseded")
        );
    }
}

/// One folder inside a synced folder, as the file system knows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportedFolder {
    pub path: String,
    pub folder_id: String,
}

/// Tells Spectra the folders inside a synced folder, each with its file system
/// id, so a folder renamed or moved on disk stays the same folder in Spectra.
/// `complete` says the walk saw everything: only then can a folder that is
/// gone be treated as deleted. A server from before this has no such
/// function; the caller ignores that error and files still come in.
pub async fn report_folders(
    deployment_url: &str,
    credential: &str,
    mount_id: &str,
    folders: &[ReportedFolder],
    complete: bool,
) -> anyhow::Result<serde_json::Value> {
    mutation(
        deployment_url,
        "bridgeFolders:report",
        serde_json::json!({
            "credential": credential,
            "mountId": mount_id,
            "folders": folders,
            "complete": complete,
        }),
    )
    .await
}

/// Tells Spectra which folders of source material stayed out, and hears which
/// of them the person asked for. A server from before this has no such
/// function; the caller ignores that error.
pub async fn report_aside(
    deployment_url: &str,
    credential: &str,
    mount_id: &str,
    folders: &[crate::folder_rules::AsideFolder],
    complete: bool,
) -> anyhow::Result<Vec<String>> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Response {
        #[serde(default)]
        bring_in: Vec<String>,
    }
    let response: Response = mutation(
        deployment_url,
        "asideFolders:report",
        serde_json::json!({ "credential": credential, "mountId": mount_id, "folders": folders, "complete": complete }),
    )
    .await?;
    Ok(response.bring_in)
}

/// A folder change made in Spectra, to be made on this computer.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaimedFolderOp {
    pub op_id: String,
    pub grant_id: String,
    /// `create`, `rename`, `move` or `trash`.
    pub kind: String,
    pub path: String,
    #[serde(default)]
    pub target_path: Option<String>,
    pub claim_token: String,
}

pub async fn claim_folder_op(
    deployment_url: &str,
    credential: &str,
) -> anyhow::Result<Option<ClaimedFolderOp>> {
    #[derive(Deserialize)]
    struct Response {
        op: Option<ClaimedFolderOp>,
    }
    let response: Response = mutation(
        deployment_url,
        "bridgeFolders:claim",
        serde_json::json!({ "credential": credential }),
    )
    .await?;
    Ok(response.op)
}

/// `outcome` is `done`, `waiting` (try again later) or `failed`.
pub async fn complete_folder_op(
    deployment_url: &str,
    credential: &str,
    op: &ClaimedFolderOp,
    outcome: &str,
    actual_path: Option<&str>,
    folder_id: Option<&str>,
    error: Option<&str>,
) -> anyhow::Result<()> {
    let mut args = serde_json::json!({
        "credential": credential,
        "opId": op.op_id,
        "claimToken": op.claim_token,
        "outcome": outcome,
    });
    let object = args.as_object_mut().expect("args are an object");
    if let Some(path) = actual_path {
        object.insert("actualPath".into(), path.into());
    }
    if let Some(id) = folder_id {
        object.insert("folderId".into(), id.into());
    }
    if let Some(message) = error {
        object.insert("error".into(), message.chars().take(300).collect::<String>().into());
    }
    let _: serde_json::Value = mutation(deployment_url, "bridgeFolders:complete", args).await?;
    Ok(())
}
