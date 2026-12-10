//! Keeps the person's own Codex and Claude Code current. The models a run can
//! pick are the ones the installed CLI lists, so an old CLI meant old models
//! (point 7). Only copies whose updater is known are touched: Claude Code's own
//! `claude update`, and Codex installed with npm. The Codex app and package
//! managers (winget, scoop, Homebrew) update their own copies.

use super::{all_in, claude_desktop_cli, cli_version, current_path_dirs, hub_enabled, installed_dirs, live_sessions, program_files, resolve_program};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::process::Command;

const CODEX_PACKAGE: &str = "@openai/codex";

/// What one round of checks came to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Outcome {
    /// A CLI is newer than before.
    Updated,
    /// Every updater ran and nothing changed.
    Current,
    /// Nothing to do: not using their own AI here, or no copy this can update.
    Off,
    /// A run was going; an update never pulls a CLI out from under one.
    Busy,
    /// An updater failed or did not finish.
    Failed,
}

/// The wait before the first round, so starting the computer is not slowed.
const FIRST_CHECK: Duration = Duration::from_secs(3 * 60);
const DAY: Duration = Duration::from_secs(24 * 60 * 60);
const BUSY_FIRST: Duration = Duration::from_secs(10 * 60);
const FAILED_FIRST: Duration = Duration::from_secs(60 * 60);
/// Failures in a row before the updates stop until the Bridge starts again.
const MOST_FAILURES: u32 = 4;
/// How long one updater may run.
const UPDATE_TIME: Duration = Duration::from_secs(5 * 60);

/// When to look again after `outcome`, which came `streak` times in a row
/// before this one; `None` stops until the Bridge starts again. A busy
/// computer and a failing updater both back off to once a day, and failures stop.
pub(crate) fn next_check(outcome: Outcome, streak: u32) -> Option<Duration> {
    let doubled = |first: Duration| first.saturating_mul(1u32 << streak.min(16)).min(DAY);
    match outcome {
        Outcome::Updated | Outcome::Current | Outcome::Off => Some(DAY),
        Outcome::Busy => Some(doubled(BUSY_FIRST)),
        Outcome::Failed if streak + 1 >= MOST_FAILURES => None,
        Outcome::Failed => Some(doubled(FAILED_FIRST)),
    }
}

/// Checks once a day for as long as the Bridge runs.
pub async fn run_cli_updates() {
    let mut wait = FIRST_CHECK;
    let mut last: Option<Outcome> = None;
    let mut streak = 0u32;
    loop {
        tokio::time::sleep(wait).await;
        let outcome = update_once().await;
        streak = if last == Some(outcome) { streak + 1 } else { 0 };
        last = Some(outcome);
        match next_check(outcome, streak) {
            Some(next) => wait = next,
            None => {
                eprintln!("[cli-update] updates stopped after {MOST_FAILURES} failures in a row");
                return;
            }
        }
    }
}

async fn update_once() -> Outcome {
    if !hub_enabled() {
        return Outcome::Off;
    }
    if live_sessions() > 0 {
        return Outcome::Busy;
    }
    let plans = tokio::task::spawn_blocking(plans).await.unwrap_or_default();
    if plans.is_empty() {
        return Outcome::Off;
    }
    let mut outcome = Outcome::Current;
    for plan in plans {
        let before = version_of(plan.cli.clone()).await;
        if !run(&plan.program, &plan.args).await {
            eprintln!("[cli-update] {} did not update", plan.cli.display());
            outcome = Outcome::Failed;
            continue;
        }
        let after = version_of(plan.cli.clone()).await;
        if after > before && outcome != Outcome::Failed {
            eprintln!("[cli-update] {} is now {after:?}", plan.cli.display());
            outcome = Outcome::Updated;
        }
    }
    outcome
}

async fn version_of(cli: PathBuf) -> Option<(u64, u64, u64)> {
    tokio::task::spawn_blocking(move || cli_version(&cli)).await.ok().flatten()
}

/// One updater to run: the CLI it updates, and how.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Plan {
    cli: PathBuf,
    program: PathBuf,
    args: Vec<String>,
}

fn plans() -> Vec<Plan> {
    let mut plans = Vec::new();
    let claude = resolve_program("claude");
    // Claude Desktop's own copy is the app's to update.
    if claude.is_file() && claude_desktop_cli().as_deref() != Some(claude.as_path()) {
        plans.push(Plan { cli: claude.clone(), program: claude, args: vec!["update".into()] });
    }
    let path = current_path_dirs();
    let codex = all_in("codex", &path, &installed_dirs("codex"));
    if let Some(cli) = codex.into_iter().find(|cli| npm_installed(cli, CODEX_PACKAGE)) {
        if let Some(npm) = npm_for(&cli, &path) {
            plans.push(Plan { cli, program: npm, args: ["install", "-g", &format!("{CODEX_PACKAGE}@latest")].map(String::from).to_vec() });
        }
    }
    plans
}

/// Whether `cli` is npm's global copy of `package`: a shim beside the global
/// `node_modules` (Windows), a link into it, or a bin beside `lib/node_modules`.
pub(crate) fn npm_installed(cli: &Path, package: &str) -> bool {
    let Some(dir) = cli.parent() else { return false };
    let in_modules = |root: &Path| root.join("node_modules").join(package).is_dir();
    if in_modules(dir) || dir.parent().is_some_and(|prefix| in_modules(&prefix.join("lib"))) {
        return true;
    }
    let needle: PathBuf = ["node_modules", package].iter().collect();
    std::fs::canonicalize(cli).is_ok_and(|real| real.to_string_lossy().contains(&*needle.to_string_lossy()))
}

/// The npm that installed `cli`: beside it first (nvm, a Node folder), else the first on the PATH.
fn npm_for(cli: &Path, path: &[PathBuf]) -> Option<PathBuf> {
    let names = program_files("npm");
    cli.parent()
        .into_iter()
        .chain(path.iter().map(PathBuf::as_path))
        .flat_map(|dir| names.iter().map(move |name| dir.join(name)))
        .find(|candidate| candidate.is_file())
}

/// Runs an updater with no window, and stops it if it takes too long.
async fn run(program: &Path, args: &[String]) -> bool {
    let mut command = Command::new(program);
    command.args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let Ok(mut child) = command.spawn() else { return false };
    matches!(tokio::time::timeout(UPDATE_TIME, child.wait()).await, Ok(Ok(status)) if status.success())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_failing_updater_backs_off_then_stops() {
        let waits: Vec<_> = (0..MOST_FAILURES).map(|streak| next_check(Outcome::Failed, streak)).collect();
        assert_eq!(waits[0], Some(FAILED_FIRST));
        assert_eq!(waits[1], Some(FAILED_FIRST * 2));
        assert!(waits.windows(2).all(|pair| pair[1].is_none() || pair[1] > pair[0]));
        assert_eq!(waits.last().copied().flatten(), None);
    }

    #[test]
    fn a_busy_computer_backs_off_to_once_a_day() {
        assert_eq!(next_check(Outcome::Busy, 0), Some(BUSY_FIRST));
        assert_eq!(next_check(Outcome::Busy, 1), Some(BUSY_FIRST * 2));
        assert_eq!(next_check(Outcome::Busy, 40), Some(DAY));
    }

    #[test]
    fn a_round_that_ends_well_waits_a_day() {
        for outcome in [Outcome::Updated, Outcome::Current, Outcome::Off] {
            assert_eq!(next_check(outcome, 0), Some(DAY));
            assert_eq!(next_check(outcome, 9), Some(DAY));
        }
    }

    #[test]
    fn only_npm_copies_are_updated_with_npm() {
        let root = std::env::temp_dir().join(format!("spectra-cli-update-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        // Windows layout: the shim beside node_modules.
        let shims = root.join("npm");
        std::fs::create_dir_all(shims.join("node_modules").join("@openai").join("codex")).unwrap();
        std::fs::write(shims.join("codex.cmd"), b"").unwrap();
        // Unix layout: prefix/bin beside prefix/lib/node_modules.
        let prefix = root.join("prefix");
        std::fs::create_dir_all(prefix.join("bin")).unwrap();
        std::fs::create_dir_all(prefix.join("lib").join("node_modules").join("@openai").join("codex")).unwrap();
        std::fs::write(prefix.join("bin").join("codex"), b"").unwrap();
        // The Codex app's own copy.
        let app = root.join("Codex").join("bin");
        std::fs::create_dir_all(&app).unwrap();
        std::fs::write(app.join("codex.exe"), b"").unwrap();

        assert!(npm_installed(&shims.join("codex.cmd"), CODEX_PACKAGE));
        assert!(npm_installed(&prefix.join("bin").join("codex"), CODEX_PACKAGE));
        assert!(!npm_installed(&app.join("codex.exe"), CODEX_PACKAGE));
        let _ = std::fs::remove_dir_all(&root);
    }
}
