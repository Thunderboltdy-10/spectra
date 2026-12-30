//! The agent's own program, started as the person would start it: their
//! sign-in, their settings, unmodified. When it is closed, everything it
//! started closes with it.

use std::path::Path;
use std::process::Stdio;

use tokio::process::{Child, Command};

/// Set by whoever runs Spectra, and nothing to do with the person's project.
pub fn ours(name: &str) -> bool {
    matches!(name, "CLAUDECODE" | "CLAUDE_CODE_ENTRYPOINT") || name.starts_with("SPECTRA_") || name.starts_with("TAURI_")
}

pub struct Running {
    pub child: Child,
    #[cfg(windows)]
    _job: Option<Job>,
    /// While it is open, the program isn't replaced by a newer one. Last, as these go in order:
    /// everything it started has been ended before an update may begin.
    _up: Option<crate::agent_relay::Up>,
}

impl Running {
    /// Ends the program and all it started.
    pub async fn close(mut self) {
        #[cfg(unix)]
        if let Some(id) = self.child.id() {
            let _ = std::process::Command::new("/bin/kill").args(["-KILL", "--", &format!("-{id}")]).status();
        }
        let _ = self.child.kill().await;
    }
}

pub fn start(program: &'static str, args: &[String], folder: &Path) -> Result<Running, String> {
    start_with(program, args, folder, &[])
}

/// Waits while the program is being updated, so call it where a thread may wait.
pub fn start_with(program: &'static str, args: &[String], folder: &Path, env: &[(&str, &str)]) -> Result<Running, String> {
    let up = match program {
        "codex" => Some(crate::agent_relay::Up::come(super::model::Agent::Codex)),
        "claude" => Some(crate::agent_relay::Up::come(super::model::Agent::Claude)),
        _ => None,
    };
    let resolved = crate::agent_relay::resolve_program(program);
    let mut command = Command::new(&resolved);
    let own = resolved.parent().filter(|dir| !dir.as_os_str().is_empty()).map(Path::to_path_buf);
    if let Ok(path) = std::env::join_paths(own.into_iter().chain(crate::agent_relay::current_path_dirs())) {
        command.env("PATH", path);
    }
    for (name, _) in std::env::vars_os() {
        if name.to_str().is_some_and(ours) {
            command.env_remove(name);
        }
    }
    command.envs(env.iter().copied());
    command.args(args).current_dir(folder).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    #[cfg(unix)]
    command.process_group(0);
    let child = command.spawn().map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound { "it isn't on this computer yet.".to_string() } else { error.to_string() }
    })?;
    #[cfg(windows)]
    let job = child.raw_handle().and_then(Job::around);
    Ok(Running {
        child,
        _up: up,
        #[cfg(windows)]
        _job: job,
    })
}

/// A project's own command, with the person's own programs in reach. Everything it starts is in its job or group.
pub fn start_command(mut command: Command) -> Result<Running, String> {
    if let Ok(path) = std::env::join_paths(crate::agent_relay::current_path_dirs()) {
        command.env("PATH", path);
    }
    for (name, _) in std::env::vars_os() {
        if name.to_str().is_some_and(ours) {
            command.env_remove(name);
        }
    }
    command.kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    #[cfg(unix)]
    command.process_group(0);
    let child = command.spawn().map_err(|error| error.to_string())?;
    #[cfg(windows)]
    let job = child.raw_handle().and_then(Job::around);
    Ok(Running {
        child,
        _up: None,
        #[cfg(windows)]
        _job: job,
    })
}

/// Every port this program and what it started listen on. None when that can't be known.
pub fn ports_of(running: &Running) -> Option<Vec<u16>> {
    #[cfg(windows)]
    let programs = running._job.as_ref()?.programs();
    #[cfg(unix)]
    let programs = {
        let group = running.child.id()?;
        let said = std::process::Command::new("pgrep").args(["-g", &group.to_string()]).output().ok()?;
        String::from_utf8_lossy(&said.stdout).lines().filter_map(|line| line.trim().parse().ok()).collect()
    };
    Some(super::app::listening(&programs))
}

/// A terminal's shell and everything it started. Dropping it ends them all.
pub struct Tree {
    #[cfg(windows)]
    _job: Job,
    #[cfg(unix)]
    session: u32,
}

impl Tree {
    pub fn of_terminal(child: &dyn portable_pty::Child) -> Option<Self> {
        #[cfg(windows)]
        return child.as_raw_handle().and_then(Job::around).map(|_job| Self { _job });
        #[cfg(unix)]
        return child.process_id().map(|session| Self { session });
    }
}

#[cfg(unix)]
impl Drop for Tree {
    fn drop(&mut self) {
        // The shell leads a session of its own; its jobs are groups in it.
        let _ = std::process::Command::new("pkill").args(["-KILL", "-s", &self.session.to_string()]).status();
        let _ = std::process::Command::new("/bin/kill").args(["-KILL", &self.session.to_string()]).status();
    }
}

/// A Windows job that ends every process in it when it is dropped, also when
/// Spectra itself is closed.
#[cfg(windows)]
struct Job(windows_sys::Win32::Foundation::HANDLE);

// SAFETY: a job handle may be used and closed from any thread.
#[cfg(windows)]
unsafe impl Send for Job {}

#[cfg(windows)]
impl Job {
    fn around(process: std::os::windows::io::RawHandle) -> Option<Self> {
        use windows_sys::Win32::System::JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
            SetInformationJobObject,
        };
        // SAFETY: plain calls on handles owned here; the structure is the one the call names, with its size.
        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                return None;
            }
            let job = Job(job);
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let size = std::mem::size_of_val(&limits) as u32;
            let set = SetInformationJobObject(job.0, JobObjectExtendedLimitInformation, (&raw const limits).cast(), size);
            (set != 0 && AssignProcessToJobObject(job.0, process) != 0).then_some(job)
        }
    }
}

#[cfg(windows)]
impl Job {
    /// The numbers of the programs in it now.
    fn programs(&self) -> std::collections::HashSet<u32> {
        use windows_sys::Win32::System::JobObjects::{JobObjectBasicProcessIdList, QueryInformationJobObject};
        // Two counts, then the numbers, each as wide as a pointer.
        let mut list = vec![0_usize; 1 + 512];
        // SAFETY: the buffer is this long, and aligned for the structure the call fills in.
        let read = unsafe { QueryInformationJobObject(self.0, JobObjectBasicProcessIdList, list.as_mut_ptr().cast(), std::mem::size_of_val(&list[..]) as u32, std::ptr::null_mut()) };
        if read == 0 {
            return Default::default();
        }
        // The second count is how many of them are listed.
        let counts: [u32; 2] = [(list[0] & 0xffff_ffff) as u32, (list[0] >> 32) as u32];
        list[1..].iter().take(counts[1] as usize).map(|id| *id as u32).collect()
    }
}

#[cfg(windows)]
impl Drop for Job {
    fn drop(&mut self) {
        // SAFETY: the handle is this job's own and closed once.
        unsafe { windows_sys::Win32::Foundation::CloseHandle(self.0) };
    }
}

#[cfg(test)]
mod tests {
    use super::ours;

    #[test]
    fn a_persons_own_key_reaches_their_own_program() {
        assert!(ours("CLAUDECODE") && ours("SPECTRA_ORIGINS"));
        assert!(!ours("ANTHROPIC_API_KEY") && !ours("OPENAI_API_KEY") && !ours("PATH"));
    }
}
