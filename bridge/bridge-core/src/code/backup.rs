//! A project's backup, for someone who chose one: its files as packs that go
//! to their own Spectra account, and back into a new folder. What git leaves
//! out, installed modules, caches and builds are never in it, and neither is a
//! file with passwords, whoever asks. The page only carries the packs.

use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::ffi::OsStr;
use std::io::{Read as _, Write as _};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest as _, Sha256};

use super::{files, git};

const MAGIC: &[u8; 8] = b"SPECTRAC";
/// A pack is sent once it holds this much, so one never outgrows a request.
const PACK: usize = 8 * 1024 * 1024;
/// A bigger file isn't source: it stays out, and the person is told which.
const FILE: u64 = 12 * 1024 * 1024;
const HEADER: usize = 32 * 1024 * 1024;

const DAMAGED: &str = "This backup is damaged.";

/// Passwords and keys. The same names as `isKeyFile` in the page's code/model.ts: `shared/key-files.json` holds both to it.
pub fn is_key(path: &str) -> bool {
    let whole = format!("/{}", path.replace('\\', "/").to_ascii_lowercase());
    let name = whole.rsplit('/').next().unwrap_or_default();
    // An example of one holds nothing.
    let example = |rest: &str| matches!(rest, "example" | "sample" | "template" | "dist" | "defaults" | "schema");
    let variables = |start: &str| name.strip_prefix(start).is_some_and(|rest| rest.is_empty() || rest.strip_prefix('.').is_some_and(|rest| !example(rest)));
    let kind = name.rsplit_once('.').filter(|(before, _)| !before.is_empty());
    // `credentials.ts` is code about them, not the credentials.
    let code = matches!(
        kind,
        Some((
            _,
            "ts" | "tsx" | "mts" | "cts" | "js" | "jsx" | "mjs" | "cjs" | "py" | "rb" | "go" | "rs" | "java" | "kt" | "cs" | "php" | "swift" | "c" | "h" | "cpp" | "html"
                | "css" | "vue" | "svelte" | "sql" | "md"
        ))
    );
    let json = |starts: &[&str]| kind.is_some_and(|(before, kind)| kind == "json" && starts.iter().any(|start| before.starts_with(start)));
    variables(".env")
        || variables(".dev.vars")
        || matches!(
            name,
            ".envrc" | ".npmrc" | ".pypirc" | ".netrc" | "_netrc" | ".pgpass" | ".my.cnf" | ".htpasswd" | ".git-credentials" | ".dockercfg" | ".credentials.json" | ".vault-token" | "credential"
                | "credentials" | "kubeconfig" | "local.settings.json"
        )
        || (!code && ["credentials.", "credential.", "secrets.", "secret."].iter().any(|start| name.starts_with(start)))
        || (!name.ends_with(".pub") && ["id_rsa", "id_dsa", "id_ecdsa", "id_ed25519"].iter().any(|start| name.starts_with(start)))
        || match kind {
            Some((before, "env")) => !example(before),
            Some((_, "pem" | "p12" | "pfx" | "p8" | "key" | "keystore" | "jks" | "ppk" | "kdbx" | "ovpn" | "tfvars" | "tfstate")) => true,
            _ => name.ends_with(".tfvars.json") || name.ends_with(".tfstate.backup"),
        }
        || json(&["service-account", "service_account", "serviceaccount", "client_secret"])
        || (name.ends_with(".json") && name.contains("firebase-adminsdk"))
        || ["/.ssh/", "/.aws/", "/.gnupg/"].iter().any(|folder| whole.contains(folder))
        || ["/.kube/config", "/.docker/config.json", "/.codex/auth.json"].iter().any(|end| whole.ends_with(end))
}

/// Folders a tool fills by itself, by a name nothing else has.
const FILLED: [&str; 27] = [
    "node_modules", "bower_components", ".venv", "__pycache__", ".mypy_cache", ".pytest_cache", ".ruff_cache", ".tox", ".nox", ".eggs",
    ".next", ".nuxt", ".svelte-kit", ".turbo", ".parcel-cache", ".cache", ".gradle", ".dart_tool", ".terraform", "deriveddata", "pods",
    ".bundle", ".stack-work", "_build", ".elixir_ls", ".zig-cache", ".vs",
];

/// Names that may hold someone's own work: left out only beside what fills them.
fn filled_beside(name: &str, parent: &Path) -> bool {
    let beside: &[&str] = match name {
        "target" => &["Cargo.toml", "pom.xml", "build.sbt"],
        "build" | "dist" | "out" | "coverage" => &["package.json", "build.gradle", "build.gradle.kts", "pyproject.toml", "setup.py", "CMakeLists.txt", "pubspec.yaml", "Package.swift"],
        "vendor" => &["composer.json", "go.mod", "Gemfile"],
        "deps" => &["mix.exs"],
        "bin" | "obj" => {
            return std::fs::read_dir(parent).is_ok_and(|mut entries| entries.any(|entry| entry.is_ok_and(|entry| {
                Path::new(&entry.file_name()).extension().is_some_and(|kind| ["csproj", "fsproj", "vbproj"].iter().any(|ours| kind.eq_ignore_ascii_case(ours)))
            })));
        }
        _ => return false,
    };
    beside.iter().any(|file| parent.join(file).is_file())
}

fn filled(folder: &Path) -> bool {
    let name = folder.file_name().and_then(OsStr::to_str).unwrap_or_default().to_ascii_lowercase();
    FILLED.contains(&name.as_str())
        || name.ends_with(".egg-info")
        || folder.join("pyvenv.cfg").is_file()
        || folder.join("CACHEDIR.TAG").is_file()
        || folder.parent().is_some_and(|parent| filled_beside(&name, parent))
}

/// What belongs in a backup, by its path in the project. What git keeps is always the person's own.
fn own_files(root: &Path) -> Vec<String> {
    let mut own: Vec<String> = if let Some(all) = git::files(root) {
        let kept: HashSet<String> = git::tracked(root).into_iter().collect();
        let mut seen: HashMap<PathBuf, bool> = HashMap::new();
        let mut in_filled = |path: &str| {
            let mut at = root.to_path_buf();
            let folders = path.rsplit_once('/').map_or("", |(folders, _)| folders);
            folders.split('/').filter(|part| !part.is_empty()).any(|part| {
                at.push(part);
                *seen.entry(at.clone()).or_insert_with(|| filled(&at))
            })
        };
        all.into_iter().filter(|path| kept.contains(path) || !in_filled(path)).collect()
    } else {
        walkdir::WalkDir::new(root)
            .into_iter()
            .filter_entry(|entry| {
                entry.depth() == 0 || !(entry.file_name().eq_ignore_ascii_case(".git") || (entry.file_type().is_dir() && filled(entry.path())))
            })
            .flatten()
            .filter(|entry| entry.file_type().is_file())
            .filter_map(|entry| Some(entry.path().strip_prefix(root).ok()?.to_str()?.replace('\\', "/")))
            .collect()
    };
    own.retain(|path| !is_key(path));
    own.sort();
    own
}

/// A file as the last backup had it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Held {
    pub stamp: String,
    pub hash: String,
}

pub type HeldFiles = BTreeMap<String, Held>;

/// One backup being made, a pack at a time.
pub struct Packing {
    root: PathBuf,
    /// Everything, not only what changed since the last one.
    pub whole: bool,
    begun: bool,
    pub held: HeldFiles,
    known: HashSet<String>,
    todo: VecDeque<String>,
    /// Too large to be in it.
    pub large: Vec<String>,
}

pub struct Pack {
    pub bytes: Vec<u8>,
    pub begins: bool,
    pub ends: bool,
}

fn entry(to: &mut impl std::io::Write, header: &serde_json::Value, body: &[u8]) -> std::io::Result<()> {
    let header = header.to_string();
    to.write_all(&(header.len() as u32).to_be_bytes())?;
    to.write_all(header.as_bytes())?;
    to.write_all(&(body.len() as u32).to_be_bytes())?;
    to.write_all(body)
}

impl Packing {
    /// `before` is what the backups there hold already. None when nothing has changed since.
    pub fn begin(root: &Path, before: Option<HeldFiles>) -> Option<Self> {
        let whole = before.is_none();
        let before = before.unwrap_or_default();
        let known = before.values().map(|held| held.hash.clone()).collect();
        let (mut held, mut todo, mut large) = (HeldFiles::new(), VecDeque::new(), Vec::new());
        for path in own_files(root) {
            let Some(size) = files::inside(root, &path).ok().and_then(|at| std::fs::metadata(at).ok()).filter(std::fs::Metadata::is_file).map(|about| about.len()) else { continue };
            if size > FILE {
                large.push(path);
                continue;
            }
            match before.get(&path).filter(|old| old.stamp == files::stamp(root, &path)) {
                Some(old) => _ = held.insert(path, old.clone()),
                None => todo.push_back(path),
            }
        }
        if !whole && todo.is_empty() && held.len() == before.len() {
            return None;
        }
        Some(Self { root: root.to_path_buf(), whole, begun: false, held, known, todo, large })
    }

    pub fn next(&mut self) -> Result<Pack, String> {
        let wrong = |error: std::io::Error| error.to_string();
        let mut out = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        out.write_all(MAGIC).map_err(wrong)?;
        let mut size = 0;
        while size < PACK {
            let Some(path) = self.todo.pop_front() else { break };
            // Its stamp from before it was read: a change while reading is a change for the next backup.
            let stamp = files::stamp(&self.root, &path);
            // Gone, or in use by another program: the next backup has it.
            let Ok(Some(bytes)) = files::bytes(&self.root, &path, FILE) else { continue };
            let hash = hex::encode(Sha256::digest(&bytes));
            if self.known.insert(hash.clone()) {
                entry(&mut out, &json!({}), &bytes).map_err(wrong)?;
                size += bytes.len();
            }
            self.held.insert(path, Held { stamp, hash });
        }
        let ends = self.todo.is_empty();
        if ends {
            let files: BTreeMap<_, _> = self.held.iter().map(|(path, held)| (path, &held.hash)).collect();
            entry(&mut out, &json!({ "files": files }), &[]).map_err(wrong)?;
        }
        let begins = self.whole && !std::mem::replace(&mut self.begun, true);
        Ok(Pack { bytes: out.finish().map_err(wrong)?, begins, ends })
    }
}

/// A backup on its way back: held aside until all of it is here.
pub struct Bringing {
    into: PathBuf,
    aside: PathBuf,
    here: HashSet<String>,
    files: Option<BTreeMap<String, String>>,
}

#[derive(Deserialize)]
struct Header {
    files: Option<BTreeMap<String, String>>,
}

impl Bringing {
    pub fn new(into: PathBuf, aside: PathBuf) -> Result<Self, String> {
        if into.exists() {
            return Err(format!("There is already a “{}” there. Choose another place.", into.file_name().unwrap_or_default().to_string_lossy()));
        }
        std::fs::create_dir_all(&aside).map_err(|error| error.to_string())?;
        Ok(Self { into, aside, here: HashSet::new(), files: None })
    }

    pub fn take(&mut self, pack: &[u8]) -> Result<(), String> {
        let mut from = flate2::read::GzDecoder::new(pack);
        let mut read = |size: usize| {
            let mut bytes = vec![0; size];
            from.read_exact(&mut bytes).map(|()| bytes)
        };
        if read(MAGIC.len()).ok().as_deref() != Some(MAGIC) {
            return Err(DAMAGED.into());
        }
        while let Ok(size) = read(4) {
            let mut part = |size: &[u8], most: usize| {
                let size = u32::from_be_bytes(size.try_into().map_err(|_| DAMAGED)?) as usize;
                if size > most { Err(DAMAGED) } else { read(size).map_err(|_| DAMAGED) }
            };
            let header: Header = serde_json::from_slice(&part(&size, HEADER)?).map_err(|_| DAMAGED)?;
            let size = part(&4_u32.to_be_bytes(), 4)?;
            let body = part(&size, FILE as usize)?;
            if let Some(files) = header.files {
                self.files = Some(files);
                continue;
            }
            // Kept under what it really is, not under what the pack calls it.
            let hash = hex::encode(Sha256::digest(&body));
            std::fs::write(self.aside.join(&hash), &body).map_err(|error| error.to_string())?;
            self.here.insert(hash);
        }
        Ok(())
    }

    /// Every file is there and has a place in the folder before the first is written.
    pub fn finish(&self) -> Result<PathBuf, String> {
        let files = self.files.as_ref().ok_or("This backup isn't complete.")?;
        // One made before a name counted as a key may hold it: it is the person's own, and comes back too.
        if !files.iter().all(|(path, hash)| self.here.contains(hash) && files::fits(path)) {
            return Err("This backup isn't complete.".into());
        }
        std::fs::create_dir(&self.into).map_err(|error| error.to_string())?;
        let written = files.iter().try_for_each(|(path, hash)| {
            let at = path.split('/').fold(self.into.clone(), |at, part| at.join(part));
            std::fs::create_dir_all(at.parent().unwrap_or(&self.into))?;
            std::fs::copy(self.aside.join(hash), at).map(|_| ())
        });
        written.map_err(|error| {
            // Only what was just made here.
            let _ = std::fs::remove_dir_all(&self.into);
            error.to_string()
        })?;
        Ok(self.into.clone())
    }
}

impl Drop for Bringing {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.aside);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_with_passwords_are_told_from_code_about_them() {
        let names: HashMap<String, Vec<String>> = serde_json::from_str(include_str!("../../../../shared/key-files.json")).unwrap();
        for path in &names["keys"] {
            assert!(is_key(path), "{path}");
        }
        for path in &names["others"] {
            assert!(!is_key(path), "{path}");
        }
    }

    fn write(root: &Path, path: &str, text: &str) {
        let at = root.join(path);
        std::fs::create_dir_all(at.parent().unwrap()).unwrap();
        std::fs::write(at, text).unwrap();
    }

    fn all(root: &Path, before: Option<HeldFiles>) -> Option<(Vec<Vec<u8>>, HeldFiles)> {
        let mut packing = Packing::begin(root, before)?;
        let mut packs = Vec::new();
        loop {
            let pack = packing.next().unwrap();
            assert_eq!(pack.begins, packing.whole && packs.is_empty());
            packs.push(pack.bytes);
            if pack.ends {
                return Some((packs, packing.held));
            }
        }
    }

    #[test]
    fn a_backup_holds_what_someone_wrote_and_nothing_a_tool_filled_or_a_password() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        for path in ["src/a.ts", "README.md", ".env.example", "keyboard.ts", "credentials.ts", "notes/build/plan.md", "package.json"] {
            write(root, path, path);
        }
        for path in [
            ".env", "api/.env.local", ".ENV", "id_rsa", "server.pem", ".npmrc", ".netrc", ".git-credentials", "credentials.json", "node_modules/x/index.js", "py/env/pyvenv.cfg",
            "py/env/lib.py", "__pycache__/a.pyc", "dist/a.js", "rust/target/debug/a", ".next/a", ".git/config", "net/bin/a.dll",
        ] {
            write(root, path, path);
        }
        write(root, "rust/Cargo.toml", "x");
        write(root, "net/app.csproj", "x");
        let mut expected = vec![".env.example", "README.md", "credentials.ts", "keyboard.ts", "net/app.csproj", "notes/build/plan.md", "package.json", "rust/Cargo.toml", "src/a.ts"];
        expected.sort_unstable();
        assert_eq!(own_files(root), expected);
    }

    #[test]
    fn what_git_keeps_is_in_it_and_what_it_leaves_out_is_not() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        for path in ["package.json", "build/webpack.js", "dist/made.js", "secret.log", "new.ts", ".env"] {
            write(root, path, path);
        }
        write(root, ".gitignore", "*.log\n");
        let git = |args: &[&str]| assert!(std::process::Command::new("git").current_dir(root).args(args).output().unwrap().status.success());
        git(&["init", "-q"]);
        git(&["add", "package.json", "build/webpack.js", ".gitignore"]);
        git(&["add", "-f", ".env"]);
        // `build` is the person's own here, `dist` is not, and a password file isn't taken even when git has it.
        assert_eq!(own_files(root), [".gitignore", "build/webpack.js", "new.ts", "package.json"]);
    }

    #[test]
    fn it_comes_back_as_it_was_from_a_whole_backup_and_what_changed_since() {
        let folder = tempfile::tempdir().unwrap();
        let (root, away) = (folder.path().join("app"), folder.path().join("away"));
        write(&root, "a.txt", "one");
        write(&root, "same.txt", "one");
        write(&root, "deep/ñandú.txt", "two");
        write(&root, "old.txt", "old");
        let (mut packs, held) = all(&root, None).unwrap();
        assert!(all(&root, Some(held.clone())).is_none());
        write(&root, "a.txt", "one, changed");
        std::fs::remove_file(root.join("old.txt")).unwrap();
        let (more, held) = all(&root, Some(held)).unwrap();
        packs.extend(more);
        assert_eq!(held.len(), 3);

        let bring = |packs: &[Vec<u8>], name: &str| {
            let mut bringing = Bringing::new(away.join(name), away.join("aside")).unwrap();
            packs.iter().try_for_each(|pack| bringing.take(pack))?;
            bringing.finish()
        };
        let back = bring(&packs, "app").unwrap();
        assert_eq!(std::fs::read_to_string(back.join("a.txt")).unwrap(), "one, changed");
        assert_eq!(std::fs::read_to_string(back.join("same.txt")).unwrap(), "one");
        assert_eq!(std::fs::read_to_string(back.join("deep/ñandú.txt")).unwrap(), "two");
        assert!(!back.join("old.txt").exists() && !away.join("aside").exists());
        // Never over something that is there, and nothing at all from half a backup.
        assert!(Bringing::new(back, away.join("aside")).is_err());
        assert!(bring(&packs[1..], "half").is_err() && !away.join("half").exists());
        assert!(bring(&[b"junk".to_vec()], "junk").is_err());
    }

    #[test]
    fn a_backup_never_writes_outside_its_folder() {
        let folder = tempfile::tempdir().unwrap();
        let hash = hex::encode(Sha256::digest(b"x"));
        for path in ["../x", "/x", "a/../../x", ".git/hooks/pre-commit", "a//b", ""] {
            let mut out = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
            out.write_all(MAGIC).unwrap();
            entry(&mut out, &json!({}), b"x").unwrap();
            entry(&mut out, &json!({ "files": { path: hash } }), &[]).unwrap();
            let mut bringing = Bringing::new(folder.path().join("in"), folder.path().join("aside")).unwrap();
            bringing.take(&out.finish().unwrap()).unwrap();
            assert!(bringing.finish().is_err(), "{path}");
            assert!(!folder.path().join("in").exists() && !folder.path().join("x").exists());
        }
    }

    #[test]
    fn a_large_project_goes_in_several_packs() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path().join("app");
        std::fs::create_dir(&root).unwrap();
        for at in 0..3_u8 {
            std::fs::write(root.join(format!("{at}.bin")), vec![at; 5 * 1024 * 1024]).unwrap();
        }
        std::fs::File::create(root.join("huge.bin")).unwrap().set_len(FILE + 1).unwrap();
        assert_eq!(Packing::begin(&root, None).unwrap().large, ["huge.bin"]);
        let (packs, _) = all(&root, None).unwrap();
        assert_eq!(packs.len(), 2);
        let mut bringing = Bringing::new(folder.path().join("back"), folder.path().join("aside")).unwrap();
        packs.iter().for_each(|pack| bringing.take(pack).unwrap());
        assert_eq!(std::fs::read(bringing.finish().unwrap().join("2.bin")).unwrap(), vec![2; 5 * 1024 * 1024]);
    }
}
