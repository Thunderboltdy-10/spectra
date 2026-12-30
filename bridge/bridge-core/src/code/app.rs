//! A project's own app, running (docs/workspace/12-code.md, "Running the app").
//! The command is what was set for the project, or what its files say. Where it
//! answers is read from its output and from the ports it and its children
//! opened. A plain page needs no command: this program serves its folder.
//!
//! One app a project. Stopping it ends everything it started, and so does
//! closing Spectra.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::Body;
use axum::extract::State as From;
use axum::http::{HeaderMap, StatusCode, Uri, header};
use axum::response::{IntoResponse as _, Response};
use serde::Serialize;
use serde_json::Value;
use tokio::io::{AsyncRead, AsyncReadExt as _};
use tokio::process::Command;
use tokio::sync::watch;

use super::files;
use super::model::now;
use super::process::{self, Running};
use crate::locks::Locked as _;

const TAIL: usize = 12 * 1024;
const LARGEST: u64 = 512 * 1024 * 1024;
/// Without an address by then it may have none: a game in its own window, a script.
const WINDOW: Duration = Duration::from_secs(12);
/// How long the page of a project is waited for when only something else of it answers yet.
const GRACE: Duration = Duration::from_secs(4);

/* ----------------------------------------------------------- What a project is */

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct About {
    /// What it is in a word or two: "React app", "Python".
    pub kind: &'static str,
    /// How it starts, or nothing when the files don't say. `None` in a plain page.
    pub start: Option<String>,
    /// A page as it is: the folder that holds it, from the project's own.
    pub page: Option<String>,
}

fn text(folder: &Path, path: &str) -> Option<String> {
    files::bytes(folder, path, 1024 * 1024).ok().flatten().and_then(|bytes| String::from_utf8(bytes).ok())
}

fn node(folder: &Path) -> Option<(&'static str, Option<String>)> {
    let package: Value = serde_json::from_str(&text(folder, "package.json")?).ok()?;
    let has = |name: &str| ["dependencies", "devDependencies"].iter().any(|kind| package[kind].get(name).is_some());
    let kind = [
        ("next", "Next.js app"), ("nuxt", "Nuxt app"), ("astro", "Astro site"), ("@remix-run/react", "Remix app"), ("@angular/core", "Angular app"), ("electron", "Desktop app"), ("expo", "Expo app"),
        ("svelte", "Svelte app"), ("vue", "Vue app"), ("react", "React app"), ("three", "3D app"), ("phaser", "Game"), ("vite", "Web app"), ("express", "Node server"), ("fastify", "Node server"),
    ]
    .iter()
    .find(|(name, _)| has(name))
    .map_or("Node project", |(_, kind)| kind);
    let script = ["dev", "start", "serve", "preview"].into_iter().find(|name| package["scripts"][name].as_str().is_some_and(|line| !line.trim().is_empty()));
    let with = [("pnpm-lock.yaml", "pnpm"), ("yarn.lock", "yarn"), ("bun.lock", "bun"), ("bun.lockb", "bun")].iter().find(|(lock, _)| folder.join(lock).is_file()).map_or("npm", |(_, name)| name);
    let command = script.map(|name| {
        let run = format!("{with} run {name}");
        let needs = ["dependencies", "devDependencies"].iter().any(|kind| package[kind].as_object().is_some_and(|all| !all.is_empty()));
        if needs && !folder.join("node_modules").is_dir() && !folder.join(".pnp.cjs").is_file() { format!("{with} install && {run}") } else { run }
    });
    Some((kind, command))
}

fn python(folder: &Path) -> Option<(&'static str, Option<String>)> {
    let known = ["requirements.txt", "pyproject.toml"].iter().filter_map(|name| text(folder, name)).collect::<String>().to_lowercase();
    let main = ["main.py", "app.py", "run.py", "server.py", "game.py"].into_iter().find(|name| folder.join(name).is_file());
    if known.is_empty() && main.is_none() && !folder.join("manage.py").is_file() {
        return None;
    }
    let own = [".venv/Scripts/python.exe", "venv/Scripts/python.exe", ".venv/bin/python", "venv/bin/python"].into_iter().find(|name| folder.join(name).is_file());
    let python = own.map_or_else(|| if cfg!(windows) { "python".to_string() } else { "python3".to_string() }, |own| if cfg!(windows) { own.replace('/', "\\") } else { format!("./{own}") });
    if folder.join("manage.py").is_file() {
        return Some(("Django site", Some(format!("{python} manage.py runserver"))));
    }
    let Some(main) = main else { return Some(("Python", None)) };
    let source = text(folder, main).unwrap_or_default();
    let uses = |name: &str| source.contains(&format!("import {name}")) || source.contains(&format!("from {name}"));
    if uses("streamlit") {
        return Some(("Streamlit app", Some(format!("{python} -m streamlit run {main} --server.headless true"))));
    }
    if uses("fastapi") && !source.contains("uvicorn.run") {
        return Some(("Python server", Some(format!("{python} -m uvicorn {}:app --reload", main.trim_end_matches(".py")))));
    }
    let kind = if uses("pygame") { "Game" } else if uses("flask") { "Flask app" } else { "Python" };
    Some((kind, Some(format!("{python} {main}"))))
}

/// What the files of a project say it is and how it starts.
pub fn about(folder: &Path) -> About {
    if let Some((kind, start)) = node(folder)
        && start.is_some()
    {
        return About { kind, start, page: None };
    }
    if let Some(page) = ["", "public", "docs", "dist", "src"].into_iter().find(|within| folder.join(within).join("index.html").is_file()) {
        let source = text(folder, &if page.is_empty() { "index.html".to_string() } else { format!("{page}/index.html") }).unwrap_or_default().to_lowercase();
        return About { kind: if source.contains("<canvas") && source.contains("game") { "Game" } else { "Web page" }, start: None, page: Some(page.into()) };
    }
    if let Some((kind, start)) = python(folder) {
        return About { kind, start, page: None };
    }
    for (file, kind, start) in [("Cargo.toml", "Rust", Some("cargo run")), ("go.mod", "Go", Some("go run .")), ("package.json", "Node project", None), ("pom.xml", "Java", None), ("build.gradle", "Java", None), ("CMakeLists.txt", "C or C++", None)] {
        if folder.join(file).is_file() {
            return About { kind, start: start.map(str::to_owned), page: None };
        }
    }
    About { kind: "", start: None, page: None }
}

/* -------------------------------------------------------------- A running app */

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum State {
    Starting,
    Running,
    /// Running, and it shows itself without an address.
    Window,
    /// It ended by itself, as it should.
    Ended,
    Failed,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shown {
    pub state: State,
    /// Nothing for a page this program serves itself.
    pub command: Option<String>,
    pub address: Option<String>,
    pub port: Option<u16>,
    /// It lets itself be shown inside another page.
    pub framed: bool,
    pub started_at: i64,
    /// The last of what it wrote.
    pub tail: String,
}

type Tell = Arc<dyn Fn(Option<&Shown>) + Send + Sync>;

struct App {
    shown: Mutex<Shown>,
    stop: watch::Sender<bool>,
    done: watch::Receiver<bool>,
    tell: Tell,
}

impl App {
    fn change(&self, with: impl FnOnce(&mut Shown)) {
        let shown = {
            let mut shown = self.shown.locked();
            with(&mut shown);
            shown.clone()
        };
        (self.tell)(Some(&shown));
    }
    fn live(&self) -> bool {
        !*self.done.borrow()
    }
}

#[derive(Default)]
pub struct Apps(Mutex<HashMap<String, Arc<App>>>);

/// Always the same one for a project while it is free, so what a page keeps in the browser is there next time.
async fn port_for(project_id: &str) -> Option<tokio::net::TcpListener> {
    let first = 42_000 + crc32fast::hash(project_id.as_bytes()) % 5_000;
    for port in (first..first + 40).chain([0]) {
        if let Ok(listener) = tokio::net::TcpListener::bind(("127.0.0.1", port as u16)).await {
            return Some(listener);
        }
    }
    None
}

impl Apps {
    pub fn shown(&self, project_id: &str) -> Option<Shown> {
        self.0.locked().get(project_id).map(|app| app.shown.locked().clone())
    }

    /// Those that run now, by project.
    pub fn live(&self) -> HashMap<String, Shown> {
        self.0.locked().iter().filter(|(_, app)| app.live()).map(|(id, app)| (id.clone(), app.shown.locked().clone())).collect()
    }

    pub fn is_live(&self, project_id: &str) -> bool {
        self.0.locked().get(project_id).is_some_and(|app| app.live())
    }

    /// Starts it. One that runs already is left as it is.
    pub async fn start(&self, project_id: &str, folder: PathBuf, about: About, tell: Tell) -> Result<Shown, String> {
        if self.is_live(project_id) {
            return self.shown(project_id).ok_or_else(|| "It is already starting.".into());
        }
        let listener = port_for(project_id).await.ok_or("This computer has no free port for it.")?;
        let port = listener.local_addr().map_err(|error| error.to_string())?.port();
        let (stop, stopped) = watch::channel(false);
        let (over, done) = watch::channel(false);
        let app = Arc::new(App {
            shown: Mutex::new(Shown { state: State::Starting, command: about.start.clone(), address: None, port: None, framed: true, started_at: now(), tail: String::new() }),
            stop,
            done,
            tell,
        });
        if let Some(command) = about.start {
            drop(listener);
            let running = shell(&command, &folder, port)?;
            tokio::spawn(follow(app.clone(), running, stopped, over));
        } else if let Some(page) = about.page {
            let root = folder.join(page);
            let mut stopped = stopped;
            let site = axum::Router::new().fallback(page_of).with_state(Arc::new(Site { root, port }));
            tokio::spawn(async move {
                let _ = axum::serve(listener, site).with_graceful_shutdown(async move { let _ = stopped.wait_for(|stop| *stop).await; }).await;
                let _ = over.send(true);
            });
            let mut shown = app.shown.locked();
            (shown.state, shown.address, shown.port) = (State::Running, Some(format!("http://localhost:{port}/")), Some(port));
        } else {
            return Err("Nothing here says how to start this project yet.".into());
        }
        let before = self.0.locked().insert(project_id.into(), app.clone());
        if let Some(before) = before {
            let _ = before.stop.send(true);
        }
        app.change(|_| {});
        Ok(app.shown.locked().clone())
    }

    /// Ends it and all it started, and waits until it has.
    pub async fn stop(&self, project_id: &str) {
        let Some(app) = self.0.locked().remove(project_id) else { return };
        let _ = app.stop.send(true);
        let mut done = app.done.clone();
        let _ = tokio::time::timeout(Duration::from_secs(8), done.wait_for(|done| *done)).await;
        (app.tell)(None);
    }

    /// As when this computer is disconnected, or Spectra closes.
    pub fn stop_all(&self) {
        for (_, app) in self.0.locked().drain() {
            let _ = app.stop.send(true);
            (app.tell)(None);
        }
    }
}

/* ----------------------------------------------------------------- By command */

fn shell(command: &str, folder: &Path, port: u16) -> Result<Running, String> {
    #[cfg(windows)]
    let mut line = {
        let mut line = Command::new(std::env::var_os("ComSpec").unwrap_or_else(|| "cmd.exe".into()));
        // As it is written: cmd reads its own quotes.
        line.raw_arg(format!("/D /S /C \"{command}\""));
        line
    };
    #[cfg(unix)]
    let mut line = {
        let mut line = Command::new("/bin/sh");
        line.args(["-c", command]);
        line
    };
    line.current_dir(folder).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    // A port of its own, so two projects that both want 3000 can run; no window of its own; plain words.
    line.env("PORT", port.to_string()).env("BROWSER", "none").env("PYTHONUNBUFFERED", "1").env("NO_COLOR", "1").env("FORCE_COLOR", "0");
    process::start_command(line)
}

/// Codes that colour a terminal, and what else isn't words, taken out.
fn plain(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    let mut out = String::with_capacity(text.len());
    let mut letters = text.chars().peekable();
    while let Some(letter) = letters.next() {
        match letter {
            '\u{1b}' => match letters.next() {
                Some('[') => while letters.next().is_some_and(|c| !('@'..='~').contains(&c)) {},
                Some(']') => while letters.next().is_some_and(|c| c != '\u{7}' && c != '\u{1b}') {},
                _ => {}
            },
            '\r' if letters.peek() == Some(&'\n') => {}
            '\r' => out.push('\n'),
            letter if letter.is_control() && letter != '\n' && letter != '\t' => {}
            letter => out.push(letter),
        }
    }
    out
}

/// Addresses on this computer that a program wrote, in the order it wrote them.
fn addresses(said: &str) -> Vec<String> {
    static LOOK: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let look = LOOK.get_or_init(|| regex::Regex::new(r"(https?)://(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})(/[\w\-./]*)?").unwrap());
    let mut found: Vec<String> = Vec::new();
    for one in look.captures_iter(said) {
        let address = format!("{}://localhost:{}{}", &one[1], &one[2], one.get(3).map_or("/", |path| path.as_str().trim_end_matches('.')));
        if one[2].parse::<u16>().is_ok() && !found.contains(&address) {
            found.push(address);
        }
    }
    found
}

fn port_of(address: &str) -> Option<u16> {
    address.split(':').nth(2)?.split('/').next()?.parse().ok()
}

struct Answer {
    page: bool,
    framed: bool,
}

/// Whether something answers there, whether that is a page, and whether it lets itself be shown in another.
async fn ask(client: &reqwest::Client, address: &str) -> Option<Answer> {
    let answer = client.get(address).header("accept", "text/html,*/*").timeout(Duration::from_secs(20)).send().await.ok()?;
    let word = |name: &str| answer.headers().get(name).and_then(|value| value.to_str().ok()).unwrap_or_default().to_lowercase();
    let policy = word("content-security-policy");
    let ancestors = policy.split(';').find_map(|part| part.trim().strip_prefix("frame-ancestors"));
    Some(Answer {
        page: answer.status().as_u16() < 500 && word("content-type").contains("html"),
        framed: word("x-frame-options").is_empty() && ancestors.is_none_or(|who| who.split_whitespace().any(|one| one == "*")),
    })
}

async fn listen(app: Arc<App>, mut from: impl AsyncRead + Unpin) {
    let mut buffer = vec![0; 16 * 1024];
    while let Ok(length @ 1..) = from.read(&mut buffer).await {
        let said = plain(&buffer[..length]);
        let mut shown = app.shown.locked();
        shown.tail.push_str(&said);
        if shown.tail.len() > TAIL {
            let mut from = shown.tail.len() - TAIL;
            while !shown.tail.is_char_boundary(from) { from += 1; }
            shown.tail.drain(..from);
        }
    }
}

async fn follow(app: Arc<App>, mut running: Running, mut stop: watch::Receiver<bool>, over: watch::Sender<bool>) {
    let reading = [running.child.stdout.take().map(|out| tokio::spawn(listen(app.clone(), out)))]
        .into_iter()
        .chain([running.child.stderr.take().map(|out| tokio::spawn(listen(app.clone(), out)))])
        .flatten()
        .collect::<Vec<_>>();
    let client = reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).build().ok();
    let began = tokio::time::Instant::now();
    let mut look = tokio::time::interval(Duration::from_millis(400));
    look.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let mut other: Option<(String, bool, tokio::time::Instant)> = None;
    let mut searching = true;
    let mut told = 0_usize;
    let ended = loop {
        tokio::select! {
            _ = stop.wait_for(|stop| *stop) => break None,
            ended = running.child.wait() => break Some(ended.map(|status| status.success()).unwrap_or(false)),
            _ = look.tick() => {}
        }
        // What it writes is shown while it starts; after that it is there for who asks.
        let (tail, state) = { let shown = app.shown.locked(); (shown.tail.clone(), shown.state) };
        if state == State::Starting && tail.len() != told {
            told = tail.len();
            app.change(|_| {});
        }
        if !searching { continue }
        let (Some(client), Some(ports)) = (&client, process::ports_of(&running)) else { continue };
        let written = addresses(&tail);
        // Its own ports only: an address it wrote may be someone else's, already in use.
        let mut places: Vec<String> = written.iter().filter(|address| port_of(address).is_some_and(|port| ports.contains(&port))).cloned().collect();
        places.extend(ports.iter().filter(|port| !written.iter().any(|address| port_of(address) == Some(**port))).map(|port| format!("http://localhost:{port}/")));
        if places.is_empty() && began.elapsed() > WINDOW * 2 {
            // It runs in something else, as in a container: then what it wrote is all there is.
            places = written;
        }
        let mut found = None;
        for address in places.into_iter().take(6) {
            let answer = tokio::select! {
                _ = stop.wait_for(|stop| *stop) => break,
                answer = ask(client, &address) => answer,
            };
            match answer {
                Some(Answer { page: true, framed }) => { found = Some((address, framed)); break }
                Some(Answer { framed, .. }) if other.is_none() => other = Some((address, framed, tokio::time::Instant::now())),
                _ => {}
            }
        }
        // Something answers and it is no page: the page may still be coming, but not for ever.
        let settled = found.or_else(|| other.as_ref().filter(|(_, _, since)| since.elapsed() > GRACE).map(|(address, framed, _)| (address.clone(), *framed)));
        if let Some((address, framed)) = settled {
            searching = false;
            app.change(|shown| (shown.state, shown.port, shown.address, shown.framed) = (State::Running, port_of(&address), Some(address), framed));
        } else if state == State::Starting && began.elapsed() > WINDOW && ports.is_empty() && !tail.contains("install") {
            // It may still open one: the search goes on.
            app.change(|shown| shown.state = State::Window);
        }
    };
    running.close().await;
    for one in reading {
        let _ = tokio::time::timeout(Duration::from_secs(1), one).await;
    }
    let _ = over.send(true);
    if let Some(well) = ended {
        app.change(|shown| (shown.state, shown.address, shown.port) = (if well { State::Ended } else { State::Failed }, None, None));
    }
}

/* ---------------------------------------------------------------- A plain page */

struct Site {
    root: PathBuf,
    port: u16,
}

fn kind_of(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or_default().to_ascii_lowercase().as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "wasm" => "application/wasm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "txt" | "md" | "csv" => "text/plain; charset=utf-8",
        "glb" => "model/gltf-binary",
        _ => "application/octet-stream",
    }
}

fn read_out(address: &str) -> Option<String> {
    let mut bytes = Vec::with_capacity(address.len());
    let mut from = address.bytes();
    while let Some(byte) = from.next() {
        bytes.push(if byte == b'%' { u8::from_str_radix(std::str::from_utf8(&[from.next()?, from.next()?]).ok()?, 16).ok()? } else { byte });
    }
    String::from_utf8(bytes).ok()
}

async fn page_of(From(site): From<Arc<Site>>, uri: Uri, headers: HeaderMap) -> Response {
    // Asked by its own name only: another site can't come to it by a name that leads here.
    let host = headers.get(header::HOST).and_then(|host| host.to_str().ok()).unwrap_or_default();
    if ![format!("localhost:{}", site.port), format!("127.0.0.1:{}", site.port)].iter().any(|own| own == host) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Some(path) = read_out(uri.path()) else { return StatusCode::BAD_REQUEST.into_response() };
    let mut path = path.trim_matches('/').to_string();
    // `.env`, `.git` and the like are nobody's page.
    if path.split('/').any(|part| part.starts_with('.')) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let read = tokio::task::spawn_blocking(move || {
        if path.is_empty() || site.root.join(&path).is_dir() {
            path = format!("{path}/index.html").trim_start_matches('/').into();
        } else if !site.root.join(&path).exists() && !path.contains('.') {
            path.push_str(".html");
        }
        files::bytes(&site.root, &path, LARGEST).ok().flatten().map(|bytes| (kind_of(&path), bytes))
    })
    .await;
    match read {
        // Read anew each time: what was changed a moment ago is what shows.
        Ok(Some((kind, bytes))) => ([(header::CONTENT_TYPE, kind), (header::CACHE_CONTROL, "no-store"), (header::X_CONTENT_TYPE_OPTIONS, "nosniff")], Body::from(bytes)).into_response(),
        _ => (StatusCode::NOT_FOUND, "There is no such file in this project.").into_response(),
    }
}

/// Ports kept by programs, by the program's number.
pub(super) fn listening(programs: &HashSet<u32>) -> Vec<u16> {
    #[cfg(windows)]
    return windows_ports(programs);
    #[cfg(unix)]
    {
        let list = programs.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
        let Ok(said) = std::process::Command::new("lsof").args(["-nP", "-iTCP", "-sTCP:LISTEN", "-a", "-Fn", "-p", &list]).output() else { return Vec::new() };
        let mut ports: Vec<u16> = String::from_utf8_lossy(&said.stdout).lines().filter_map(|line| line.strip_prefix('n')?.rsplit(':').next()?.parse().ok()).collect();
        ports.sort_unstable();
        ports.dedup();
        ports
    }
}

#[cfg(windows)]
fn windows_ports(programs: &HashSet<u32>) -> Vec<u16> {
    use windows_sys::Win32::NetworkManagement::IpHelper::{GetExtendedTcpTable, TCP_TABLE_OWNER_PID_LISTENER};
    // Rows of six (IPv4) or fourteen (IPv6) numbers after a count of them; the local port and the program's number at these places.
    let mut ports = Vec::new();
    for (family, row, port, program) in [(2_u32, 6_usize, 2_usize, 5_usize), (23, 14, 5, 13)] {
        let mut size = 0_u32;
        // SAFETY: with no buffer it only says how large one must be.
        unsafe { GetExtendedTcpTable(std::ptr::null_mut(), &raw mut size, 0, family, TCP_TABLE_OWNER_PID_LISTENER, 0) };
        let mut table = vec![0_u32; size as usize / 4 + 64];
        size = (table.len() * 4) as u32;
        // SAFETY: the buffer is as long as `size` says, and aligned for the numbers it is filled with.
        if unsafe { GetExtendedTcpTable(table.as_mut_ptr().cast(), &raw mut size, 0, family, TCP_TABLE_OWNER_PID_LISTENER, 0) } != 0 {
            continue;
        }
        for one in table[1..].chunks_exact(row).take(table[0] as usize) {
            if programs.contains(&one[program]) {
                ports.push(u16::from_be((one[port] & 0xffff) as u16));
            }
        }
    }
    ports.sort_unstable();
    ports.dedup();
    ports
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(files: &[(&str, &str)]) -> tempfile::TempDir {
        let folder = tempfile::tempdir().unwrap();
        for (path, words) in files {
            let at = folder.path().join(path);
            std::fs::create_dir_all(at.parent().unwrap()).unwrap();
            std::fs::write(at, words).unwrap();
        }
        folder
    }
    fn quiet() -> Tell {
        Arc::new(|_| {})
    }
    fn root(folder: &tempfile::TempDir) -> PathBuf {
        super::super::folder::plain(std::fs::canonicalize(folder.path()).unwrap())
    }

    #[test]
    fn its_files_say_what_it_is_and_how_it_starts() {
        let is = |files: &[(&str, &str)]| {
            let about = about(&root(&folder(files)));
            (about.kind, about.start, about.page)
        };
        let vite = r#"{"scripts":{"build":"x","dev":"vite"},"devDependencies":{"vite":"1","react":"1"}}"#;
        assert_eq!(is(&[("package.json", vite), ("index.html", "")]), ("React app", Some("npm install && npm run dev".into()), None));
        assert_eq!(is(&[("package.json", vite), ("pnpm-lock.yaml", ""), ("node_modules/a", "")]), ("React app", Some("pnpm run dev".into()), None));
        assert_eq!(is(&[("package.json", r#"{"scripts":{"test":"x"}}"#), ("index.html", "<canvas></canvas> Snake game")]), ("Game", None, Some(String::new())));
        assert_eq!(is(&[("public/index.html", "hi")]), ("Web page", None, Some("public".into())));
        assert_eq!(is(&[("manage.py", "")]).0, "Django site");
        let (kind, start, _) = is(&[("app.py", "from flask import Flask")]);
        assert_eq!((kind, start.unwrap().ends_with(" app.py")), ("Flask app", true));
        assert_eq!(is(&[("Cargo.toml", "")]), ("Rust", Some("cargo run".into()), None));
        assert_eq!(is(&[("notes.md", "")]), ("", None, None));
    }

    #[test]
    fn an_address_is_read_from_what_a_program_writes() {
        let said = plain(b"\x1b[32m  Local:\x1b[0m   http://localhost:\x1b[1m5173\x1b[0m/\r\n  Network: http://192.168.1.4:5173/\nListening on http://0.0.0.0:8000.\nsee https://example.com:443/");
        assert_eq!(addresses(&said), ["http://localhost:5173/", "http://localhost:8000/"]);
        assert_eq!(port_of("http://localhost:8000/admin"), Some(8000));
    }

    #[tokio::test]
    async fn a_plain_page_is_served_from_its_folder_and_nothing_hidden_with_it() {
        let folder = folder(&[("index.html", "<b>one</b>"), ("a b/c.js", "1"), (".env", "KEY=1"), ("about.html", "about")]);
        let apps = Apps::default();
        let shown = apps.start("page", root(&folder), about(&root(&folder)), quiet()).await.unwrap();
        assert_eq!((shown.state, shown.command.is_none(), shown.framed), (State::Running, true, true));
        let base = shown.address.unwrap();
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let get = async |path: &str| { let answer = client.get(format!("{base}{path}")).send().await.unwrap(); (answer.status().as_u16(), answer.text().await.unwrap()) };
        assert_eq!(get("").await, (200, "<b>one</b>".into()));
        assert_eq!(get("a%20b/c.js").await.1, "1");
        assert_eq!(get("about").await.1, "about");
        for hidden in [".env", "%2eenv", "..%2f..%2fx", "nothing.png"] {
            assert_eq!(get(hidden).await.0, 404, "{hidden}");
        }
        std::fs::write(folder.path().join("index.html"), "two").unwrap();
        assert_eq!(get("").await.1, "two");
        let other = client.get(&base).header("host", "evil.example").send().await.unwrap();
        assert_eq!(other.status().as_u16(), 403);
        // Asked for again, it is the same one; stopped, it is gone.
        assert_eq!(apps.start("page", root(&folder), about(&root(&folder)), quiet()).await.unwrap().port, shown.port);
        apps.stop("page").await;
        assert!(apps.shown("page").is_none() && client.get(&base).send().await.is_err());
    }

    async fn until(apps: &Apps, wanted: impl Fn(&Shown) -> bool) -> Shown {
        for _ in 0..150 {
            if let Some(shown) = apps.shown("p").filter(|shown| wanted(shown)) { return shown }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("{:?}", apps.shown("p"));
    }
    fn by(command: &str) -> About {
        About { kind: "", start: Some(command.into()), page: None }
    }

    /// Needs Node, which building this repository needs too.
    #[tokio::test]
    async fn an_app_is_found_by_its_port_and_ends_with_all_it_started() {
        let server = "require('http').createServer((q,s)=>{s.setHeader('content-type','text/html');s.setHeader('x-frame-options','DENY');s.end('hi')}).listen(process.env.PORT)";
        // Started by another program, and silent about where it is.
        let folder = folder(&[("server.js", server), ("start.js", "require('child_process').spawn(process.execPath,['server.js'],{stdio:'inherit'})")]);
        let apps = Apps::default();
        apps.start("p", root(&folder), by("node start.js"), quiet()).await.unwrap();
        let shown = until(&apps, |shown| shown.state == State::Running).await;
        assert!(!shown.framed);
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let address = shown.address.unwrap();
        assert_eq!(client.get(&address).send().await.unwrap().text().await.unwrap(), "hi");
        apps.stop("p").await;
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(client.get(&address).timeout(Duration::from_secs(2)).send().await.is_err());
    }

    #[tokio::test]
    async fn one_that_breaks_says_what_it_wrote() {
        let folder = folder(&[("a.js", "console.error('no such thing');process.exit(3)")]);
        let apps = Apps::default();
        apps.start("p", root(&folder), by("node a.js"), quiet()).await.unwrap();
        let shown = until(&apps, |shown| shown.state != State::Starting).await;
        assert_eq!((shown.state, shown.tail.trim()), (State::Failed, "no such thing"));
        assert!(!apps.is_live("p") && apps.live().is_empty());
    }
}
