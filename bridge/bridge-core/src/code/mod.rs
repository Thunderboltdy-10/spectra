//! The Code page's threads: Codex and Claude working in a folder on this
//! computer. Spectra for desktop owns the threads, their history and the
//! questions they wait on; the page only shows them. Nothing here goes to
//! Spectra's servers. docs/workspace/12-code.md says how it all fits.

pub(crate) mod afar;
pub(crate) mod afar_app;
pub mod app;
mod backup;
mod claude;
mod codex;
mod files;
pub mod folder;
mod git;
mod look;
pub(crate) mod model;
pub(crate) mod process;
mod reading;
mod judge;
mod permit;
mod shell;
mod repo;
pub mod session;
pub(crate) mod sign_in;
mod store;
mod terminal;
pub mod wire;
pub mod work;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt as _, AsyncWriteExt as _, BufReader};
use tokio::sync::{broadcast, mpsc};
use tokio::task::JoinHandle;

use crate::locks::Locked as _;
use model::{Agent, Answer, Item, Kind, Message, Mode, Out, Place, Project, State, Status, Thread, new_id, now};
use store::Store;

/// Not for people yet: only a development build answers the Code page.
pub const AVAILABLE: bool = crate::edition::DEVELOPMENT;

const PAGE: usize = 200;
/// An agent nobody has written to for this long is closed; its conversation goes on from where it was.
const IDLE: Duration = Duration::from_secs(30 * 60);
const WHOLE_EVERY: i64 = 7 * 24 * 60 * 60 * 1000;
/// How long an agent has to stop when asked, before it is closed.
const STOP: Duration = Duration::from_secs(8);

/// What the page is told as it happens.
#[derive(Debug, Clone)]
pub(crate) struct Event {
    pub owner: String,
    /// Set when only someone reading this thread needs it.
    pub thread: Option<String>,
    pub body: Value,
}

enum Word {
    Say(String),
    Answer(String, Answer),
    Stop,
}

#[derive(Clone, PartialEq)]
struct Settings {
    model: Option<String>,
    effort: Option<String>,
    mode: Mode,
}

impl Settings {
    fn of(thread: &Thread) -> Self {
        Self { model: thread.model.clone(), effort: thread.effort.clone(), mode: thread.mode }
    }
}

struct Live {
    run: u64,
    settings: Settings,
    words: mpsc::UnboundedSender<Word>,
    task: Option<JoinHandle<()>>,
}

struct Inner {
    store: Store,
    /// Items still being written, as they are now.
    open: HashMap<String, Vec<Item>>,
    live: HashMap<String, Live>,
    /// Runs that have said a key pays for them.
    keyed: std::collections::HashSet<u64>,
    /// Counts every event, so a page that has read a thread knows which ones it has already.
    seq: u64,
    runs: u64,
}

pub struct Code {
    inner: Arc<Mutex<Inner>>,
    events: broadcast::Sender<Arc<Event>>,
    root: PathBuf,
    /// One comparison of a folder at a time.
    photos: tokio::sync::Mutex<()>,
    names: files::Names,
    packing: Mutex<HashMap<String, backup::Packing>>,
    bringing: Mutex<HashMap<String, (String, backup::Bringing)>>,
    pub(crate) terminals: Arc<terminal::Terminals>,
}

type Said<T> = Result<T, String>;

fn told(error: anyhow::Error) -> String {
    eprintln!("[code] {error:#}");
    "Code's history on this computer can't be read.".into()
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Said<T> {
    tokio::task::spawn_blocking(work).await.map_err(|_| "Something went wrong on this computer.".into())
}

/// The one set of threads this Spectra has.
pub(crate) fn shared() -> Said<Arc<Code>> {
    static CODE: OnceLock<Mutex<Option<Arc<Code>>>> = OnceLock::new();
    let mut code = CODE.get_or_init(Mutex::default).locked();
    if let Some(code) = &*code {
        return Ok(code.clone());
    }
    // Tests never touch the threads of the app this computer runs.
    let kept = if cfg!(test) { Some(std::env::temp_dir().join(format!("spectra-code-test-{}", std::process::id()))) } else { crate::agent_relay::relay_root() };
    let root = kept.ok_or("There is no place to keep threads on this computer.")?.join("code");
    let opened = Code::open(root).map_err(told)?;
    *code = Some(opened.clone());
    Ok(opened)
}

impl Code {
    pub(crate) fn open(root: PathBuf) -> anyhow::Result<Arc<Self>> {
        let store = Store::open(&root.join("threads.sqlite"))?;
        // Whatever was going on when Spectra closed has ended.
        for mut thread in store.left_running()? {
            for mut item in store.open_items(&thread.id)? {
                item.end(ended_state(&item));
                store.put_item(&thread.id, &mut item)?;
            }
            store.put_item(&thread.id, &mut Item::note("Spectra closed while this was running."))?;
            thread.status = Status::Idle;
            store.save_thread(&thread)?;
        }
        Ok(Arc::new(Self {
            inner: Arc::new(Mutex::new(Inner { store, open: HashMap::new(), live: HashMap::new(), keyed: Default::default(), seq: 0, runs: 0 })),
            events: broadcast::channel(4096).0,
            root,
            photos: tokio::sync::Mutex::new(()),
            names: files::Names::default(),
            packing: Mutex::default(),
            bringing: Mutex::default(),
            terminals: Arc::default(),
        }))
    }

    pub(crate) fn listen(&self) -> broadcast::Receiver<Arc<Event>> {
        self.events.subscribe()
    }

    fn tell(&self, inner: &mut Inner, owner: &str, thread: Option<&str>, mut body: Value) {
        inner.seq += 1;
        body["seq"] = inner.seq.into();
        let _ = self.events.send(Arc::new(Event { owner: owner.into(), thread: thread.map(str::to_owned), body }));
    }

    fn save(&self, inner: &mut Inner, owner: &str, thread: &Thread) -> Said<()> {
        inner.store.save_thread(thread).map_err(told)?;
        self.tell(inner, owner, None, json!({ "is": "thread", "thread": thread }));
        Ok(())
    }

    fn put(&self, inner: &mut Inner, owner: &str, thread_id: &str, mut item: Item) -> Said<()> {
        inner.store.put_item(thread_id, &mut item).map_err(told)?;
        let open = inner.open.entry(thread_id.into()).or_default();
        open.retain(|other| other.id != item.id);
        if item.open() {
            open.push(item.clone());
        }
        self.tell(inner, owner, Some(thread_id), json!({ "is": "item", "threadId": thread_id, "item": item }));
        Ok(())
    }

    fn thread(inner: &Inner, owner: &str, id: &str) -> Said<Thread> {
        inner.store.thread(owner, id).map_err(told)?.ok_or_else(|| "That thread isn't on this computer.".into())
    }

    fn project(inner: &Inner, owner: &str, id: &str) -> Said<Project> {
        inner.store.project(owner, id).map_err(told)?.ok_or_else(|| "That project isn't on this computer.".into())
    }

    /* ------------------------------------------------------- Asked by the page */

    pub(crate) fn state(&self, owner: &str) -> Said<Value> {
        let inner = self.inner.locked();
        Ok(json!({
            "projects": inner.store.projects(owner).map_err(told)?,
            "threads": inner.store.threads(owner).map_err(told)?,
            "seq": inner.seq,
        }))
    }

    /// Only for a folder that came from the native picker.
    pub(crate) fn add_project(&self, owner: &str, picked: &Path) -> Said<Project> {
        let path = folder::check(picked)?;
        let inner = &mut *self.inner.locked();
        let new = Project { id: new_id(), name: folder::name(&path), path: path.to_string_lossy().into_owned(), added_at: now(), library: None, shows: None, backup: None };
        let project = inner.store.add_project(owner, &new).map_err(told)?;
        self.tell(inner, owner, None, json!({ "is": "project", "project": project }));
        Ok(project)
    }

    /// The project's place in the Library, and what is shown of it there. The first place it gets is the one it keeps.
    pub(crate) fn set_project(&self, owner: &str, project_id: &str, library: Option<&str>, shows: Option<&str>) -> Said<Value> {
        let inner = &mut *self.inner.locked();
        Self::project(inner, owner, project_id)?;
        inner.store.set_project(project_id, library, shows).map_err(told)?;
        let project = Self::project(inner, owner, project_id)?;
        self.tell(inner, owner, None, json!({ "is": "project", "project": project }));
        Ok(json!({ "project": project }))
    }

    fn told_of(&self, inner: &mut Inner, owner: &str, project_id: &str) -> Said<Value> {
        let project = Self::project(inner, owner, project_id)?;
        self.tell(inner, owner, None, json!({ "is": "project", "project": project }));
        Ok(json!({ "project": project }))
    }

    pub(crate) fn keep_backup(&self, owner: &str, project_id: &str, on: bool) -> Said<Value> {
        let inner = &mut *self.inner.locked();
        Self::project(inner, owner, project_id)?;
        inner.store.keep_backup(project_id, on).map_err(told)?;
        self.packing.locked().remove(project_id);
        self.told_of(inner, owner, project_id)
    }

    /// The next pack of a backup. Only for a project whose person chose to have one.
    pub(crate) async fn pack(self: &Arc<Self>, owner: &str, project_id: String, begin: bool) -> Said<Value> {
        let (project, held) = {
            let inner = self.inner.locked();
            (Self::project(&inner, owner, &project_id)?, inner.store.held(&project_id).map_err(told)?)
        };
        if project.backup.is_none() {
            return Err("This project is kept on this computer only.".into());
        }
        let code = self.clone();
        blocking(move || {
            let going = if begin {
                let root = folder::check(Path::new(&project.path))?;
                let (at, held) = held.unzip();
                let packing = backup::Packing::begin(&root, held);
                // Everything again once a week when something changed, so that no backup hangs on a long row of earlier ones.
                if packing.is_some() && at.is_some_and(|at| now() - at >= WHOLE_EVERY) { backup::Packing::begin(&root, None) } else { packing }
            } else {
                Some(code.packing.locked().remove(&project_id).ok_or("That backup was stopped. It starts again by itself.")?)
            };
            let Some(mut going) = going else { return Ok(json!({ "is": "same" })) };
            let pack = going.next()?;
            let (files, large) = (going.held.len(), going.large.clone());
            code.packing.locked().insert(project_id, going);
            Ok(json!({
                "is": "pack", "pack": base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &pack.bytes),
                "begins": pack.begins, "ends": pack.ends, "files": files, "large": large,
            }))
        })
        .await?
    }

    /// Every pack has arrived: from here on only what changes is sent.
    pub(crate) fn packed(&self, owner: &str, project_id: &str) -> Said<Value> {
        let done = self.packing.locked().remove(project_id).ok_or("That backup was stopped. It starts again by itself.")?;
        let inner = &mut *self.inner.locked();
        Self::project(inner, owner, project_id)?;
        let said = model::Backup { at: Some(now()), files: done.held.len(), large: done.large };
        inner.store.backed_up(project_id, &said, done.whole, &done.held).map_err(told)?;
        self.told_of(inner, owner, project_id)
    }

    /// `picked` came from the native picker. The project gets a new folder of its own in it.
    pub(crate) fn bring_back(&self, owner: &str, picked: &Path, name: &str) -> Said<Value> {
        let id = new_id();
        let bringing = backup::Bringing::new(picked.join(safe_name(name)), self.root.join("aside").join(&id))?;
        self.bringing.locked().insert(id.clone(), (owner.into(), bringing));
        Ok(json!({ "id": id }))
    }

    fn brought(&self, owner: &str, id: &str) -> Said<backup::Bringing> {
        let mut all = self.bringing.locked();
        match all.remove(id) {
            Some((whose, bringing)) if whose == owner => Ok(bringing),
            other => {
                all.extend(other.map(|other| (id.to_string(), other)));
                Err("That stopped before it was done. Try again.".into())
            }
        }
    }

    pub(crate) async fn bring_pack(self: &Arc<Self>, owner: &str, id: String, pack: String) -> Said<Value> {
        let mut bringing = self.brought(owner, &id)?;
        let (code, owner) = (self.clone(), owner.to_string());
        blocking(move || {
            bringing.take(&base64::Engine::decode(&base64::engine::general_purpose::STANDARD, pack).map_err(|_| "This backup is damaged.")?)?;
            code.bringing.locked().insert(id, (owner, bringing));
            Ok(json!({}))
        })
        .await?
    }

    pub(crate) async fn bring_done(&self, owner: &str, id: &str) -> Said<Value> {
        let bringing = self.brought(owner, id)?;
        let folder = blocking(move || bringing.finish()).await??;
        Ok(json!({ "project": self.add_project(owner, &folder)? }))
    }

    pub(crate) async fn look(&self, owner: &str, project_id: &str) -> Said<Value> {
        let project = Self::project(&self.inner.locked(), owner, project_id)?;
        let look = blocking(move || folder::check(Path::new(&project.path)).map(|path| git::look(&path))).await??;
        Ok(json!(look))
    }

    pub(crate) async fn remove_project(&self, owner: &str, project_id: &str) -> Said<Value> {
        let threads = self.inner.locked().store.threads(owner).map_err(told)?;
        let mut left = Vec::new();
        for thread in threads.iter().filter(|thread| thread.project_id == project_id) {
            left.extend(self.remove_thread(owner, &thread.id).await?);
        }
        Self::project(&self.inner.locked(), owner, project_id)?;
        self.close_terminals(wire::At::Project(project_id.into()).key()).await;
        let inner = &mut *self.inner.locked();
        inner.store.remove_project(owner, project_id).map_err(told)?;
        self.tell(inner, owner, None, json!({ "is": "project-gone", "projectId": project_id }));
        Ok(json!({ "left": left }))
    }

    pub(crate) async fn create(self: &Arc<Self>, owner: &str, new: wire::NewThread) -> Said<Value> {
        let project = Self::project(&self.inner.locked(), owner, &new.project_id)?;
        let text = words(&new.text)?;
        let (model, effort) = (allowed_model(new.model)?, allowed_effort(new.effort)?);
        let id = new_id();
        let short = id[..6].to_string();
        let kept_in = self.root.join("threads").join(&id);
        let copy_to = self.root.join("copies").join(format!("{}-{short}", safe_name(&project.name)));
        let branch = (new.place == Place::Copy).then(|| format!("spectra/{short}"));
        let on = branch.clone();
        let _one = self.photos.lock().await;
        let (folder, base) = blocking(move || {
            let mut folder = folder::check(Path::new(&project.path))?;
            if let Some(branch) = &on {
                folder = git::copy(&folder, &copy_to, branch)?;
            }
            std::fs::create_dir_all(&kept_in).map_err(|error| error.to_string())?;
            let base = git::Photos::of(&folder, &kept_in).take().ok();
            Ok::<_, String>((folder, base))
        })
        .await??;
        let thread = Thread {
            id: id.clone(),
            project_id: new.project_id,
            agent: new.agent,
            title: title_of(&text),
            model,
            effort,
            mode: new.mode,
            place: new.place,
            branch,
            status: Status::Idle,
            created_at: now(),
            updated_at: now(),
            folder: folder.to_string_lossy().into_owned(),
            native: None,
            base,
        };
        self.inner.locked().store.add_thread(owner, &thread).map_err(told)?;
        self.send(owner, &id, &text)?;
        let thread = Self::thread(&self.inner.locked(), owner, &id)?;
        Ok(json!({ "thread": thread }))
    }

    pub(crate) fn send(self: &Arc<Self>, owner: &str, thread_id: &str, text: &str) -> Said<()> {
        let text = words(text)?;
        let inner = &mut *self.inner.locked();
        let mut thread = Self::thread(inner, owner, thread_id)?;
        let settings = Settings::of(&thread);
        let busy = thread.status != Status::Idle;
        let mut said = Item::new(new_id(), Kind::User, State::Running).text(text.clone());
        said.end(State::Done);
        self.put(inner, owner, thread_id, said)?;
        thread.status = if thread.status == Status::Waiting { Status::Waiting } else { Status::Working };
        thread.updated_at = now();
        self.save(inner, owner, &thread)?;
        let mut before = None;
        if let Some(live) = inner.live.get_mut(thread_id) {
            // An agent that is working hears it now. One that rests with other settings starts again with these.
            if (busy || live.settings == settings) && live.words.send(Word::Say(text.clone())).is_ok() {
                return Ok(());
            }
            before = live.task.take();
        }
        inner.runs += 1;
        let run = inner.runs;
        let (sender, receiver) = mpsc::unbounded_channel();
        let _ = sender.send(Word::Say(text));
        let task = tokio::spawn(self.clone().work(run, owner.to_string(), thread, receiver, before));
        // Replacing the old one drops its sender, which closes it.
        inner.live.insert(thread_id.into(), Live { run, settings, words: sender, task: Some(task) });
        Ok(())
    }

    pub(crate) fn set(&self, owner: &str, thread_id: &str, new: wire::Set) -> Said<()> {
        let inner = &mut *self.inner.locked();
        let mut thread = Self::thread(inner, owner, thread_id)?;
        if let Some(title) = new.title {
            let title = title.trim().chars().take(120).collect::<String>();
            if !title.is_empty() {
                thread.title = title;
            }
        }
        if let Some(settings) = new.settings {
            thread.model = allowed_model(settings.model)?;
            thread.effort = allowed_effort(settings.effort)?;
            thread.mode = settings.mode;
        }
        self.save(inner, owner, &thread)
    }

    fn word(&self, owner: &str, thread_id: &str, word: Word) -> Said<()> {
        let inner = self.inner.locked();
        Self::thread(&inner, owner, thread_id)?;
        if let Some(live) = inner.live.get(thread_id) {
            let _ = live.words.send(word);
        }
        Ok(())
    }

    pub(crate) fn stop(&self, owner: &str, thread_id: &str) -> Said<()> {
        self.word(owner, thread_id, Word::Stop)
    }

    pub(crate) fn answer(&self, owner: &str, thread_id: &str, ask_id: String, answer: Answer) -> Said<()> {
        self.word(owner, thread_id, Word::Answer(ask_id, answer))
    }

    pub(crate) fn read(&self, owner: &str, thread_id: &str, before: Option<i64>) -> Said<Value> {
        let inner = self.inner.locked();
        let thread = Self::thread(&inner, owner, thread_id)?;
        let (mut items, more) = inner.store.items(thread_id, before, PAGE).map_err(told)?;
        for open in inner.open.get(thread_id).into_iter().flatten() {
            if let Some(item) = items.iter_mut().find(|item| item.id == open.id) {
                *item = open.clone();
            }
        }
        Ok(json!({ "thread": thread, "items": items, "more": more, "seq": inner.seq }))
    }

    /// Takes a thread away. Says where its copy stayed when there is still work in it.
    async fn remove_thread(&self, owner: &str, thread_id: &str) -> Said<Option<String>> {
        let (thread, project, closing) = {
            let inner = &mut *self.inner.locked();
            let thread = Self::thread(inner, owner, thread_id)?;
            let project = Self::project(inner, owner, &thread.project_id)?;
            (thread, project, inner.live.remove(thread_id).and_then(|live| live.task))
        };
        if let Some(task) = closing {
            let _ = tokio::time::timeout(Duration::from_secs(10), task).await;
        }
        self.close_terminals(wire::At::Thread(thread.id.clone()).key()).await;
        let kept_in = self.root.join("threads").join(&thread.id);
        let copy = (thread.place == Place::Copy).then(|| (PathBuf::from(&thread.folder), thread.branch.clone().unwrap_or_default()));
        let left = blocking(move || {
            let left = copy.and_then(|(work, branch)| {
                let root = git::copy_root(&work)?;
                git::remove_copy(Path::new(&project.path), &root, &branch).err().map(|_| root.to_string_lossy().into_owned())
            });
            let _ = std::fs::remove_dir_all(kept_in);
            left
        })
        .await?;
        let inner = &mut *self.inner.locked();
        inner.open.remove(thread_id);
        inner.store.remove_thread(owner, thread_id).map_err(told)?;
        self.tell(inner, owner, None, json!({ "is": "thread-gone", "threadId": thread_id }));
        Ok(left)
    }

    pub(crate) async fn delete(&self, owner: &str, thread_id: &str) -> Said<Value> {
        Ok(json!({ "left": self.remove_thread(owner, thread_id).await? }))
    }

    async fn compared<T: Send + 'static>(&self, owner: &str, thread_id: &str, then: impl FnOnce(git::Photos<'_>, &str, &str) -> Said<T> + Send + 'static) -> Said<Option<T>> {
        let thread = Self::thread(&self.inner.locked(), owner, thread_id)?;
        let Some(base) = thread.base else { return Ok(None) };
        let kept_in = self.root.join("threads").join(&thread.id);
        let _one = self.photos.lock().await;
        blocking(move || {
            let photos = git::Photos::of(Path::new(&thread.folder), &kept_in);
            let now = photos.take()?;
            then(photos, &base, &now).map(Some)
        })
        .await?
    }

    /// What is different in the folder since the thread began. Without git there is no telling.
    pub(crate) async fn changes(&self, owner: &str, thread_id: &str) -> Said<Value> {
        let files = self.compared(owner, thread_id, |photos, from, to| photos.changed(from, to)).await?;
        Ok(json!({ "files": files }))
    }

    pub(crate) async fn patch(&self, owner: &str, thread_id: &str, path: String) -> Said<Value> {
        let diff = self.compared(owner, thread_id, move |photos, from, to| photos.patch(from, to, &path)).await?;
        Ok(json!({ "diff": diff }))
    }

    /* ------------------------------------------------- The project's own files */

    /// The folder of a project, or of a thread with a copy of its own.
    fn folder_at(&self, owner: &str, at: &wire::At) -> Said<PathBuf> {
        if let wire::At::Copy(place) = at {
            return self.place(owner, place).map(|(folder, _)| folder);
        }
        let inner = self.inner.locked();
        match at {
            wire::At::Project(id) => {
                let path = PathBuf::from(Self::project(&inner, owner, id)?.path);
                if folder::check(&path)? == path { Ok(path) } else { Err("The project's folder now leads somewhere else. Add it again.".into()) }
            }
            wire::At::Thread(id) => folder_of(&Self::thread(&inner, owner, id)?, &self.root),
            wire::At::Copy(_) => unreachable!("answered above"),
        }
    }

    pub(crate) async fn list(&self, owner: &str, at: &wire::At, path: String, all: bool) -> Said<Value> {
        let root = self.folder_at(owner, at)?;
        blocking(move || files::list(&root, &path, all)).await?.map(|listing| json!(listing))
    }

    pub(crate) async fn find(self: &Arc<Self>, owner: &str, at: &wire::At, query: String, all: bool) -> Said<Value> {
        let (root, code) = (self.folder_at(owner, at)?, self.clone());
        Ok(json!({ "paths": blocking(move || code.names.find(&root, &query, all)).await? }))
    }

    pub(crate) async fn open_file(&self, owner: &str, at: &wire::At, path: String) -> Said<Value> {
        let root = self.folder_at(owner, at)?;
        blocking(move || files::read(&root, &path)).await?.map(|opened| json!(opened))
    }

    pub(crate) async fn save_file(&self, owner: &str, at: &wire::At, path: String, version: Option<String>, text: String) -> Said<Value> {
        let root = self.folder_at(owner, at)?;
        blocking(move || files::save(&root, &path, version.as_deref(), &text)).await?.map(|saved| json!(saved))
    }

    /// Which of these are no longer as the page knows them.
    pub(crate) async fn moved_on(&self, owner: &str, at: &wire::At, known: HashMap<String, String>) -> HashMap<String, String> {
        let Ok(root) = self.folder_at(owner, at) else { return HashMap::new() };
        blocking(move || known.into_iter().filter_map(|(path, stamp)| Some(files::stamp(&root, &path)).filter(|now| *now != stamp).map(|now| (path, now))).collect()).await.unwrap_or_default()
    }

    /* -------------------------------------------------- The person's terminals */

    /// Opens the person's shell. The first time in a project it is the person, on this
    /// computer, who says so: a page alone can't come to run commands.
    pub(crate) async fn open_terminal<Asking: Future<Output = Said<bool>>>(
        &self,
        whose: terminal::Whose,
        at: &wire::At,
        (cols, rows): (u16, u16),
        ask: impl FnOnce(PathBuf) -> Asking,
    ) -> Said<Value> {
        let folder = self.folder_at(&whose.owner, at)?;
        let (project_id, allowed) = {
            let inner = self.inner.locked();
            let project_id = match at {
                wire::At::Project(id) => id.clone(),
                wire::At::Thread(id) => Self::thread(&inner, &whose.owner, id)?.project_id,
                wire::At::Copy(place) => place.project_id.clone(),
            };
            let allowed = inner.store.terminals_allowed(&project_id).map_err(told)?;
            (project_id, allowed)
        };
        if !allowed {
            if !ask(folder.clone()).await? {
                return Ok(json!({ "terminal": null }));
            }
            self.inner.locked().store.allow_terminals(&project_id).map_err(told)?;
        }
        let (terminals, at) = (self.terminals.clone(), at.key());
        let terminal = blocking(move || terminals.open(whose, at, &folder, cols, rows)).await??;
        Ok(json!({ "terminal": terminal.shown }))
    }

    /// The folder a conversation works in, and the project's name. A copy is one of Spectra's own, by its folder's name.
    pub(crate) fn place(&self, owner: &str, place: &session::Place) -> Said<(PathBuf, String)> {
        let project = Self::project(&self.inner.locked(), owner, &place.project_id)?;
        let Some(copy) = &place.copy_id else { return Ok((self.folder_at(owner, &wire::At::Project(place.project_id.clone()))?, project.name)) };
        if safe_name(copy) != *copy {
            return Err("That separate copy isn't on this computer.".into());
        }
        let folder = self.root.join("copies").join(copy);
        if !folder.is_dir() || git::copy_root(&folder).is_none() || !self.own_copy(owner, place) {
            return Err("That separate copy isn't on this computer.".into());
        }
        Ok((folder, project.name))
    }

    /// What the person said about one project, as `judge.rs` asks for it.
    pub(crate) fn remembers(&self, owner: &str, project_id: &str) -> Arc<dyn judge::Remembers> {
        Arc::new(OfProject { store: self.inner.clone(), owner: owner.into(), project_id: project_id.into() })
    }

    /// Whether anything is asked in a project, and what isn't any more.
    pub(crate) fn rules(&self, owner: &str, project_id: &str) -> Said<Value> {
        let inner = self.inner.locked();
        Self::project(&inner, owner, project_id)?;
        let told = |error: anyhow::Error| error.to_string();
        Ok(json!({ "neverAsk": inner.store.never_asks(project_id).map_err(told)?, "fullAccess": inner.store.full_access(owner).map_err(told)?, "kept": inner.store.rules(project_id).map_err(told)? }))
    }

    pub(crate) fn forget_rule(&self, owner: &str, project_id: &str, key: &str) -> Said<Value> {
        {
            let inner = self.inner.locked();
            Self::project(&inner, owner, project_id)?;
            inner.store.forget_rule(project_id, key).map_err(|error| error.to_string())?;
        }
        self.rules(owner, project_id)
    }

    /// Turned on only by the person at this computer: `ask` opens a window of the desktop app.
    pub(crate) async fn never_ask<F>(&self, owner: &str, project_id: &str, on: bool, ask: impl FnOnce(PathBuf) -> F) -> Said<Value>
    where
        F: std::future::Future<Output = Said<bool>>,
    {
        let (path, is) = {
            let inner = self.inner.locked();
            let project = Self::project(&inner, owner, project_id)?;
            (project.path, inner.store.never_asks(project_id).map_err(|error| error.to_string())?)
        };
        if on != is && (!on || ask(path.into()).await?) {
            self.inner.locked().store.set_never_ask(project_id, on).map_err(|error| error.to_string())?;
        }
        self.rules(owner, project_id)
    }

    /// Whether Full access holds on this computer. Turned on only by the person here, as above.
    pub(crate) async fn full_access<F>(&self, owner: &str, on: Option<bool>, ask: impl FnOnce() -> F) -> Said<Value>
    where
        F: std::future::Future<Output = Said<bool>>,
    {
        let told = |error: anyhow::Error| error.to_string();
        let is = self.inner.locked().store.full_access(owner).map_err(told)?;
        if let Some(on) = on.filter(|on| *on != is)
            && (!on || ask().await?)
        {
            self.inner.locked().store.set_full_access(owner, on).map_err(told)?;
        }
        Ok(json!({ "on": self.inner.locked().store.full_access(owner).map_err(told)? }))
    }

    /// A new empty project in the person's own `Spectra/Code` folder, with git started.
    pub(crate) async fn new_project(&self, owner: &str, name: &str) -> Said<Project> {
        let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from).ok_or("There is no home folder on this computer.")?;
        let (all, name) = (home.join("Spectra").join("Code"), folder_name(name));
        let folder = blocking(move || {
            std::fs::create_dir_all(&all).map_err(|error| error.to_string())?;
            for at in 1..200 {
                let folder = all.join(if at == 1 { name.clone() } else { format!("{name} {at}") });
                match std::fs::create_dir(&folder) {
                    Ok(()) => {
                        start_git(&folder);
                        return Ok(folder);
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
                    Err(error) => return Err(error.to_string()),
                }
            }
            Err("There are too many projects with that name already.".to_string())
        })
        .await??;
        self.add_project(owner, &folder)
    }

    /// The projects here, for a server that works for this account: never where they are.
    pub(crate) fn names_of_projects(&self, owner: &str) -> Vec<Value> {
        self.inner.locked().store.projects(owner).unwrap_or_default().iter().map(|project| json!({ "projectId": project.id, "name": project.name })).collect()
    }

    async fn close_terminals(&self, at: String) {
        let terminals = self.terminals.clone();
        let _ = blocking(move || terminals.close_at(&at)).await;
    }

    /// Closes every agent and terminal, as when this computer is disconnected.
    pub(crate) fn close_all(&self) {
        self.terminals.close_all();
        work::apps().stop_all();
        session::close_all();
        self.inner.locked().live.clear();
    }

    /* ------------------------------------------------------- What an agent does */

    /// Takes in what a line came to. Returns the lines for the agent, and whether its turn is over.
    fn take_in(&self, owner: &str, thread_id: &str, run: u64, out: Vec<Out>) -> (Vec<String>, Option<bool>) {
        let inner = &mut *self.inner.locked();
        let (mut lines, mut working) = (Vec::new(), None);
        // A thread that was taken away takes nothing more in.
        let Ok(mut thread) = Self::thread(inner, owner, thread_id) else { return (lines, Some(false)) };
        let was = (thread.status, thread.native.clone(), thread.mode);
        for out in out {
            match out {
                Out::Write(line) => lines.push(line),
                Out::Item(item) => {
                    let _ = self.put(inner, owner, thread_id, item);
                }
                Out::Append { id, text } => {
                    let Some(item) = inner.open.get_mut(thread_id).and_then(|open| open.iter_mut().find(|item| item.id == id)) else { continue };
                    if item.kind == Kind::Step && item.text.len() > model::KEPT_CHARS {
                        continue;
                    }
                    item.text.push_str(&text);
                    self.tell(inner, owner, Some(thread_id), json!({ "is": "more", "threadId": thread_id, "id": id, "text": text }));
                }
                Out::Native(native) => thread.native = Some(native).filter(|native| !native.is_empty()),
                Out::Mode(mode) => {
                    thread.mode = mode;
                    if let Some(live) = inner.live.get_mut(thread_id).filter(|live| live.run == run) {
                        live.settings.mode = mode;
                    }
                }
                Out::Ready { api_key: Some(key), .. } if !inner.keyed.contains(&run) => {
                    inner.keyed.insert(run);
                    let _ = self.put(inner, owner, thread_id, Item::note(format!("{} is using an API key ({key}) here, not a plan. It is billed to that key.", thread.agent.name())));
                }
                Out::Compacted => {
                    let _ = self.put(inner, owner, thread_id, Item::note(format!("{} summed up the conversation so far to make room.", thread.agent.name())));
                }
                Out::Draft { .. } => {}
                Out::Left { said, whole } => crate::agent_relay::heard_limits(thread.agent, &said, whole),
                Out::Limit(_) => {
                    let _ = self.put(inner, owner, thread_id, Item::note(format!("Your {} plan's limit is reached. It goes on when the limit resets.", thread.agent.name())));
                }
                Out::Trouble { said, .. } => {
                    let mut note = Item::note(format!("{} stopped: {said}", thread.agent.name()));
                    note.state = State::Failed;
                    let _ = self.put(inner, owner, thread_id, note);
                }
                Out::Ready { .. } | Out::Point(_) | Out::Took(_) | Out::Heard | Out::WentBack | Out::Source(_) | Out::Unkept | Out::Usage(_) => {}
                Out::Began => working = Some(true),
                Out::Ended => {
                    working = Some(false);
                    for mut item in inner.open.remove(thread_id).unwrap_or_default() {
                        item.end(ended_state(&item));
                        let _ = self.put(inner, owner, thread_id, item);
                    }
                }
            }
        }
        let waits = inner.open.get(thread_id).is_some_and(|open| open.iter().any(|item| item.state == State::Waiting));
        thread.status = match (waits, working) {
            (true, _) => Status::Waiting,
            (false, Some(false)) => Status::Idle,
            (false, Some(true)) => Status::Working,
            (false, None) if thread.status == Status::Waiting => Status::Working,
            (false, None) => thread.status,
        };
        if was != (thread.status, thread.native.clone(), thread.mode) {
            thread.updated_at = now();
            let _ = self.save(inner, owner, &thread);
        }
        (lines, working)
    }

    async fn work(self: Arc<Self>, run: u64, owner: String, thread: Thread, words: mpsc::UnboundedReceiver<Word>, before: Option<JoinHandle<()>>) {
        if let Some(before) = before {
            // Two programs must not write one conversation.
            let _ = tokio::time::timeout(Duration::from_secs(10), before).await;
        }
        let id = thread.id.clone();
        let failure = self.converse(run, &owner, &thread, words).await.err();
        let inner_was = {
            let inner = &mut *self.inner.locked();
            if inner.live.get(&id).is_some_and(|live| live.run == run) {
                inner.live.remove(&id);
                true
            } else {
                false
            }
        };
        let mut out = Vec::new();
        if let Some(said) = failure {
            let gone = said.contains("No conversation found") || said.contains("no rollout found");
            if gone {
                out.push(Out::Native(String::new()));
            }
            let mut note = Item::note(if gone {
                format!("{} no longer has this conversation. Send your message again to go on from here in a new one.", thread.agent.name())
            } else {
                format!("{} stopped: {said}", thread.agent.name())
            });
            note.state = State::Failed;
            out.push(Out::Item(note));
        }
        // Closed for another run of the same thread: that one tells how it goes.
        if inner_was || !self.inner.locked().live.contains_key(&id) {
            out.push(Out::Ended);
        }
        self.take_in(&owner, &id, run, out);
    }

    async fn converse(&self, run: u64, owner: &str, thread: &Thread, mut words: mpsc::UnboundedReceiver<Word>) -> Said<()> {
        let folder = folder_of(thread, &self.root)?;
        let place = folder.to_string_lossy().into_owned();
        let _live = crate::agent_relay::LiveSession::start();
        let judge = Arc::new(Mutex::new(judge::Judge::new(&place, thread.mode, Some(self.remembers(owner, &thread.project_id)))));
        let (mut driver, args) = match thread.agent {
            Agent::Claude => (
                Driver::Claude(Box::new(claude::Claude::new(&place, judge))),
                claude::args(thread.model.as_deref(), thread.effort.as_deref(), thread.mode, false, thread.native.as_deref()),
            ),
            Agent::Codex => (
                Driver::Codex(Box::new(codex::Codex::new(codex::Start {
                    folder: place,
                    model: thread.model.clone(),
                    effort: thread.effort.clone(),
                    mode: thread.mode,
                    judge,
                    resume: thread.native.clone(),
                    spectra: None,
                }))),
                vec!["app-server".to_string()],
            ),
        };
        let program = thread.agent.program();
        let mut running = blocking(move || process::start(program, &args, &folder)).await??;
        let (Some(mut stdin), Some(stdout), Some(stderr)) = (running.child.stdin.take(), running.child.stdout.take(), running.child.stderr.take()) else {
            return Err("it couldn't be reached.".into());
        };
        let mut lines = BufReader::new(stdout).lines();
        let mut errors = BufReader::new(stderr).lines();
        let (mut errors_open, mut last_error) = (true, String::new());
        let mut working = true;
        let mut stop_by: Option<tokio::time::Instant> = None;
        let mut idle_at = tokio::time::Instant::now() + IDLE;
        let mut out = driver.begin();
        let ended = loop {
            let (write, now_working) = self.take_in(owner, &thread.id, run, std::mem::take(&mut out));
            if let Some(now_working) = now_working {
                working = now_working;
                if !working {
                    stop_by = None;
                    idle_at = tokio::time::Instant::now() + IDLE;
                }
            }
            let mut broken = false;
            for line in write {
                broken |= stdin.write_all(format!("{line}\n").as_bytes()).await.is_err();
            }
            if broken || stdin.flush().await.is_err() {
                // What it said last tells why; its output ends below.
                errors_open = true;
            }
            tokio::select! {
                word = words.recv() => match word {
                    None => break Ok(()),
                    Some(Word::Say(text)) => out = driver.say(&Message::plain(&text)),
                    Some(Word::Answer(id, answer)) => out = driver.answer(&id, &answer),
                    Some(Word::Stop) => {
                        out = driver.stop();
                        stop_by.get_or_insert(tokio::time::Instant::now() + STOP);
                    }
                },
                line = lines.next_line() => match line {
                    Ok(Some(line)) => out = driver.line(&line),
                    _ => {
                        while let Ok(Ok(Some(line))) = tokio::time::timeout(Duration::from_millis(300), errors.next_line()).await {
                            if !line.trim().is_empty() { last_error = line; }
                        }
                        break if working { Err(if last_error.is_empty() { "it closed before it was done.".into() } else { last_error }) } else { Ok(()) };
                    }
                },
                line = errors.next_line(), if errors_open => match line {
                    Ok(Some(line)) => if !line.trim().is_empty() { last_error = line },
                    _ => errors_open = false,
                },
                () = tokio::time::sleep_until(stop_by.unwrap_or(idle_at)), if stop_by.is_some() || !working => break Ok(()),
            }
        };
        running.close().await;
        ended
    }
}

/// The folder is looked at again each time: it may have been moved, or swapped
/// for a link to somewhere else.
fn folder_of(thread: &Thread, root: &Path) -> Said<PathBuf> {
    let path = Path::new(&thread.folder);
    if thread.place == Place::Copy {
        let real = |path: &Path| std::fs::canonicalize(path).map_err(|_| "this thread's copy of the project is gone.".to_string());
        return if real(path)?.starts_with(real(&root.join("copies"))?) { Ok(path.to_path_buf()) } else { Err("this thread's copy of the project has moved.".into()) };
    }
    let checked = folder::check(path)?;
    if checked == path { Ok(checked) } else { Err("the project's folder now leads somewhere else. Add it again.".into()) }
}

fn ended_state(item: &Item) -> State {
    match item.kind {
        Kind::Ask => State::Denied,
        Kind::Step => State::Failed,
        _ => State::Done,
    }
}

fn words(text: &str) -> Said<String> {
    let text = text.trim();
    if text.is_empty() { Err("Write something first.".into()) } else { Ok(text.to_string()) }
}

fn title_of(text: &str) -> String {
    let line = text.lines().next().unwrap_or_default().trim();
    let short: String = line.chars().take(60).collect();
    if short.len() < line.len() { format!("{}…", short.trim_end()) } else { short }
}

fn safe_name(name: &str) -> String {
    let safe: String = name.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' }).take(40).collect();
    if safe.trim_matches('-').is_empty() { "project".into() } else { safe }
}

/// Without git on this computer the project works all the same, without its history.
fn start_git(folder: &Path) {
    let program = crate::agent_relay::find_program("git").unwrap_or_else(|| PathBuf::from("git"));
    let mut command = std::process::Command::new(program);
    command.args(["init", "-q", "-b", "main"]).current_dir(folder).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // CREATE_NO_WINDOW
    let _ = command.status();
}

/// A project's name as a folder's: whatever a system refuses in one is left out.
fn folder_name(name: &str) -> String {
    let safe: String = name.chars().map(|c| if c.is_control() || r#"<>:"/\|?*"#.contains(c) { ' ' } else { c }).collect();
    let safe: String = safe.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(60).collect();
    let safe = safe.trim_matches(|c: char| c == '.' || c == ' ');
    let taken = ["con", "prn", "aux", "nul"].contains(&safe.to_ascii_lowercase().as_str());
    if safe.is_empty() || taken { "Project".into() } else { safe.into() }
}

fn allowed_model(model: Option<String>) -> Said<Option<String>> {
    match model {
        Some(model) if !crate::agent_relay::model_name_allowed(&model) => Err("Spectra doesn't know that model.".into()),
        model => Ok(model),
    }
}

fn allowed_effort(effort: Option<String>) -> Said<Option<String>> {
    match effort {
        Some(effort) if effort.is_empty() || effort.len() > 16 || !effort.bytes().all(|byte| byte.is_ascii_lowercase()) => Err("Spectra doesn't know that thinking level.".into()),
        effort => Ok(effort),
    }
}

struct OfProject {
    store: Arc<Mutex<Inner>>,
    owner: String,
    project_id: String,
}

impl judge::Remembers for OfProject {
    fn full_access(&self) -> permit::Yes {
        let store = &self.store.locked().store;
        permit::Yes { computer: store.full_access(&self.owner).unwrap_or(false), project: store.never_asks(&self.project_id).unwrap_or(false) }
    }
    fn kept(&self, key: &str) -> bool {
        self.store.locked().store.has_rule(&self.project_id, key).unwrap_or(false)
    }
    fn keep(&self, key: &str, label: &str) {
        let _ = self.store.locked().store.keep_rule(&self.project_id, &store::Rule { key: key.into(), label: label.into(), at: model::now() });
    }
}

enum Driver {
    Claude(Box<claude::Claude>),
    Codex(Box<codex::Codex>),
}

impl Driver {
    fn begin(&mut self) -> Vec<Out> {
        match self {
            Driver::Claude(claude) => claude.begin(),
            Driver::Codex(codex) => codex.begin(),
        }
    }
    fn say(&mut self, message: &Message) -> Vec<Out> {
        match self {
            Driver::Claude(claude) => claude.say(message),
            Driver::Codex(codex) => codex.say(message),
        }
    }
    fn answer(&mut self, id: &str, answer: &Answer) -> Vec<Out> {
        match self {
            Driver::Claude(claude) => claude.answer(id, answer),
            Driver::Codex(codex) => codex.answer(id, answer),
        }
    }
    fn stop(&mut self) -> Vec<Out> {
        match self {
            Driver::Claude(claude) => claude.stop(),
            Driver::Codex(codex) => codex.stop(),
        }
    }
    fn line(&mut self, line: &str) -> Vec<Out> {
        match self {
            Driver::Claude(claude) => claude.line(line),
            Driver::Codex(codex) => codex.line(line),
        }
    }
    fn ask_left(&mut self) -> Vec<Out> {
        match self {
            Driver::Claude(claude) => claude.ask_left(),
            Driver::Codex(codex) => codex.ask_left(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn code() -> (tempfile::TempDir, Arc<Code>, Thread) {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("project");
        std::fs::create_dir_all(&folder).unwrap();
        let code = Code::open(root.path().join("code")).unwrap();
        let project = code.add_project("me", &folder).unwrap();
        let thread = Thread {
            id: new_id(), project_id: project.id, agent: Agent::Claude, title: "t".into(), model: None, effort: None, mode: Mode::Ask, place: Place::Folder,
            branch: None, status: Status::Idle, created_at: 1, updated_at: 1, folder: project.path, native: None, base: None,
        };
        code.inner.locked().store.add_thread("me", &thread).unwrap();
        (root, code, thread)
    }

    #[test]
    fn a_page_that_reads_midway_gets_the_words_so_far_and_knows_what_it_has() {
        let (_root, code, thread) = code();
        let mut events = code.listen();
        let reply = Item::new("r", Kind::Reply, State::Running).text("Hel");
        code.take_in("me", &thread.id, 0, vec![Out::Began, Out::Item(reply), Out::Append { id: "r".into(), text: "lo".into() }]);
        let read = code.read("me", &thread.id, None).unwrap();
        assert_eq!(read["items"][0]["text"], "Hello");
        assert_eq!(read["thread"]["status"], "working");
        let mut last = 0;
        while let Ok(event) = events.try_recv() {
            assert!(event.body["seq"].as_u64().unwrap() > last);
            last = event.body["seq"].as_u64().unwrap();
        }
        assert_eq!(read["seq"], last);
        assert!(code.read("them", &thread.id, None).is_err());
    }

    #[test]
    fn a_question_makes_it_wait_and_an_end_leaves_nothing_open() {
        let (_root, code, thread) = code();
        code.take_in("me", &thread.id, 0, vec![Out::Began, Out::Item(Item::new("a", Kind::Ask, State::Waiting)), Out::Item(Item::new("s", Kind::Step, State::Running))]);
        assert_eq!(code.read("me", &thread.id, None).unwrap()["thread"]["status"], "waiting");
        code.take_in("me", &thread.id, 0, vec![Out::Ended]);
        let read = code.read("me", &thread.id, None).unwrap();
        assert_eq!(read["thread"]["status"], "idle");
        assert_eq!((read["items"][0]["state"].as_str(), read["items"][1]["state"].as_str()), (Some("denied"), Some("failed")));
    }

    #[tokio::test]
    async fn what_isnt_asked_any_more_is_the_projects_and_can_be_taken_back() {
        let (_root, code, thread) = code();
        let id = &thread.project_id;
        let judge = || judge::Judge::new(&thread.folder, Mode::Edits, Some(code.remembers("me", id)));
        let run = |judge: &judge::Judge| judge.command(judge::Shell::Bash, "git reset --hard", None);
        let mut first = judge();
        let found = run(&first);
        assert!(!found.goes());
        first.allow_always(&found);
        assert!(run(&judge()).goes());
        let told = code.rules("me", id).unwrap();
        assert_eq!((&told["neverAsk"], told["kept"].as_array().unwrap().len()), (&json!(false), 1));
        assert!(told["kept"][0]["label"].is_string() && told["kept"][0]["at"].is_i64());
        assert!(code.rules("them", id).is_err() && code.forget_rule("them", id, "x").is_err());
        assert_eq!(code.forget_rule("me", id, told["kept"][0]["key"].as_str().unwrap()).unwrap()["kept"], json!([]));
        assert!(!run(&judge()).goes());

        // Never ask waits for the person's own yes in the window, and turning it off doesn't.
        assert_eq!(code.never_ask("me", id, true, |_| async { Ok(false) }).await.unwrap()["neverAsk"], false);
        assert!(code.never_ask("me", id, true, |_| async { Err("No window".to_string()) }).await.is_err());
        assert!(!run(&judge()).goes());
        assert_eq!(code.never_ask("me", id, true, |_| async { Ok(true) }).await.unwrap()["neverAsk"], true);
        assert!(run(&judge()).goes());
        assert!(code.never_ask("them", id, false, |_| async { Ok(true) }).await.is_err());
        assert_eq!(code.never_ask("me", id, false, |_| async { unreachable!() }).await.unwrap()["neverAsk"], false);
        assert!(!run(&judge()).goes());

        // It goes with the project.
        code.inner.locked().store.set_never_ask(id, true).unwrap();
        code.inner.locked().store.remove_project("me", id).unwrap();
        assert!(!code.inner.locked().store.never_asks(id).unwrap());
    }

    #[tokio::test]
    async fn a_project_leaves_this_computer_only_when_its_person_chose_a_backup() {
        let (root, code, thread) = code();
        let id = thread.project_id.clone();
        std::fs::write(Path::new(&thread.folder).join("a.txt"), "one").unwrap();
        assert!(code.pack("me", id.clone(), true).await.is_err());
        assert!(code.keep_backup("them", &id, true).is_err());
        code.keep_backup("me", &id, true).unwrap();
        assert!(code.pack("them", id.clone(), true).await.is_err());
        let pack = code.pack("me", id.clone(), true).await.unwrap();
        assert_eq!((&pack["begins"], &pack["ends"], &pack["files"]), (&json!(true), &json!(true), &json!(1)));
        let project = code.packed("me", &id).unwrap();
        assert!(project["project"]["backup"]["at"].is_i64());
        assert_eq!(code.pack("me", id.clone(), true).await.unwrap()["is"], "same");

        let back = code.bring_back("me", root.path(), "../My app").unwrap()["id"].as_str().unwrap().to_string();
        let bytes = pack["pack"].as_str().unwrap().to_string();
        assert!(code.bring_pack("them", back.clone(), bytes.clone()).await.is_err());
        code.bring_pack("me", back.clone(), bytes).await.unwrap();
        let brought = code.bring_done("me", &back).await.unwrap();
        let at = PathBuf::from(brought["project"]["path"].as_str().unwrap());
        assert_eq!(at.parent().unwrap().file_name(), root.path().file_name());
        assert_eq!(std::fs::read_to_string(at.join("a.txt")).unwrap(), "one");
        assert!(brought["project"]["backup"].is_null());

        code.keep_backup("me", &id, false).unwrap();
        assert!(code.pack("me", id, true).await.is_err());
    }

    #[tokio::test]
    async fn a_terminal_waits_for_the_person_on_this_computer_once_a_project() {
        let (_root, code, thread) = code();
        let whose = |owner: &str| terminal::Whose { owner: owner.into(), origin: "http://localhost:3000".into() };
        let at = wire::At::Project(thread.project_id.clone());
        let open = |owner: &str, at: wire::At, says: Option<bool>| {
            let (code, whose) = (code.clone(), whose(owner));
            async move { code.open_terminal(whose, &at, (80, 24), |_| async move { Ok(says.expect("asked when it shouldn't")) }).await }
        };
        assert_eq!(open("me", at.clone(), Some(false)).await.unwrap()["terminal"], Value::Null);
        assert!(code.terminals.list(&whose("me"), &at.key()).is_empty());
        // Someone else's project isn't there for them, and nobody is even asked.
        assert!(open("them", at.clone(), None).await.is_err());
        assert!(open("them", wire::At::Thread(thread.id.clone()), None).await.is_err());
        assert!(open("me", at.clone(), Some(true)).await.unwrap()["terminal"]["id"].is_string());
        assert!(open("me", at.clone(), None).await.unwrap()["terminal"]["id"].is_string());
        assert_eq!(code.terminals.list(&whose("me"), &at.key()).len(), 2);
        assert!(code.remove_project("them", &thread.project_id).await.is_err());
        assert_eq!(code.terminals.list(&whose("me"), &at.key()).len(), 2);
        code.remove_project("me", &thread.project_id).await.unwrap();
        assert!(code.terminals.list(&whose("me"), &at.key()).is_empty());
    }

    #[tokio::test]
    async fn files_are_only_for_whose_project_it_is() {
        let (root, code, thread) = code();
        std::fs::write(root.path().join("project/a.txt"), "a").unwrap();
        let at = wire::At::Project(thread.project_id.clone());
        let opened = code.open_file("me", &at, "a.txt".into()).await.unwrap();
        assert_eq!(opened["text"], "a");
        for at in [at.clone(), wire::At::Thread(thread.id.clone())] {
            assert!(code.open_file("them", &at, "a.txt".into()).await.is_err());
            assert!(code.save_file("them", &at, "b.txt".into(), None, "b".into()).await.is_err());
            assert!(code.list("them", &at, String::new(), true).await.is_err());
        }
        let known = |stamp: &str| HashMap::from([("a.txt".to_string(), stamp.to_string())]);
        assert!(code.moved_on("me", &at, known(opened["stamp"].as_str().unwrap())).await.is_empty());
        assert_eq!(code.moved_on("me", &at, known("old")).await.len(), 1);
        assert!(code.moved_on("them", &at, known("old")).await.is_empty());
    }

    #[test]
    fn what_ran_when_spectra_closed_is_over_when_it_opens() {
        let (root, code, thread) = code();
        code.take_in("me", &thread.id, 0, vec![Out::Began, Out::Item(Item::new("s", Kind::Step, State::Running))]);
        drop(code);
        let code = Code::open(root.path().join("code")).unwrap();
        let read = code.read("me", &thread.id, None).unwrap();
        assert_eq!(read["thread"]["status"], "idle");
        assert_eq!(read["items"][0]["state"], "failed");
        assert_eq!(read["items"][1]["kind"], "note");
    }

    #[test]
    fn a_folder_swapped_for_another_is_not_worked_in() {
        let (root, _code, mut thread) = code();
        assert!(folder_of(&thread, root.path()).is_ok());
        thread.folder = root.path().join("project").join("..").join("project").to_string_lossy().into_owned();
        assert!(folder_of(&thread, root.path()).is_err());
        // A "copy" is only ever one of Spectra's own.
        thread.place = Place::Copy;
        assert!(folder_of(&thread, root.path()).is_err());
    }

    #[test]
    fn a_model_is_a_name_and_never_a_flag() {
        assert!(allowed_model(Some("--dangerously-skip-permissions".into())).is_err());
        assert!(allowed_model(Some("claude-opus-5-6".into())).is_ok());
        assert!(allowed_effort(Some("high --x".into())).is_err());
        assert_eq!(title_of("one\ntwo"), "one");
        assert_eq!(safe_name("../my app"), "---my-app");
    }
}
