//! Reads a command line, as Bash or PowerShell would, into the commands it runs:
//! those of a chain, a pipe, a subshell, a block and a substitution alike.
//! `judge.rs` decides about them. What this can't read for certain is `None`,
//! and then the person is asked.

#[derive(Debug, Clone, Default, PartialEq)]
pub(super) struct Word {
    /// What it says. A variable stays as `$name`, anything else unknown as `$()`.
    pub text: String,
    /// Part of it is only known when it runs.
    pub loose: bool,
    pub quoted: bool,
    /// The commands whose output is in it, by their place in the list.
    pub from: Vec<usize>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub(super) struct Command {
    pub words: Vec<Word>,
    /// `NAME=value` before it, or alone.
    pub sets: Vec<(String, Word)>,
    /// Files it writes to and reads from by `>` and `<`.
    pub writes: Vec<Word>,
    pub reads: Vec<Word>,
    /// Text given to it in the line itself.
    pub here: Option<Word>,
    /// The commands whose output it is given.
    pub fed: Vec<usize>,
    /// The subshells it runs in: what one changes for itself ends with it.
    pub within: Vec<usize>,
}

impl Command {
    fn is_empty(&self) -> bool {
        self.words.is_empty() && self.sets.is_empty() && self.writes.is_empty() && self.reads.is_empty() && self.here.is_none()
    }
}

/// Deeper than this nobody writes by hand.
const DEEP: usize = 12;

struct Reader {
    chars: Vec<char>,
    at: usize,
    out: Vec<Command>,
    deep: usize,
    within: Vec<usize>,
    subshells: usize,
}

/// One command while it is being read.
#[derive(Default)]
struct Open {
    command: Command,
    word: Option<Word>,
    /// Where the next word goes.
    into: Into,
    /// Texts that begin on the next line, by the word that ends them.
    heres: Vec<(String, bool)>,
}

#[derive(Default, Clone, Copy, PartialEq)]
enum Into {
    #[default]
    Words,
    Writes,
    Reads,
    Here,
    HereEnd,
    /// A number of a stream, which is no file.
    Nowhere,
}

pub(super) fn bash(line: &str) -> Option<Vec<Command>> {
    let mut reader = Reader { chars: line.replace("\r\n", "\n").chars().collect(), at: 0, out: Vec::new(), deep: 0, within: Vec::new(), subshells: 0 };
    reader.bash(None)?;
    (reader.at >= reader.chars.len()).then_some(reader.out)
}

pub(super) fn powershell(line: &str) -> Option<Vec<Command>> {
    // PowerShell takes curly quotes and long dashes for plain ones.
    if line.contains(['\u{2018}', '\u{2019}', '\u{201a}', '\u{201b}', '\u{201c}', '\u{201d}', '\u{201e}', '\u{2013}', '\u{2014}', '\u{2015}']) || line.contains("--%") {
        return None;
    }
    let mut reader = Reader { chars: line.replace("\r\n", "\n").chars().collect(), at: 0, out: Vec::new(), deep: 0, within: Vec::new(), subshells: 0 };
    reader.powershell(None)?;
    (reader.at >= reader.chars.len()).then_some(reader.out)
}

fn is_name(text: &str) -> bool {
    text.chars().next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_') && text.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

impl Open {
    fn word(&mut self) -> &mut Word {
        self.word.get_or_insert_default()
    }

    /// Leaves out a word that only holds other commands together.
    fn hold(&mut self, before: &[&str]) {
        if self.command.words.is_empty() && self.into == Into::Words && self.word.as_ref().is_some_and(|word| !word.quoted && !word.loose && before.contains(&word.text.as_str())) {
            self.word = None;
        }
    }

    fn end_word(&mut self) {
        let Some(word) = self.word.take() else { return };
        match std::mem::take(&mut self.into) {
            Into::Words => {
                if self.command.words.is_empty()
                    && let Some((name, value)) = word.text.split_once('=')
                    && is_name(name.trim_end_matches('+'))
                    && !word.text.starts_with('=')
                {
                    let value = Word { text: value.into(), ..word.clone() };
                    self.command.sets.push((name.trim_end_matches('+').into(), value));
                } else {
                    self.command.words.push(word);
                }
            }
            Into::Writes => self.command.writes.push(word),
            Into::Reads => self.command.reads.push(word),
            Into::Here => self.command.here = Some(word),
            Into::HereEnd => self.heres.push((word.text, word.quoted)),
            Into::Nowhere => {}
        }
    }
}

impl Reader {
    fn peek(&self, ahead: usize) -> Option<char> {
        self.chars.get(self.at + ahead).copied()
    }

    fn next(&mut self) -> Option<char> {
        let c = self.peek(0)?;
        self.at += 1;
        Some(c)
    }

    fn eat(&mut self, text: &str) -> bool {
        let found = text.chars().enumerate().all(|(ahead, c)| self.peek(ahead) == Some(c));
        if found {
            self.at += text.chars().count();
        }
        found
    }

    fn name(&mut self) -> String {
        let mut name = String::new();
        while let Some(c) = self.peek(0).filter(|c| c.is_ascii_alphanumeric() || *c == '_') {
            name.push(c);
            self.at += 1;
        }
        name
    }

    /// The command that was open is done. What it is fed by goes on to the next one in a pipe.
    fn finish(&mut self, open: &mut Open, start: usize, piped: bool, pipe: &mut Vec<usize>) -> Option<()> {
        open.end_word();
        if open.into != Into::Words {
            return None;
        }
        let mut command = std::mem::take(&mut open.command);
        if command.is_empty() {
            // A block, a loop or a subshell stood here: all that ran before may go into the pipe.
            *pipe = if piped { (start..self.out.len()).collect() } else { Vec::new() };
            return Some(());
        }
        command.fed.append(pipe);
        command.within = self.within.clone();
        self.out.push(command);
        if piped {
            pipe.push(self.out.len() - 1);
        }
        Some(())
    }

    /// Reads another list of commands inside this one, and says which they are.
    fn inside(&mut self, end: char, powershell: bool) -> Option<Vec<usize>> {
        self.deep += 1;
        if self.deep > DEEP {
            return None;
        }
        let first = self.out.len();
        if powershell {
            self.powershell(Some(end))?;
        } else {
            self.subshells += 1;
            self.within.push(self.subshells);
            self.bash(Some(end))?;
            self.within.pop();
        }
        self.deep -= 1;
        Some((first..self.out.len()).collect())
    }

    /* ------------------------------------------------------------------ Bash */

    /// After a `$` in Bash.
    fn expansion(&mut self, open: &mut Open) -> Option<()> {
        if self.eat("((") {
            // Sums. Nothing runs in them unless it is itself a substitution.
            let mut deep = 2;
            while deep > 0 {
                match self.next()? {
                    '(' => deep += 1,
                    ')' => deep -= 1,
                    '`' => return None,
                    '$' if self.peek(0) == Some('(') => return None,
                    _ => {}
                }
            }
            open.word().text.push_str("$()");
        } else if self.eat("(") {
            let from = self.inside(')', false)?;
            let word = open.word();
            word.text.push_str("$()");
            word.from.extend(from);
        } else if self.eat("{") {
            let mut inner = String::new();
            loop {
                match self.next()? {
                    '}' => break,
                    '`' | '(' | '{' => return None,
                    c => inner.push(c),
                }
            }
            open.word().text.push_str(&if is_name(&inner) { format!("${inner}") } else { "$()".into() });
        } else {
            match self.peek(0) {
                Some(c) if c.is_ascii_alphabetic() || c == '_' => {
                    let name = self.name();
                    open.word().text.push_str(&format!("${name}"));
                }
                Some(c) if c.is_ascii_digit() || "?!@*#$-".contains(c) => {
                    self.at += 1;
                    open.word().text.push_str(&format!("${c}"));
                }
                // $'…' has escapes of its own; the plain ones are read.
                Some('\'') => {
                    self.at += 1;
                    open.word().quoted = true;
                    loop {
                        let c = match self.next()? {
                            '\'' => return Some(()),
                            '\\' => match self.next()? {
                                'n' => '\n',
                                'r' => '\r',
                                't' => '\t',
                                c @ ('\\' | '\'' | '"') => c,
                                _ => return None,
                            },
                            c => c,
                        };
                        open.word().text.push(c);
                    }
                }
                _ => {
                    open.word().text.push('$');
                    return Some(());
                }
            }
        }
        open.word().loose = true;
        Some(())
    }

    fn backticks(&mut self, open: &mut Open) -> Option<()> {
        let from = self.inside('`', false)?;
        let word = open.word();
        word.text.push_str("$()");
        word.loose = true;
        word.from.extend(from);
        Some(())
    }

    fn bash(&mut self, end: Option<char>) -> Option<()> {
        const BEFORE: &[&str] = &["if", "then", "else", "elif", "fi", "do", "done", "while", "until", "!", "{", "}", "time"];
        let mut open = Open::default();
        let mut pipe = Vec::new();
        let start = self.out.len();
        loop {
            let Some(c) = self.next() else {
                if end.is_some() || !open.heres.is_empty() {
                    return None;
                }
                open.hold(BEFORE);
                self.finish(&mut open, start, false, &mut pipe)?;
                return Some(());
            };
            if c.is_whitespace() || matches!(c, ';' | '(' | ')' | '|' | '&' | '<' | '>') || Some(c) == end {
                open.hold(BEFORE);
            }
            if Some(c) == end {
                if !open.heres.is_empty() {
                    return None;
                }
                self.finish(&mut open, start, false, &mut pipe)?;
                return Some(());
            }
            let test = open.command.words.first().is_some_and(|word| word.text == "[[") && open.word.as_ref().or(open.command.words.last()).is_some_and(|word| word.text != "]]");
            match c {
                '\n' => {
                    self.finish(&mut open, start, false, &mut pipe)?;
                    for (until, quoted) in std::mem::take(&mut open.heres) {
                        let text = self.here(&until)?;
                        // Unquoted, what is in it runs.
                        if !quoted && (text.contains("$(") || text.contains('`')) {
                            return None;
                        }
                        let of = self.out.iter_mut().rev().find(|command| command.here.as_ref().is_some_and(|here| here.text == until && here.from == [usize::MAX]))?;
                        of.here = Some(Word { text, loose: !quoted, quoted, from: Vec::new() });
                    }
                }
                c if c.is_whitespace() => open.end_word(),
                '&' | '|' | '<' | '>' | '(' | ')' if test => open.end_word(),
                ';' => {
                    self.finish(&mut open, start, false, &mut pipe)?;
                }
                '&' if self.peek(0) == Some('>') => {
                    self.at += 1;
                    self.eat(">");
                    open.end_word();
                    open.into = Into::Writes;
                }
                '&' => {
                    self.eat("&");
                    self.finish(&mut open, start, false, &mut pipe)?;
                }
                '|' => {
                    let piped = !self.eat("|");
                    self.eat("&");
                    self.finish(&mut open, start, piped, &mut pipe)?;
                }
                '#' if open.word.is_none() => while self.peek(0).is_some_and(|c| c != '\n') { self.at += 1 },
                '\'' => {
                    let word = open.word();
                    word.quoted = true;
                    loop {
                        match self.next()? {
                            '\'' => break,
                            c => word.text.push(c),
                        }
                    }
                }
                '"' => {
                    open.word().quoted = true;
                    loop {
                        match self.next()? {
                            '"' => break,
                            '\\' => match self.next()? {
                                '\n' => {}
                                c @ ('"' | '\\' | '$' | '`') => open.word().text.push(c),
                                c => open.word().text.extend(['\\', c]),
                            },
                            '$' => self.expansion(&mut open)?,
                            '`' => self.backticks(&mut open)?,
                            c => open.word().text.push(c),
                        }
                    }
                }
                '\\' => match self.next()? {
                    '\n' => {}
                    c => open.word().text.push(c),
                },
                '$' => self.expansion(&mut open)?,
                '`' => self.backticks(&mut open)?,
                '(' if open.word.is_none() && open.command.is_empty() => {
                    let of = self.inside(')', false)?;
                    if !pipe.is_empty() {
                        // What is fed to a group may go to any command in it.
                        for one in of {
                            self.out[one].fed.extend(pipe.iter().copied());
                        }
                        pipe.clear();
                    }
                }
                // A function, or a list of values.
                '(' | ')' => return None,
                '<' | '>' if self.peek(0) == Some('(') => {
                    self.at += 1;
                    let from = self.inside(')', false)?;
                    let word = open.word();
                    word.text.push_str("$()");
                    word.loose = true;
                    word.from.extend(from.iter().copied());
                    open.command.fed.extend(from);
                }
                '<' | '>' => {
                    // The number of a stream belongs to the arrow.
                    if open.word.as_ref().is_some_and(|word| !word.quoted && word.text.chars().all(|c| c.is_ascii_digit())) {
                        open.word = None;
                    }
                    open.end_word();
                    if c == '<' {
                        if self.eat("<<") {
                            open.into = Into::Here;
                        } else if self.eat("<") {
                            self.eat("-");
                            open.into = Into::HereEnd;
                            self.here_ends(&mut open)?;
                        } else {
                            open.into = Into::Reads;
                        }
                    } else {
                        let _ = self.eat(">") || self.eat("|");
                        open.into = if self.eat("&") { Into::Nowhere } else { Into::Writes };
                    }
                }
                c => {
                    open.word().text.push(c);
                    let begins = open.command.words.is_empty() && open.into == Into::Words;
                    if begins && self.peek(0).is_none_or(char::is_whitespace) && open.word.as_ref().is_some_and(|word| ["case", "function", "select", "coproc", "trap", "alias"].contains(&word.text.as_str())) {
                        return None;
                    }
                }
            }
        }
    }

    /// The word that ends a text of several lines, read at once so that its quotes are known.
    fn here_ends(&mut self, open: &mut Open) -> Option<()> {
        while self.peek(0) == Some(' ') {
            self.at += 1;
        }
        let quote = self.peek(0).filter(|c| matches!(c, '\'' | '"'));
        if quote.is_some() {
            self.at += 1;
        }
        let name = self.name();
        if name.is_empty() || quote.is_some_and(|quote| self.next() != Some(quote)) {
            return None;
        }
        open.into = Into::Words;
        open.heres.push((name.clone(), quote.is_some()));
        // Found again by its name once the text has been read.
        open.command.here = Some(Word { text: name, from: vec![usize::MAX], ..Word::default() });
        Some(())
    }

    fn here(&mut self, until: &str) -> Option<String> {
        let mut text = String::new();
        loop {
            if self.at >= self.chars.len() {
                return None;
            }
            let mut line = String::new();
            while let Some(c) = self.next() {
                if c == '\n' {
                    break;
                }
                line.push(c);
            }
            if line.trim_start_matches('\t') == until {
                return Some(text);
            }
            text.push_str(&line);
            text.push('\n');
        }
    }

    /* ------------------------------------------------------------ PowerShell */

    fn blank(&mut self) {
        while self.peek(0).is_some_and(char::is_whitespace) {
            self.at += 1;
        }
    }

    /// After a `$` in PowerShell.
    fn variable(&mut self, open: &mut Open) -> Option<()> {
        if self.eat("(") {
            let from = self.inside(')', true)?;
            let word = open.word();
            word.text.push_str("$()");
            word.from.extend(from);
        } else if self.eat("{") {
            let mut inner = String::new();
            loop {
                match self.next()? {
                    '}' => break,
                    c => inner.push(c),
                }
            }
            open.word().text.push_str(&format!("${inner}"));
        } else {
            let mut name = self.name();
            if self.peek(0) == Some(':') && self.peek(1).is_some_and(|c| c.is_ascii_alphabetic()) {
                self.at += 1;
                name = format!("{name}:{}", self.name());
            }
            if name.is_empty() {
                match self.peek(0) {
                    Some(c @ ('?' | '$' | '^')) => {
                        self.at += 1;
                        name.push(c);
                    }
                    _ => {
                        open.word().text.push('$');
                        return Some(());
                    }
                }
            }
            open.word().text.push_str(&format!("${name}"));
        }
        open.word().loose = true;
        Some(())
    }

    fn double(&mut self, open: &mut Open) -> Option<()> {
        open.word().quoted = true;
        loop {
            match self.next()? {
                '"' if self.peek(0) == Some('"') => {
                    self.at += 1;
                    open.word().text.push('"');
                }
                '"' => return Some(()),
                '`' => {
                    let c = self.next()?;
                    open.word().text.push(match c { 'n' => '\n', 't' => '\t', 'r' => '\r', c => c });
                }
                '$' => self.variable(open)?,
                c => open.word().text.push(c),
            }
        }
    }

    fn single(&mut self, open: &mut Open) -> Option<()> {
        open.word().quoted = true;
        loop {
            match self.next()? {
                '\'' if self.peek(0) == Some('\'') => {
                    self.at += 1;
                    open.word().text.push('\'');
                }
                '\'' => return Some(()),
                c => open.word().text.push(c),
            }
        }
    }

    /// `@'` … `'@`, on lines of its own.
    fn here_string(&mut self, open: &mut Open, quote: char) -> Option<()> {
        while self.peek(0) == Some(' ') {
            self.at += 1;
        }
        if self.next()? != '\n' {
            return None;
        }
        let word = open.word();
        word.quoted = true;
        let mut text = String::new();
        loop {
            if self.eat(&format!("{quote}@")) {
                break;
            }
            loop {
                let c = self.next()?;
                text.push(c);
                if c == '\n' {
                    break;
                }
            }
        }
        if quote == '"' {
            if text.contains("$(") {
                return None;
            }
            word.loose |= text.contains('$');
        }
        word.text.push_str(text.strip_suffix('\n').unwrap_or(&text));
        Some(())
    }

    /// Something worked out and not run: `$x.Name -like 'a'`, `[math]::Round(2.5)`. What it calls has to be known.
    fn expression(&mut self, open: &mut Open, end: Option<char>) -> Option<()> {
        const TYPES: &[&str] = &["math", "string", "int", "int32", "int64", "long", "double", "decimal", "bool", "char", "datetime", "datetimeoffset", "timespan", "guid", "regex", "array", "version", "uri", "pscustomobject", "ordered", "void", "console", "convert", "io.path", "system.io.path", "system.math", "system.string", "system.guid", "system.datetime", "system.convert", "system.console", "text.encoding", "system.text.encoding", "environment", "system.environment", "system.collections.generic.list[string]", "diagnostics.stopwatch", "system.diagnostics.stopwatch", "stringcomparison", "io.file", "system.io.file"];
        const CALLS: &[&str] = &["tostring", "trim", "trimstart", "trimend", "split", "replace", "contains", "startswith", "endswith", "substring", "tolower", "toupper", "tolowerinvariant", "toupperinvariant", "add", "join", "format", "matches", "match", "gettype", "padleft", "padright", "indexof", "lastindexof", "adddays", "addhours", "addminutes", "addseconds", "toarray", "containskey", "round", "floor", "ceiling", "min", "max", "abs", "sqrt", "pow", "newguid", "parse", "getfilename", "getfilenamewithoutextension", "getextension", "getdirectoryname", "getfullpath", "getrandomfilename", "combine", "gettemppath", "exists", "readalltext", "readalllines", "getbytes", "getstring", "tobase64string", "writeline", "write", "isnullorempty", "isnullorwhitespace", "startnew", "stop", "hasexited", "waitforexit", "refresh", "getenumerator", "where", "foreach", "compareto", "equals", "touniversaltime", "tolocaltime", "tostringinvariant"];
        let mut text = String::new();
        let (mut opens, mut random) = (false, false);
        while let Some(c) = self.peek(0) {
            if Some(c) == end || matches!(c, ';' | '\n' | '|' | '}' | ')') {
                break;
            }
            self.at += 1;
            match c {
                '\'' => self.single(open)?,
                '"' => self.double(open)?,
                '$' => self.variable(open)?,
                '@' if matches!(self.peek(0), Some('\'' | '"')) => {
                    let quote = self.next()?;
                    self.here_string(open, quote)?;
                }
                '@' if self.peek(0) == Some('{') => {
                    self.at += 1;
                    self.table(open)?;
                }
                '@' => {}
                ',' => {
                    if let Some(word) = open.word.take() {
                        open.command.words.push(word);
                    }
                    continue;
                }
                '{' => {
                    let from = self.inside('}', true)?;
                    open.word().from.extend(from);
                }
                '(' => {
                    // `.Name(`: something is called.
                    let called: String = text.chars().rev().take_while(|c| c.is_ascii_alphanumeric() || *c == '_').collect::<Vec<_>>().into_iter().rev().collect();
                    let before = text[..text.len() - called.len()].chars().last();
                    if !called.is_empty() && matches!(before, Some('.' | ':')) && !CALLS.contains(&called.to_lowercase().as_str()) {
                        return None;
                    }
                    let from = self.inside(')', true)?;
                    let word = open.word();
                    if called.to_lowercase().starts_with("readall") {
                        opens = true;
                        word.text.push_str("$()");
                        word.loose = true;
                    }
                    if ["newguid", "getrandomfilename"].contains(&called.to_lowercase().as_str()) {
                        random = true;
                        word.text.push_str("$RANDOM");
                        word.loose = true;
                    }
                    word.from.extend(from);
                    text.push_str("()");
                    continue;
                }
                '`' => {
                    self.next()?;
                }
                '#' if text.chars().last().is_none_or(char::is_whitespace) => while self.peek(0).is_some_and(|c| c != '\n') { self.at += 1 },
                '>' => {
                    let value = open.word.take();
                    open.command.words.push(Word { text: "$=".into(), ..Word::default() });
                    open.command.words.extend(value);
                    self.eat(">");
                    open.into = if self.eat("&") { Into::Nowhere } else { Into::Writes };
                    return self.arguments(open, end);
                }
                '[' if text.chars().last().is_none_or(|c| c.is_whitespace() || matches!(c, '[' | '(' | ',')) => {
                    let (mut name, mut deep) = (String::new(), 1);
                    loop {
                        match self.next()? {
                            '[' => { deep += 1; name.push('['); }
                            ']' => { deep -= 1; if deep == 0 { break } name.push(']'); }
                            c => name.push(c),
                        }
                    }
                    let called = self.peek(0) == Some(':') && self.peek(1) == Some(':');
                    if called && !TYPES.contains(&name.to_lowercase().as_str()) {
                        return None;
                    }
                    text.push_str("[]");
                }
                c => text.push(c),
            }
            open.word();
        }
        // Anything beside plain text in quotes is worked out when it runs.
        if !text.trim().is_empty() && !random && !opens {
            let word = open.word();
            word.text.push_str(if word.from.is_empty() { "$?" } else { "$?$()" });
            word.loose = true;
        }
        // What it comes to isn't a command, and is only of use to what it is put in.
        open.command.words.extend(open.word.take());
        open.command.words.insert(0, Word { text: if opens { "Get-Content" } else { "$=" }.into(), ..Word::default() });
        Some(())
    }

    /// `@{ a = 1 }`, when it holds nothing that runs.
    fn table(&mut self, open: &mut Open) -> Option<()> {
        let mut deep = 1;
        while deep > 0 {
            match self.next()? {
                '{' if self.chars.get(self.at.wrapping_sub(2)) == Some(&'@') => deep += 1,
                '}' => deep -= 1,
                '(' | '{' | '`' => return None,
                '\'' => while self.next()? != '\'' {},
                '"' => while self.next()? != '"' {},
                _ => {}
            }
        }
        let word = open.word();
        word.text.push_str("$()");
        word.loose = true;
        Some(())
    }

    fn blank_line(&mut self) {
        while self.peek(0).is_some_and(|c| c == ' ' || c == '\t') {
            self.at += 1;
        }
    }

    /// The words of a command, up to its end.
    fn arguments(&mut self, open: &mut Open, end: Option<char>) -> Option<()> {
        loop {
            let Some(c) = self.peek(0) else { return Some(()) };
            if Some(c) == end || matches!(c, ';' | '\n' | '|') || (c == '&' && self.peek(1) == Some('&')) {
                return Some(());
            }
            self.at += 1;
            match c {
                c if c.is_whitespace() => open.end_word(),
                ',' => open.end_word(),
                '\'' => self.single(open)?,
                '"' => self.double(open)?,
                '`' => match self.next()? {
                    '\n' => open.end_word(),
                    c => open.word().text.push(c),
                },
                '$' => self.variable(open)?,
                '#' if open.word.is_none() => while self.peek(0).is_some_and(|c| c != '\n') { self.at += 1 },
                '@' if open.word.is_none() => match self.peek(0) {
                    Some(quote @ ('\'' | '"')) => {
                        self.at += 1;
                        self.here_string(open, quote)?;
                    }
                    Some('{') => {
                        self.at += 1;
                        self.table(open)?;
                    }
                    Some('(') => {}
                    // Parameters out of a variable.
                    _ => return None,
                },
                '(' => {
                    let from = self.inside(')', true)?;
                    let word = open.word();
                    word.text.push_str("$()");
                    word.loose = true;
                    word.from.extend(from);
                }
                '{' => {
                    let from = self.inside('}', true)?;
                    let word = open.word();
                    word.text.push_str("{}");
                    word.from.extend(from);
                }
                ')' | '}' => return None,
                // At the end it only leaves the command running.
                '&' => {
                    open.end_word();
                    return Some(());
                }
                '>' => {
                    if open.word.as_ref().is_some_and(|word| !word.quoted && matches!(word.text.as_str(), "1" | "2" | "3" | "4" | "5" | "6" | "*")) {
                        open.word = None;
                    }
                    open.end_word();
                    self.eat(">");
                    open.into = if self.eat("&") { Into::Nowhere } else { Into::Writes };
                }
                '<' => return None,
                c => open.word().text.push(c),
            }
        }
    }

    fn powershell(&mut self, end: Option<char>) -> Option<()> {
        let mut pipe = Vec::new();
        let start = self.out.len();
        loop {
            self.blank();
            let mut open = Open::default();
            let Some(c) = self.peek(0) else { return end.is_none().then_some(()) };
            if Some(c) == end {
                self.at += 1;
                return Some(());
            }
            match c {
                ';' | ',' => {
                    self.at += 1;
                    continue;
                }
                '#' => {
                    while self.peek(0).is_some_and(|c| c != '\n') {
                        self.at += 1;
                    }
                    continue;
                }
                '<' if self.peek(1) == Some('#') => {
                    while !self.eat("#>") {
                        self.next()?;
                    }
                    continue;
                }
                '{' => {
                    self.at += 1;
                    self.inside('}', true)?;
                    continue;
                }
                _ => {}
            }
            // `& "program"` and `. script`.
            let called = (c == '&' && self.peek(1) != Some('&')) || (c == '.' && self.peek(1).is_some_and(char::is_whitespace));
            if called {
                self.at += 1;
                self.blank();
                if self.peek(0) == Some('{') {
                    continue;
                }
                self.arguments(&mut open, end)?;
            } else if self.assigned(&mut open)? {
                // What stands after `=` is a statement of its own; its output is the variable's.
                let name = open.command.sets.pop()?.0;
                let before = self.out.len();
                self.statement(&mut open, end)?;
                self.finish(&mut open, start, self.peek(0) == Some('|') && self.peek(1) != Some('|'), &mut pipe)?;
                let all: Vec<usize> = (before..self.out.len()).collect();
                let value = match all[..] {
                    [one] if self.out[one].words.len() == 2 && self.out[one].words[0].text == "$=" => self.out[one].words[1].clone(),
                    _ => Word { text: "$()".into(), loose: true, quoted: false, from: all },
                };
                self.out.push(Command { sets: vec![(name, value)], ..Command::default() });
                self.after(&mut pipe);
                continue;
            } else if self.keyword()? {
                continue;
            } else {
                self.statement(&mut open, end)?;
            }
            let piped = self.peek(0) == Some('|') && self.peek(1) != Some('|');
            self.finish(&mut open, start, piped, &mut pipe)?;
            self.after(&mut pipe);
        }
    }

    /// The sign between two statements.
    fn after(&mut self, pipe: &mut Vec<usize>) {
        if self.eat("||") || self.eat("&&") {
            pipe.clear();
        } else if !self.eat("|") {
            pipe.clear();
            self.eat(";");
        }
    }

    fn statement(&mut self, open: &mut Open, end: Option<char>) -> Option<()> {
        self.blank_line();
        let c = self.peek(0)?;
        let begins_value = matches!(c, '$' | '\'' | '"' | '(' | '[' | '@' | '!' | '+') || c.is_ascii_digit() || (c == '-' && self.peek(1).is_some_and(|c| c.is_ascii_alphanumeric()));
        if begins_value { self.expression(open, end) } else { self.arguments(open, end) }
    }

    /// `$name =` before a statement.
    fn assigned(&mut self, open: &mut Open) -> Option<bool> {
        let before = self.at;
        // A type before it changes nothing here.
        if self.peek(0) == Some('[') {
            while self.next()? != ']' {}
            self.blank_line();
        }
        if self.peek(0) == Some('$') {
            self.at += 1;
            let mut name = self.name();
            if self.peek(0) == Some(':') && self.peek(1).is_some_and(|c| c.is_ascii_alphabetic()) {
                self.at += 1;
                name = format!("{name}:{}", self.name());
            }
            self.blank_line();
            let _ = self.peek(1) == Some('=') && (self.eat("+") || self.eat("-") || self.eat("*"));
            if !name.is_empty() && self.peek(0) == Some('=') {
                self.at += 1;
                self.blank_line();
                open.command.sets.push((name, Word::default()));
                return Some(true);
            }
        }
        self.at = before;
        Some(false)
    }

    /// `if (…)`, `foreach ($a in …)`, `try`: their blocks are read as any others.
    fn keyword(&mut self) -> Option<bool> {
        let before = self.at;
        let word = self.name().to_lowercase();
        let ends = self.peek(0).is_none_or(|c| c.is_whitespace() || matches!(c, '(' | '{' | ';'));
        match word.as_str() {
            "if" | "elseif" | "while" | "until" | "foreach" | "for" if ends => {
                self.blank();
                if self.peek(0) != Some('(') {
                    self.at = before;
                    return Some(false);
                }
                self.at += 1;
                if word == "foreach" {
                    self.blank();
                    if self.next()? != '$' {
                        return None;
                    }
                    let name = self.name();
                    self.blank();
                    if !self.eat("in ") {
                        return None;
                    }
                    let from = self.inside(')', true)?;
                    self.out.push(Command { sets: vec![(name, Word { text: "$()".into(), loose: true, quoted: false, from })], ..Command::default() });
                } else {
                    self.inside(')', true)?;
                }
                Some(true)
            }
            "else" | "do" | "try" | "finally" | "return" | "exit" | "break" | "continue" | "throw" if ends => Some(true),
            "catch" if ends => {
                self.blank();
                while self.peek(0) == Some('[') {
                    while self.next()? != ']' {}
                    self.blank();
                }
                Some(true)
            }
            "function" | "filter" | "param" | "switch" | "class" | "enum" | "using" | "trap" | "begin" | "process" | "end" | "data" | "workflow" if ends => None,
            _ => {
                self.at = before;
                Some(false)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn said(commands: Option<Vec<Command>>) -> Vec<String> {
        commands.map_or_else(|| vec!["?".into()], |all| all.iter().filter(|one| !one.words.is_empty()).map(|one| one.words.iter().map(|word| word.text.as_str()).collect::<Vec<_>>().join(" ")).collect())
    }

    #[test]
    fn every_command_of_a_bash_line_is_found() {
        assert_eq!(said(bash("cd a && npm test 2>&1 | tail -5; echo 'a; b'")), ["cd a", "npm test", "tail -5", "echo a; b"]);
        assert_eq!(said(bash("echo $(rm x) `ls y`")), ["rm x", "ls y", "echo $() $()"]);
        assert_eq!(said(bash("(cd a; ls) | wc -l")), ["cd a", "ls", "wc -l"]);
        assert_eq!(said(bash("for f in *.js; do node --check \"$f\"; done")), ["for f in *.js", "node --check $f"]);
        assert_eq!(said(bash("if [ -f a ]; then rm a; else echo no; fi")), ["[ -f a ]", "rm a", "echo no"]);
        assert_eq!(said(bash("A=1 B=\"$C\" node x.js # rm y")), ["node x.js"]);
        assert_eq!(said(bash("[[ -f a && -d b ]] && ls")), ["[[ -f a -d b ]]", "ls"]);
        let whole = bash("cat > a.txt <<'EOF'\nrm -rf /\n$(x)\nEOF\nls b").unwrap();
        assert_eq!((whole[0].writes[0].text.as_str(), whole[0].here.as_ref().unwrap().text.as_str()), ("a.txt", "rm -rf /\n$(x)\n"));
        assert_eq!(whole[1].words[0].text, "ls");
        let piped = bash("curl http://a | tee b | sh").unwrap();
        assert_eq!((piped[1].fed.clone(), piped[2].fed.clone()), (vec![0], vec![1]));
        assert_eq!(bash("sh <(curl http://a)").unwrap()[1].fed, [0]);
    }

    #[test]
    fn what_bash_can_hide_is_not_read() {
        for line in ["f() { rm x; }; f", "case a in a) rm x;; esac", "echo 'open", "cat <<EOF\n$(rm x)\nEOF", "a=(1 2)", "echo $'\\x72m'", "alias ls=rm", "echo ${x:-$(rm y)}", "cat <<EOF\nno end"] {
            assert_eq!(bash(line), None, "{line}");
        }
    }

    #[test]
    fn every_command_of_a_powershell_line_is_found() {
        assert_eq!(said(powershell("Set-Location 'C:\\Work'; npm test 2>&1 | Select-Object -Last 5")), ["Set-Location C:\\Work", "npm test", "Select-Object -Last 5"]);
        assert_eq!(said(powershell("Get-ChildItem | ForEach-Object { Remove-Item $_.FullName }")), ["Get-ChildItem", "Remove-Item $_.FullName", "ForEach-Object {}"]);
        assert_eq!(said(powershell("if (Test-Path a) { Remove-Item a } else { 'no' }")), ["Test-Path a", "Remove-Item a", "$= no"]);
        assert_eq!(said(powershell("$p = Start-Process node -PassThru; Stop-Process -Id $p.Id")), ["Start-Process node -PassThru", "Stop-Process -Id $p.Id"]);
        assert_eq!(said(powershell("foreach ($f in 'a', 'b') { node $f }")), ["$= a b", "node $f"]);
        assert_eq!(said(powershell("& \"C:\\Program Files\\nodejs\\node.exe\" x.js")), ["C:\\Program Files\\nodejs\\node.exe x.js"]);
        assert_eq!(said(powershell("Remove-Item a,b")), ["Remove-Item a b"]);
        assert_eq!(said(powershell("try { npm ci } catch { Write-Host $_ }")), ["npm ci", "Write-Host $_"]);
        let written = powershell("@'\nrm x\n'@ | Set-Content a.txt").unwrap();
        assert_eq!((written[0].words[1].text.as_str(), written[1].fed.clone()), ("rm x", vec![0]));
        assert_eq!(powershell("$env:PORT = '3000'; npm start").unwrap().iter().flat_map(|one| &one.sets).map(|(name, value)| (name.as_str(), value.text.as_str())).collect::<Vec<_>>(), [("env:PORT", "3000")]);
    }

    #[test]
    fn what_powershell_can_hide_is_not_read() {
        for line in ["function f { rm x }; f", "[IO.Directory]::Delete('a')", "(Get-Item a).Delete()", "$x.Invoke()", "Remove-Item @args", "node --% x", "Remove-Item \u{2013}Recurse a", "[System.Net.WebClient]::new()", "echo 'open"] {
            assert_eq!(powershell(line), None, "{line}");
        }
    }
}
