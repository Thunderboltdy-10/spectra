//! What the person chose an AI may do, for a coding agent on this computer. The
//! table and its words are `shared/permissions.ts` (docs/workspace/07-ai.md,
//! "Permissions"); this says which row a finding of `judge.rs` falls in, and how
//! much of what a page tells counts here.
//!
//! A page may always narrow. What is wider than Balanced counts only once the
//! person said yes in a window of the desktop app: for the whole computer, or for
//! one project ("Never ask" of older pages, "Full access" now).

use serde::{Deserialize, Serialize};

use super::judge::What;
use super::model::Mode;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum May {
    Off,
    Ask,
    Allow,
}
use May::{Allow, Ask, Off};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rows {
    /// Changing files and running commands in the project.
    pub project: May,
    /// Deleting what it didn't make, and throwing changes away.
    pub project_delete: May,
    pub outside: May,
    pub keys: May,
    /// Administrator rights, system settings, and running something straight from the internet.
    pub computer: May,
    pub publish: May,
}

const CAREFUL: Rows = Rows { project: Ask, project_delete: Ask, outside: Ask, keys: Ask, computer: Off, publish: Ask };
const BALANCED: Rows = Rows { project: Allow, ..CAREFUL };
const FULL: Rows = Rows { project: Allow, project_delete: Allow, outside: Allow, keys: Allow, computer: Allow, publish: Allow };

impl Rows {
    fn each(self, other: Self, pick: impl Fn(May, May) -> May) -> Self {
        Self {
            project: pick(self.project, other.project),
            project_delete: pick(self.project_delete, other.project_delete),
            outside: pick(self.outside, other.outside),
            keys: pick(self.keys, other.keys),
            computer: pick(self.computer, other.computer),
            publish: pick(self.publish, other.publish),
        }
    }
    fn narrower(self, other: Self) -> Self {
        self.each(other, May::min)
    }
}

/// As a page tells it with a conversation's settings. An older page tells nothing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Permits {
    /// Full access was chosen: only then is `computer` more than off.
    pub full: bool,
    pub rows: Rows,
}

/// Where the person said yes in the desktop app's own window.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Yes {
    pub computer: bool,
    pub project: bool,
}

/// What holds here and now.
pub fn rows(mode: Mode, told: Option<Permits>, yes: Yes) -> Rows {
    let told_rows = told.map_or(BALANCED, |told| told.rows);
    if mode != Mode::Edits {
        // Asking first is closer than any yes from before.
        return CAREFUL.narrower(told_rows);
    }
    if yes.project {
        // Full access for this project; what the person narrowed in general stays so.
        return FULL.each(told_rows.each(BALANCED, |said, usual| if said < usual { said } else { Allow }), May::min);
    }
    match told {
        Some(told) if yes.computer => Rows { computer: if told.full { told.rows.computer } else { Off }, ..told.rows },
        _ => BALANCED.narrower(told_rows),
    }
}

impl Rows {
    /// Nothing, when no choice opens it.
    pub fn of(&self, what: What) -> Option<May> {
        Some(match what {
            What::Own => return None,
            What::Admin | What::Downloaded => self.computer,
            What::Outside | What::Stop | What::Install | What::Unsure => self.outside,
            What::Keys => self.keys,
            What::Publish | What::Online | What::Send => self.publish,
            What::Wipe | What::Delete | What::Discard => self.project_delete,
            What::Edit | What::Run => self.project,
        })
    }
    /// The computer is open to it: its own fences come down.
    pub fn full(&self) -> bool {
        self.computer == Allow
    }
}

/// What the program reads when a step was refused before it ran.
pub fn refused(what: What, why: &str) -> String {
    let who = match what {
        What::Own => "No AI may do this, whatever the person chose.",
        What::Admin | What::Downloaded => "Only Full access allows this.",
        _ => "The person turned this off.",
    };
    format!("Not done. {why} {who} Don't try another way. Go on with the rest, and tell the person in one sentence what you didn't do.")
}

/// The part of those words that is for the person, who sees why the step didn't run.
pub fn to_the_person(told: &str) -> &str {
    if told == SAID_NO {
        return "You already said no to this.";
    }
    let told = told.strip_prefix("Not done. ").unwrap_or(told);
    told.split_once(" Don't try another way.").map_or(told, |(why, _)| why)
}

pub const SAID_NO: &str = "Not done. The person already said no to exactly this. Don't ask again or try another way. Go on with the rest, and tell them in one sentence what you didn't do.";

#[cfg(test)]
mod tests {
    use super::*;

    const NONE: Yes = Yes { computer: false, project: false };
    const COMPUTER: Yes = Yes { computer: true, project: false };
    const PROJECT: Yes = Yes { computer: false, project: true };

    #[test]
    fn a_page_can_narrow_but_never_widen_by_itself() {
        let all = Some(Permits { full: true, rows: FULL });
        assert_eq!(rows(Mode::Edits, None, NONE), BALANCED);
        assert_eq!(rows(Mode::Edits, all, NONE), BALANCED);
        assert_eq!(rows(Mode::Edits, all, COMPUTER), FULL);
        assert_eq!(rows(Mode::Edits, None, COMPUTER), BALANCED);
        let closed = Permits { full: false, rows: Rows { keys: Off, publish: Allow, ..BALANCED } };
        assert_eq!(rows(Mode::Edits, Some(closed), NONE), Rows { keys: Off, ..BALANCED });
        assert_eq!(rows(Mode::Edits, Some(closed), COMPUTER), closed.rows);
        // Said without Full access, the computer stays closed.
        let sly = Permits { full: false, rows: FULL };
        assert_eq!(rows(Mode::Edits, Some(sly), COMPUTER).computer, Off);
    }

    #[test]
    fn asking_first_is_closer_than_any_yes() {
        for told in [None, Some(Permits { full: true, rows: FULL })] {
            assert_eq!(rows(Mode::Ask, told, Yes { computer: true, project: true }), CAREFUL);
        }
    }

    #[test]
    fn a_project_with_full_access_keeps_what_was_narrowed_in_general() {
        assert_eq!(rows(Mode::Edits, None, PROJECT), FULL);
        assert_eq!(rows(Mode::Edits, Some(Permits { full: false, rows: BALANCED }), PROJECT), FULL);
        let closed = Permits { full: false, rows: Rows { keys: Off, ..BALANCED } };
        assert_eq!(rows(Mode::Edits, Some(closed), PROJECT), Rows { keys: Off, ..FULL });
    }

    #[test]
    fn it_is_told_in_the_words_of_the_table() {
        let told = r#"{"full":false,"rows":{"project":"allow","project_delete":"ask","outside":"ask","keys":"off","computer":"off","publish":"ask"}}"#;
        assert_eq!(serde_json::from_str::<Permits>(told).unwrap(), Permits { full: false, rows: Rows { keys: Off, ..BALANCED } });
    }
}
