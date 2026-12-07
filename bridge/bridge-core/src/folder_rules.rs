//! Which PDFs and pictures in a computer's folder come in to Spectra, as they
//! are. Office files always sync; a PDF or picture comes in unless it sits in
//! a tool's own folder (node_modules, .git, build output…) or in a code
//! project, is larger than a person would mean, or the folder already brought
//! in as many as one folder may. Mirrors `src/lib/connectors/folder-walk.ts`,
//! whose test keeps the lists the same.

use std::collections::HashMap;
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

/// Reads a folder and says whether it is a code project. A folder that can't
/// be read isn't one.
pub fn folder_is_code_project(dir: &Path) -> bool {
    let Ok(listing) = std::fs::read_dir(dir) else {
        return false;
    };
    let entries: Vec<(String, bool)> = listing
        .flatten()
        .take(LISTED_AT_MOST)
        .map(|entry| {
            let folder = entry.file_type().is_ok_and(|kind| kind.is_dir());
            (entry.file_name().to_string_lossy().into_owned(), folder)
        })
        .collect();
    looks_like_code_project(entries.iter().map(|(name, folder)| (name.as_str(), *folder)))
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
}

/// Decides, one file at a time, which new PDFs and pictures under a picked
/// folder come in. Each folder is read once per gate. Files Spectra already
/// has never pass through it: what syncs keeps syncing.
pub struct KeptAsIsGate {
    root: PathBuf,
    projects: HashMap<PathBuf, bool>,
    taken: usize,
}

impl KeptAsIsGate {
    /// `already`: the PDFs and pictures from this folder Spectra has now.
    pub fn new(root: &Path, already: usize) -> Self {
        Self { root: root.to_owned(), projects: HashMap::new(), taken: already }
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
        if self.is_code_project(&dir) {
            return Err(KeptOut::CodeProject);
        }
        if let Some(parent) = relative.parent() {
            for part in parent.components() {
                if skips_folder_by_name(&part.as_os_str().to_string_lossy()) {
                    return Err(KeptOut::Hidden);
                }
                dir.push(part);
                if self.is_code_project(&dir) {
                    return Err(KeptOut::CodeProject);
                }
            }
        }
        if self.taken >= MAX_KEPT_AS_IS_FILES {
            return Err(KeptOut::OverLimit);
        }
        self.taken += 1;
        Ok(())
    }

    fn is_code_project(&mut self, dir: &Path) -> bool {
        if let Some(known) = self.projects.get(dir) {
            return *known;
        }
        let verdict = folder_is_code_project(dir);
        self.projects.insert(dir.to_owned(), verdict);
        verdict
    }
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
