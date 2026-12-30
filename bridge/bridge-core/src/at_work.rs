//! Spectra asks this computer to do a job (run Python, draw a page) when none of the
//! person's pages is open. The app brings a page out of sight; without an app nobody comes.

use std::sync::OnceLock;

type Come = Box<dyn Fn() -> bool + Send + Sync>;

static COME: OnceLock<Come> = OnceLock::new();

/// Said once, by the app that can open a page.
pub fn when_asked(come: impl Fn() -> bool + Send + Sync + 'static) {
    let _ = COME.set(Box::new(come));
}

/// Whether a page is on its way.
pub fn ask() -> bool {
    COME.get().is_some_and(|come| come())
}
