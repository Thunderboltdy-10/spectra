//! What the page and the server ask about a project itself: its app, its git,
//! its separate copies, and taking back what a message changed. The page asks
//! it of this computer directly; a server run of the same account asks through
//! the way it has for stored work (`code` in `answered`). Folders are never
//! told to the server, and a server never brings a question onto the screen.

use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::app::{self, About, Apps};
use super::git::Photos;
use super::model::Project;
use super::{Code, Said, backup, blocking, files, folder, folder_name, look, repo, safe_name, session, told};
use crate::locks::Locked as _;
use crate::server::ServerState;

const GITHUB: &str = "https://github.com/";
/// Letters of one file that are read out at once.
const READ_OUT: usize = 40_000;

#[derive(Debug, Deserialize)]
#[serde(tag = "do", rename_all = "kebab-case", rename_all_fields = "camelCase")]
pub(crate) enum Ask {
    NewProject { name: String },
    /// Every project's kind, and those whose app runs.
    Apps,
    App { project_id: String },
    /// `command`: what was set for the project. Without one its files say.
    StartApp { project_id: String, #[serde(default)] command: Option<String> },
    StopApp { project_id: String },
    Repo { place: session::Place },
    Branch { place: session::Place, name: String, #[serde(default)] new: bool },
    /// Since the last commit.
    Changes { place: session::Place },
    Patch { place: session::Place, path: String },
    Commit { place: session::Place, message: String, #[serde(default)] paths: Option<Vec<String>>, #[serde(default)] author: Option<repo::Author>, #[serde(default)] together: bool },
    Clone { repository: String, key: String },
    /// Says where a project is on GitHub, once it was made there.
    Connect { place: session::Place, repository: String },
    /// `over`: what only GitHub has on this branch is lost. The person said yes to that.
    Push { place: session::Place, key: String, #[serde(default)] over: bool },
    Pull { place: session::Place, key: String },
    /// A file's words, what a folder holds, or files by name, for an AI that has no program here. Passwords and keys stay on this computer.
    Read { place: session::Place, #[serde(default)] path: String, #[serde(default)] find: Option<String> },
    /// A helper's own copy: made the first time, begun anew once its work was brought in.
    Copy { project_id: String, copy_id: String },
    BringIn { project_id: String, copy_id: String },
    /// Takes back what one message changed, wherever its files are. `look` only says what that would be.
    Undo { thread_id: String, message_id: String, #[serde(default)] look: bool },
    /// Whether what somebody is about to say may work here, before it is said.
    MayWork {},
}

impl Ask {
    /// Only looks, or stops something. Everything else needs the person here, or a device they let in.
    pub(crate) fn looks(&self) -> bool {
        matches!(
            self,
            Self::Apps | Self::App { .. } | Self::StopApp { .. } | Self::Repo { .. } | Self::Changes { .. } | Self::Patch { .. } | Self::Read { .. } | Self::Undo { look: true, .. }
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum From {
    Page,
    /// A run, or the server for a page. `trusted`: what it does was said here, or on a device that was let in (`Code::may`).
    Server { trusted: bool },
    /// A page on another device (`afar.rs`). `trusted`: the person let that device in, on this computer.
    Afar { trusted: bool },
}

pub(crate) const NOT_LET_IN: &str = "This device isn’t let in on the computer yet, so it can only look at the project. Open the project’s chat, press “Let this device in”, and send it again.";

pub(super) fn apps() -> &'static Apps {
    static APPS: OnceLock<Apps> = OnceLock::new();
    APPS.get_or_init(Apps::default)
}

/// What is known about a separate copy, beside it.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Copied {
    owner: String,
    project_id: String,
    /// The commit it began from.
    from: String,
    /// Its work is in the project.
    brought: bool,
}

fn read_out(folder: &Path, path: &str) -> Said<Value> {
    let at = files::inside(folder, path)?;
    if backup::is_key(path) || at.file_name().and_then(|name| name.to_str()).is_some_and(backup::is_key) {
        return Err("That file holds passwords or keys, so it isn't read out.".into());
    }
    if at.is_dir() {
        let listing = files::list(folder, path, false)?;
        return Ok(json!({ "entries": listing.entries.iter().filter(|entry| !entry.away).map(|entry| json!({ "name": entry.name, "folder": entry.folder })).collect::<Vec<_>>() }));
    }
    let files::Opened::Text { text, .. } = files::read(folder, path)? else { return Ok(json!({ "text": null })) };
    Ok(json!({ "text": text.chars().take(READ_OUT).collect::<String>(), "more": text.chars().nth(READ_OUT).is_some() }))
}

/// How a project starts: what was set for it, or what its files say.
fn about(folder: &Path, set: Option<String>) -> About {
    let mut about = app::about(folder);
    if let Some(set) = set.map(|set| set.replace(['\r', '\n'], " ").trim().chars().take(300).collect::<String>()).filter(|set| !set.is_empty()) {
        (about.start, about.page) = (Some(set), None);
    }
    about
}

pub(crate) async fn ask(state: &ServerState, code: &Arc<Code>, owner: &str, from: From, asked: Ask) -> Said<Value> {
    let place = |project_id: &str| session::Place { project_id: project_id.into(), copy_id: None };
    match from {
        From::Afar { trusted: false } if !asked.looks() => return Ok(json!({ "needs": "trust" })),
        From::Server { trusted: false } if !asked.looks() => return Err(format!("NOT_LET_IN: {NOT_LET_IN}")),
        _ => {}
    }
    match asked {
        Ask::MayWork {} => Ok(json!({})),
        Ask::NewProject { name } => Ok(json!({ "project": shown(&code.new_project(owner, &name).await?, from) })),
        Ask::Apps => code.apps(owner).await,
        Ask::App { project_id } => {
            let (folder, _) = code.place(owner, &place(&project_id))?;
            let about = blocking(move || app::about(&folder)).await?;
            Ok(json!({ "about": about, "app": apps().shown(&project_id) }))
        }
        Ask::StartApp { project_id, command } => {
            let (folder, _) = code.place(owner, &place(&project_id))?;
            let looked = folder.clone();
            let about = blocking(move || about(&looked, command)).await?;
            let begins = (!apps().is_live(&project_id)).then(|| about.start.clone()).flatten();
            if let Some(command) = &begins {
                let allowed = code.inner.locked().store.app_allowed(&project_id).map_err(told)?;
                match from {
                    // Only the person, at this computer, lets a project run its own commands.
                    From::Server { .. } if !allowed => return Ok(json!({ "ask": true, "about": about })),
                    From::Page if !allowed => {
                        let control = state.control().ok_or("Spectra isn't ready yet. Try again in a moment.")?;
                        if !control.allow_code_app(&folder, command).await? {
                            return Ok(json!({ "about": about, "app": null }));
                        }
                        code.inner.locked().store.allow_app(&project_id).map_err(told)?;
                    }
                    _ => {}
                }
            }
            let (teller, whose, id) = (Arc::downgrade(code), owner.to_string(), project_id.clone());
            let tell = move |app: Option<&app::Shown>| {
                let Some(code) = teller.upgrade() else { return };
                let inner = &mut *code.inner.locked();
                code.tell(inner, &whose, None, json!({ "is": "app", "projectId": id, "app": app }));
            };
            let app = apps().start(&project_id, folder, about.clone(), Arc::new(tell)).await?;
            Ok(json!({ "about": about, "app": app }))
        }
        Ask::StopApp { project_id } => {
            code.place(owner, &place(&project_id))?;
            apps().stop(&project_id).await;
            Ok(json!({}))
        }
        Ask::Repo { place } => {
            let (folder, _) = code.place(owner, &place)?;
            Ok(repo_for(blocking(move || repo::repo(&folder)).await?, from))
        }
        Ask::Branch { place, name, new } => {
            let (folder, _) = code.place(owner, &place)?;
            blocking(move || repo::branch(&folder, &name, new).map(|()| repo_for(repo::repo(&folder), from))).await?
        }
        Ask::Changes { place } => code.since_commit(owner, place, |photos| repo::changes(photos).map(|files| json!({ "files": files }))).await,
        Ask::Patch { path, .. } if from != From::Page && backup::is_key(&path) => Err("That file holds passwords or keys, so it only opens on the computer itself.".into()),
        Ask::Patch { place, path } => code.since_commit(owner, place, move |photos| repo::patch(photos, &path).map(|diff| json!({ "diff": diff }))).await,
        Ask::Commit { place, message, paths, author, together } => {
            let (folder, _) = code.place(owner, &place)?;
            let _one = code.photos.lock().await;
            blocking(move || repo::commit(&folder, &message, paths.as_deref(), author.as_ref(), together).map(|done| json!(done))).await?
        }
        Ask::Clone { repository, key } => code.clone_in(owner, repository, key).await.map(|project| json!({ "project": shown(&project, from) })),
        Ask::Connect { place, repository } => {
            let (folder, _) = code.place(owner, &place)?;
            blocking(move || repo::connect(&folder, &repository, GITHUB).map(|()| json!({}))).await?
        }
        Ask::Push { place, key, over } => {
            let (folder, _) = code.place(owner, &place)?;
            blocking(move || repo::push(&folder, &key, GITHUB, over).map(|branch| json!({ "branch": branch }))).await?
        }
        Ask::Pull { place, key } => {
            let (folder, _) = code.place(owner, &place)?;
            blocking(move || repo::pull(&folder, &key, GITHUB).map(|()| json!(repo::repo(&folder)))).await?
        }
        Ask::Read { place, path, find } => {
            let (folder, _) = code.place(owner, &place)?;
            let code = code.clone();
            blocking(move || match find {
                Some(words) => Ok(json!({ "paths": code.names.find(&folder, &words, false) })),
                None => read_out(&folder, &path),
            })
            .await?
        }
        Ask::Copy { project_id, copy_id } => code.copy(owner, project_id, copy_id).await,
        Ask::BringIn { project_id, copy_id } => code.bring_in(owner, project_id, copy_id).await,
        Ask::Undo { thread_id, message_id, look } => code.undo(owner, &thread_id, &message_id, look).await,
    }
}

fn repo_for(mut repo: repo::Repo, to: From) -> Value {
    if matches!(to, From::Afar { .. }) {
        repo.changed -= repo.keys;
    }
    json!(repo)
}

fn shown(project: &Project, to: From) -> Value {
    if to == From::Page { json!(project) } else { json!({ "id": project.id, "name": project.name }) }
}

/// A server's request about code, or `None` when it is about something else.
pub async fn answered(state: &Arc<ServerState>, text: &str) -> Option<String> {
    if !text.contains("\"code\"") {
        return None;
    }
    #[derive(Deserialize)]
    struct Request {
        id: Value,
        method: String,
        #[serde(default)]
        params: Value,
    }
    let request: Request = serde_json::from_str(text).ok().filter(|request: &Request| request.method == "code")?;
    let done = async {
        if !super::AVAILABLE {
            return Err("Code isn't here yet.".to_string());
        }
        let by = request.params["by"].as_str().map(str::to_owned);
        // What was asked may hold a key, so it is never said back.
        let asked = serde_json::from_value(request.params).map_err(|_| "This version of Spectra for desktop doesn't know that yet.".to_string())?;
        let (deployment, account) = state.work_account().ok_or("Spectra for desktop isn't ready yet.")?;
        let code = super::shared()?;
        super::wire::close_with_pairing(state, &code);
        let owner = format!("{deployment}|{account}");
        let trusted = code.may(&owner, by.as_deref())?;
        ask(state, &code, &owner, From::Server { trusted }, asked).await
    };
    Some(match done.await {
        Ok(result) => json!({ "id": request.id, "result": result }),
        Err(error) => json!({ "id": request.id, "error": error }),
    }.to_string())
}

/// Before a conversation opens in a place: a helper's own copy is there, begun from the project as it is now.
pub(crate) async fn ready(code: &Code, owner: &str, place: &session::Place) -> Said<()> {
    match &place.copy_id {
        Some(copy_id) => code.copy(owner, place.project_id.clone(), copy_id.clone()).await.map(|_| ()),
        None => Ok(()),
    }
}

impl Code {
    /// Notes that what is about to be said comes from here, or from a device that was let in. The page made
    /// `id` up for it and gives the server the word it was made from; the server never passes that on.
    pub(crate) fn go_ahead(&self, owner: &str, id: &str, device: &str) -> Said<Value> {
        if id.len() != 64 || !id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err("That isn’t a go-ahead.".into());
        }
        self.inner.locked().store.go_ahead(owner, id, device, super::model::now()).map_err(told)?;
        Ok(json!({}))
    }

    pub(super) fn may(&self, owner: &str, by: Option<&str>) -> Said<bool> {
        let Some(id) = by else { return Ok(false) };
        self.inner.locked().store.may_go_ahead(owner, id, super::model::now()).map_err(told)
    }

    async fn apps(&self, owner: &str) -> Said<Value> {
        let projects = self.inner.locked().store.projects(owner).map_err(told)?;
        let live = apps().live();
        let kinds = blocking(move || {
            let seen = |project: &Project| {
                let folder = folder::check(Path::new(&project.path)).ok()?;
                let about = app::about(&folder);
                let mut told = json!(about);
                told["look"] = json!(look::look(&folder, &about));
                Some((project.id.clone(), told))
            };
            projects.iter().filter_map(seen).collect::<std::collections::HashMap<_, _>>()
        })
        .await?;
        let live: std::collections::HashMap<_, _> = live.into_iter().filter(|(id, _)| kinds.contains_key(id)).collect();
        Ok(json!({ "kinds": kinds, "live": live }))
    }

    async fn since_commit(&self, owner: &str, place: session::Place, then: impl FnOnce(&Photos<'_>) -> Said<Value> + Send + 'static) -> Said<Value> {
        let (folder, _) = self.place(owner, &place)?;
        let kept_in = self.root.join("changes").join(place.copy_id.unwrap_or(place.project_id));
        let _one = self.photos.lock().await;
        blocking(move || {
            if !super::git::keeps(&folder) {
                return Ok(json!({ "files": null, "diff": "" }));
            }
            std::fs::create_dir_all(&kept_in).map_err(|error| error.to_string())?;
            then(&Photos::of(&folder, &kept_in))
        })
        .await?
    }

    /// A repository from GitHub, in Spectra's own folder for projects. One that is here already is that project.
    async fn clone_in(&self, owner: &str, repository: String, key: String) -> Said<Project> {
        let all = self.inner.locked().store.projects(owner).map_err(told)?;
        let wanted = repository.to_lowercase();
        let there = blocking(move || {
            all.into_iter().find(|project| repo::repo(Path::new(&project.path)).remote.is_some_and(|name| name.to_lowercase() == wanted))
        })
        .await?;
        if let Some(there) = there {
            return Ok(there);
        }
        let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from).ok_or("There is no home folder on this computer.")?;
        let name = folder_name(repository.split('/').next_back().unwrap_or_default());
        let folder = blocking(move || {
            let all = home.join("Spectra").join("Code");
            let to = (1..200).map(|at| all.join(if at == 1 { name.clone() } else { format!("{name} {at}") })).find(|to| !to.exists()).ok_or("There are too many projects with that name already.")?;
            repo::clone(&repository, &to, &key, GITHUB).map(|()| to)
        })
        .await??;
        self.add_project(owner, &folder)
    }

    /// The copy was made for this person, from this project.
    pub(super) fn own_copy(&self, owner: &str, place: &session::Place) -> bool {
        let Some(Ok((_, about))) = place.copy_id.as_deref().map(|id| self.copy_paths(id)) else { return false };
        std::fs::read(about).ok().and_then(|read| serde_json::from_slice::<Copied>(&read).ok()).is_some_and(|kept| kept.owner == owner && kept.project_id == place.project_id)
    }

    fn copy_paths(&self, copy_id: &str) -> Said<(PathBuf, PathBuf)> {
        if copy_id.is_empty() || safe_name(copy_id) != copy_id {
            return Err("That separate copy isn't on this computer.".into());
        }
        let copies = self.root.join("copies");
        Ok((copies.join(copy_id), copies.join(format!("{copy_id}.json"))))
    }

    async fn copy(&self, owner: &str, project_id: String, copy_id: String) -> Said<Value> {
        let (folder, _) = self.place(owner, &session::Place { project_id: project_id.clone(), copy_id: None })?;
        let (to, about) = self.copy_paths(&copy_id)?;
        let owner = owner.to_string();
        let _one = self.photos.lock().await;
        blocking(move || {
            let kept: Option<Copied> = std::fs::read(&about).ok().and_then(|read| serde_json::from_slice(&read).ok());
            match kept {
                Some(kept) if kept.owner != owner || kept.project_id != project_id => return Err("That separate copy isn't on this computer.".into()),
                // Still at work in it.
                Some(kept) if !kept.brought && to.is_dir() => return Ok(json!({ "copyId": copy_id })),
                None if to.exists() => return Err("That separate copy isn't on this computer.".into()),
                _ => {}
            }
            let from = repo::copy(&folder, &to, &copy_id)?;
            keep(&about, &Copied { owner, project_id, from, brought: false })?;
            Ok(json!({ "copyId": copy_id }))
        })
        .await?
    }

    async fn bring_in(&self, owner: &str, project_id: String, copy_id: String) -> Said<Value> {
        let (folder, _) = self.place(owner, &session::Place { project_id: project_id.clone(), copy_id: None })?;
        let (copy, about) = self.copy_paths(&copy_id)?;
        let owner = owner.to_string();
        let _one = self.photos.lock().await;
        blocking(move || {
            let mut kept = std::fs::read(&about).ok().and_then(|read| serde_json::from_slice::<Copied>(&read).ok()).filter(|kept| kept.owner == owner && kept.project_id == project_id).ok_or("That separate copy isn't on this computer.")?;
            if kept.brought || !copy.is_dir() {
                return Ok(json!({ "files": [], "both": [] }));
            }
            let brought = repo::bring_in(&folder, &copy, &kept.from)?;
            kept.brought = true;
            keep(&about, &kept)?;
            if repo::drop_copy(&folder, &copy, &copy_id) {
                let _ = std::fs::remove_file(&about);
            }
            Ok(json!(brought))
        })
        .await?
    }

    async fn undo(&self, owner: &str, thread_id: &str, message_id: &str, look: bool) -> Said<Value> {
        let (photos, kept_in) = session::photos(self, owner, thread_id);
        let Some((first, at)) = pictures_of(&photos, message_id) else { return Ok(json!({ "back": [], "left": [], "known": false })) };
        let photo = session::Photo { after: photos[at].after.clone(), ..photos[first].clone() };
        // Cut off before its end was pictured: the next message found the folder as this one left it.
        let after = photo.after.clone().or_else(|| photos[at + 1..].iter().find(|next| next.project == photo.project).map(|next| next.before.clone()));
        let (folder, _) = self.place(owner, &photo.project)?;
        let kept_in = kept_in.join(photo.project.copy_id.as_deref().unwrap_or(&photo.project.project_id));
        let _one = self.photos.lock().await;
        blocking(move || {
            let photos = Photos::of(&folder, &kept_in);
            let after = after.map_or_else(|| photos.take(), Ok)?;
            let mut done = json!(repo::take_back(&photos, &photo.before, &after, look)?);
            done["known"] = true.into();
            Ok(done)
        })
        .await?
    }
}

/// The first and the last picture of one message. What was added while it worked, and going on after a question,
/// have the message's id with an ending of their own.
fn pictures_of(photos: &[session::Photo], message_id: &str) -> Option<(usize, usize)> {
    let its = |photo: &session::Photo| photo.message_id.strip_prefix(message_id).is_some_and(|rest| rest.is_empty() || rest.starts_with(['#', ':']));
    let first = photos.iter().position(its)?;
    let last = photos.iter().rposition(|photo| its(photo) && photo.project == photos[first].project)?;
    Some((first, last))
}

fn keep(about: &Path, copied: &Copied) -> Said<()> {
    std::fs::write(about, serde_json::to_vec(copied).unwrap_or_default()).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(asked: Value) -> Result<Ask, serde_json::Error> {
        serde_json::from_value(asked)
    }

    #[test]
    fn a_message_is_undone_with_all_that_was_added_to_it() {
        let photo = |message: &str, project: &str| session::Photo {
            message_id: message.into(),
            project: session::Place { project_id: project.into(), copy_id: None },
            before: "b".into(),
            after: None,
        };
        let photos = [photo("one", "p"), photo("two", "p"), photo("two#1", "p"), photo("two:go-on:ab", "p"), photo("two:go-on:cd", "q"), photo("twofold", "p")];
        assert_eq!(pictures_of(&photos, "one"), Some((0, 0)));
        assert_eq!(pictures_of(&photos, "two"), Some((1, 3)));
        assert_eq!(pictures_of(&photos, "three"), None);
    }

    #[test]
    fn files_are_read_out_and_keys_are_not() {
        let folder = tempfile::tempdir().unwrap();
        let at = folder::plain(std::fs::canonicalize(folder.path()).unwrap());
        std::fs::create_dir(at.join("src")).unwrap();
        std::fs::write(at.join("src/main.py"), "print(1)").unwrap();
        std::fs::write(at.join(".env"), "KEY=1").unwrap();
        assert_eq!(read_out(&at, "src/main.py").unwrap()["text"], "print(1)");
        assert_eq!(read_out(&at, "src").unwrap()["entries"], json!([{ "name": "main.py", "folder": false }]));
        assert!(read_out(&at, "").unwrap()["entries"].as_array().is_some_and(|all| all.len() == 2));
        assert!(read_out(&at, ".env").is_err());
        assert!(read_out(&at, "../x").is_err());
    }

    #[test]
    fn nobody_names_a_folder() {
        assert!(read(json!({ "do": "start-app", "projectId": "p" })).is_ok());
        assert!(read(json!({ "do": "repo", "place": { "projectId": "p", "copyId": "c" } })).is_ok());
        assert!(read(json!({ "do": "repo", "place": { "folder": "C:/" } })).is_err());
        assert!(read(json!({ "do": "push", "place": { "projectId": "p" }, "key": "k", "force": true })).is_ok(), "what isn't known is left out");
    }

    #[test]
    fn what_was_set_goes_before_what_the_files_say() {
        let folder = tempfile::tempdir().unwrap();
        std::fs::write(folder.path().join("index.html"), "hi").unwrap();
        let at = folder::plain(std::fs::canonicalize(folder.path()).unwrap());
        assert_eq!(about(&at, Some("  ".into())).page.as_deref(), Some(""));
        let set = about(&at, Some("python\nmain.py".into()));
        assert_eq!((set.start.as_deref(), set.page), (Some("python main.py"), None));
    }

    #[tokio::test]
    async fn a_server_starts_a_plain_page_and_only_the_person_a_command() {
        let root = tempfile::tempdir().unwrap();
        let folder = tempfile::tempdir().unwrap();
        std::fs::write(folder.path().join("index.html"), "Snake").unwrap();
        let code = Code::open(root.path().join("code")).unwrap();
        let state = ServerState::with_origins(["http://localhost:3000"], false);
        let project = code.add_project("me", folder.path()).unwrap().id;
        let start = |command: Option<&str>| Ask::StartApp { project_id: project.clone(), command: command.map(str::to_owned) };
        assert_eq!(ask(&state, &code, "me", From::Server { trusted: true }, start(Some("npm run dev"))).await.unwrap()["ask"], true);
        assert!(ask(&state, &code, "me", From::Page, start(Some("npm run dev"))).await.is_err(), "nobody to ask here");
        let shown = ask(&state, &code, "me", From::Server { trusted: true }, start(None)).await.unwrap();
        assert_eq!(shown["app"]["state"], "running");
        let page = reqwest::get(shown["app"]["address"].as_str().unwrap()).await.unwrap().text().await.unwrap();
        assert_eq!(page, "Snake");
        assert!(ask(&state, &code, "them", From::Server { trusted: true }, start(None)).await.is_err());
        let strange = From::Server { trusted: false };
        for from in [strange, From::Server { trusted: true }, From::Afar { trusted: true }] {
            let place = session::Place { project_id: project.clone(), copy_id: None };
            assert!(ask(&state, &code, "me", from, Ask::Patch { place, path: "infra/prod.tfvars".into() }).await.unwrap_err().contains("passwords"));
        }
        assert!(ask(&state, &code, "me", strange, start(None)).await.unwrap_err().starts_with("NOT_LET_IN: "), "running already, and still nobody it knows");
        let all = ask(&state, &code, "me", From::Page, Ask::Apps).await.unwrap();
        assert_eq!(all["live"][&project]["state"], "running");
        assert_eq!(ask(&state, &code, "them", From::Page, Ask::Apps).await.unwrap(), json!({ "kinds": {}, "live": {} }));
        ask(&state, &code, "me", From::Server { trusted: true }, Ask::StopApp { project_id: project.clone() }).await.unwrap();
        assert!(apps().shown(&project).is_none());
    }

    #[tokio::test]
    async fn a_helpers_copy_is_made_brought_in_and_made_again() {
        let root = tempfile::tempdir().unwrap();
        let folder = tempfile::tempdir().unwrap();
        super::super::start_git(folder.path());
        std::fs::write(folder.path().join("a.txt"), "1\n").unwrap();
        let code = Code::open(root.path().join("code")).unwrap();
        let state = ServerState::with_origins(["http://localhost:3000"], false);
        let project_id = code.add_project("me", folder.path()).unwrap().id;
        let copy = |owner: &'static str, id: &str| ask(&state, &code, owner, From::Server { trusted: true }, Ask::Copy { project_id: project_id.clone(), copy_id: id.into() });
        let bring = |id: &str| ask(&state, &code, "me", From::Server { trusted: true }, Ask::BringIn { project_id: project_id.clone(), copy_id: id.into() });
        assert!(copy("them", "one").await.is_err());
        assert!(copy("me", "../one").await.is_err());
        copy("me", "one").await.unwrap();
        let place = session::Place { project_id: project_id.clone(), copy_id: Some("one".into()) };
        let (at, _) = code.place("me", &place).unwrap();
        std::fs::write(at.join("b.txt"), "2\n").unwrap();
        // Asked for again while it is worked in, it is left as it is.
        copy("me", "one").await.unwrap();
        assert!(at.join("b.txt").exists());
        assert_eq!(bring("one").await.unwrap(), json!({ "files": ["b.txt"], "both": [] }));
        assert!(folder.path().join("b.txt").exists() && !at.exists());
        assert!(bring("one").await.is_err());
        copy("me", "one").await.unwrap();
        assert!(at.join("b.txt").exists());
    }
}
