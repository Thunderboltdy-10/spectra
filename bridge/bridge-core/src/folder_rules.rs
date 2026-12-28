//! Which PDFs and pictures in a computer's folder come in to Spectra, as they
//! are. Office files always sync; a PDF or picture comes in unless it sits in
//! a tool's own folder (node_modules, .git, build output…) or in a code
//! project, is larger than a person would mean, or the folder already brought
//! in as many as one folder may. A folder that is plainly source material (a
//! few hundred photos, the pieces of a saved web page) is set aside until the
//! person says it comes in too. Mirrors `src/lib/connectors/folder-walk.ts`
//! and `bulk-folders.ts`, whose test keeps the lists and numbers the same.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

/// PDFs and pictures one folder brings in at most.
pub const MAX_KEPT_AS_IS_FILES: usize = 2_000;
/// A PDF or picture larger than this stays where it is.
pub const MAX_KEPT_AS_IS_BYTES: u64 = 50 * 1024 * 1024;

/// Folders that belong to a tool, never to a person's work.
pub const TOOL_FOLDERS: &[&str] = &[
    "node_modules", ".git", ".svn", ".hg", ".venv", "venv", "env", "dist", "build", "out", "target",
    "__pycache__", ".next", ".nuxt", ".cache", ".gradle", ".idea", ".vscode", "bin", "obj", "vendor", "coverage",
];

/// A file in a folder that says the folder is a code project.
pub const PROJECT_MARKERS: &[&str] = &[
    "package.json", "cargo.toml", "pyproject.toml", "setup.py", "go.mod", "pom.xml", "build.gradle", "gemfile",
    "composer.json", "makefile", "cmakelists.txt", ".gitignore", "tsconfig.json", "requirements.txt",
];

pub const CODE_EXTENSIONS: &[&str] = &[
    "js", "jsx", "ts", "tsx", "mjs", "cjs", "py", "rs", "go", "java", "kt", "c", "h", "cpp", "hpp", "cs", "rb", "php",
    "swift", "scala", "sh", "ps1", "lua", "dart", "vue", "svelte", "css", "scss", "lock", "toml", "yml", "yaml", "xml", "ini",
];

/// Pictures a folder of mostly pictures may hold and still come in without asking.
pub const ASIDE_PICTURES: usize = 12;
/// Pictures in a folder that are too many whatever is beside them.
pub const ASIDE_PICTURES_ANYWAY: usize = 50;
/// The same for a folder named as a place for material ("images", "assets").
pub const ASIDE_NAMED: usize = 6;
/// Pictures with no document beside them that one synced folder brings in, over all its folders.
pub const ASIDE_LOOSE: usize = 40;
/// Set-aside folders kept for one synced folder.
pub const ASIDE_MOST: usize = 300;

/// Folder names that say "material", in the languages people name them in.
pub const MATERIAL_FOLDERS: &[&str] = &[
    "assets", "images", "image", "img", "imgs", "static", "icons", "thumbs", "thumbnails", "sprites", "textures", "media",
    "figures", "screenshots", "imagenes", "imágenes", "bilder", "immagini", "imagens",
];

/// Entries of one folder read to judge it; a folder larger than this is
/// judged by its first ones.
const LISTED_AT_MOST: usize = 2_000;

fn extension_of(name: &str) -> String {
    let name = name.trim();
    match name.rfind('.') {
        Some(dot) if dot + 1 < name.len() && name[dot + 1..].chars().all(|c| c.is_ascii_alphanumeric()) => {
            name[dot + 1..].to_ascii_lowercase()
        }
        _ => String::new(),
    }
}

/// A folder left out by its name alone: hidden, or a tool's own.
pub fn skips_folder_by_name(name: &str) -> bool {
    let plain = name.trim().to_ascii_lowercase();
    plain.starts_with('.') || TOOL_FOLDERS.contains(&plain.as_str())
}

/// Whether a folder's own entries (name, is a folder) say it is a code
/// project: a file a project starts with, a `.git` folder, or mostly source
/// files among six or more.
pub fn looks_like_code_project<'a>(entries: impl IntoIterator<Item = (&'a str, bool)>) -> bool {
    let mut files = 0usize;
    let mut code = 0usize;
    for (name, folder) in entries {
        let plain = name.trim().to_ascii_lowercase();
        if folder {
            if plain == ".git" {
                return true;
            }
            continue;
        }
        if PROJECT_MARKERS.contains(&plain.as_str()) {
            return true;
        }
        files += 1;
        if CODE_EXTENSIONS.contains(&extension_of(&plain).as_str()) {
            code += 1;
        }
    }
    files >= 6 && code * 2 > files
}

fn is_picture(name: &str) -> bool {
    let extension = extension_of(name);
    extension != "pdf" && crate::native_formats::is_kept_as_is(&extension)
}

/// A name no person gave: a hash, a UUID or a long number, not "Lecture 12"
/// or "2024-10-01".
pub fn machine_named(name: &str) -> bool {
    let name = name.trim();
    let extension = extension_of(name);
    let stem = if extension.is_empty() { name } else { &name[..name.len() - extension.len() - 1] };
    let stem = stem.to_ascii_lowercase();
    let hex = |text: &str| !text.is_empty() && text.chars().all(|c| c.is_ascii_hexdigit());
    let groups: Vec<&str> = stem.split('-').collect();
    if groups.iter().map(|group| group.len()).eq([8, 4, 4, 4, 12]) && groups.iter().all(|group| hex(group)) {
        return true;
    }
    if stem.len() >= 10 && stem.chars().all(|c| c.is_ascii_digit()) {
        return true;
    }
    stem.len() >= 12 && hex(&stem) && stem.chars().any(|c| c.is_ascii_digit()) && stem.chars().any(|c| c.is_ascii_alphabetic())
}

/// The folder a browser puts beside a saved page ("Cells - Wikipedia_files").
pub fn is_saved_page_folder(name: &str) -> bool {
    let name = name.trim().to_lowercase();
    ["_files", ".files", "_archivos", "_fichiers", "-dateien"].iter().any(|end| name.ends_with(end))
}

/// What of a folder is set aside.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AsideKind {
    /// Its pictures.
    Pictures,
    /// All of it, folders inside included: the pieces of a web page.
    Parts,
    /// Its PDFs and pictures, named by a machine.
    Numbered,
}

/// One set-aside folder as Spectra asks about it. `id` and `path` are where it
/// is in the synced folder; `count` how many files would have come in.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct AsideFolder {
    pub id: String,
    pub path: String,
    pub count: usize,
    pub kind: AsideKind,
}

/// What a folder's own entries say about it.
#[derive(Debug, Clone, Copy, Default)]
struct Holds {
    files: usize,
    works: usize,
    pictures: usize,
    papers: usize,
    machine: usize,
    pages: usize,
    parts: usize,
}

fn holds(entries: &[(String, bool)]) -> Holds {
    let mut found = Holds::default();
    for (name, folder) in entries {
        if *folder {
            continue;
        }
        found.files += 1;
        if name.starts_with('.') || name.starts_with("~$") {
            continue;
        }
        let extension = extension_of(name);
        match extension.as_str() {
            "html" | "htm" => found.pages += 1,
            "css" | "js" => found.parts += 1,
            _ => {}
        }
        if crate::native_formats::carries_native_payload(&extension) {
            found.works += 1;
        } else if crate::native_formats::is_kept_as_is(&extension) {
            if extension == "pdf" { found.papers += 1 } else { found.pictures += 1 }
            found.machine += usize::from(machine_named(name));
        }
    }
    found
}

/// What of a folder is set aside, or `None` when it all comes in. `loose` is
/// how many pictures with no document beside them came in so far.
fn aside_of(name: &str, it: Holds, loose: usize) -> Option<(AsideKind, usize)> {
    let kept = it.pictures + it.papers;
    if is_saved_page_folder(name) || (it.pages > 0 && it.parts > 0 && it.works == 0) {
        return Some((AsideKind::Parts, kept));
    }
    if it.machine >= ASIDE_PICTURES && it.machine * 5 >= kept * 4 {
        return Some((AsideKind::Numbered, kept));
    }
    let many = it.pictures >= ASIDE_PICTURES_ANYWAY || (it.pictures >= ASIDE_PICTURES && it.pictures * 5 >= it.files * 4);
    let named = MATERIAL_FOLDERS.contains(&name.trim().to_lowercase().as_str()) && it.pictures >= ASIDE_NAMED && it.pictures * 5 >= it.files * 3;
    let scattered = it.pictures > 0 && it.works + it.papers == 0 && loose + it.pictures > ASIDE_LOOSE;
    (many || named || scattered).then_some((AsideKind::Pictures, it.pictures))
}

/// Reads a folder and says whether it is a code project. A folder that can't
/// be read isn't one.
pub fn folder_is_code_project(dir: &Path) -> bool {
    let entries = entries_of(dir);
    looks_like_code_project(entries.iter().map(|(name, folder)| (name.as_str(), *folder)))
}

fn entries_of(dir: &Path) -> Vec<(String, bool)> {
    let Ok(listing) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    listing
        .flatten()
        .take(LISTED_AT_MOST)
        .map(|entry| {
            let folder = entry.file_type().is_ok_and(|kind| kind.is_dir());
            (entry.file_name().to_string_lossy().into_owned(), folder)
        })
        .collect()
}

/// Why a PDF or picture stays where it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeptOut {
    /// It, or a folder it is in, is hidden or a tool's own.
    Hidden,
    /// A folder it is in is a code project.
    CodeProject,
    TooLarge,
    /// The folder already brought in as many as one folder may.
    OverLimit,
    /// Source material, set aside until the person asks for it.
    Aside,
}

/// Decides, one file at a time, which new PDFs and pictures under a picked
/// folder come in. Each folder is read once per gate. Files Spectra already
/// has never pass through it: what syncs keeps syncing.
pub struct KeptAsIsGate {
    root: PathBuf,
    folders: HashMap<PathBuf, Judged>,
    taken: usize,
    /// Set-aside folders the person asked for, as paths in the synced folder.
    chosen: HashSet<String>,
    /// How many PDFs and pictures of each folder Spectra already has.
    inside: HashMap<PathBuf, usize>,
    loose: usize,
}

/// What a folder turned out to be, read once per gate.
#[derive(Debug, Clone, Copy)]
struct Judged {
    project: bool,
    aside: Option<(AsideKind, usize)>,
}

impl KeptAsIsGate {
    /// `already`: the PDFs and pictures from this folder Spectra has now.
    pub fn new(root: &Path, already: usize) -> Self {
        Self { root: root.to_owned(), folders: HashMap::new(), taken: already, chosen: HashSet::new(), inside: HashMap::new(), loose: 0 }
    }

    /// `chosen`: set-aside folders that come in after all. `inside`: the PDFs
    /// and pictures Spectra has, so a folder it mostly has already goes on.
    pub fn knowing(mut self, chosen: impl IntoIterator<Item = String>, inside: impl IntoIterator<Item = PathBuf>) -> Self {
        self.chosen = chosen.into_iter().collect();
        for file in inside {
            if let Some(parent) = file.parent() {
                *self.inside.entry(parent.to_owned()).or_default() += 1;
            }
        }
        self
    }

    /// The folders set aside so far, by path.
    pub fn aside(&self) -> Vec<AsideFolder> {
        let mut found: Vec<AsideFolder> = self
            .folders
            .iter()
            .filter_map(|(dir, judged)| {
                let (kind, count) = judged.aside.filter(|(_, count)| *count > 0)?;
                let path = path_in(&self.root, dir);
                Some(AsideFolder { id: path.clone(), path, count, kind })
            })
            .collect();
        found.sort_by(|a, b| a.path.cmp(&b.path));
        found.truncate(ASIDE_MOST);
        found
    }

    pub fn check(&mut self, path: &Path, size: u64) -> Result<(), KeptOut> {
        let name = path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
        if name.starts_with('.') || name.starts_with("~$") {
            return Err(KeptOut::Hidden);
        }
        if size > MAX_KEPT_AS_IS_BYTES {
            return Err(KeptOut::TooLarge);
        }
        let relative = path.strip_prefix(&self.root).map_err(|_| KeptOut::Hidden)?;
        // The picked folder itself is judged by what it holds, never by its name.
        let mut dir = self.root.clone();
        let mut free = self.chosen.contains("");
        let mut own = self.judge(&dir, free);
        if own.project {
            return Err(KeptOut::CodeProject);
        }
        if own.aside.is_some_and(|(kind, _)| kind == AsideKind::Parts) {
            return Err(KeptOut::Aside);
        }
        if let Some(parent) = relative.parent() {
            for part in parent.components() {
                if skips_folder_by_name(&part.as_os_str().to_string_lossy()) {
                    return Err(KeptOut::Hidden);
                }
                dir.push(part);
                free = free || self.chosen.contains(&path_in(&self.root, &dir));
                own = self.judge(&dir, free);
                if own.project {
                    return Err(KeptOut::CodeProject);
                }
                if own.aside.is_some_and(|(kind, _)| kind == AsideKind::Parts) {
                    return Err(KeptOut::Aside);
                }
            }
        }
        if own.aside.is_some_and(|(kind, _)| kind == AsideKind::Numbered || is_picture(&name)) {
            return Err(KeptOut::Aside);
        }
        if self.taken >= MAX_KEPT_AS_IS_FILES {
            return Err(KeptOut::OverLimit);
        }
        self.taken += 1;
        Ok(())
    }

    fn judge(&mut self, dir: &Path, free: bool) -> Judged {
        if let Some(known) = self.folders.get(dir) {
            return *known;
        }
        let entries = entries_of(dir);
        let project = looks_like_code_project(entries.iter().map(|(name, folder)| (name.as_str(), *folder)));
        let it = holds(&entries);
        let name = dir.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
        let already = self.inside.get(dir).copied().unwrap_or(0);
        let mostly_in = already > 0 && already * 2 >= it.pictures + it.papers;
        let aside = if project || free || mostly_in { None } else { aside_of(&name, it, self.loose) };
        if aside.is_none() && !project && !free && it.works + it.papers == 0 {
            self.loose += it.pictures;
        }
        let judged = Judged { project, aside };
        self.folders.insert(dir.to_owned(), judged);
        judged
    }
}

/// Where a folder is inside the synced one, with forward slashes; "" for the synced folder itself.
fn path_in(root: &Path, dir: &Path) -> String {
    dir.strip_prefix(root)
        .map(|path| path.components().map(|part| part.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join("/"))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(root: &Path, relative: &str) -> PathBuf {
        let path = root.join(relative);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, b"x").unwrap();
        path
    }

    #[test]
    fn tool_and_hidden_folders_by_name() {
        assert!(skips_folder_by_name("node_modules"));
        assert!(skips_folder_by_name(" .Git "));
        assert!(skips_folder_by_name(".obsidian"));
        assert!(!skips_folder_by_name("History"));
        assert!(!skips_folder_by_name("Builders"));
    }

    #[test]
    fn code_projects_by_what_they_hold() {
        assert!(looks_like_code_project([("package.json", false), ("notes.pdf", false)]));
        assert!(looks_like_code_project([(".git", true)]));
        assert!(looks_like_code_project(
            ["a.ts", "b.ts", "c.ts", "d.ts", "e.pdf", "f.png"].iter().map(|name| (*name, false))
        ));
        assert!(!looks_like_code_project(
            ["a.ts", "b.ts", "c.ts", "d.pdf", "e.pdf", "f.png"].iter().map(|name| (*name, false))
        ), "half is not more than half");
        assert!(!looks_like_code_project([("main.py", false), ("essay.docx", false)]), "too few to judge");
        assert!(!looks_like_code_project([("package.json", true)]), "a folder named like a marker is just a folder");
    }

    #[test]
    fn gate_leaves_out_code_and_tool_folders() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let essay = write(root, "History/essay.pdf");
        let module = write(root, "History/node_modules/pkg/readme.png");
        write(root, "Physics/sim/package.json");
        let figure = write(root, "Physics/sim/assets/figure.png");
        let hidden = write(root, "History/.thumbs/one.jpg");
        let lock = write(root, "History/~$draft.pdf");

        let mut gate = KeptAsIsGate::new(root, 0);
        assert_eq!(gate.check(&essay, 10), Ok(()));
        assert_eq!(gate.check(&module, 10), Err(KeptOut::Hidden));
        assert_eq!(gate.check(&figure, 10), Err(KeptOut::CodeProject), "a sub-folder of a code project is in it");
        assert_eq!(gate.check(&hidden, 10), Err(KeptOut::Hidden));
        assert_eq!(gate.check(&lock, 10), Err(KeptOut::Hidden));
        assert_eq!(gate.check(&essay, MAX_KEPT_AS_IS_BYTES + 1), Err(KeptOut::TooLarge));
    }

    #[test]
    fn gate_sets_source_material_aside_until_it_is_asked_for() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let essay = write(root, "Trip/essay.pdf");
        for index in 0..60 {
            write(root, &format!("Trip/photo {index}.jpg"));
            write(root, &format!("Trip/Raw/{index:012}.pdf"));
        }
        write(root, "Trip/Cells_files/deep/logo.png");
        let photo = root.join("Trip/photo 1.jpg");
        let raw = root.join("Trip/Raw/000000000001.pdf");
        let piece = root.join("Trip/Cells_files/deep/logo.png");
        let mut gate = KeptAsIsGate::new(root, 0);
        assert_eq!(gate.check(&essay, 10), Ok(()), "the paper beside the photos still comes in");
        assert_eq!(gate.check(&photo, 10), Err(KeptOut::Aside));
        assert_eq!(gate.check(&raw, 10), Err(KeptOut::Aside));
        assert_eq!(gate.check(&piece, 10), Err(KeptOut::Aside), "a saved page's folders go with it");
        assert_eq!(gate.aside().iter().map(|folder| (folder.path.as_str(), folder.count)).collect::<Vec<_>>(), [("Trip", 60), ("Trip/Raw", 60)]);

        let mut asked = KeptAsIsGate::new(root, 0).knowing(["Trip/Raw".to_owned()], []);
        assert_eq!(asked.check(&raw, 10), Ok(()));
        assert_eq!(asked.check(&photo, 10), Err(KeptOut::Aside), "only what was asked for");
        let mut whole = KeptAsIsGate::new(root, 0).knowing(["Trip".to_owned()], []);
        assert_eq!(whole.check(&raw, 10), Ok(()), "a chosen folder brings its folders");
        let had: Vec<_> = (0..40).map(|index| root.join(format!("Trip/photo {index}.jpg"))).collect();
        let mut before = KeptAsIsGate::new(root, 40).knowing([], had);
        assert_eq!(before.check(&root.join("Trip/photo 50.jpg"), 10), Ok(()), "a folder Spectra mostly has goes on");
    }

    #[test]
    fn a_few_pictures_come_in_until_they_add_up() {
        let temp = tempfile::tempdir().unwrap();
        let mut gate = KeptAsIsGate::new(temp.path(), 0);
        let mut came = 0;
        for folder in 0..10 {
            for index in 0..8 {
                write(temp.path(), &format!("Set {folder}/{index}.png"));
            }
            for index in 0..8 {
                came += usize::from(gate.check(&temp.path().join(format!("Set {folder}/{index}.png")), 10).is_ok());
            }
        }
        assert_eq!(came, ASIDE_LOOSE);
    }

    #[test]
    fn names_a_person_gave_are_not_a_machine_s() {
        for name in ["Lecture 12.pdf", "2024-10-01.pdf", "IMG_2041.jpg", "facade.png", "essay.pdf"] {
            assert!(!machine_named(name), "{name}");
        }
        for name in ["3f2a9c1be04d77aa.png", "1698765432123.jpg", "0b7c1d2e-1111-4222-8333-444455556666.pdf"] {
            assert!(machine_named(name), "{name}");
        }
    }

    #[test]
    fn gate_judges_the_picked_folder_by_what_it_holds() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("build");
        let photo = write(&root, "photo.jpg");
        let mut gate = KeptAsIsGate::new(&root, 0);
        assert_eq!(gate.check(&photo, 10), Ok(()), "a picked folder named build is still the person's");
        write(&root, "Cargo.toml");
        let mut gate = KeptAsIsGate::new(&root, 0);
        assert_eq!(gate.check(&photo, 10), Err(KeptOut::CodeProject));
    }

    #[test]
    fn gate_counts_what_the_folder_already_brought_in() {
        let temp = tempfile::tempdir().unwrap();
        let photo = write(temp.path(), "photo.jpg");
        let mut gate = KeptAsIsGate::new(temp.path(), MAX_KEPT_AS_IS_FILES - 1);
        assert_eq!(gate.check(&photo, 10), Ok(()));
        assert_eq!(gate.check(&photo, 10), Err(KeptOut::OverLimit));
        let mut left_out = KeptAsIsGate::new(temp.path(), MAX_KEPT_AS_IS_FILES);
        assert_eq!(left_out.check(&write(temp.path(), "Code/node_modules/x.png"), 10), Err(KeptOut::Hidden), "kept out for its folder first");
    }
}
