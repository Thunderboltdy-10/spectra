//! A page of the same account that isn't on this computer: a phone, or a
//! school computer. It comes through the hub, on a line this computer dials
//! itself, and gets a list of its own of what may be asked: nothing here opens
//! a window for the picker, tells where a folder is, or shows a file with
//! passwords or keys, and Full access can't be turned on.
//!
//! Being signed in is enough to look at a project and to stop what runs.
//! Everything that can make something run needs a device the person said yes
//! to in this computer's own window. A device shows it is that one by signing
//! what this computer just made up, with a key that never leaves its browser.
//!
//! What is said in a chat reaches this computer through a run on the server.
//! So the device tells this computer first that it is about to say something,
//! under an id the run then comes with (`Code::go_ahead`).

use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use futures_util::stream::FuturesUnordered;
use futures_util::{SinkExt as _, StreamExt as _};
use rand::RngCore as _;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};
use tokio::sync::{mpsc, watch};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

use super::terminal::Whose;
use super::wire::{self, Asked, At, Files, Watch};
use super::work::{self, Ask, From};
use super::{Code, Said, backup, blocking, files, folder, told};
use crate::locks::Locked as _;
use crate::server::ServerState;

pub(crate) type Line = WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>;

/// How long the question on this computer waits for its person.
const ASKED_FOR: Duration = Duration::from_secs(120);
/// After a no, nothing asks again for this long.
const QUIET_AFTER_NO: Duration = Duration::from_secs(10 * 60);
/// Questions in one hour, answered or not.
const ASKS_AN_HOUR: usize = 6;
/// A device that didn't come for this long is asked about again.
const UNUSED_MS: i64 = 60 * 24 * 60 * 60 * 1_000;
/// Asked at once on one line. More wait their turn.
const AT_ONCE: usize = 24;

const ON_THE_COMPUTER: &str = "This can only be done on the computer itself.";
const KEY_FILE: &str = "That file holds passwords or keys, so it only opens on the computer itself.";

/// A device the person let in, as Settings shows it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Device {
    pub id: String,
    pub name: String,
    pub at: i64,
    pub seen: i64,
}

#[derive(Deserialize)]
struct Proof {
    key: String,
    sign: String,
}

/// What only a page elsewhere asks.
#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "kebab-case", rename_all_fields = "camelCase")]
enum Own {
    /// Asks the person at this computer to let this device in.
    Trust { name: String },
    /// Folders inside the home folder, by name.
    Folders { #[serde(default)] at: String },
    AddFolder { at: String },
    /// A word that opens the line to a project's running app, once. The app takes whatever is sent to it, so
    /// seeing it is using it, and that needs a device that was let in.
    SeeApp { project_id: String },
}

fn decoded(text: &str) -> Option<Vec<u8>> {
    base64::Engine::decode(&base64::engine::general_purpose::URL_SAFE_NO_PAD, text).ok()
}

fn made_up() -> String {
    let mut bytes = [0_u8; 32];
    rand::rng().fill_bytes(&mut bytes);
    base64::Engine::encode(&base64::engine::general_purpose::URL_SAFE_NO_PAD, bytes)
}

/// What a device signs: for this computer and this line, and good for nothing else.
fn signed_words(device_id: &str, nonce: &str) -> String {
    format!("spectra-code-device|{device_id}|{nonce}")
}

/// The device's name for its key, when it holds the key.
fn holder(proof: &Proof, device_id: &str, nonce: &str) -> Option<String> {
    let (key, sign) = (decoded(&proof.key)?, decoded(&proof.sign)?);
    ring::signature::UnparsedPublicKey::new(&ring::signature::ECDSA_P256_SHA256_FIXED, &key).verify(signed_words(device_id, nonce).as_bytes(), &sign).ok()?;
    Some(hex::encode(&Sha256::digest(&key)[..16]))
}

/// Who is at the other end of a line.
#[derive(Clone)]
struct Who {
    owner: String,
    computer: String,
    /// Set once it showed that it holds its key. Whether that key was let in is looked up each time.
    device: Arc<Mutex<Option<String>>>,
}

impl Who {
    fn device(&self) -> Option<String> {
        self.device.locked().clone()
    }
    fn trusted(&self, code: &Code) -> Said<bool> {
        let Some(device) = self.device() else { return Ok(false) };
        code.inner.locked().store.device_trusted(&self.owner, &device, super::model::now(), UNUSED_MS).map_err(told)
    }
    /// Its terminals are its own: no page on this computer and no other device has them.
    fn whose(&self) -> Whose {
        Whose { owner: self.owner.clone(), origin: origin_of(&self.device().unwrap_or_default()) }
    }
}

fn origin_of(device: &str) -> String {
    format!("afar:{device}")
}

fn needs_trust() -> Value {
    json!({ "needs": "trust" })
}

/* ------------------------------------------------------------ Letting one in */

#[derive(Default)]
struct Asking {
    open: bool,
    asked: Vec<Instant>,
    quiet_until: Option<Instant>,
}

impl Asking {
    fn begin(&mut self, now: Instant) -> Said<()> {
        self.asked.retain(|at| now.duration_since(*at) < Duration::from_secs(60 * 60));
        if self.open {
            return Err("The computer is already asking. Answer it there.".into());
        }
        if self.quiet_until.is_some_and(|until| now < until) {
            return Err("The answer on the computer was no. It doesn’t ask again for ten minutes.".into());
        }
        if self.asked.len() >= ASKS_AN_HOUR {
            return Err("The computer was asked many times already. Try again in an hour.".into());
        }
        self.asked.push(now);
        self.open = true;
        Ok(())
    }
}

fn asking() -> &'static Mutex<Asking> {
    static ASKING: OnceLock<Mutex<Asking>> = OnceLock::new();
    ASKING.get_or_init(Mutex::default)
}

/// The question is over, however it ended.
struct Question;
impl Drop for Question {
    fn drop(&mut self) {
        asking().locked().open = false;
    }
}

/// A name for the window: a few plain words, whatever was sent.
fn plain_name(name: &str) -> String {
    let kept: String = name.chars().filter(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '.')).take(40).collect();
    let kept = kept.split_whitespace().collect::<Vec<_>>().join(" ");
    if kept.is_empty() { "A device".into() } else { kept }
}

async fn trust(state: &ServerState, code: &Code, who: &Who, name: &str, notes: &mpsc::Sender<Value>) -> Said<Value> {
    let Some(device) = who.device() else { return Err("This browser can’t keep a key, so it can’t be let in. Use another browser.".into()) };
    if who.trusted(code)? {
        return Ok(json!({ "trusted": true }));
    }
    let control = state.control().ok_or("Spectra isn’t ready yet. Try again in a moment.")?;
    asking().locked().begin(Instant::now())?;
    let _question = Question;
    let (name, number) = (plain_name(name), format!("{:04}", rand::rng().next_u32() % 10_000));
    let _ = notes.send(json!({ "is": "number", "number": number })).await;
    match tokio::time::timeout(ASKED_FOR, control.allow_code_device(&name, &number)).await {
        Err(_) => Err("Nobody answered on the computer.".into()),
        Ok(Err(said)) => Err(said),
        Ok(Ok(false)) => {
            asking().locked().quiet_until = Some(Instant::now() + QUIET_AFTER_NO);
            Err("The answer on the computer was no.".into())
        }
        Ok(Ok(true)) => {
            code.inner.locked().store.trust_device(&who.owner, &device, &name, super::model::now()).map_err(told)?;
            Ok(json!({ "trusted": true }))
        }
    }
}

impl Code {
    pub(crate) fn devices(&self, owner: &str) -> Said<Value> {
        Ok(json!({ "devices": self.inner.locked().store.devices(owner).map_err(told)? }))
    }

    /// It is out at once: what it opened ends, and its next question finds it gone.
    pub(crate) fn forget_device(&self, owner: &str, device: &str) -> Said<Value> {
        self.inner.locked().store.forget_device(owner, device).map_err(told)?;
        self.terminals.close_of(&Whose { owner: owner.into(), origin: origin_of(device) });
        self.devices(owner)
    }
}

/* ----------------------------------------------------------- What it may ask */

fn without_folder(mut project: Value) -> Value {
    if project.get("path").is_some() {
        project["path"] = "".into();
    }
    project
}

fn without_keys(mut said: Value, list: &str, name: &str) -> Value {
    if let Some(list) = said.get_mut(list).and_then(Value::as_array_mut) {
        list.retain(|one| !one.as_str().or_else(|| one[name].as_str()).is_some_and(backup::is_key));
    }
    said
}

/// Whether a path leads to a file with passwords or keys, by its name or by where a link ends.
fn holds_keys(root: &Path, path: &str) -> bool {
    backup::is_key(path) || files::inside(root, path).is_ok_and(|at| backup::is_key(&at.to_string_lossy()))
}

/// What a device may ask that nobody let in: it looks, it stops something, or it takes a right away.
fn needs_no_yes(asked: &Asked) -> bool {
    match asked {
        Asked::State | Asked::List { .. } | Asked::Find { .. } | Asked::Open { .. } | Asked::Terminals { .. } | Asked::CloseTerminal { .. } => true,
        Asked::Rules { .. } | Asked::ForgetRule { .. } | Asked::NeverAsk { .. } | Asked::FullAccess { .. } => true,
        Asked::ComputerUsage { .. } | Asked::Devices | Asked::ForgetDevice { .. } => true,
        Asked::Work { ask } => ask.looks(),
        _ => false,
    }
}

fn from_afar(at: &At) -> Said<()> {
    if matches!(at, At::Thread(_)) { Err(ON_THE_COMPUTER.into()) } else { Ok(()) }
}

async fn answer(state: &ServerState, code: &Arc<Code>, who: &Who, asked: Value, notes: &mpsc::Sender<Value>) -> Said<Value> {
    let owner = who.owner.as_str();
    if matches!(asked["do"].as_str(), Some("trust" | "folders" | "add-folder" | "see-app")) {
        let own: Own = serde_json::from_value(asked).map_err(|_| unknown())?;
        if let Own::Trust { name } = own {
            return trust(state, code, who, &name, notes).await;
        }
        if !who.trusted(code)? {
            return Ok(needs_trust());
        }
        return match own {
            Own::Folders { at } => blocking(move || folder::below_home(&at)).await?.map(|seen| json!(seen)),
            Own::AddFolder { at } => {
                let picked = blocking(move || folder::in_home(&at)).await??;
                Ok(json!({ "project": without_folder(json!(code.add_project(owner, &picked)?)) }))
            }
            Own::SeeApp { project_id } => {
                code.folder_at(owner, &At::Project(project_id.clone()))?;
                Ok(json!({ "pass": seers().locked().begin(who, &project_id, Instant::now()) }))
            }
            Own::Trust { .. } => unreachable!("answered above"),
        };
    }
    let asked: Asked = serde_json::from_value(asked).map_err(|_| unknown())?;
    let trusted = who.trusted(code)?;
    only_here(code, owner, &asked)?;
    if !trusted && !needs_no_yes(&asked) {
        return Ok(needs_trust());
    }
    match asked {
        Asked::State => {
            let mut said = code.state(owner)?;
            let projects = said["projects"].as_array_mut().map(std::mem::take).unwrap_or_default();
            said["projects"] = projects.into_iter().map(without_folder).collect();
            said["threads"] = json!([]);
            Ok(said)
        }
        Asked::SetProject { .. } => pass(state, code, who, asked).await.map(|mut said| {
            said["project"] = without_folder(said["project"].take());
            said
        }),
        Asked::GoAhead { id } => code.go_ahead(owner, &id, &who.device().unwrap_or_default()),
        Asked::RemoveProject { .. } | Asked::Rules { .. } | Asked::ForgetRule { .. } | Asked::NeverAsk { .. } | Asked::FullAccess { .. } | Asked::ComputerUsage { on: None } | Asked::Devices | Asked::ForgetDevice { .. } => {
            pass(state, code, who, asked).await
        }
        Asked::List { .. } => Ok(without_keys(pass(state, code, who, asked).await?, "entries", "name")),
        Asked::Find { .. } => Ok(without_keys(pass(state, code, who, asked).await?, "paths", "")),
        // Once taken out, a device has none any more.
        Asked::Terminals { .. } if !trusted => Ok(json!({ "terminals": [] })),
        Asked::Open { .. } | Asked::Save { .. } | Asked::Terminals { .. } => pass(state, code, who, asked).await,
        Asked::OpenTerminal { at, cols, rows } => {
            // Its yes was for terminals from this device. The pages on this computer still have their own question.
            let (folder, terminals, whose) = (code.folder_at(owner, &at)?, code.terminals.clone(), who.whose());
            let terminal = blocking(move || terminals.open(whose, at.key(), &folder, cols, rows)).await??;
            Ok(json!({ "terminal": terminal.shown }))
        }
        Asked::CloseTerminal { .. } => pass(state, code, who, asked).await,
        Asked::Work { ask } => about_project(state, code, who, ask).await,
        _ => Err(ON_THE_COMPUTER.into()),
    }
}

/// What no other device may ask, let in or not.
fn only_here(code: &Code, owner: &str, asked: &Asked) -> Said<()> {
    match asked {
        Asked::NeverAsk { on: true, .. } | Asked::FullAccess { on: Some(true) } => Err("Full access is turned on at the computer itself.".into()),
        Asked::List { at, .. } | Asked::Find { at, .. } | Asked::Terminals { at } | Asked::OpenTerminal { at, .. } => from_afar(at),
        Asked::Open { at, path } | Asked::Save { at, path, .. } => {
            from_afar(at)?;
            if holds_keys(&code.folder_at(owner, at)?, path) { Err(KEY_FILE.into()) } else { Ok(()) }
        }
        Asked::State | Asked::SetProject { .. } | Asked::RemoveProject { .. } | Asked::Rules { .. } | Asked::ForgetRule { .. } | Asked::NeverAsk { .. } => Ok(()),
        Asked::FullAccess { .. } | Asked::ComputerUsage { on: None } | Asked::Devices | Asked::ForgetDevice { .. } | Asked::CloseTerminal { .. } | Asked::GoAhead { .. } => Ok(()),
        Asked::Work { ask } => only_the_server(ask),
        _ => Err(ON_THE_COMPUTER.into()),
    }
}

/// These carry a key for GitHub, which only the server hands over; the page asks it there.
fn only_the_server(ask: &Ask) -> Said<()> {
    match ask {
        Ask::Clone { .. } | Ask::Connect { .. } | Ask::Push { .. } | Ask::Pull { .. } | Ask::Read { .. } => Err(ON_THE_COMPUTER.into()),
        _ => Ok(()),
    }
}

fn unknown() -> String {
    "This version of Spectra for desktop doesn’t know that yet.".into()
}

async fn pass(state: &ServerState, code: &Arc<Code>, who: &Who, asked: Asked) -> Said<Value> {
    wire::answer(state, code, who.whose(), asked).await
}

async fn about_project(state: &ServerState, code: &Arc<Code>, who: &Who, ask: Ask) -> Said<Value> {
    let owner = who.owner.as_str();
    let from = From::Afar { trusted: who.trusted(code)? };
    let changes = matches!(ask, Ask::Changes { .. });
    let said = work::ask(state, code, owner, from, ask).await?;
    Ok(if changes { without_keys(said, "files", "path") } else { said })
}

/* ------------------------------------------------------------------ The lines */

/// Whose computer this is now, when it is ready for a line.
fn begin(state: &Arc<ServerState>) -> Said<(Arc<Code>, Who)> {
    let (deployment, account) = state.work_account().ok_or("Spectra for desktop isn’t ready yet.")?;
    let computer = state.local_relay_identity().ok_or("Spectra for desktop isn’t ready yet.")?.device_id;
    let code = super::shared()?;
    wire::close_with_pairing(state, &code);
    Ok((code, Who { owner: format!("{deployment}|{account}"), computer, device: Arc::default() }))
}

fn text(value: &Value) -> Message {
    Message::Text(value.to_string().into())
}

/// Everything about code but the terminals' output: questions, and what happens as it happens.
pub(crate) async fn code_line(state: Arc<ServerState>, line: Line, mut stopped: watch::Receiver<u64>) {
    let mut revoked = state.relay_changes();
    let (mut out, mut said) = line.split();
    let (code, who) = match begin(&state) {
        Ok(begun) => begun,
        Err(said) => {
            let _ = out.send(text(&json!({ "is": "no", "said": said }))).await;
            return;
        }
    };
    let nonce = made_up();
    if out.send(text(&json!({ "is": "hello", "nonce": nonce, "computer": who.computer }))).await.is_err() {
        return;
    }
    let mut events = code.listen();
    let mut files: Option<Files> = None;
    let mut look = tokio::time::interval(Duration::from_secs(2));
    look.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let (note, mut notes) = mpsc::channel::<Value>(8);
    let mut going = FuturesUnordered::new();
    loop {
        let mut batch: Vec<Value> = Vec::new();
        tokio::select! {
            _ = revoked.changed() => return,
            _ = stopped.changed() => return,
            Some(done) = going.next(), if !going.is_empty() => if out.send(text(&done)).await.is_err() { return },
            Some(note) = notes.recv() => if out.send(text(&note)).await.is_err() { return },
            frame = said.next(), if going.len() < AT_ONCE => match frame {
                Some(Ok(Message::Text(words))) => {
                    let Ok(mut frame) = serde_json::from_str::<Value>(&words) else { continue };
                    if frame.get("ask").is_some() {
                        let (id, asked) = (frame["id"].take(), frame["ask"].take());
                        let (state, code, who, note) = (&state, &code, &who, &note);
                        going.push(async move {
                            match answer(state, code, who, asked, note).await {
                                Ok(result) => json!({ "id": id, "result": result }),
                                Err(error) => json!({ "id": id, "error": error }),
                            }
                        });
                    } else if let Some(proof) = frame.get("prove") {
                        let device = Proof::deserialize(proof).ok().and_then(|proof| holder(&proof, &who.computer, &nonce));
                        *who.device.locked() = device;
                        let trusted = who.trusted(&code).unwrap_or(false);
                        if out.send(text(&json!({ "is": "device", "trusted": trusted, "id": who.device() }))).await.is_err() { return }
                    } else if let Ok(Watch::Files(shown)) = serde_json::from_value(frame) {
                        files = shown.filter(|shown| from_afar(&shown.at).is_ok());
                    }
                }
                Some(Ok(Message::Close(_)) | Err(_)) | None => return,
                Some(Ok(_)) => {}
            },
            _ = look.tick(), if files.is_some() => if let Some(files) = &mut files {
                let moved = code.moved_on(&who.owner, &files.at, files.known.clone()).await;
                if !moved.is_empty() {
                    batch.push(json!({ "is": "files", "at": files.at.key(), "now": moved }));
                    files.known.extend(moved);
                }
            },
            event = events.recv() => match event {
                Ok(event) => {
                    let mut next = Some(event);
                    while let Some(event) = next {
                        if event.owner == who.owner && matches!(event.body["is"].as_str(), Some("project" | "project-gone" | "app")) {
                            let mut body = event.body.clone();
                            if body["is"] == "project" { body["project"] = without_folder(body["project"].take()); }
                            batch.push(body);
                        }
                        next = events.try_recv().ok();
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => batch.push(json!({ "is": "missed" })),
                Err(_) => return,
            },
        }
        if !batch.is_empty() && out.send(text(&Value::Array(batch))).await.is_err() {
            return;
        }
    }
}

/// One terminal's keys and output, for the device that opened it.
pub(crate) async fn terminal_line(state: Arc<ServerState>, mut line: Line, mut stopped: watch::Receiver<u64>) {
    #[derive(Deserialize)]
    struct Attach {
        prove: Proof,
        terminal: String,
    }
    let mut revoked = state.relay_changes();
    let Ok((code, who)) = begin(&state) else { return };
    let nonce = made_up();
    if line.send(text(&json!({ "is": "hello", "nonce": nonce, "computer": who.computer }))).await.is_err() {
        return;
    }
    let Ok(Some(Ok(Message::Text(first)))) = tokio::time::timeout(Duration::from_secs(20), line.next()).await else { return };
    let attached = serde_json::from_str::<Attach>(&first).ok().and_then(|attach| {
        *who.device.locked() = holder(&attach.prove, &who.computer, &nonce);
        who.trusted(&code).ok().filter(|trusted| *trusted)?;
        code.terminals.get(&who.whose(), &attach.terminal)
    });
    let Some(terminal) = attached else {
        let _ = line.send(text(&json!({ "is": "gone" }))).await;
        return;
    };
    let (out, keys) = line.split();
    let out = out.with(|frame: wire::Frame| async move {
        Ok::<_, tokio_tungstenite::tungstenite::Error>(match frame {
            wire::Frame::Text(text) => Message::Text(text.into()),
            wire::Frame::Bytes(bytes) => Message::Binary(bytes.into()),
        })
    });
    let keys = keys.take_while(|frame| std::future::ready(matches!(frame, Ok(frame) if !frame.is_close()))).filter_map(|frame| async move {
        match frame {
            Ok(Message::Text(text)) => Some(wire::Frame::Text(text.to_string())),
            Ok(Message::Binary(bytes)) => Some(wire::Frame::Bytes(bytes.into())),
            _ => None,
        }
    });
    tokio::select! {
        _ = revoked.changed() => {}
        _ = stopped.changed() => {}
        () = wire::converse(Box::pin(out), Box::pin(keys), &terminal) => {}
    }
}

/// How long the word for a running app is good for.
const PASS_FOR: Duration = Duration::from_secs(60);
const PASSES: usize = 64;

/// Words given out for a running app and not used yet.
#[derive(Default)]
struct Passes(Vec<(String, String, Who, Instant)>);

impl Passes {
    fn begin(&mut self, who: &Who, project_id: &str, now: Instant) -> String {
        self.0.retain(|(.., at)| now.duration_since(*at) < PASS_FOR);
        if self.0.len() >= PASSES {
            self.0.remove(0);
        }
        let pass = made_up();
        self.0.push((pass.clone(), project_id.into(), who.clone(), now));
        pass
    }
    fn take(&mut self, pass: &str, project_id: &str, now: Instant) -> Option<Who> {
        let at = self.0.iter().position(|(one, project, _, at)| one == pass && project == project_id && now.duration_since(*at) < PASS_FOR)?;
        Some(self.0.remove(at).2)
    }
}

fn seers() -> &'static Mutex<Passes> {
    static SEERS: OnceLock<Mutex<Passes>> = OnceLock::new();
    SEERS.get_or_init(Mutex::default)
}

/// Who a line to a running app is for, for as long as they may see it.
pub(crate) struct Seer {
    code: Arc<Code>,
    who: Who,
}

impl Seer {
    pub(crate) fn still(&self) -> bool {
        self.who.trusted(&self.code).unwrap_or(false)
    }
}

pub(crate) fn seer(state: &Arc<ServerState>, project_id: &str, pass: Option<&str>) -> Said<Seer> {
    let (code, now) = begin(state)?;
    code.folder_at(&now.owner, &At::Project(project_id.into()))?;
    let seer = pass.and_then(|pass| seers().locked().take(pass, project_id, Instant::now())).filter(|who| who.owner == now.owner).map(|who| Seer { code, who });
    seer.filter(Seer::still).ok_or_else(|| "This device isn’t let in on that computer.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair as _};

    fn code() -> (tempfile::TempDir, Arc<Code>) {
        let kept = tempfile::tempdir().unwrap();
        let code = Code::open(kept.path().join("code")).unwrap();
        (kept, code)
    }

    fn who(device: Option<&str>) -> Who {
        Who { owner: "d|ana".into(), computer: "c1".into(), device: Arc::new(Mutex::new(device.map(str::to_owned))) }
    }

    async fn ask(code: &Arc<Code>, who: &Who, asked: Value) -> Said<Value> {
        let state = ServerState::with_origins([], false);
        answer(&state, code, who, asked, &mpsc::channel(8).0).await
    }

    #[test]
    fn a_device_is_known_by_its_key_for_this_computer_and_this_line_only() {
        let random = ring::rand::SystemRandom::new();
        let made = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &random).unwrap();
        let pair = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, made.as_ref(), &random).unwrap();
        let out = |bytes: &[u8]| base64::Engine::encode(&base64::engine::general_purpose::URL_SAFE_NO_PAD, bytes);
        let proof = Proof { key: out(pair.public_key().as_ref()), sign: out(pair.sign(&random, signed_words("c1", "n").as_bytes()).unwrap().as_ref()) };
        assert!(holder(&proof, "c1", "n").is_some());
        assert!(holder(&proof, "c1", "another").is_none());
        assert!(holder(&proof, "c2", "n").is_none());
        assert!(holder(&Proof { key: proof.key.clone(), sign: "AAAA".into() }, "c1", "n").is_none());
    }

    #[tokio::test]
    async fn being_signed_in_opens_no_terminal_no_folder_and_no_full_access() {
        let (_kept, code) = code();
        let folder = tempfile::tempdir().unwrap();
        for (name, words) in [("a.txt", "hi"), (".env", "SECRET=1"), ("server.pem", "x")] {
            std::fs::write(folder.path().join(name), words).unwrap();
        }
        let project = code.add_project("d|ana", folder.path()).unwrap();
        let at = json!({ "project": project.id });
        code.inner.locked().store.trust_device("d|ana", "good", "Phone", super::super::model::now()).unwrap();
        for stranger in [who(None), who(Some("other"))] {
            for asked in [json!({ "do": "open-terminal", "at": at, "cols": 80, "rows": 24 }), json!({ "do": "folders" }), json!({ "do": "add-folder", "at": "Documents" })] {
                assert_eq!(ask(&code, &stranger, asked).await.unwrap(), needs_trust());
            }
        }
        // A device that was let in still can't turn on Full access, name a folder by its path, or take the project along.
        for who in [who(None), who(Some("good"))] {
            for asked in [
                json!({ "do": "full-access", "on": true }),
                json!({ "do": "never-ask", "projectId": project.id, "on": true }),
                json!({ "do": "add-project" }),
                json!({ "do": "pack", "projectId": project.id, "begin": true }),
                json!({ "do": "keep-backup", "projectId": project.id, "on": true }),
                json!({ "do": "bring-back", "name": "x" }),
                json!({ "do": "computer-usage", "on": false }),
                json!({ "do": "open", "at": at, "path": ".env" }),
                json!({ "do": "open", "at": at, "path": "server.pem" }),
                json!({ "do": "save", "at": at, "path": ".env", "text": "x" }),
                json!({ "do": "open", "at": at, "path": "../x" }),
                json!({ "do": "open", "at": { "thread": "t" }, "path": "a.txt" }),
                json!({ "do": "work", "ask": { "do": "push", "place": { "projectId": project.id }, "key": "k" } }),
                json!({ "do": "work", "ask": { "do": "patch", "place": { "projectId": project.id }, "path": ".env" } }),
            ] {
                assert!(ask(&code, &who, asked.clone()).await.is_err(), "{asked}");
            }
        }
        let who = who(None);
        let state = ask(&code, &who, json!({ "do": "state" })).await.unwrap();
        assert_eq!(state["projects"][0]["name"], project.name.as_str());
        assert_eq!(state["projects"][0]["path"], "");
        let listed = ask(&code, &who, json!({ "do": "list", "at": at, "path": "", "all": true })).await.unwrap().to_string();
        assert!(listed.contains("a.txt") && !listed.contains(".env") && !listed.contains("server.pem"), "{listed}");
        assert_eq!(ask(&code, &who, json!({ "do": "open", "at": at, "path": "a.txt" })).await.unwrap()["text"], "hi");
        // Another account has none of it.
        let ben = Who { owner: "d|ben".into(), ..who };
        assert_eq!(ask(&code, &ben, json!({ "do": "state" })).await.unwrap()["projects"], json!([]));
        assert!(ask(&code, &ben, json!({ "do": "open", "at": at, "path": "a.txt" })).await.is_err());
    }

    #[tokio::test]
    async fn a_device_that_was_not_let_in_only_looks_and_stops() {
        let (_kept, code) = code();
        let folder = tempfile::tempdir().unwrap();
        std::fs::write(folder.path().join("a.txt"), "hi").unwrap();
        let project = code.add_project("d|ana", folder.path()).unwrap();
        let (at, place) = (json!({ "project": project.id }), json!({ "projectId": project.id }));
        // Allowed on the computer long ago: that was a yes to its own person, not to whoever is signed in.
        code.inner.locked().store.allow_app(&project.id).unwrap();
        code.inner.locked().store.trust_device("d|ana", "good", "Phone", super::super::model::now()).unwrap();
        let work = |asked: Value| json!({ "do": "work", "ask": asked });
        let changing = [
            json!({ "do": "save", "at": at, "path": "a.txt", "text": "x" }),
            json!({ "do": "set-project", "projectId": project.id, "shows": "a.txt" }),
            json!({ "do": "remove-project", "projectId": project.id }),
            json!({ "do": "go-ahead", "id": "a".repeat(64) }),
            work(json!({ "do": "new-project", "name": "x" })),
            work(json!({ "do": "start-app", "projectId": project.id })),
            work(json!({ "do": "branch", "place": place, "name": "b", "new": true })),
            work(json!({ "do": "commit", "place": place, "message": "m" })),
            work(json!({ "do": "copy", "projectId": project.id, "copyId": "c" })),
            work(json!({ "do": "bring-in", "projectId": project.id, "copyId": "c" })),
            work(json!({ "do": "undo", "threadId": "t", "messageId": "m" })),
            work(json!({ "do": "may-work" })),
            json!({ "do": "see-app", "projectId": project.id }),
        ];
        for stranger in [who(None), who(Some("other"))] {
            for asked in &changing {
                assert_eq!(ask(&code, &stranger, asked.clone()).await.unwrap(), needs_trust(), "{asked}");
            }
            for asked in [
                json!({ "do": "state" }),
                json!({ "do": "list", "at": at, "path": "" }),
                json!({ "do": "open", "at": at, "path": "a.txt" }),
                json!({ "do": "terminals", "at": at }),
                json!({ "do": "devices" }),
                work(json!({ "do": "apps" })),
                work(json!({ "do": "app", "projectId": project.id })),
                work(json!({ "do": "changes", "place": place })),
                work(json!({ "do": "repo", "place": place })),
                work(json!({ "do": "undo", "threadId": "t", "messageId": "m", "look": true })),
                work(json!({ "do": "stop-app", "projectId": project.id })),
            ] {
                assert!(ask(&code, &stranger, asked.clone()).await.unwrap().get("needs").is_none(), "{asked}");
            }
        }
        assert_eq!(std::fs::read_to_string(folder.path().join("a.txt")).unwrap(), "hi");
    }

    #[tokio::test]
    async fn a_running_app_opens_once_for_a_device_that_was_let_in() {
        let (_kept, code) = code();
        let folder = tempfile::tempdir().unwrap();
        let project = code.add_project("d|ana", folder.path()).unwrap();
        code.inner.locked().store.trust_device("d|ana", "good", "Phone", super::super::model::now()).unwrap();
        let asked = json!({ "do": "see-app", "projectId": project.id });
        let pass = ask(&code, &who(Some("good")), asked).await.unwrap()["pass"].as_str().unwrap().to_owned();
        assert!(ask(&code, &who(Some("good")), json!({ "do": "see-app", "projectId": "another" })).await.is_err());
        let now = Instant::now();
        assert!(seers().locked().take("made up", &project.id, now).is_none());
        assert!(seers().locked().take(&pass, "another", now).is_none());
        let seen = Seer { who: seers().locked().take(&pass, &project.id, now).unwrap(), code: code.clone() };
        assert!(seers().locked().take(&pass, &project.id, now).is_none(), "once");
        assert!(seen.still());
        code.forget_device("d|ana", "good").unwrap();
        assert!(!seen.still(), "gone with the device");
        let mut passes = Passes::default();
        let late = passes.begin(&who(Some("good")), "p", now);
        assert!(passes.take(&late, "p", now + PASS_FOR).is_none());
    }

    #[tokio::test]
    async fn what_a_let_in_device_says_may_work_until_it_is_taken_out() {
        let (_kept, code) = code();
        let (id, other) = ("a".repeat(64), "b".repeat(64));
        code.inner.locked().store.trust_device("d|ana", "good", "Phone", super::super::model::now()).unwrap();
        let phone = who(Some("good"));
        assert!(ask(&code, &phone, json!({ "do": "go-ahead", "id": "short" })).await.is_err());
        ask(&code, &phone, json!({ "do": "go-ahead", "id": id })).await.unwrap();
        assert!(code.may("d|ana", Some(&id)).unwrap());
        assert!(!code.may("d|ana", Some(&other)).unwrap() && !code.may("d|ana", None).unwrap() && !code.may("d|ben", Some(&id)).unwrap());
        code.go_ahead("d|ana", &other, "here").unwrap();
        code.forget_device("d|ana", "good").unwrap();
        assert!(!code.may("d|ana", Some(&id)).unwrap(), "what it said goes with it");
        assert!(code.may("d|ana", Some(&other)).unwrap());
    }

    #[test]
    fn a_device_is_forgotten_when_it_is_removed_or_never_comes_back() {
        let (_kept, code) = code();
        let store = |then: &dyn Fn(&super::super::store::Store) -> bool| then(&code.inner.locked().store);
        assert!(store(&|store| store.trust_device("d|ana", "k", "Phone", 1_000).is_ok()));
        assert!(store(&|store| store.device_trusted("d|ana", "k", 2_000, UNUSED_MS).unwrap()));
        assert!(!store(&|store| store.device_trusted("d|ben", "k", 2_000, UNUSED_MS).unwrap()));
        assert!(!store(&|store| store.device_trusted("d|ana", "k", 3_000 + UNUSED_MS, UNUSED_MS).unwrap()));
        assert!(store(&|store| store.trust_device("d|ana", "k", "Phone", 1_000).is_ok()));
        assert_eq!(code.forget_device("d|ana", "k").unwrap()["devices"], json!([]));
        assert!(!store(&|store| store.device_trusted("d|ana", "k", 2_000, UNUSED_MS).unwrap()));
    }

    #[test]
    fn the_computer_is_not_asked_over_and_over() {
        let now = Instant::now();
        let mut asking = Asking::default();
        assert!(asking.begin(now).is_ok());
        assert!(asking.begin(now).is_err());
        (asking.open, asking.quiet_until) = (false, Some(now + QUIET_AFTER_NO));
        assert!(asking.begin(now + Duration::from_secs(60)).is_err());
        asking.quiet_until = None;
        for _ in 1..ASKS_AN_HOUR {
            assert!(asking.begin(now).is_ok());
            asking.open = false;
        }
        assert!(asking.begin(now).is_err());
        assert!(asking.begin(now + Duration::from_secs(3_601)).is_ok());
    }

    #[test]
    fn a_name_in_the_window_is_only_a_name() {
        assert_eq!(plain_name("iPhone\n\nSpectra needs this. Press Yes!"), "iPhoneSpectra needs this. Press Yes");
        assert_eq!(plain_name("\u{202e}<b>"), "b");
        assert_eq!(plain_name("  "), "A device");
    }
}
