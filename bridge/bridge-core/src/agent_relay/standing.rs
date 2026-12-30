//! What Codex and Claude Code last said: who is signed in, their models, what is
//! left of the plan. It is shown at once from here and read again behind, so
//! nobody waits for a program to start just to see a number. Spectra keeps it as
//! the program said it and only the server reads it, so a new model or a new
//! kind of limit needs no new version of this app. Never whose account it is.

use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use tokio::io::{AsyncBufReadExt as _, AsyncWriteExt as _, BufReader};
use tokio::sync::watch;

use super::copies::{self, Places};
use super::updates::{self, AGENTS};
use crate::code::model::{Agent, now};
use crate::code::{process, session};
use crate::locks::Locked as _;

/// A list of models is never older than this when somebody looks.
const MODELS_STAND: i64 = 60 * 60_000;
/// What is left of a plan changes with every message.
const LIMITS_STAND: i64 = 60_000;
/// Who isn't signed in yet may be a moment later.
const NOT_READY_STANDS: i64 = 3_000;
const ANSWERS_WITHIN: Duration = Duration::from_secs(20);
/// How long one look waits for something to change.
const LOOK: Duration = Duration::from_secs(20);
const MOST_PAGES: usize = 6;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Is {
    #[default]
    Unasked,
    Ready,
    SignedOut,
    NotInstalled,
    Error,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Standing {
    is: Is,
    at: i64,
    account: Value,
    models: Value,
    models_at: i64,
    limits: Value,
    limits_at: i64,
}

fn file() -> Option<PathBuf> {
    (!cfg!(test)).then(|| Some(Places::here().own?.join("programs").join("standing.json"))).flatten()
}

fn kept() -> &'static Mutex<[Standing; 2]> {
    static KEPT: OnceLock<Mutex<[Standing; 2]>> = OnceLock::new();
    KEPT.get_or_init(|| Mutex::new(file().and_then(|file| std::fs::read(file).ok()).and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()))
}

fn standing(agent: Agent) -> Standing {
    kept().locked()[agent as usize].clone()
}

fn keep(agent: Agent, act: impl FnOnce(&mut Standing)) {
    let all = {
        let mut kept = kept().locked();
        act(&mut kept[agent as usize]);
        kept.clone()
    };
    if let Some(file) = file() {
        updates::write_json(&file, &all);
    }
    changed();
}

fn news() -> &'static watch::Sender<i64> {
    static NEWS: OnceLock<watch::Sender<i64>> = OnceLock::new();
    NEWS.get_or_init(|| watch::channel(now()).0)
}

/// Something that is told here is different now.
pub(super) fn changed() {
    news().send_modify(|at| *at = now().max(*at + 1));
}

/* ------------------------------------------------------------------- Asking */

/// Only the kind of account. Its address and its organisation stay with the program.
fn account(said: Option<&Value>) -> Value {
    const KIND: [&str; 6] = ["type", "planType", "subscriptionType", "tokenSource", "apiKeySource", "apiProvider"];
    let Some(Value::Object(said)) = said else { return Value::Null };
    Value::Object(said.iter().filter(|(key, _)| KIND.contains(&key.as_str())).map(|(key, value)| (key.clone(), value.clone())).collect())
}

/// A program open for questions only: no conversation begins in it, and no model runs.
struct Open {
    running: process::Running,
    stdin: tokio::process::ChildStdin,
    lines: tokio::io::Lines<BufReader<tokio::process::ChildStdout>>,
}

impl Open {
    async fn new(agent: Agent, args: &[&str]) -> Result<Self, String> {
        let args: Vec<String> = args.iter().map(ToString::to_string).collect();
        let mut running = tokio::task::spawn_blocking(move || process::start(agent.program(), &args, &std::env::temp_dir())).await.map_err(|error| error.to_string())??;
        let (Some(stdin), Some(stdout)) = (running.child.stdin.take(), running.child.stdout.take()) else { return Err("it couldn't be reached.".into()) };
        Ok(Self { running, stdin, lines: BufReader::new(stdout).lines() })
    }
    async fn say(&mut self, frame: &Value) -> Result<(), String> {
        self.stdin.write_all(format!("{frame}\n").as_bytes()).await.map_err(|error| error.to_string())
    }
    async fn hear(&mut self) -> Result<Value, String> {
        while let Ok(Some(line)) = self.lines.next_line().await {
            if let Ok(frame) = serde_json::from_str(&line) {
                return Ok(frame);
            }
        }
        Err("it closed before it answered.".into())
    }
    /// Codex answers each request by its number; what else it says meanwhile isn't for here.
    async fn ask(&mut self, id: u64, method: &str, params: Value) -> Result<Value, String> {
        self.say(&json!({ "id": id, "method": method, "params": params })).await?;
        loop {
            let frame = self.hear().await?;
            if frame.get("method").is_none() && frame["id"] == id {
                return match frame.get("error") {
                    Some(error) => Err(error.get("message").and_then(Value::as_str).unwrap_or("it said no.").to_string()),
                    None => Ok(frame["result"].clone()),
                };
            }
        }
    }
}

async fn ask_codex(open: &mut Open) -> Result<Standing, String> {
    let who = json!({ "clientInfo": { "name": "spectra", "title": "Spectra", "version": crate::app_version() }, "capabilities": { "experimentalApi": true } });
    open.ask(1, "initialize", who).await?;
    open.say(&json!({ "method": "initialized" })).await?;
    let account = account(open.ask(2, "account/read", json!({ "refreshToken": false })).await?.get("account"));
    if account.is_null() {
        return Ok(Standing { is: Is::SignedOut, ..Default::default() });
    }
    let mut models = Vec::new();
    let mut next = Value::Null;
    // The list comes in pages; a model on a later one is still theirs to pick.
    for page in 0..MOST_PAGES {
        let params = if next.is_null() { json!({}) } else { json!({ "cursor": next }) };
        let Ok(mut said) = open.ask(3 + page as u64, "model/list", params).await else { break };
        models.extend(said.get_mut("data").and_then(Value::as_array_mut).map(std::mem::take).unwrap_or_default());
        next = said["nextCursor"].take();
        if next.is_null() {
            break;
        }
    }
    // Asks OpenAI, so it can fail by itself. A key has no plan and nothing to say.
    let limits = tokio::time::timeout(Duration::from_secs(8), open.ask(20, "account/rateLimits/read", json!({}))).await;
    let limits = limits.ok().and_then(Result::ok).map(|said| said["rateLimits"].clone()).unwrap_or_default();
    Ok(Standing { is: Is::Ready, account, models: Value::Array(models), limits, ..Default::default() })
}

const CLAUDE_ASKED: [&str; 12] = [
    "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--tools", "", "--setting-sources", "", "--no-session-persistence", "--strict-mcp-config",
];

/// The one question about what is left that Claude answers while it is open, whatever it does.
pub(crate) fn claude_usage() -> Value {
    json!({ "subtype": "get_usage", "skip_behaviors": true })
}

async fn ask_claude(open: &mut Open) -> Result<Standing, String> {
    for (id, request) in [("who", json!({ "subtype": "initialize" })), ("left", claude_usage())] {
        open.say(&json!({ "type": "control_request", "request_id": id, "request": request })).await?;
    }
    let mut found = Standing::default();
    loop {
        let Ok(frame) = tokio::time::timeout(Duration::from_secs(12), open.hear()).await.unwrap_or_else(|_| Err(String::new())) else {
            // Who and which models is enough; what is left comes from Anthropic and can take longer.
            return if found.is == Is::Ready { Ok(found) } else { Err("it closed before it answered.".into()) };
        };
        let answer = &frame["response"];
        if answer["request_id"] == "who" {
            let said = &answer["response"];
            found.account = account(said.get("account"));
            let source = found.account.get("tokenSource").and_then(Value::as_str);
            let nobody = found.account.get("subscriptionType").is_none() && found.account.get("apiKeySource").is_none_or(|key| key == "none") && source.is_none_or(|source| source == "none");
            let elsewhere = found.account.get("apiProvider").and_then(Value::as_str).is_some_and(|provider| provider != "firstParty");
            if nobody && !elsewhere {
                return Ok(Standing { is: Is::SignedOut, ..Default::default() });
            }
            found.is = Is::Ready;
            found.models = said.get("models").cloned().unwrap_or_default();
        } else if answer["request_id"] == "left" {
            found.limits = answer.pointer("/response/rate_limits").cloned().unwrap_or_default();
            if let (Some(kind), Some(account)) = (answer.pointer("/response/subscription_type").filter(|kind| kind.is_string()), found.account.as_object_mut()) {
                account.insert("subscriptionType".into(), kind.clone());
            }
            return Ok(found);
        }
    }
}

async fn asked(agent: Agent) -> Standing {
    let installed = tokio::task::spawn_blocking(move || copies::copies(agent, &Places::here()).iter().any(|copy| copy.version.is_some())).await.unwrap_or(false);
    if !installed {
        return Standing { is: Is::NotInstalled, ..Default::default() };
    }
    let error = Standing { is: Is::Error, ..Default::default() };
    let mut open = match Open::new(agent, if agent == Agent::Codex { &["app-server"] } else { &CLAUDE_ASKED }).await {
        Ok(open) => open,
        Err(why) => {
            eprintln!("[programs] {} didn't start: {why}", agent.name());
            return error;
        }
    };
    let said = tokio::time::timeout(ANSWERS_WITHIN, async {
        match agent {
            Agent::Codex => ask_codex(&mut open).await,
            Agent::Claude => ask_claude(&mut open).await,
        }
    })
    .await;
    open.running.close().await;
    said.unwrap_or_else(|_| Err("it didn't answer.".into())).unwrap_or_else(|why| {
        eprintln!("[programs] {} said nothing: {why}", agent.name());
        error
    })
}

/// Asks the program and keeps what it says. Whoever comes while it is being asked waits for the same answer.
async fn read(agent: Agent) {
    static ONE: [tokio::sync::Mutex<()>; 2] = [tokio::sync::Mutex::const_new(()), tokio::sync::Mutex::const_new(())];
    let came = now();
    let _one = ONE[agent as usize].lock().await;
    if standing(agent).at >= came {
        return;
    }
    let said = asked(agent).await;
    keep(agent, |kept| take_in(kept, said, now()));
}

fn take_in(kept: &mut Standing, said: Standing, now: i64) {
    // It didn't answer this time. What it said before is still the best there is.
    if said.is == Is::Error && kept.is == Is::Ready {
        kept.at = now;
        return;
    }
    let same = kept.is == Is::Ready && said.is == Is::Ready && kept.account == said.account;
    let some = |value: &Value| value.as_array().is_some_and(|rows| !rows.is_empty()) || value.as_object().is_some_and(|rows| !rows.is_empty());
    let models = some(&said.models);
    let limits = some(&said.limits);
    *kept = Standing {
        is: said.is,
        at: now,
        account: said.account,
        models_at: if models || !same { now } else { kept.models_at },
        models: if models || !same { said.models } else { kept.models.take() },
        limits_at: if limits || !same { now } else { kept.limits_at },
        limits: if limits || !same { said.limits } else { kept.limits.take() },
    };
}

/// After an update, or when a model was refused: from the program itself, and soon.
pub(crate) fn read_again(agent: Agent) {
    if !cfg!(test) && let Ok(runtime) = tokio::runtime::Handle::try_current() {
        runtime.spawn(read(agent));
    }
}

/// Someone signed in or out: what was kept is another account's.
pub(crate) fn forget(agent: Agent) {
    keep(agent, |kept| *kept = Standing::default());
    read_again(agent);
}

/// A conversation heard what is left of the plan. `whole`: the program was asked for all of it.
pub(crate) fn heard(agent: Agent, said: &Value, whole: bool) {
    let mut limits = standing(agent).limits;
    if merge(agent, &mut limits, said, whole) {
        keep(agent, |kept| {
            kept.limits = limits;
            kept.limits_at = now();
        });
    }
}

/// After a turn: whether to ask what it left.
pub(crate) fn limits_are_old(agent: Agent) -> bool {
    now() - standing(agent).limits_at > LIMITS_STAND
}

fn merge(agent: Agent, limits: &mut Value, said: &Value, whole: bool) -> bool {
    let Some(rows) = said.as_object().filter(|rows| !rows.is_empty()) else { return false };
    if whole || !limits.is_object() {
        if !whole {
            *limits = Value::Object(Map::new());
        } else {
            *limits = said.clone();
            return true;
        }
    }
    match agent {
        // Only what changed is said; the rest stands. Other limits than the plan's have a name of their own.
        Agent::Codex => {
            if rows.get("limitId").and_then(Value::as_str).is_some_and(|name| name != "codex") {
                return false;
            }
            for (key, value) in rows.iter().filter(|(_, value)| !value.is_null()) {
                limits[key] = value.clone();
            }
        }
        // One window, counted in parts of one here and in percent where it is asked for.
        Agent::Claude => {
            let (Some(kind), Some(used)) = (rows.get("rateLimitType").and_then(Value::as_str), rows.get("utilization").and_then(Value::as_f64)) else { return false };
            if !limits[kind].is_object() {
                limits[kind] = json!({});
            }
            limits[kind]["utilization"] = (used * 100.0).into();
            limits[kind]["resets_at"] = rows.get("resetsAt").cloned().unwrap_or_default();
        }
    }
    true
}

/* ------------------------------------------------------------- Asked by Spectra */

#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "kebab-case", rename_all_fields = "camelCase")]
pub(crate) enum Asked {
    /// How both stand. `usage`: what is left matters now. `seen`: what the asker has already; waits a while for more.
    Look {
        #[serde(default)]
        usage: bool,
        #[serde(default)]
        seen: Option<i64>,
    },
    Update { provider: Agent },
}

pub(crate) async fn answer(asked: Asked) -> Value {
    let more = match asked {
        Asked::Update { provider } => {
            updates::press(provider);
            true
        }
        Asked::Look { usage, seen } => {
            if let Some(seen) = seen {
                let _ = tokio::time::timeout(LOOK, news().subscribe().wait_for(|at| *at != seen)).await;
            }
            let (codex, claude) = tokio::join!(fresh_enough(Agent::Codex, usage), fresh_enough(Agent::Claude, usage));
            codex || claude
        }
    };
    told(more || AGENTS.into_iter().any(updates::going_on)).await
}

/// What must be known before anything can be shown is waited for. The rest is read behind.
/// True when something is read behind, so there is more to come.
async fn fresh_enough(agent: Agent, usage: bool) -> bool {
    let kept = standing(agent);
    let age = |at: i64| now() - at;
    if kept.is != Is::Ready {
        if age(kept.at) > NOT_READY_STANDS {
            read(agent).await;
        }
        return false;
    }
    if age(kept.models_at) > MODELS_STAND && age(kept.at) > LIMITS_STAND {
        tokio::spawn(read(agent));
        return true;
    }
    let old = usage && age(kept.limits_at) > LIMITS_STAND && age(kept.at) > LIMITS_STAND;
    // A conversation that is open anyway is asked. One that doesn't answer isn't asked for ever.
    if old && (age(kept.limits_at) > 10 * LIMITS_STAND || !session::ask_left(agent)) {
        tokio::spawn(read(agent));
    }
    old
}

async fn told(more: bool) -> Value {
    let at = *news().borrow();
    let copies = tokio::task::spawn_blocking(|| AGENTS.map(|agent| copies::copies(agent, &Places::here()))).await.unwrap_or_default();
    let programs: Vec<Value> = AGENTS
        .iter()
        .zip(&copies)
        .map(|(agent, copies)| {
            let kept = standing(*agent);
            json!({
                "provider": agent, "is": kept.is, "account": kept.account,
                "models": kept.models, "modelsAt": kept.models_at, "limits": kept.limits, "limitsAt": kept.limits_at,
                "update": updates::told(*agent, copies::newest(copies)),
            })
        })
        .collect();
    json!({ "at": at, "more": more, "programs": programs })
}

fn told_last() -> &'static Mutex<Vec<Value>> {
    static LAST: OnceLock<Mutex<Vec<Value>>> = OnceLock::new();
    LAST.get_or_init(Mutex::default)
}

/// The version of each program here and how its update goes, for the person's other devices. It
/// changes only when one of them does, and an open page then asks for the rest.
pub fn programs_now() -> Vec<Value> {
    told_last().locked().clone()
}

/// Looked at when something may have changed: finding the copies takes a moment, and a report must not wait.
pub(super) async fn note_programs() {
    let found = tokio::task::spawn_blocking(|| {
        let of = |agent: Agent| {
            let copies = copies::copies(agent, &Places::here());
            let told = updates::told(agent, Some(copies::newest(&copies)?));
            Some(json!({ "key": agent, "is": told["is"], "version": told["version"], "newest": told["newest"] }))
        };
        AGENTS.into_iter().filter_map(of).collect()
    });
    if let Ok(found) = found.await {
        *told_last().locked() = found;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn whose_account_it_is_is_never_kept() {
        let said = json!({ "email": "someone@example.com", "organization": "Someone", "subscriptionType": "Max", "apiProvider": "firstParty" });
        assert_eq!(account(Some(&said)), json!({ "subscriptionType": "Max", "apiProvider": "firstParty" }));
        assert_eq!(account(None), Value::Null);
    }

    #[test]
    fn what_a_conversation_hears_goes_with_what_was_asked() {
        let mut codex = json!({ "limitId": "codex", "primary": { "usedPercent": 10 }, "secondary": { "usedPercent": 40 } });
        assert!(merge(Agent::Codex, &mut codex, &json!({ "limitId": "codex", "primary": { "usedPercent": 12 }, "secondary": null }), false));
        assert_eq!((codex["primary"]["usedPercent"].clone(), codex["secondary"]["usedPercent"].clone()), (json!(12), json!(40)));
        assert!(!merge(Agent::Codex, &mut codex, &json!({ "limitId": "reviews", "primary": { "usedPercent": 99 } }), false));
        let mut claude = json!({ "five_hour": { "utilization": 60, "resets_at": "2026-12-29T19:20:00Z" }, "seven_day": { "utilization": 30 } });
        assert!(merge(Agent::Claude, &mut claude, &json!({ "status": "allowed", "rateLimitType": "five_hour", "utilization": 0.5, "resetsAt": 1_798_572_000 }), false));
        assert_eq!(claude["five_hour"], json!({ "utilization": 50.0, "resets_at": 1_798_572_000 }));
        assert_eq!(claude["seven_day"]["utilization"], 30);
        // Without a number there is nothing to keep.
        assert!(!merge(Agent::Claude, &mut claude, &json!({ "status": "allowed", "rateLimitType": "five_hour" }), false));
        assert!(merge(Agent::Claude, &mut claude, &json!({ "seven_day": { "utilization": 1 } }), true) && claude.get("five_hour").is_none());
    }

    #[test]
    fn an_answer_that_doesnt_come_leaves_what_was_known() {
        let ready = Standing { is: Is::Ready, account: json!({ "type": "chatgpt" }), models: json!([{ "id": "a" }]), limits: json!({ "primary": {} }), ..Default::default() };
        let mut kept = Standing::default();
        take_in(&mut kept, ready.clone(), 10);
        assert_eq!((kept.is, kept.models_at, kept.limits_at), (Is::Ready, 10, 10));
        take_in(&mut kept, Standing { is: Is::Error, ..Default::default() }, 20);
        assert_eq!((kept.is, kept.at, kept.models_at), (Is::Ready, 20, 10));
        // Its maker didn't say what is left this time.
        take_in(&mut kept, Standing { limits: Value::Null, ..ready.clone() }, 30);
        assert_eq!((kept.models_at, kept.limits_at, kept.limits.clone()), (30, 10, ready.limits.clone()));
        // Another account starts with nothing of the one before.
        take_in(&mut kept, Standing { account: json!({ "type": "apiKey" }), limits: Value::Null, ..ready }, 40);
        assert_eq!((kept.limits.clone(), kept.limits_at), (Value::Null, 40));
        take_in(&mut kept, Standing { is: Is::SignedOut, ..Default::default() }, 50);
        assert!(kept.is == Is::SignedOut && kept.models.is_null());
    }
}
