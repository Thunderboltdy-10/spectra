//! What a project looks like from outside, for its card on the Code page
//! (docs/workspace/12-code.md, "The home of Code"): the shape of its main
//! file, without a word of it, and the colours and the title its own page has.

use std::path::Path;

use serde::Serialize;

use super::app::About;
use super::files;

const LINES: usize = 44;
const COLUMNS: usize = 96;
const MOST: u64 = 256 * 1024;
const COLORS: usize = 3;

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Look {
    /// Each line of its main file: how far in it begins, then how long each word is.
    pub lines: Vec<Vec<u8>>,
    pub language: &'static str,
    /// The colour its own page lies on, and the ones that stand out on it.
    pub ground: Option<String>,
    pub colors: Vec<String>,
    pub title: Option<String>,
}

const LANGUAGES: [(&str, &str); 26] = [
    ("tsx", "TypeScript"), ("ts", "TypeScript"), ("jsx", "JavaScript"), ("js", "JavaScript"), ("mjs", "JavaScript"), ("cjs", "JavaScript"), ("vue", "Vue"), ("svelte", "Svelte"), ("astro", "Astro"),
    ("py", "Python"), ("rs", "Rust"), ("go", "Go"), ("java", "Java"), ("kt", "Kotlin"), ("swift", "Swift"), ("cs", "C#"), ("cpp", "C++"), ("cc", "C++"), ("c", "C"), ("rb", "Ruby"), ("php", "PHP"), ("lua", "Lua"),
    ("r", "R"), ("sh", "Shell"), ("ps1", "PowerShell"), ("html", "HTML"),
];

/// Where the thing itself usually is, the likeliest first.
const MAIN: [&str; 26] = [
    "src/App.tsx", "src/App.jsx", "src/App.vue", "src/App.svelte", "src/app/page.tsx", "app/page.tsx", "src/pages/index.astro", "pages/index.tsx", "pages/index.js", "src/main.tsx", "src/main.ts", "src/main.js", "src/index.ts",
    "src/index.js", "server.js", "index.js", "app.js", "main.py", "app.py", "game.py", "run.py", "server.py", "src/main.rs", "src/lib.rs", "main.go", "index.html",
];
const STYLES: [&str; 8] = ["src/index.css", "src/App.css", "src/app/globals.css", "app/globals.css", "src/styles.css", "src/style.css", "style.css", "styles.css"];

fn language(path: &str) -> Option<&'static str> {
    let end = path.rsplit_once('.')?.1.to_lowercase();
    LANGUAGES.iter().find(|(kind, _)| *kind == end).map(|(_, name)| *name)
}

fn text(folder: &Path, path: &str) -> Option<String> {
    files::bytes(folder, path, MOST).ok().flatten().and_then(|bytes| String::from_utf8(bytes).ok())
}

/// The files a page names beside itself: `src="game.js"`, `href="style.css"`.
fn named(page: &str, end: &str) -> Option<String> {
    let end = format!(".{end}");
    page.split(['"', '\'']).map(|part| part.split(['?', '#']).next().unwrap_or_default().trim_start_matches("./")).find(|part| part.ends_with(&end) && !part.contains("//") && !part.starts_with('/')).map(str::to_owned)
}

pub fn look(folder: &Path, about: &About) -> Look {
    let page = about.page.as_deref().map(|within| if within.is_empty() { String::new() } else { format!("{within}/") });
    let html = match &page {
        Some(within) => text(folder, &format!("{within}index.html")),
        None => text(folder, "index.html").or_else(|| text(folder, "public/index.html")),
    }
    .unwrap_or_default();
    let beside = page.as_ref().and_then(|within| Some(format!("{within}{}", named(&html, "js")?)));
    let (path, code) = beside
        .iter()
        .map(String::as_str)
        .chain(page.is_none().then_some(MAIN).into_iter().flatten())
        .find_map(|path| Some((path.to_string(), text(folder, path).filter(|code| code.lines().count() > 7)?)))
        .or_else(|| page.is_some().then(|| ("index.html".to_string(), html.clone())))
        .or_else(|| largest(folder))
        .unwrap_or_default();
    let styles = match &page {
        Some(within) => named(&html, "css").and_then(|name| text(folder, &format!("{within}{name}"))),
        None => STYLES.iter().find_map(|path| text(folder, path)),
    }
    .unwrap_or_default();
    let (ground, colors) = colors(&format!("{styles}\n{}", html.split("<style").skip(1).filter_map(|part| part.split("</style").next()).collect::<String>()));
    Look { lines: shape(&code), language: language(&path).unwrap_or_default(), ground, colors, title: title(&html) }
}

/// The biggest thing in a language at the top of the folder.
fn largest(folder: &Path) -> Option<(String, String)> {
    let mut found: Vec<_> = std::fs::read_dir(folder)
        .ok()?
        .flatten()
        .take(500)
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let about = entry.metadata().ok()?;
            (about.is_file() && about.len() <= MOST && language(&name).is_some()).then_some((about.len(), name))
        })
        .collect();
    found.sort();
    let (_, name) = found.pop()?;
    let code = text(folder, &name)?;
    Some((name, code))
}

/// Lines as lengths. What only brings other files in looks alike everywhere, so it is passed over at the top.
fn shape(code: &str) -> Vec<Vec<u8>> {
    let head = |line: &str| {
        let line = line.trim_start();
        ["import ", "from ", "use ", "#include", "package ", "\"use ", "'use ", "//", "/*", "*", "# ", "#!", "<!"].iter().any(|start| line.starts_with(start))
    };
    code.lines()
        .filter(|line| !line.trim().is_empty())
        .skip_while(|line| head(line))
        .take(LINES)
        .map(|line| {
            let start = line.chars().take_while(|c| c.is_whitespace()).map(|c| if c == '\t' { 2 } else { 1 }).sum::<usize>().min(COLUMNS / 2);
            let mut at = start;
            let mut told = vec![start as u8];
            for word in line.split_whitespace() {
                let long = word.chars().count().min(COLUMNS.saturating_sub(at));
                if long == 0 {
                    break;
                }
                told.push(long as u8);
                at += long + 1;
            }
            told
        })
        .collect()
}

fn title(html: &str) -> Option<String> {
    let low = html.to_ascii_lowercase();
    let from = low.find("<title>")? + 7;
    let to = from + low[from..].find("</title>")?;
    let said = html[from..to].split_whitespace().collect::<Vec<_>>().join(" ");
    (!said.is_empty() && !said.contains(['{', '%', '<'])).then(|| said.chars().take(60).collect())
}

fn hex(from: &str) -> Option<[u8; 3]> {
    let digits: String = from.strip_prefix('#')?.chars().take_while(char::is_ascii_hexdigit).collect();
    let whole = match digits.len() {
        3 | 4 => digits.chars().take(3).flat_map(|digit| [digit, digit]).collect(),
        6 | 8 => digits[..6].to_string(),
        _ => return None,
    };
    let part = |at: usize| u8::from_str_radix(&whole[at..at + 2], 16).ok();
    Some([part(0)?, part(2)?, part(4)?])
}

/// The first colour a page lies on, and the strong ones used most.
fn colors(styles: &str) -> (Option<String>, Vec<String>) {
    let low = styles.to_ascii_lowercase();
    let written = |[r, g, b]: [u8; 3]| format!("#{r:02x}{g:02x}{b:02x}");
    let ground = ["--bg:", "--background:", "--bg-color:", "--bg-primary:", "background-color:", "background:"].iter().find_map(|name| {
        low.match_indices(name).take(3).find_map(|(at, _)| {
            let value = low[at + name.len()..].split([';', '}']).next()?;
            hex(&value[value.find('#')?..])
        })
    });
    let mut found: Vec<([u8; 3], u32)> = Vec::new();
    for (at, _) in low.match_indices('#').take(400) {
        let Some(color) = hex(&low[at..]) else { continue };
        let strength = u32::from(*color.iter().max().unwrap_or(&0) - *color.iter().min().unwrap_or(&0));
        if strength < 70 {
            continue;
        }
        match found.iter_mut().find(|(known, _)| *known == color) {
            Some((_, times)) => *times += strength,
            None => found.push((color, strength)),
        }
    }
    found.sort_by_key(|(_, times)| std::cmp::Reverse(*times));
    let far = |a: &[u8; 3], b: &[u8; 3]| a.iter().zip(b).map(|(a, b)| u32::from(a.abs_diff(*b))).sum::<u32>() > 90;
    let mut chosen: Vec<[u8; 3]> = Vec::new();
    for (color, _) in found {
        if chosen.len() < COLORS && chosen.iter().chain(&ground).all(|known| far(known, &color)) {
            chosen.push(color);
        }
    }
    (ground.map(written), chosen.into_iter().map(written).collect())
}

#[cfg(test)]
mod tests {
    use super::super::app;
    use super::*;

    fn folder(files: &[(&str, &str)]) -> tempfile::TempDir {
        let folder = tempfile::tempdir().unwrap();
        for (path, text) in files {
            let at = folder.path().join(path);
            std::fs::create_dir_all(at.parent().unwrap()).unwrap();
            std::fs::write(at, text).unwrap();
        }
        folder
    }

    fn seen(files: &[(&str, &str)]) -> Look {
        let folder = folder(files);
        look(folder.path(), &app::about(folder.path()))
    }

    #[test]
    fn a_page_shows_its_script_its_colours_and_its_title() {
        let script = format!("// The game\nconst cell = 20;\n  draw(cell);\n{}", "step();\n".repeat(9));
        let look = seen(&[
            ("index.html", "<title>Snake </title><link href=\"style.css\"><script src=\"./game.js?v=2\"></script>"),
            ("game.js", &script),
            ("style.css", ":root { --bg: #0d1014; --go: #4ade80 } button { color: #4ade80; border: 1px solid #f97316 } p { color: #888 }"),
        ]);
        assert_eq!(look.lines[..2], [vec![0, 5, 4, 1, 3], vec![2, 11]]);
        assert_eq!((look.language, look.title.as_deref(), look.ground.as_deref()), ("JavaScript", Some("Snake"), Some("#0d1014")));
        assert_eq!(look.colors, ["#4ade80", "#f97316"]);
        assert!(!serde_json::to_string(&look).unwrap().contains("cell"));
    }

    #[test]
    fn other_projects_show_their_main_file_or_the_biggest_one() {
        let python = format!("import os\nfrom sys import argv\n{}", "print(argv)\n".repeat(60));
        let look = seen(&[("main.py", &python)]);
        assert_eq!((look.language, look.lines.len(), look.lines[0].clone()), ("Python", LINES, vec![0, 11]));
        assert_eq!(seen(&[("notes.txt", "x"), ("tiny.lua", "a"), ("big.lua", "local a = 1")]).lines, [vec![0, 5, 1, 1, 1]]);
        assert_eq!(seen(&[("notes.txt", "x")]), Look::default());
    }

    #[test]
    fn odd_files_do_no_harm() {
        let long = "x".repeat(4_000);
        let look = seen(&[("index.html", &format!("<title>{{{{ page }}}}</title><style>a{{color:#12;background:#é}}</style>\n{long}\n\t\t{long} {long}"))]);
        assert_eq!((look.title, look.ground), (None, None));
        assert!(look.lines.iter().all(|line| line.iter().map(|part| usize::from(*part)).sum::<usize>() <= COLUMNS));
    }
}
