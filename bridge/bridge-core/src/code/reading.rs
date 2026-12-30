//! Whether a command only looks, so nobody has to be asked about it. It knows a
//! few commands and is sure of nothing else: whatever it can't read, or that
//! reaches outside the project or at its passwords, asks as before.

const LISTS: &[&str] = &["cd", "set-location", "sl", "pwd", "get-location", "gl", "ls", "dir", "get-childitem", "gci", "test-path", "get-item", "gi", "stat", "du", "echo", "write-output", "write-host", "true"];
/// These show what is in a file.
const SHOWS: &[&str] = &["cat", "type", "get-content", "gc", "head", "tail", "wc", "grep", "select-string", "sls", "findstr"];
/// These only shorten what came before them.
const SHORTENS: &[&str] = &["select-object", "select", "measure-object", "measure", "sort-object", "format-table", "ft", "format-list", "fl", "out-string"];
/// Fed with files instead of words, these open each of them.
const OPENS_WHAT_IT_IS_FED: &[&str] = &["cat", "type", "get-content", "gc", "select-string", "sls"];
const PROGRAMS: &[&str] = &["node", "npm", "pnpm", "yarn", "bun", "deno", "python", "python3", "py", "pip", "git", "cargo", "rustc", "go", "java", "dotnet"];
const GIT_LOOKS: &[&str] = &["status", "log", "diff", "show", "ls-files", "rev-parse", "describe", "shortlog"];

struct Part {
    words: Vec<String>,
    fed: bool,
}

/// The line without the ends that only throw complaints away or put them with the answer.
fn without_hushes(command: &str, bash: bool) -> String {
    let mut line = command.to_string();
    for hush in [if bash { " 2>/dev/null" } else { " 2>$null" }, " 2>&1"] {
        let mut from = 0;
        while let Some(found) = line[from..].find(hush) {
            let (start, end) = (from + found, from + found + hush.len());
            if line[end..].chars().next().is_none_or(|c| c.is_whitespace() || matches!(c, ';' | '|')) {
                line.replace_range(start..end, " ");
                from = start + 1;
            } else {
                from = end;
            }
        }
    }
    line
}

/// The commands in one line and the words of each, or nothing when it says more than words.
fn parts(command: &str, bash: bool) -> Option<Vec<Part>> {
    let command = &without_hushes(command, bash);
    if command.chars().any(|c| "`$(){}<>@#^‘’‚‛“”„".contains(c)) || command.contains("--%") {
        return None;
    }
    let mut parts = vec![Part { words: Vec::new(), fed: false }];
    let mut word: Option<String> = None;
    let mut quote: Option<char> = None;
    let mut chars = command.chars().peekable();
    while let Some(c) = chars.next() {
        if let Some(open) = quote {
            if bash && c == '\\' && open == '"' && matches!(chars.peek(), Some('"' | '\\')) {
                return None;
            }
            if c == open { quote = None } else { word.get_or_insert_default().push(c) }
            continue;
        }
        let ends = matches!(c, ';' | '|' | '&' | '\n' | '\r');
        if ends || c.is_whitespace() {
            if let Some(word) = word.take() {
                parts.last_mut()?.words.push(word);
            }
            if ends {
                let twice = matches!(c, '|' | '&') && chars.next_if_eq(&c).is_some();
                if c == '&' && !twice {
                    return None;
                }
                parts.push(Part { words: Vec::new(), fed: c == '|' && !twice });
            }
            continue;
        }
        match c {
            '\\' if bash => return None,
            '"' | '\'' => {
                quote = Some(c);
                word.get_or_insert_default();
            }
            _ => word.get_or_insert_default().push(c),
        }
    }
    if quote.is_some() {
        return None;
    }
    if let Some(word) = word {
        parts.last_mut()?.words.push(word);
    }
    parts.retain(|part| !part.words.is_empty());
    (!parts.is_empty()).then_some(parts)
}

/// `/c/Work` as Git's own shell says it, and `C:\Work`, as one form.
fn plain(path: &str) -> String {
    let path = path.replace('\\', "/").to_lowercase();
    let bytes = path.as_bytes();
    if bytes.len() > 1 && bytes[0] == b'/' && bytes[1].is_ascii_alphabetic() && (bytes.len() == 2 || bytes[2] == b'/') {
        return format!("{}:{}", &path[1..2], &path[2..]);
    }
    path
}

/// A word that stays in the project's folder and away from its passwords.
fn stays(word: &str, folder: &str, git: bool) -> bool {
    let said = plain(word);
    if [".env", ".pem", ".key", ".npmrc", ".netrc", "id_rsa", "id_ed25519"].iter().any(|key| said.contains(key)) {
        return false;
    }
    // What an option is given is looked at like any other word.
    let value = match said.strip_prefix('-') {
        Some(option) => option.split_once(['=', ':']).map_or("", |(_, value)| value).to_string(),
        None => said,
    };
    let value = plain(&value);
    if value.starts_with('~') || value.split('/').any(|step| step == "..") {
        return false;
    }
    let drive = value.as_bytes().get(1) == Some(&b':') && value.as_bytes()[0].is_ascii_alphabetic();
    if drive || value.starts_with('/') {
        let folder = plain(folder);
        let folder = folder.trim_end_matches('/');
        return value.strip_prefix(folder).is_some_and(|rest| rest.is_empty() || rest.starts_with('/')) && !value[2..].contains(':');
    }
    // Env: and the registry are read like folders in PowerShell.
    git || !value.contains(':')
}

fn looks(part: &Part, folder: &str) -> bool {
    let name = part.words[0].to_lowercase();
    let rest = &part.words[1..];
    if let [only] = rest && PROGRAMS.contains(&name.as_str()) && matches!(only.as_str(), "--version" | "-v" | "-V") {
        return true;
    }
    if !rest.iter().all(|word| stays(word, folder, name == "git")) {
        return false;
    }
    if name == "git" {
        let Some((what, rest)) = rest.split_first() else { return false };
        return match what.as_str() {
            "branch" => rest.iter().all(|word| matches!(word.as_str(), "-a" | "-r" | "-v" | "-vv" | "--all" | "--list" | "--show-current")),
            "remote" => rest.is_empty() || matches!(rest, [only] if only == "-v"),
            // These would write a file or start another program.
            _ => GIT_LOOKS.contains(&what.as_str()) && !rest.iter().any(|word| ["--output", "--ext-diff", "--textconv", "--no-index"].iter().any(|flag| word.starts_with(flag))),
        };
    }
    if SHOWS.contains(&name.as_str()) {
        let opens_many = rest.iter().any(|word| {
            let option = word.starts_with('-') && !word.starts_with("--");
            word.contains(['*', '?', '[']) || (name == "grep" && (word.starts_with("--") || (option && word.contains(['r', 'R', 'f', 'd'])))) || (name == "findstr" && word.starts_with('/'))
        });
        return !(opens_many || part.fed && OPENS_WHAT_IT_IS_FED.contains(&name.as_str()));
    }
    LISTS.contains(&name.as_str()) || (part.fed && SHORTENS.contains(&name.as_str()))
}

/// A command without the step into the project that programs like to put before it,
/// so that it is known again. Anything else that differs makes it another command.
pub(super) fn without_the_way_in<'a>(command: &'a str, folder: &str) -> &'a str {
    let command = command.trim();
    let same = |path: &str| plain(path).trim_end_matches('/') == plain(folder).trim_end_matches('/');
    let Some(at) = command.find([';', '&', '\n']) else { return command };
    let rest = command[at..].strip_prefix("&&").or_else(|| command[at..].strip_prefix([';', '\n']));
    let (Some(rest), Some((name, path))) = (rest, command[..at].trim().split_once(' ')) else { return command };
    if !matches!(name.to_lowercase().as_str(), "cd" | "set-location" | "sl") {
        return command;
    }
    let path = path.trim();
    let path = path.strip_prefix("-LiteralPath ").or_else(|| path.strip_prefix("-Path ")).unwrap_or(path).trim();
    let path = ['"', '\''].iter().find_map(|quote| path.strip_prefix(*quote)?.strip_suffix(*quote)).unwrap_or(path);
    if same(path) && !rest.trim().is_empty() { rest.trim() } else { command }
}

pub(super) fn only_looks(tool: &str, command: &str, folder: &str) -> bool {
    matches!(tool, "Bash" | "PowerShell") && parts(command, tool == "Bash").is_some_and(|parts| parts.iter().all(|part| looks(part, folder)))
}

#[cfg(test)]
mod tests {
    use super::{only_looks, without_the_way_in};

    const FOLDER: &str = r"C:\Work\app";

    #[test]
    fn a_command_is_known_again_without_the_step_into_the_project() {
        for command in [
            "node wait.js",
            r"Set-Location -LiteralPath 'C:\Work\app'; node wait.js",
            r#"cd "C:/Work/app/" && node wait.js"#,
            "cd /c/Work/app\nnode wait.js",
        ] {
            assert_eq!(without_the_way_in(command, FOLDER), "node wait.js", "{command}");
        }
        for command in [r"cd C:\Work\other; node wait.js", "cd C:/Work/app & node wait.js", r"cd C:\Work\app;", "rm a; node wait.js", "node wait.js; rm a"] {
            assert_eq!(without_the_way_in(command, FOLDER), command);
        }
    }

    #[test]
    fn looking_asks_nobody() {
        for command in [
            r#"Set-Location "C:\Work\app"; Get-ChildItem -Force | Select-Object Name, Length; git status"#,
            "Get-ChildItem -Recurse -Depth 2 | Format-Table",
            "Get-Content src\\main.js -TotalCount 40",
            "git log --oneline -5",
            "git diff main..HEAD -- src/a.js",
            "node --version; npm -v",
            "Get-Content package.json 2>$null; git status",
        ] {
            assert!(only_looks("PowerShell", command, FOLDER), "{command}");
        }
        for command in ["cd /c/Work/app && ls -la && git status --short", "ls | head -5", "cat package.json | grep -n 'a|b;c'", "git branch --show-current\ngit remote -v", "cd \"C:/Work/app\" && ls -la && cat package.json 2>/dev/null; git status --short", "git log 2>&1 | head -3"] {
            assert!(only_looks("Bash", command, FOLDER), "{command}");
        }
    }

    #[test]
    fn whatever_could_do_more_still_asks() {
        for command in [
            "npm install", "ls; rm -rf .", "ls & rm x", "ls > out.txt", "ls 2>/dev/nullx", "ls 2>out.txt", "ls 2>/dev/null > a", "cat ../a 2>/dev/null", "ls 2>/dev/null; rm x", "echo $(rm x)", "echo `rm x`", "cat $HOME/x", "git push", "git branch new", "git branch -D main",
            "git -c core.pager=x status", "git diff --output=x", "git diff --no-index a b", "find . -delete", "sort -o a b", "FOO=1 ls", "node a.js", "",
            r#"ls \" ; rm -rf x ; \""#, r#"echo "a\"; rm x; \"b""#, "ls 'open",
        ] {
            assert!(!only_looks("Bash", command, FOLDER), "{command}");
        }
        for command in ["Get-ChildItem | Remove-Item", "Get-ChildItem | ForEach-Object Delete", "ls 2>$nullx", "ls 2>/dev/null", "ls | Out-File x", "Set-Content a b", "& rm x", "echo “a”; ls"] {
            assert!(!only_looks("PowerShell", command, FOLDER), "{command}");
        }
        assert!(!only_looks("Monitor", "ls", FOLDER));
    }

    #[test]
    fn nothing_outside_the_project_and_no_passwords() {
        for command in [
            "cat .env", "cat .e\"\"nv", "cat .e\\nv", "cat *", "cat .e?v", "grep -rn KEY .", "grep --recursive KEY .", "git show HEAD:.env", "cat ../other/a.txt", "ls ~", "cat /etc/hosts",
            "cat /c/Work/app2/a", "ls /c/Users", "cat key.pem", "cd .. && cat a",
        ] {
            assert!(!only_looks("Bash", command, FOLDER), "{command}");
        }
        for command in [r"Get-Content C:\Users\me\a.txt", "Get-ChildItem Env:", "Get-Content -Path:C:\\x", "Get-ChildItem | Get-Content", "gci | sls KEY", r"ls \\server\share", r"Get-Content C:\Work\app\a.txt:hidden"] {
            assert!(!only_looks("PowerShell", command, FOLDER), "{command}");
        }
        assert!(only_looks("PowerShell", r"Get-Content C:\work\APP\a.txt", FOLDER));
    }
}
