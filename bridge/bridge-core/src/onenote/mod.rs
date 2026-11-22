//! The OneNote provider's core: talking to OneNote, reading its hierarchy,
//! grouping pages into families and exporting a family as one package.
//!
//! A family is a top-level page and the sub-pages that follow it. It is the
//! unit Spectra syncs: one family is one board, its pages are the board's
//! pages, and the family package is the native payload whose SHA-256 is the
//! revision (docs/onenote/16-implementation-decisions.md §2).
//!
//! Nothing here starts OneNote. When it is closed every call answers
//! `OneNoteError::Closed` and the provider reports that state.

#[cfg(windows)]
pub mod com;
pub mod hierarchy;
pub mod ink_cache;
pub mod package;
pub mod provider;
pub mod apply;
pub mod xml;

use std::collections::BTreeMap;
use std::sync::Mutex;

pub use hierarchy::{Family, Hierarchy, NotebookNode, PageNode, SectionNode};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scope {
    SelfOnly = 0,
    Children = 1,
    Notebooks = 2,
    Sections = 3,
    Pages = 4,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CreateKind {
    None = 0,
    Notebook = 1,
    Section = 3,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PageInfo {
    /// The full structure. Binary objects are referenced by callback id and
    /// fetched one by one: the flags that inline binaries drop images (spike S-11).
    Basic = 0,
    /// Binaries inline as `one:Data`. Drops pasted pictures but keeps the
    /// printouts that `GetBinaryPageContent` refuses in class notebooks
    /// (0x8004200F until the page is viewed): the fallback for those.
    BinaryData = 1,
    FileType = 4,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum OneNoteError {
    #[error("OneNote is closed")]
    Closed,
    #[error("OneNote is busy: {0}")]
    Busy(String),
    #[error("OneNote is showing a dialog")]
    Dialog,
    #[error("the connection to OneNote was lost")]
    Disconnected,
    #[error("not found in OneNote")]
    NotFound,
    #[error("read-only in OneNote")]
    ReadOnly,
    #[error("the section is locked in OneNote")]
    Locked,
    #[error("OneNote has not downloaded this yet")]
    NotDownloaded,
    #[error("the page changed in OneNote since it was read")]
    Changed,
    #[error("OneNote refused the change: {0}")]
    Refused(String),
    #[error("made in a newer OneNote")]
    FutureContent,
    #[error("OneNote is unavailable: {0}")]
    Unavailable(String),
}

impl OneNoteError {
    pub fn from_hresult(code: windows_hresult::Hr) -> Self {
        let value = code.0 as u32;
        match value {
            0x8004_2000 | 0x8004_2001 => Self::Refused("invalid page XML".into()),
            0x8004_2004 | 0x8004_2005 | 0x8004_2006 | 0x8004_200e | 0x8004_2014 => Self::NotFound,
            // hrBinaryObjectDoesNotExist: the bytes are not on this computer
            // (images in cloud notebooks until OneNote shows the page, run 3).
            0x8004_200f => Self::NotDownloaded,
            0x8004_2009 => Self::Refused("html".into()),
            0x8004_2007 => Self::Refused("image".into()),
            0x8004_2008 => Self::Refused("ink".into()),
            0x8004_200d => Self::Refused("text".into()),
            0x8004_2016 => Self::Refused("file".into()),
            0x8004_200b | 0x8004_200c | 0x8004_201e => Self::ReadOnly,
            0x8004_2010 => Self::Changed,
            0x8004_201b => Self::Locked,
            0x8004_201c => Self::Unavailable("turned off by your organisation".into()),
            0x8004_201d => Self::NotDownloaded,
            0x8004_2022 => Self::FutureContent,
            0x8004_2023 | 0x8004_2024 => Self::Busy("OneNote is working".into()),
            0x8004_2030 => Self::Dialog,
            // RPC_E_CALL_REJECTED, RPC_E_SERVERCALL_RETRYLATER
            0x8001_0001 | 0x8001_010a => Self::Busy("OneNote did not answer".into()),
            // RPC_E_DISCONNECTED, RPC_S_SERVER_UNAVAILABLE, CO_E_SERVER_EXEC_FAILURE, RPC_E_SERVER_DIED(_DNE)
            0x8001_0108 | 0x8007_06ba | 0x8008_0005 | 0x8001_0007 | 0x8001_0012 => Self::Disconnected,
            0x8004_0154 => Self::Unavailable("OneNote for Windows is not installed".into()),
            other => Self::Unavailable(format!("{other:#010x}")),
        }
    }

    /// The `completeWrite` / sync-log error code.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Closed => "onenote-closed",
            Self::Busy(_) | Self::Dialog | Self::Disconnected => "onenote-busy",
            Self::NotFound => "onenote-unavailable",
            Self::ReadOnly => "onenote-read-only",
            Self::Locked => "onenote-section-locked",
            Self::NotDownloaded => "onenote-not-downloaded",
            Self::Changed => "onenote-busy",
            Self::Refused(_) => "onenote-changeset-invalid",
            Self::FutureContent => "onenote-future-content",
            Self::Unavailable(_) => "onenote-unavailable",
        }
    }

    /// Worth trying again later without anything changing.
    pub fn is_transient(&self) -> bool {
        matches!(self, Self::Closed | Self::Busy(_) | Self::Dialog | Self::Disconnected | Self::NotDownloaded | Self::Changed)
    }
}

/// Small shim so the error mapping compiles (and is tested) on every platform.
pub mod windows_hresult {
    #[derive(Debug, Clone, Copy)]
    pub struct Hr(pub i32);
    #[cfg(windows)]
    impl From<windows::core::HRESULT> for Hr {
        fn from(value: windows::core::HRESULT) -> Self {
            Self(value.0)
        }
    }
}

#[cfg(windows)]
impl OneNoteError {
    pub fn from_windows(code: windows::core::HRESULT) -> Self {
        Self::from_hresult(code.into())
    }
}

/// The calls the provider makes. `ComOneNote` talks to OneNote; `FakeOneNote`
/// stands in for it in tests and on other platforms.
pub trait OneNoteApi: Send + Sync {
    fn is_running(&self) -> bool;
    fn hierarchy(&self, start: &str, scope: Scope) -> Result<String, OneNoteError>;
    fn page_content(&self, page_id: &str, info: PageInfo) -> Result<String, OneNoteError>;
    /// Base64 of one binary object on a page.
    fn binary(&self, page_id: &str, callback_id: &str) -> Result<String, OneNoteError>;
    fn update_page(&self, xml: &str, expected_last_modified: Option<f64>) -> Result<(), OneNoteError>;
    fn delete_page_object(&self, page_id: &str, object_id: &str, expected_last_modified: Option<f64>) -> Result<(), OneNoteError>;
    fn create_page(&self, section_id: &str) -> Result<String, OneNoteError>;
    fn update_hierarchy(&self, xml: &str) -> Result<(), OneNoteError>;
    /// `OpenHierarchy`: open (or with `create`, make) a notebook or section; returns its id.
    fn open_hierarchy(&self, path: &str, relative_to: &str, create: CreateKind) -> Result<String, OneNoteError>;
    fn delete_hierarchy(&self, id: &str, expected_last_modified: Option<f64>) -> Result<(), OneNoteError>;
    fn sync_hierarchy(&self, id: &str) -> Result<(), OneNoteError>;
    fn navigate_to(&self, id: &str) -> Result<(), OneNoteError>;
    /// Opens a notebook or page link (a shared notebook) in OneNote.
    fn navigate_to_url(&self, url: &str) -> Result<(), OneNoteError>;
    fn hyperlink(&self, id: &str) -> Result<String, OneNoteError>;
    /// `Publish`: writes a page out in another format (PDF, MHTML). Rendering a
    /// page this way makes OneNote fetch pictures it has not downloaded yet.
    fn publish(&self, _id: &str, _path: &str, _format: PublishFormat) -> Result<(), OneNoteError> {
        Err(OneNoteError::Unavailable("publish".into()))
    }
}

/// OneNote's `PublishFormat` values the Bridge uses.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PublishFormat {
    Pdf = 3,
    Mhtml = 2,
}

/// An in-memory OneNote: a hierarchy document and page XML per id. Writes
/// replace whole objects the way `UpdatePageContent` does, so the provider's
/// apply and readback paths can be tested without OneNote.
#[derive(Default)]
pub struct FakeOneNote {
    pub state: Mutex<FakeState>,
}

#[derive(Default)]
pub struct FakeState {
    pub running: bool,
    pub hierarchy: String,
    pub pages: BTreeMap<String, String>,
    pub binaries: BTreeMap<(String, String), String>,
    #[cfg(test)]
    pub binary_errors: BTreeMap<(String, String), OneNoteError>,
    /// What a page reads as with inline binaries, when it differs.
    pub inline_pages: BTreeMap<String, String>,
    #[cfg(test)]
    pub edits_during_inline_read: BTreeMap<String, String>,
    /// Binaries OneNote only has once the page is rendered (`publish`).
    pub downloads: BTreeMap<(String, String), String>,
    pub next_id: u64,
    pub calls: Vec<String>,
}

impl FakeOneNote {
    pub fn new(hierarchy: &str) -> Self {
        Self { state: Mutex::new(FakeState { running: true, hierarchy: hierarchy.into(), ..Default::default() }) }
    }
}

impl OneNoteApi for FakeOneNote {
    fn is_running(&self) -> bool {
        self.state.lock().unwrap().running
    }
    fn hierarchy(&self, _start: &str, _scope: Scope) -> Result<String, OneNoteError> {
        let state = self.state.lock().unwrap();
        if !state.running {
            return Err(OneNoteError::Closed);
        }
        Ok(state.hierarchy.clone())
    }
    fn page_content(&self, page_id: &str, info: PageInfo) -> Result<String, OneNoteError> {
        let mut state = self.state.lock().unwrap();
        state.calls.push(format!("get:{page_id}"));
        if info == PageInfo::BinaryData {
            #[cfg(test)]
            if let Some(next) = state.edits_during_inline_read.remove(page_id) {
                state.pages.insert(page_id.into(), next);
            }
            if let Some(inline) = state.inline_pages.get(page_id) {
                return Ok(inline.clone());
            }
        }
        state.pages.get(page_id).cloned().ok_or(OneNoteError::NotFound)
    }
    fn publish(&self, id: &str, _path: &str, _format: PublishFormat) -> Result<(), OneNoteError> {
        let mut state = self.state.lock().unwrap();
        state.calls.push(format!("publish:{id}"));
        let fetched: Vec<_> = state.downloads.keys().filter(|(page, _)| page == id).cloned().collect();
        if fetched.is_empty() {
            return Err(OneNoteError::NotDownloaded);
        }
        for key in fetched {
            let data = state.downloads.remove(&key).expect("listed");
            state.binaries.insert(key, data);
        }
        Ok(())
    }
    fn binary(&self, page_id: &str, callback_id: &str) -> Result<String, OneNoteError> {
        let state = self.state.lock().unwrap();
        let key = (page_id.to_owned(), callback_id.to_owned());
        #[cfg(test)]
        if let Some(error) = state.binary_errors.get(&key) {
            return Err(error.clone());
        }
        state.binaries.get(&key).cloned().ok_or(OneNoteError::NotFound)
    }
    fn update_page(&self, xml: &str, _expected: Option<f64>) -> Result<(), OneNoteError> {
        let mut state = self.state.lock().unwrap();
        state.calls.push("update".into());
        let mut next = state.next_id;
        let (page_id, merged) = apply::fake_merge(&state.pages, xml, &mut next).map_err(OneNoteError::Refused)?;
        state.next_id = next;
        state.pages.insert(page_id, merged);
        Ok(())
    }
    fn delete_page_object(&self, page_id: &str, object_id: &str, _expected: Option<f64>) -> Result<(), OneNoteError> {
        let mut state = self.state.lock().unwrap();
        state.calls.push(format!("delete:{object_id}"));
        let page = state.pages.get(page_id).cloned().ok_or(OneNoteError::NotFound)?;
        let next = apply::fake_delete(&page, object_id).map_err(OneNoteError::Refused)?;
        state.pages.insert(page_id.into(), next);
        Ok(())
    }
    fn create_page(&self, section_id: &str) -> Result<String, OneNoteError> {
        let mut state = self.state.lock().unwrap();
        state.next_id += 1;
        let id = format!("{{FAKE-PAGE-{}}}{{1}}{{B0}}", state.next_id);
        state.calls.push(format!("create:{section_id}"));
        state.pages.insert(id.clone(), format!(r#"<?xml version="1.0"?><one:Page xmlns:one="http://schemas.microsoft.com/office/onenote/2013/onenote" ID="{id}" name="" pageLevel="1"><one:Title><one:OE><one:T><![CDATA[]]></one:T></one:OE></one:Title></one:Page>"#));
        Ok(id)
    }
    fn update_hierarchy(&self, xml: &str) -> Result<(), OneNoteError> {
        self.state.lock().unwrap().calls.push(format!("hierarchy:{}", xml.len()));
        Ok(())
    }
    fn open_hierarchy(&self, path: &str, _relative_to: &str, _create: CreateKind) -> Result<String, OneNoteError> {
        Ok(format!("{{FAKE-{path}}}"))
    }
    fn delete_hierarchy(&self, id: &str, _expected: Option<f64>) -> Result<(), OneNoteError> {
        let mut state = self.state.lock().unwrap();
        state.calls.push(format!("delete-page:{id}"));
        state.pages.remove(id);
        Ok(())
    }
    fn sync_hierarchy(&self, _id: &str) -> Result<(), OneNoteError> {
        Ok(())
    }
    fn navigate_to(&self, _id: &str) -> Result<(), OneNoteError> {
        Ok(())
    }
    fn navigate_to_url(&self, url: &str) -> Result<(), OneNoteError> {
        self.state.lock().unwrap().calls.push(format!("open:{url}"));
        Ok(())
    }
    fn hyperlink(&self, id: &str) -> Result<String, OneNoteError> {
        Ok(format!("onenote:#fake&page-id={id}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hresults_map_to_provider_outcomes() {
        let map = |value: u32| OneNoteError::from_hresult(windows_hresult::Hr(value as i32));
        assert_eq!(map(0x8004_2010), OneNoteError::Changed);
        assert!(map(0x8004_2010).is_transient());
        assert_eq!(map(0x8004_2030).code(), "onenote-busy");
        assert_eq!(map(0x8004_200c).code(), "onenote-read-only");
        assert!(!map(0x8004_200c).is_transient());
        assert_eq!(map(0x8004_2022).code(), "onenote-future-content");
        assert_eq!(map(0x8004_201d), OneNoteError::NotDownloaded);
        assert_eq!(map(0x8001_0108), OneNoteError::Disconnected);
    }
}
