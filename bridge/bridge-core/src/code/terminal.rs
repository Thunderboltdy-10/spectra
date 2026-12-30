//! The person's own shell in a project's folder. It is theirs: what they type
//! goes to it and nothing asks first, so it opens only after they agreed to it
//! on this computer, and only for the page and account that opened it. The
//! agents have no way in: they are other programs, started without any of this.

use std::collections::{HashMap, VecDeque};
use std::io::{Read as _, Write as _};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use portable_pty::{CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::Serialize;
use tokio::sync::{mpsc, watch};

use super::model::new_id;
use super::process;
use crate::locks::Locked as _;

/// How much of what a terminal wrote is kept for a page that comes back.
const KEPT: usize = 1024 * 1024;
/// The most that is handed on at once.
const PIECE: usize = 128 * 1024;

/// Whose terminal it is: the account, and the page's address it was opened from.
#[derive(Clone, Debug, PartialEq)]
pub struct Whose {
    pub owner: String,
    pub origin: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shown {
    pub id: String,
    pub name: String,
}

#[derive(Default)]
struct Output {
    bytes: VecDeque<u8>,
    /// How many were written since it opened.
    end: u64,
}

impl Output {
    fn push(&mut self, new: &[u8]) {
        self.end += new.len() as u64;
        self.bytes.extend(&new[new.len().saturating_sub(KEPT)..]);
        let over = self.bytes.len().saturating_sub(KEPT);
        self.bytes.drain(..over);
    }
}

/// What a page gets next.
#[derive(Debug, PartialEq)]
pub struct Piece {
    pub bytes: Vec<u8>,
    pub upto: u64,
    /// The page fell too far behind, or is new: it starts over from here.
    pub afresh: bool,
}

pub struct Terminal {
    pub shown: Shown,
    whose: Whose,
    /// The project or thread it was opened in.
    at: String,
    opened: std::time::Instant,
    output: Mutex<Output>,
    typed: mpsc::Sender<Vec<u8>>,
    master: Mutex<Option<Box<dyn MasterPty + Send>>>,
    tree: Mutex<Option<process::Tree>>,
    /// Someone has looked at it before.
    seen: std::sync::atomic::AtomicBool,
    /// Counts what was written; closed with how it ended.
    pub news: watch::Sender<(u64, Option<u32>)>,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { cols: cols.clamp(2, 1000), rows: rows.clamp(1, 1000), pixel_width: 0, pixel_height: 0 }
}

/// The person's shell as they know it, and what to call it.
fn shell() -> (CommandBuilder, String) {
    if cfg!(windows) {
        for (program, name) in [("pwsh", "PowerShell"), ("powershell", "PowerShell")] {
            if let Some(found) = crate::agent_relay::find_program(program) {
                let mut command = CommandBuilder::new(found);
                command.arg("-NoLogo");
                return (command, name.into());
            }
        }
        return (CommandBuilder::new(std::env::var_os("ComSpec").unwrap_or_else(|| "cmd.exe".into())), "Command Prompt".into());
    }
    let command = CommandBuilder::new_default_prog();
    let shell = command.get_shell();
    (command, shell.rsplit('/').next().filter(|name| !name.is_empty()).unwrap_or("Terminal").to_string())
}

impl Terminal {
    fn open(whose: Whose, at: String, folder: &Path, cols: u16, rows: u16) -> Result<Arc<Self>, String> {
        let failed = |error: anyhow::Error| {
            eprintln!("[code] terminal: {error:#}");
            "The terminal couldn't open on this computer.".to_string()
        };
        let pair = native_pty_system().openpty(size(cols, rows)).map_err(failed)?;
        let (mut command, name) = shell();
        command.cwd(folder);
        if let Ok(path) = std::env::join_paths(crate::agent_relay::current_path_dirs()) {
            command.env("PATH", path);
        }
        for (name, _) in std::env::vars_os() {
            if name.to_str().is_some_and(process::ours) {
                command.env_remove(name);
            }
        }
        command.env("TERM", "xterm-256color");
        command.env("COLORTERM", "truecolor");
        // Windows hands "Ctrl+C does nothing" down from whatever started Spectra, and then nothing in the terminal could be stopped.
        // SAFETY: only sets this program's own flag; no handler is passed.
        #[cfg(windows)]
        unsafe { windows_sys::Win32::System::Console::SetConsoleCtrlHandler(None, 0) };
        let mut child = pair.slave.spawn_command(command).map_err(failed)?;
        let tree = process::Tree::of_terminal(&*child);
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().map_err(failed)?;
        let mut writer = pair.master.take_writer().map_err(failed)?;
        let (typed, mut keys) = mpsc::channel::<Vec<u8>>(64);
        let terminal = Arc::new(Self {
            shown: Shown { id: new_id(), name },
            whose,
            at,
            opened: std::time::Instant::now(),
            output: Mutex::default(),
            typed,
            master: Mutex::new(Some(pair.master)),
            tree: Mutex::new(tree),
            seen: false.into(),
            news: watch::channel((0, None)).0,
        });
        // These three wait on the shell, each on a thread of its own, and end with it.
        std::thread::spawn(move || {
            while let Some(bytes) = keys.blocking_recv() {
                if writer.write_all(&bytes).and_then(|()| writer.flush()).is_err() {
                    return;
                }
            }
        });
        let reading = std::thread::spawn({
            let terminal = terminal.clone();
            move || {
                let mut buffer = vec![0; 64 * 1024];
                while let Ok(length @ 1..) = reader.read(&mut buffer) {
                    let end = {
                        let mut output = terminal.output.locked();
                        output.push(&buffer[..length]);
                        output.end
                    };
                    terminal.news.send_modify(|news| news.0 = end);
                }
            }
        });
        std::thread::spawn({
            let terminal = terminal.clone();
            move || {
                let code = child.wait().map_or(1, |status| status.exit_code());
                // What it started ends with it. Only then is the last of its output there to read.
                terminal.tree.locked().take();
                std::thread::sleep(Duration::from_millis(50));
                terminal.master.locked().take();
                let _ = reading.join();
                terminal.news.send_modify(|news| news.1 = Some(code));
            }
        });
        Ok(terminal)
    }

    pub async fn write(&self, bytes: Vec<u8>) {
        let _ = self.typed.send(bytes).await;
    }

    pub fn resize(&self, cols: u16, rows: u16) {
        if let Some(master) = &*self.master.locked() {
            let _ = master.resize(size(cols, rows));
        }
    }

    /// Whether this is the first look at it: only then may the page answer what
    /// the shell asked its terminal. Read again later, the question is an old one.
    pub fn first_look(&self) -> bool {
        !self.seen.swap(true, std::sync::atomic::Ordering::SeqCst)
    }

    /// What was written after `from`; everything there still is for a new page.
    pub fn after(&self, from: Option<u64>) -> Piece {
        let output = self.output.locked();
        let start = output.end - output.bytes.len() as u64;
        let from = from.filter(|from| (start..=output.end).contains(from));
        let mut skip = (from.unwrap_or(start) - start) as usize;
        if from.is_none() && start > 0 {
            // Not in the middle of a line, which may be the middle of a colour.
            skip = output.bytes.iter().position(|byte| *byte == b'\n').map_or(0, |at| at + 1);
        }
        let bytes: Vec<u8> = output.bytes.range(skip..).take(if from.is_none() { KEPT } else { PIECE }).copied().collect();
        Piece { upto: start + (skip + bytes.len()) as u64, bytes, afresh: from.is_none() }
    }

    /// Ends the shell and everything it started.
    fn close(&self) {
        self.tree.locked().take();
    }
}

/// The terminals that are open.
#[derive(Default)]
pub struct Terminals(Mutex<HashMap<String, Arc<Terminal>>>);

impl Terminals {
    pub fn open(&self, whose: Whose, at: String, folder: &Path, cols: u16, rows: u16) -> Result<Arc<Terminal>, String> {
        let terminal = Terminal::open(whose, at, folder, cols, rows)?;
        self.0.locked().insert(terminal.shown.id.clone(), terminal.clone());
        Ok(terminal)
    }

    /// One of this page's own. Another page's doesn't exist for it.
    pub fn get(&self, whose: &Whose, id: &str) -> Option<Arc<Terminal>> {
        self.0.locked().get(id).filter(|terminal| terminal.whose == *whose).cloned()
    }

    pub fn list(&self, whose: &Whose, at: &str) -> Vec<Shown> {
        let mut open = self.0.locked();
        // One that ended is gone once the page has asked again.
        open.retain(|_, terminal| terminal.news.borrow().1.is_none());
        let mut here: Vec<_> = open.values().filter(|terminal| terminal.whose == *whose && terminal.at == at).collect();
        here.sort_by_key(|terminal| terminal.opened);
        here.iter().map(|terminal| terminal.shown.clone()).collect()
    }

    pub fn close(&self, whose: &Whose, id: &str) {
        let mut open = self.0.locked();
        if open.get(id).is_some_and(|terminal| terminal.whose == *whose)
            && let Some(terminal) = open.remove(id)
        {
            terminal.close();
        }
    }

    /// Those in a project or thread that is being taken away. Returns once their programs are gone from its folder.
    pub fn close_at(&self, at: &str) {
        let mut closing = Vec::new();
        self.0.locked().retain(|_, terminal| {
            let stays = terminal.at != at;
            if !stays {
                closing.push(terminal.clone());
            }
            stays
        });
        for terminal in &closing {
            terminal.close();
        }
        let by = std::time::Instant::now() + Duration::from_secs(3);
        while closing.iter().any(|terminal| terminal.news.borrow().1.is_none()) && std::time::Instant::now() < by {
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    /// All that one page or device opened.
    pub fn close_of(&self, whose: &Whose) {
        self.0.locked().retain(|_, terminal| {
            let stays = terminal.whose != *whose;
            if !stays {
                terminal.close();
            }
            stays
        });
    }

    pub fn close_all(&self) {
        for (_, terminal) in self.0.locked().drain() {
            terminal.close();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn me() -> Whose {
        Whose { owner: "me".into(), origin: "http://localhost:3000".into() }
    }

    async fn until(terminal: &Terminal, wanted: &str) -> String {
        let mut news = terminal.news.subscribe();
        let all = || String::from_utf8_lossy(&terminal.after(None).bytes).into_owned();
        let _ = tokio::time::timeout(Duration::from_secs(20), async {
            while !all().contains(wanted) {
                if news.changed().await.is_err() { return; }
            }
        })
        .await;
        let all = all();
        assert!(all.contains(wanted), "waited for {wanted:?} in {all:?}");
        all
    }

    async fn ended(terminal: &Terminal) -> u32 {
        let mut news = terminal.news.subscribe();
        tokio::time::timeout(Duration::from_secs(20), news.wait_for(|news| news.1.is_some())).await.expect("it ends").unwrap().1.unwrap()
    }

    #[test]
    fn only_so_much_is_kept_and_a_page_that_fell_behind_starts_over() {
        let mut output = Output::default();
        output.push(b"first\n");
        output.push(&vec![b'x'; KEPT * 3]);
        output.push(b"\nlast");
        assert_eq!(output.bytes.len(), KEPT);
        assert_eq!(output.end, (KEPT * 3 + 11) as u64);
    }

    #[tokio::test]
    async fn a_shell_works_in_the_folder_and_ends_with_what_it_started() {
        let folder = tempfile::tempdir().unwrap();
        std::fs::write(folder.path().join("here.txt"), "x").unwrap();
        let terminals = Terminals::default();
        let terminal = terminals.open(me(), "project:p".into(), folder.path(), 100, 30).unwrap();
        // What is typed never says "abc" itself: only the shell's answer does.
        if cfg!(windows) {
            // A page answers where the cursor is; Windows waits for it.
            terminal.write(b"\x1b[1;1R".to_vec()).await;
            terminal.write(b"echo ('a' + 'b' + 'c') ; ls\r".to_vec()).await;
        } else {
            terminal.write(b"echo 'a''b''c' ; ls\r".to_vec()).await;
        }
        until(&terminal, "abc").await;
        until(&terminal, "here.txt").await;
        terminal.resize(60, 20);

        // Something it started, that would go on by itself.
        #[cfg(windows)]
        {
            terminal.write(b"$p = Start-Process -PassThru -WindowStyle Hidden ping '-n 60 127.0.0.1'; \"pid=$($p.Id);\"\r".to_vec()).await;
            let mut said = until(&terminal, "pid=").await;
            for _ in 0..200 {
                if said.split("pid=").any(|rest| rest.split(';').next().is_some_and(|id| id.parse::<u32>().is_ok())) { break; }
                tokio::time::sleep(Duration::from_millis(50)).await;
                said = String::from_utf8_lossy(&terminal.after(None).bytes).into_owned();
            }
            let id: u32 = said.split("pid=").find_map(|rest| rest.split(';').next()?.parse().ok()).unwrap();
            let runs = || String::from_utf8_lossy(&std::process::Command::new("tasklist").args(["/FI", &format!("PID eq {id}")]).output().unwrap().stdout).contains("PING");
            assert!(runs());
            terminals.close(&me(), &terminal.shown.id);
            ended(&terminal).await;
            assert!(!runs());
        }
        #[cfg(unix)]
        {
            terminals.close(&me(), &terminal.shown.id);
            ended(&terminal).await;
        }
        assert!(terminals.get(&me(), &terminal.shown.id).is_none());
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn ctrl_c_stops_what_runs_however_spectra_was_started() {
        // SAFETY: sets this program's own flag, as a background start does.
        unsafe { windows_sys::Win32::System::Console::SetConsoleCtrlHandler(None, 1) };
        let folder = tempfile::tempdir().unwrap();
        let terminal = Terminals::default().open(me(), "project:p".into(), folder.path(), 100, 30).unwrap();
        terminal.write(b"\x1b[1;1R".to_vec()).await;
        terminal.write(b"while($true){ 'go' + 'ing'; sleep -m 50 }\r".to_vec()).await;
        until(&terminal, "going").await;
        terminal.write(b"\x03".to_vec()).await;
        // What is typed in the moment it stops goes with what was stopped.
        tokio::time::sleep(Duration::from_millis(800)).await;
        terminal.write(b"'stop' + 'ped'\r".to_vec()).await;
        until(&terminal, "stopped").await;
        terminal.close();
        ended(&terminal).await;
    }

    #[tokio::test]
    async fn another_page_or_account_has_no_way_to_it() {
        let folder = tempfile::tempdir().unwrap();
        let terminals = Terminals::default();
        let id = terminals.open(me(), "project:p".into(), folder.path(), 80, 24).unwrap().shown.id.clone();
        let others = [Whose { owner: "you".into(), ..me() }, Whose { origin: "https://evil.example".into(), ..me() }];
        for other in &others {
            assert!(terminals.get(other, &id).is_none());
            assert!(terminals.list(other, "project:p").is_empty());
            terminals.close(other, &id);
        }
        assert_eq!(terminals.list(&me(), "project:p").len(), 1);
        assert!(terminals.list(&me(), "project:q").is_empty());
        let terminal = terminals.get(&me(), &id).unwrap();
        assert!(terminal.first_look() && !terminal.first_look());
        terminal.write(b"\x1b[1;1R".to_vec()).await;
        terminals.close_all();
        ended(&terminal).await;
    }
}
