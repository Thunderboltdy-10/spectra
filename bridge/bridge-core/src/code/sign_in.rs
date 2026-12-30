//! Signing in to Codex or Claude from inside Spectra (docs/workspace/12-code.md).
//! Each program does its own signing in, out of sight, and keeps its own
//! sign-in. Spectra shows the page's link, and hands a code that is given back
//! to the program's input once. That code comes from a page to this computer
//! only: it is never written down, never in an error and never sent on.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse as _, Response};
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt as _, AsyncReadExt as _, AsyncWriteExt as _, BufReader};
use tokio::sync::{Notify, mpsc, watch};

use super::model::{Agent, new_id};
use super::{Said, blocking, process, session};
use crate::locks::Locked as _;

/// A page left open this long is no longer waited for.
const LONGEST: Duration = Duration::from_secs(15 * 60);
/// How long one look waits for something to change.
const LOOK: Duration = Duration::from_secs(20);
pub(crate) const CODE_CHARS: usize = 4096;

#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "kebab-case", rename_all_fields = "camelCase")]
pub(crate) enum Asked {
    /// `device`: from another device, which gets a short code to type. `key`: with an API key
    /// instead of a plan; Claude asks for it on its own page, Codex takes it here.
    Begin {
        provider: Agent,
        #[serde(default)]
        device: bool,
        #[serde(default)]
        key: bool,
        #[serde(default)]
        api_key: Option<String>,
    },
    Code { id: String, code: String },
    Look { id: String, seen: Option<String> },
    Cancel { id: String },
    SignOut { provider: Agent },
}

impl Asked {
    /// What may come through Spectra's servers, from someone's other device: never a code or a key.
    #[allow(clippy::wrong_self_convention)]
    pub(crate) fn from_afar(&self) -> bool {
        match self {
            Self::Begin { provider, device, key, api_key } => *provider == Agent::Codex && *device && !key && api_key.is_none(),
            Self::Look { .. } | Self::Cancel { .. } => true,
            Self::Code { .. } | Self::SignOut { .. } => false,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
enum State {
    Starting,
    /// The person is on the program's own page. `show`: what to type there. `paste`: a code comes back from it.
    Waiting { url: String, show: Option<String>, paste: bool },
    /// The code was handed over, and the program looks at it.
    Checking,
    Done,
    Failed(String),
}

impl State {
    fn told(&self, id: &str) -> Value {
        match self {
            Self::Starting => json!({ "id": id, "is": "starting" }),
            Self::Waiting { url, show, paste } => json!({ "id": id, "is": "waiting", "url": url, "show": show, "paste": paste }),
            Self::Checking => json!({ "id": id, "is": "checking" }),
            Self::Done => json!({ "id": id, "is": "done" }),
            Self::Failed(message) => json!({ "id": id, "is": "failed", "message": message }),
        }
    }
    fn word(&self) -> &'static str {
        match self {
            Self::Starting => "starting",
            Self::Waiting { .. } => "waiting",
            Self::Checking => "checking",
            Self::Done => "done",
            Self::Failed(_) => "failed",
        }
    }
}

struct Going {
    provider: Agent,
    state: watch::Sender<State>,
    code: mpsc::Sender<String>,
    stop: Notify,
}

fn all() -> &'static Mutex<HashMap<String, Arc<Going>>> {
    static ALL: OnceLock<Mutex<HashMap<String, Arc<Going>>>> = OnceLock::new();
    ALL.get_or_init(Mutex::default)
}

fn found(id: &str) -> Said<Arc<Going>> {
    all().locked().get(id).cloned().ok_or_else(|| "That sign-in was closed. Start it again.".into())
}

/// Only the program's own maker's pages, and only over https.
fn page_of(provider: Agent, text: &str) -> Option<String> {
    let hosts: &[&str] = match provider {
        Agent::Claude => &["claude.ai", "claude.com", "anthropic.com"],
        Agent::Codex => &["openai.com", "chatgpt.com"],
    };
    let at = text.find("https://")?;
    let link = text[at..].split(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | '\u{1b}' | '\u{7}')).next()?;
    let url = reqwest::Url::parse(link).ok()?;
    let host = url.host_str()?;
    let theirs = hosts.iter().any(|own| host == *own || host.strip_suffix(own).is_some_and(|before| before.ends_with('.')));
    (url.scheme() == "https" && theirs && url.username().is_empty() && url.password().is_none() && url.port().is_none()).then(|| url.to_string())
}

/// What the program said of a failure, without what the person gave it.
fn without(said: &str, code: &str) -> String {
    let mut said = said.trim().to_string();
    for part in std::iter::once(code).chain(code.split('#')).filter(|part| part.len() > 3) {
        said = said.replace(part, "…");
    }
    said.chars().take(300).collect()
}

pub(crate) async fn call(Json(asked): Json<Asked>) -> Response {
    match answer(asked).await {
        Ok(value) => Json(value).into_response(),
        Err(said) => (StatusCode::BAD_REQUEST, said).into_response(),
    }
}

pub(crate) async fn answer(asked: Asked) -> Said<Value> {
    match asked {
        Asked::Begin { provider, device, key, api_key } => {
            if let Some(api_key) = api_key {
                return codex_key(provider, api_key).await;
            }
            let id = new_id();
            let (code, codes) = mpsc::channel(1);
            let going = Arc::new(Going { provider, state: watch::channel(State::Starting).0, code, stop: Notify::new() });
            {
                let mut all = all().locked();
                // One at a time for each program: the page of an earlier one is of no use any more.
                all.retain(|_, other| {
                    let same = other.provider == provider;
                    if same {
                        other.stop.notify_one();
                    }
                    !same
                });
                all.insert(id.clone(), going.clone());
            }
            tokio::spawn({
                let (going, id) = (going.clone(), id.clone());
                async move {
                    let signing = async {
                        match provider {
                            Agent::Claude => claude(&going, codes, key).await,
                            Agent::Codex => codex(&going, device).await,
                        }
                    };
                    let ended = tokio::select! {
                        ended = signing => ended,
                        () = going.stop.notified() => Err("You closed the sign-in.".to_string()),
                        () = tokio::time::sleep(LONGEST) => Err("The sign-in took too long. Start it again.".to_string()),
                    };
                    if ended.is_ok() {
                        crate::agent_relay::forget_standing(provider);
                    }
                    going.state.send_replace(ended.map_or_else(State::Failed, |()| State::Done));
                    tokio::time::sleep(Duration::from_secs(60)).await;
                    all().locked().remove(&id);
                }
            });
            look(&id, &going, Some("starting")).await
        }
        Asked::Look { id, seen } => {
            let going = found(&id)?;
            look(&id, &going, seen.as_deref()).await
        }
        Asked::Code { id, code } => {
            let code = code.trim().to_string();
            if code.is_empty() || code.len() > CODE_CHARS || code.chars().any(char::is_control) {
                return Err("That isn't the code. Copy it from the page again.".into());
            }
            let going = found(&id)?;
            going.code.try_send(code).map_err(|_| "That sign-in has a code already.".to_string())?;
            Ok(json!({}))
        }
        Asked::Cancel { id } => {
            if let Some(going) = all().locked().remove(&id) {
                going.stop.notify_one();
            }
            Ok(json!({}))
        }
        Asked::SignOut { provider } => {
            match provider {
                Agent::Codex => {
                    session::ask_codex("account/logout", Value::Null).await?;
                }
                Agent::Claude => {
                    let mut running = started("claude", &["auth", "logout"]).await?;
                    let done = tokio::time::timeout(Duration::from_secs(30), running.child.wait()).await;
                    running.close().await;
                    if !matches!(done, Ok(Ok(status)) if status.success()) {
                        return Err("Claude couldn't be signed out. Try again.".into());
                    }
                }
            }
            crate::agent_relay::forget_standing(provider);
            Ok(json!({}))
        }
    }
}

/// How it goes now, or as soon as that is something other than what was `seen`.
async fn look(id: &str, going: &Going, seen: Option<&str>) -> Said<Value> {
    let mut state = going.state.subscribe();
    let _ = tokio::time::timeout(LOOK, state.wait_for(|state| Some(state.word()) != seen)).await;
    let now = state.borrow().told(id);
    Ok(now)
}

async fn started(program: &'static str, args: &[&str]) -> Said<process::Running> {
    let args: Vec<String> = args.iter().map(ToString::to_string).collect();
    // `BROWSER`: the program prints its link instead of opening a window by itself.
    blocking(move || process::start_with(program, &args, &std::env::temp_dir(), &[("BROWSER", "true")])).await?
}

async fn claude(going: &Going, mut codes: mpsc::Receiver<String>, key: bool) -> Said<()> {
    let mut running = started("claude", &["auth", "login", if key { "--console" } else { "--claudeai" }]).await?;
    let (Some(mut stdin), Some(mut stdout), Some(mut stderr)) = (running.child.stdin.take(), running.child.stdout.take(), running.child.stderr.take()) else {
        return Err("Claude couldn't be reached.".into());
    };
    let errors = tokio::spawn(async move {
        let mut said = String::new();
        let _ = stderr.read_to_string(&mut said).await;
        said
    });
    let (mut said, mut bytes, mut given) = (String::new(), [0_u8; 4096], String::new());
    loop {
        tokio::select! {
            read = stdout.read(&mut bytes) => match read {
                Ok(read) if read > 0 => {
                    if said.len() < 64 * 1024 {
                        said.push_str(&String::from_utf8_lossy(&bytes[..read]));
                    }
                    // The whole link is there once something follows it.
                    let whole = said.find("https://").is_some_and(|at| said[at..].contains(char::is_whitespace));
                    if whole && *going.state.borrow() == State::Starting {
                        let url = page_of(Agent::Claude, &said).ok_or("Claude gave a link that isn't one of its own pages, so Spectra didn't open it.")?;
                        going.state.send_replace(State::Waiting { url, show: None, paste: true });
                    }
                }
                _ => break,
            },
            Some(code) = codes.recv() => {
                given = code;
                going.state.send_replace(State::Checking);
                if stdin.write_all(format!("{given}\n").as_bytes()).await.is_err() || stdin.flush().await.is_err() {
                    break;
                }
            }
        }
    }
    let done = tokio::time::timeout(Duration::from_secs(30), running.child.wait()).await;
    let succeeded = matches!(done, Ok(Ok(status)) if status.success());
    running.close().await;
    let said = errors.await.unwrap_or_default();
    if !succeeded {
        let line = said.lines().map(str::trim).rfind(|line| !line.is_empty()).unwrap_or("Claude didn't say why the sign-in stopped.");
        return Err(without(line.trim_start_matches("Couldn't log in: "), &given));
    }
    if claude_signed_in().await? { Ok(()) } else { Err("Claude says it is still signed out. Try again.".into()) }
}

/// Claude's own answer. The address in it isn't looked at.
async fn claude_signed_in() -> Said<bool> {
    let mut running = started("claude", &["auth", "status", "--json"]).await?;
    let mut said = String::new();
    if let Some(mut stdout) = running.child.stdout.take() {
        let _ = tokio::time::timeout(Duration::from_secs(20), stdout.read_to_string(&mut said)).await;
    }
    running.close().await;
    Ok(serde_json::from_str::<Value>(&said).ok().and_then(|status| status.get("loggedIn").and_then(Value::as_bool)).unwrap_or(false))
}

async fn codex(going: &Going, device: bool) -> Said<()> {
    let mut running = started("codex", &["app-server"]).await?;
    let (Some(mut stdin), Some(stdout)) = (running.child.stdin.take(), running.child.stdout.take()) else { return Err("Codex couldn't be reached.".into()) };
    let who = json!({ "clientInfo": { "name": "spectra", "title": "Spectra", "version": crate::app_version() } });
    let kind = if device { "chatgptDeviceCode" } else { "chatgpt" };
    let mut say = async |frame: Value| stdin.write_all(format!("{frame}\n").as_bytes()).await.map_err(|_| "Codex closed before you were signed in.".to_string());
    say(json!({ "id": 1, "method": "initialize", "params": who })).await?;
    say(json!({ "method": "initialized" })).await?;
    say(json!({ "id": 2, "method": "account/login/start", "params": { "type": kind } })).await?;
    let mut lines = BufReader::new(stdout).lines();
    let ended = loop {
        let Ok(Some(line)) = lines.next_line().await else { break Err("Codex closed before you were signed in.".to_string()) };
        let Ok(frame) = serde_json::from_str::<Value>(&line) else { continue };
        let error = |frame: &Value| frame.pointer("/error/message").and_then(Value::as_str).unwrap_or("it didn't say why.").chars().take(300).collect::<String>();
        match (frame.get("method").and_then(Value::as_str), frame["id"].as_u64()) {
            (Some("account/login/completed"), _) => {
                if frame.pointer("/params/success").and_then(Value::as_bool) != Some(true) {
                    break Err(frame.pointer("/params/error").and_then(Value::as_str).unwrap_or("The sign-in was stopped.").chars().take(300).collect());
                }
                say(json!({ "id": 3, "method": "account/read", "params": { "refreshToken": false } })).await?;
            }
            (None, Some(1..=2)) if frame.get("error").is_some() => break Err(format!("Codex couldn't start the sign-in: {}", error(&frame))),
            (None, Some(2)) => {
                let result = &frame["result"];
                let link = result.get(if device { "verificationUrl" } else { "authUrl" }).and_then(Value::as_str).unwrap_or_default();
                let Some(url) = page_of(Agent::Codex, link) else { break Err("Codex gave a link that isn't one of its own pages, so Spectra didn't open it.".into()) };
                going.state.send_replace(State::Waiting { url, show: result.get("userCode").and_then(Value::as_str).map(str::to_owned), paste: false });
            }
            (None, Some(3)) => break if frame.pointer("/result/account").is_some_and(|account| !account.is_null()) { Ok(()) } else { Err("Codex says it is still signed out. Try again.".into()) },
            _ => {}
        }
    };
    running.close().await;
    ended
}

/// Codex keeps a key itself, as it does from its own command. It goes to its input once.
async fn codex_key(provider: Agent, api_key: String) -> Said<Value> {
    let api_key = api_key.trim();
    if provider != Agent::Codex || api_key.is_empty() || api_key.len() > CODE_CHARS || !api_key.chars().all(|c| c.is_ascii_graphic()) {
        return Err("That isn't an API key.".into());
    }
    session::ask_codex("account/login/start", json!({ "type": "apiKey", "apiKey": api_key })).await.map_err(|said| without(&said, api_key))?;
    crate::agent_relay::forget_standing(provider);
    Ok(json!({ "id": "", "is": "done" }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_makers_own_pages_are_opened() {
        let claude = |text: &str| page_of(Agent::Claude, text);
        assert!(claude("If the browser didn't open, visit:\nhttps://claude.ai/oauth/authorize?x=1\nPaste").unwrap().ends_with("/oauth/authorize?x=1"));
        assert!(claude("https://platform.claude.com/x ").is_some());
        for bad in ["http://claude.ai/x", "https://claude.ai.evil.com/x", "https://evilclaude.ai/", "https://claude.ai@evil.com/", "https://claude.ai:8443/", "https://auth.openai.com/x", "no link"] {
            assert!(claude(bad).is_none(), "{bad}");
        }
        assert!(page_of(Agent::Codex, "https://auth.openai.com/oauth/authorize?a=b").is_some());
        assert!(page_of(Agent::Codex, "https://claude.ai/").is_none());
    }

    #[test]
    fn a_code_never_comes_back_in_what_is_said() {
        let said = without("The code abcdef#state9 was wrong (abcdef)", "abcdef#state9");
        assert!(!said.contains("abcdef") && !said.contains("state9"), "{said}");
    }

    #[test]
    fn from_another_device_only_codexs_own_short_code_way() {
        let asked = |body: Value| serde_json::from_value::<Asked>(body).unwrap().from_afar();
        assert!(asked(json!({ "do": "begin", "provider": "codex", "device": true })));
        assert!(asked(json!({ "do": "look", "id": "x" })) && asked(json!({ "do": "cancel", "id": "x" })));
        for no in [json!({ "do": "begin", "provider": "claude", "device": true }), json!({ "do": "begin", "provider": "codex" }), json!({ "do": "begin", "provider": "codex", "device": true, "apiKey": "k" }), json!({ "do": "code", "id": "x", "code": "y" }), json!({ "do": "sign-out", "provider": "codex" })] {
            assert!(!asked(no));
        }
    }

    #[tokio::test]
    async fn a_code_goes_to_the_program_once() {
        let (code, mut codes) = mpsc::channel(1);
        let going = Arc::new(Going { provider: Agent::Claude, state: watch::channel(State::Checking).0, code, stop: Notify::new() });
        all().locked().insert("test".into(), going);
        let give = |code: &str| answer(Asked::Code { id: "test".into(), code: code.into() });
        assert!(give("").await.is_err() && give("a\nb").await.is_err() && give(&"x".repeat(CODE_CHARS + 1)).await.is_err());
        assert!(give(" abc ").await.is_ok());
        assert!(give("again").await.is_err());
        assert_eq!(codes.recv().await.as_deref(), Some("abc"));
        assert_eq!(answer(Asked::Look { id: "test".into(), seen: None }).await.unwrap()["is"], "checking");
        answer(Asked::Cancel { id: "test".into() }).await.unwrap();
        assert!(give("abc").await.is_err());
    }
}
