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
        #[cfg(windows)]
        _job: job,
    })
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
