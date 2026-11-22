//! The OneNote provider's decisions, independent of the app around it: which
//! notebook a grant is, which families it holds and what they are called,
//! exporting a family with caches, and applying a change set end to end
//! (base check, guarded steps, readback).
//!
//! Every call here is blocking: OneNote answers on its own COM thread. The
//! app runs them on a blocking task and serialises them with one lock.

use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::apply::{apply, parse_change_set, ApplyOutcome, ApplyTarget, Guard, StepJournal, StepSpec};
use super::ink_cache::InkCache;
use super::xml::{self, Element, Node};
use super::hierarchy::{ole_date, page_title, Hierarchy, PageNode};
use super::package::{build_family_package, export_page_cached, BlobCache, ExportedPage, FamilyPackage};
use super::{OneNoteApi, OneNoteError, PageInfo, Scope};

/// The native format of a family (`shared/native-formats.ts`).
pub const FAMILY_FORMAT: &str = "onepage";
pub const FAMILY_MEDIA_TYPE: &str = "application/vnd.spectra.onenote-family+zip";
/// Families exported without anyone asking: the most recently changed ones.
pub const RECENT_FAMILIES: usize = 30;

/// A notebook this computer syncs. The id and path never leave the computer:
/// Spectra knows the grant by its id, label and root key only.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OneNoteGrant {
    pub id: String,
    pub label: String,
    pub notebook_id: String,
    pub notebook_path: String,
    pub root_key: String,
}

/// 64 hex characters naming the notebook, stable across computers that open
/// the same notebook (the path is its SharePoint/OneDrive URL), so a second
/// computer's mount is recognised as the same notebook.
pub fn root_key(notebook_path: &str) -> String {
    let mut hash = Sha256::new();
    hash.update(b"onenote:");
    hash.update(notebook_path.trim().trim_end_matches('/').to_lowercase().as_bytes());
    hex::encode(hash.finalize())
}

/// `lr_` + 32 hex: the family's resource id, from the notebook and its root page.
pub fn resource_id(root_key: &str, root_page_id: &str) -> String {
    let mut hash = Sha256::new();
    hash.update(b"spectra-onenote-family-v1\0");
    hash.update(root_key.as_bytes());
    hash.update([0]);
    hash.update(root_page_id.as_bytes());
    format!("lr_{}", hex::encode(&hash.finalize()[..16]))
}

/// One family as the hierarchy shows it, without opening any page.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScannedFamily {
    pub resource_id: String,
    pub relative_path: String,
    pub change_token: String,
    pub section_id: String,
    pub pages: Vec<PageNode>,
    pub read_only: bool,
    /// The newest `lastModifiedTime` among its pages (ISO, sorts as text).
    pub latest: String,
    notebook_key: String,
}

impl ScannedFamily {
    pub fn root_id(&self) -> &str {
        &self.pages[0].id
    }
    pub fn future_content(&self) -> bool {
        self.pages.iter().any(|page| page.future_content)
    }
    pub fn being_viewed(&self) -> bool {
        self.pages.iter().any(|page| page.currently_viewed)
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct NotebookScan {
    pub name: String,
    pub families: Vec<ScannedFamily>,
    /// Sections whose pages could not be listed (locked, or not downloaded):
    /// their families are not reported missing.
    pub unreadable_sections: Vec<String>,
}

impl NotebookScan {
    /// Changes whenever anything a family package depends on changes anywhere
    /// in the notebook. Equal tokens mean there is nothing to look at.
    pub fn token(&self) -> String {
        let mut hash = Sha256::new();
        for family in &self.families {
            hash.update(family.resource_id.as_bytes());
            hash.update(family.change_token.as_bytes());
            hash.update(family.relative_path.as_bytes());
            hash.update([u8::from(family.read_only)]);
        }
        for section in &self.unreadable_sections {
            hash.update(section.as_bytes());
        }
        hex::encode(&hash.finalize()[..16])
    }

    pub fn family(&self, resource_id: &str) -> Option<&ScannedFamily> {
        self.families.iter().find(|family| family.resource_id == resource_id)
    }

    /// The families worth exporting unasked: the most recently changed.
    pub fn recent(&self, count: usize) -> Vec<&ScannedFamily> {
        let mut families: Vec<&ScannedFamily> = self.families.iter().collect();
        families.sort_by(|left, right| right.latest.cmp(&left.latest).then_with(|| left.resource_id.cmp(&right.resource_id)));
        families.truncate(count);
        families
    }
}

/// Reads the notebook's pages from the hierarchy (one call, no page opened).
pub fn scan_notebook(api: &dyn OneNoteApi, notebook_id: &str, root_key: &str) -> Result<NotebookScan, OneNoteError> {
    let xml = api.hierarchy(notebook_id, Scope::Pages)?;
    let hierarchy = Hierarchy::parse(&xml).map_err(|error| OneNoteError::Unavailable(error.0))?;
    Ok(scan_from(&hierarchy, root_key))
}

pub fn scan_from(hierarchy: &Hierarchy, root_key: &str) -> NotebookScan {
    let mut scan = NotebookScan {
        name: hierarchy.notebooks.first().map(|notebook| notebook.name.clone()).unwrap_or_default(),
        ..Default::default()
    };
    for (index, section) in hierarchy.sections.iter().enumerate() {
        if section.locked || (!section.all_pages_available && section.pages.is_empty()) {
            scan.unreadable_sections.push(section.id.clone());
            continue;
        }
        for family in hierarchy.families(index) {
            let latest = family.pages.iter().map(|page| page.last_modified.clone()).max().unwrap_or_default();
            scan.families.push(ScannedFamily {
                resource_id: resource_id(root_key, &family.root().id),
                relative_path: hierarchy.relative_path(&family),
                change_token: family.change_token(),
                section_id: section.id.clone(),
                read_only: section.read_only,
                pages: family.pages,
                latest,
                notebook_key: root_key.to_owned(),
            });
        }
    }
    scan
}

/// Exports families, keeping each page's export until OneNote says the page
/// changed (its `lastModifiedTime`), and each binary until the cache is full.
#[derive(Default)]
pub struct Exporter {
    blobs: BlobCache,
    pages: HashMap<String, (String, ExportedPage)>,
    ink_cache: Option<InkCache>,
    /// A background read: pictures OneNote has not downloaded stay marked
    /// instead of rendering the page to fetch them.
    pub background: bool,
    /// Someone opened this family in Spectra: read its pages again even where
    /// OneNote's time says nothing changed (another add-in's edits keep it).
    /// Pictures still come from the blob cache.
    pub fresh: bool,
}

impl Exporter {
    pub fn with_ink_cache(ink_cache: InkCache) -> Self {
        Self { ink_cache: Some(ink_cache), ..Self::default() }
    }

    pub fn export(&mut self, api: &dyn OneNoteApi, family: &ScannedFamily) -> Result<FamilyPackage, OneNoteError> {
        self.export_until(api, family, || false)
    }

    /// Give a waiting operation the connection between page reads. Pages and
    /// binaries already read remain cached, and no partial package is returned.
    pub fn export_until(
        &mut self,
        api: &dyn OneNoteApi,
        family: &ScannedFamily,
        should_yield: impl Fn() -> bool,
    ) -> Result<FamilyPackage, OneNoteError> {
        match self.export_once(api, family, &should_yield) {
            // The blob cache was emptied between a page's export and now: read
            // the family again from OneNote.
            Err(OneNoteError::Unavailable(message)) if message.contains("left the cache") => {
                self.pages.clear();
                self.export_once(api, family, &should_yield)
            }
            other => other,
        }
    }

    fn export_once(&mut self, api: &dyn OneNoteApi, family: &ScannedFamily, should_yield: &impl Fn() -> bool) -> Result<FamilyPackage, OneNoteError> {
        let mut exported = Vec::with_capacity(family.pages.len());
        for page in &family.pages {
            if should_yield() {
                return Err(OneNoteError::Busy("a foreground OneNote request is waiting".into()));
            }
            let cached = self
                .pages
                .get(&page.id)
                .filter(|(time, export)| !self.fresh && !time.is_empty() && *time == page.last_modified && export.complete)
                .map(|(_, export)| export.clone());
            let export = match cached {
                Some(export) => export,
                None => {
                    let disk = self.ink_cache.as_ref().map(|cache| (cache, family.notebook_key.as_str()));
                    let export = export_page_cached(api, &page.id, &mut self.blobs, !self.background, disk)?;
                    self.pages.insert(page.id.clone(), (page.last_modified.clone(), export.clone()));
                    export
                }
            };
            exported.push(export);
        }
        if self.pages.len() > 4_000 {
            let keep: std::collections::HashSet<&str> = family.pages.iter().map(|page| page.id.as_str()).collect();
            self.pages.retain(|id, _| keep.contains(id.as_str()));
        }
        build_family_package(&exported, family.read_only, &self.blobs)
    }

    /// Forget a page so its next export reads OneNote (after a write).
    pub fn forget(&mut self, page_ids: &[String]) {
        for id in page_ids {
            self.pages.remove(id);
        }
    }
}

#[derive(Debug)]
pub enum WriteOutcome {
    /// Applied (or partly applied when OneNote changed a page between steps);
    /// the package is what OneNote holds now.
    Verified { package: FamilyPackage, resource_id: String, title: String },
    /// The family changed in OneNote since Spectra read it; nothing was
    /// applied. The package is the family now.
    Stale { package: FamilyPackage },
}

#[derive(Debug, thiserror::Error)]
pub enum WriteError {
    #[error("the change set is not valid: {0}")]
    Invalid(String),
    #[error(transparent)]
    OneNote(#[from] OneNoteError),
}

impl WriteError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Invalid(_) => "onenote-changeset-invalid",
            Self::OneNote(error) => error.code(),
        }
    }
    pub fn is_transient(&self) -> bool {
        matches!(self, Self::OneNote(error) if error.is_transient())
    }
}

const PAGES_KEY: &str = "$pages";
const PAGE_TIMES_KEY: &str = "$page-times";
const UPDATE_CHECKPOINTS_KEY: &str = "$update-checkpoints";

/// Applies one change-set write to a family and reads the result back.
///
/// A resumed write continues with the page ids it started with. A journal
/// from an older Bridge must recheck the base before replaying an update
/// because its incomplete steps have no native checkpoints.
pub fn apply_write(
    api: &dyn OneNoteApi,
    exporter: &mut Exporter,
    notebook_id: &str,
    root_key: &str,
    family: &ScannedFamily,
    base_revision: &str,
    change_set: &[u8],
    guard: Guard,
    journal: &mut dyn StepJournal,
) -> Result<WriteOutcome, WriteError> {
    let change_set = parse_change_set(change_set).map_err(|error| WriteError::Invalid(error.0))?;
    if change_set.spec.base_revision != base_revision {
        return Err(WriteError::Invalid("the change set was built on another revision".into()));
    }
    if family.read_only {
        return Err(OneNoteError::ReadOnly.into());
    }
    if family.future_content() {
        return Err(OneNoteError::FutureContent.into());
    }
    let saved_pages: Option<Vec<String>> = journal.step_result(PAGES_KEY).map(|saved| serde_json::from_str(&saved))
        .transpose().map_err(|_| WriteError::Invalid("the write's journal is damaged".into()))?;
    let legacy_update = guard != Guard::Off && journal.step_result(UPDATE_CHECKPOINTS_KEY).is_none()
        && change_set.spec.steps.iter().any(|step| matches!(step, StepSpec::Update { .. }) && journal.step_result(step.id()).is_none());
    let pages = match saved_pages {
        Some(pages) if !legacy_update => pages,
        saved => {
            let pages: Vec<String> = family.pages.iter().map(|page| page.id.clone()).collect();
            exporter.forget(&pages);
            let current = exporter.export(api, family)?;
            if current.future_content {
                return Err(OneNoteError::FutureContent.into());
            }
            if current.revision != base_revision || saved.is_some_and(|saved| saved != pages) {
                return Ok(WriteOutcome::Stale { package: current });
            }
            journal.record_step(PAGE_TIMES_KEY, &serde_json::to_string(&current.page_times).expect("timestamps serialise"))?;
            journal.record_step(UPDATE_CHECKPOINTS_KEY, "1")?;
            journal.record_step(PAGES_KEY, &serde_json::to_string(&pages).expect("ids serialise"))?;
            pages
        }
    };
    let page_times = journal.step_result(PAGE_TIMES_KEY).map(|saved| serde_json::from_str(&saved))
        .transpose().map_err(|_| WriteError::Invalid("the write's guard is damaged".into()))?.unwrap_or_default();
    let target = ApplyTarget { api, section_id: &family.section_id, pages: pages.clone(), guard, page_times };
    let outcome = apply(&target, &change_set, journal)?;
    // Read back what OneNote now holds. A created page joins the family, a
    // deleted root hands the family to its next page.
    let mut touched = pages.clone();
    touched.extend(change_set.spec.steps.iter().filter_map(|step| journal.step_result(step.id())));
    exporter.forget(&touched);
    let scan = scan_notebook(api, notebook_id, root_key)?;
    let now = pages
        .iter()
        .find_map(|id| scan.families.iter().find(|candidate| candidate.pages.iter().any(|page| &page.id == id)))
        .ok_or(OneNoteError::NotFound)?;
    let package = exporter.export(api, now)?;
    let _ = api.sync_hierarchy(&now.section_id);
    if outcome == ApplyOutcome::ChangedBetweenSteps {
        return Ok(WriteOutcome::Stale { package });
    }
    Ok(WriteOutcome::Verified {
        package,
        resource_id: now.resource_id.clone(),
        title: page_title(&now.pages[0]),
    })
}

/// Renames a family: its root page's title. OneNote names the page after it.
pub fn retitle_family(api: &dyn OneNoteApi, family: &ScannedFamily, title: &str, base_time: &str) -> Result<(), OneNoteError> {
    if family.read_only {
        return Err(OneNoteError::ReadOnly);
    }
    if family.future_content() {
        return Err(OneNoteError::FutureContent);
    }
    let page_id = family.root_id();
    let source = api.page_content(page_id, PageInfo::Basic)?;
    let page = xml::parse(&source).map_err(|error| OneNoteError::Unavailable(error.0))?;
    // The title's text is HTML in OneNote.
    let html = title.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    let mut heading = page.child("Title").cloned().unwrap_or_else(|| Element::new("one:Title"));
    let mut set = false;
    heading.walk_mut(&mut |element| {
        if !set && element.is_one("T") {
            element.children = vec![Node::Text(html.clone())];
            set = true;
        }
    });
    if !set {
        let mut text = Element::new("one:T");
        text.children.push(Node::Text(html));
        let mut paragraph = Element::new("one:OE");
        paragraph.children.push(Node::Element(text));
        heading.children = vec![Node::Element(paragraph)];
    }
    let mut update = Element::new("one:Page").with_attr("ID", page_id);
    update.children.push(Node::Element(heading));
    if page.attr("lastModifiedTime") != Some(base_time) { return Err(OneNoteError::Changed); }
    let expected = ole_date(base_time).ok_or(OneNoteError::Changed)?;
    api.update_page(&xml::serialize(&update), Some(expected))
}

/// Deletes a family: every page goes to OneNote's recycle bin, deepest first.
pub fn delete_family(api: &dyn OneNoteApi, family: &ScannedFamily, page_times: &BTreeMap<String, String>) -> Result<(), OneNoteError> {
    if family.read_only {
        return Err(OneNoteError::ReadOnly);
    }
    if family.future_content() {
        return Err(OneNoteError::FutureContent);
    }
    for page in family.pages.iter().rev() {
        let expected = page_times.get(&page.id).and_then(|time| ole_date(time)).ok_or(OneNoteError::Changed)?;
        match api.delete_hierarchy(&page.id, Some(expected)) {
            Ok(()) | Err(OneNoteError::NotFound) => {}
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

/// A step journal kept as one JSON object, so the app can store it as one
/// journal value and a crash between steps resumes exactly.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct StoredSteps(pub BTreeMap<String, String>);

impl StoredSteps {
    pub fn original_pages(&self) -> Vec<String> {
        self.0.get(PAGES_KEY).and_then(|saved| serde_json::from_str(saved).ok()).unwrap_or_default()
    }
}

impl StepJournal for StoredSteps {
    fn step_result(&self, step_id: &str) -> Option<String> {
        self.0.get(step_id).cloned()
    }
    fn record_step(&mut self, step_id: &str, result: &str) -> Result<(), OneNoteError> {
        self.0.insert(step_id.into(), result.into());
        Ok(())
    }
}

/// Notebooks OneNote has open, for the notebook picker. Paths stay on this
/// computer; the picker shows names and whether the notebook is in the cloud.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenNotebook {
    pub id: String,
    pub name: String,
    pub cloud: bool,
}

pub fn open_notebooks(api: &dyn OneNoteApi) -> Result<Vec<(OpenNotebook, String)>, OneNoteError> {
    let xml = api.hierarchy("", Scope::Notebooks)?;
    let hierarchy = Hierarchy::parse(&xml).map_err(|error| OneNoteError::Unavailable(error.0))?;
    Ok(hierarchy
        .notebooks
        .into_iter()
        .map(|notebook| {
            let cloud = notebook.is_cloud();
            (OpenNotebook { id: notebook.id, name: notebook.name, cloud }, notebook.path)
        })
        .collect())
}

/// A link Spectra may ask OneNote to open: a cloud notebook or a `onenote:` link.
pub fn allowed_notebook_link(link: &str) -> bool {
    let link = link.trim();
    if link.len() > 2048 || link.chars().any(|character| character.is_control() || character == '"') {
        return false;
    }
    if let Some(rest) = link.strip_prefix("onenote:") {
        return !rest.is_empty();
    }
    let Some(rest) = link.strip_prefix("https://") else { return false };
    let host = rest.split(['/', '?', '#']).next().unwrap_or_default().to_ascii_lowercase();
    if host.contains(['@', ':']) {
        return false;
    }
    host.ends_with(".sharepoint.com") || host == "onedrive.live.com" || host == "1drv.ms"
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::onenote::apply::CHANGESET_KIND;
    use crate::onenote::package::write_zip;
    use crate::onenote::FakeOneNote;

    const NS: &str = r#"xmlns:one="http://schemas.microsoft.com/office/onenote/2013/onenote""#;

    fn hierarchy(viewed: bool) -> String {
        format!(
            r#"<?xml version="1.0"?><one:Notebook {NS} name="Maths" ID="{{NB}}" path="https://contoso.sharepoint.com/sites/x/Maths">
<one:Section name="Algebra" ID="{{S1}}" areAllPagesAvailable="true">
<one:Page ID="{{P1}}" name="Quadratics" lastModifiedTime="2026-11-13T10:20:34.000Z" pageLevel="1"/>
<one:Page ID="{{P2}}" name="Examples" lastModifiedTime="2026-11-13T10:21:00.000Z" pageLevel="2" isCurrentlyViewed="{viewed}"/>
<one:Page ID="{{P3}}" name="Circles" lastModifiedTime="2026-11-12T10:21:00.000Z" pageLevel="1"/>
</one:Section>
<one:Section name="Locked" ID="{{S2}}" encrypted="true" locked="true"/>
</one:Notebook>"#
        )
    }

    fn fake() -> FakeOneNote {
        let fake = FakeOneNote::new(&hierarchy(false));
        let mut state = fake.state.lock().unwrap();
        for (id, title) in [("{P1}", "Quadratics"), ("{P2}", "Examples"), ("{P3}", "Circles")] {
            state.pages.insert(
                id.into(),
                format!(r#"<?xml version="1.0"?><one:Page {NS} ID="{id}" name="{title}" lastModifiedTime="2026-11-13T10:20:34.000Z" pageLevel="1"><one:Title><one:OE><one:T><![CDATA[{title}]]></one:T></one:OE></one:Title><one:Outline objectID="{{O-{title}}}{{1}}{{B0}}"/></one:Page>"#),
            );
        }
        drop(state);
        fake
    }

    #[test]
    fn scans_families_with_stable_ids_and_skips_locked_sections() {
        let fake = fake();
        let key = root_key("https://contoso.sharepoint.com/sites/x/Maths/");
        assert_eq!(key, root_key("HTTPS://contoso.sharepoint.com/sites/x/maths"));
        let scan = scan_notebook(&fake, "{NB}", &key).unwrap();
        assert_eq!(scan.name, "Maths");
        assert_eq!(scan.families.len(), 2);
        assert_eq!(scan.families[0].relative_path, "Algebra/Quadratics.onepage");
        assert_eq!(scan.families[0].pages.len(), 2);
        assert_eq!(scan.families[0].resource_id, resource_id(&key, "{P1}"));
        assert!(scan.families[0].resource_id.starts_with("lr_") && scan.families[0].resource_id.len() == 35);
        assert_eq!(scan.unreadable_sections, vec!["{S2}".to_string()]);
        assert_eq!(scan.recent(1)[0].relative_path, "Algebra/Quadratics.onepage");
        let token = scan.token();
        fake.state.lock().unwrap().hierarchy = hierarchy(true);
        assert_eq!(scan_notebook(&fake, "{NB}", &key).unwrap().token(), token, "viewing a page changes nothing");
    }

    #[test]
    fn exports_are_cached_until_a_page_changes() {
        let fake = fake();
        let scan = scan_notebook(&fake, "{NB}", "k").unwrap();
        let mut exporter = Exporter::default();
        let first = exporter.export(&fake, &scan.families[0]).unwrap();
        let reads = fake.state.lock().unwrap().calls.len();
        let again = exporter.export(&fake, &scan.families[0]).unwrap();
        assert_eq!(first.revision, again.revision);
        assert_eq!(fake.state.lock().unwrap().calls.len(), reads, "nothing re-read");
    }

    #[test]
    fn a_waiting_request_interrupts_the_family_without_discarding_pages() {
        let fake = fake();
        let scan = scan_notebook(&fake, "{NB}", "k").unwrap();
        let family = &scan.families[0];
        let mut exporter = Exporter::default();
        let stopped = exporter.export_until(&fake, family, || !fake.state.lock().unwrap().calls.is_empty());
        assert!(matches!(stopped, Err(OneNoteError::Busy(_))));
        assert_eq!(fake.state.lock().unwrap().calls, ["get:{P1}"]);
        let resumed = exporter.export(&fake, family).unwrap();
        assert_eq!(fake.state.lock().unwrap().calls, ["get:{P1}", "get:{P2}"]);
        assert_eq!(resumed.bytes, Exporter::default().export(&fake, family).unwrap().bytes);
    }

    fn change_set(base: &str, title: &str) -> Vec<u8> {
        let step = format!(r#"<?xml version="1.0"?><one:Page {NS} ID="$PAGE" name="{title}"><one:Title><one:OE><one:T>{title}</one:T></one:OE></one:Title></one:Page>"#);
        write_zip(&[
            (
                "changeset.json".into(),
                serde_json::to_vec(&serde_json::json!({
                    "package": CHANGESET_KIND, "version": 1, "baseRevision": base, "expectedDigest": "d",
                    "steps": [{ "id": "s1", "kind": "update", "page": 1, "entry": "steps/0001.xml" }],
                }))
                .unwrap(),
                true,
            ),
            ("steps/0001.xml".into(), step.into_bytes(), true),
        ])
    }

    #[test]
    fn a_write_applies_on_its_base_and_reads_back() {
        let fake = fake();
        let scan = scan_notebook(&fake, "{NB}", "k").unwrap();
        let family = &scan.families[0];
        let mut exporter = Exporter::default();
        let base = exporter.export(&fake, family).unwrap().revision;
        let mut steps = StoredSteps::default();
        let outcome = apply_write(&fake, &mut exporter, "{NB}", "k", family, &base, &change_set(&base, "Renamed"), Guard::Off, &mut steps).unwrap();
        let WriteOutcome::Verified { package, resource_id: id, title } = outcome else { panic!("not verified") };
        assert_ne!(package.revision, base);
        assert_eq!(id, family.resource_id);
        assert_eq!(title, "Quadratics");
        assert!(fake.state.lock().unwrap().pages["{P2}"].contains(r#"name="Renamed""#));
        // Resumed after a crash: no step runs twice.
        let updates = fake.state.lock().unwrap().calls.iter().filter(|call| *call == "update").count();
        apply_write(&fake, &mut exporter, "{NB}", "k", family, &base, &change_set(&base, "Renamed"), Guard::Off, &mut steps).unwrap();
        assert_eq!(fake.state.lock().unwrap().calls.iter().filter(|call| *call == "update").count(), updates);
    }

    #[test]
    fn a_write_on_an_old_base_changes_nothing() {
        let fake = fake();
        let scan = scan_notebook(&fake, "{NB}", "k").unwrap();
        let mut exporter = Exporter::default();
        let outcome = apply_write(&fake, &mut exporter, "{NB}", "k", &scan.families[0], "old", &change_set("old", "X"), Guard::Off, &mut StoredSteps::default()).unwrap();
        assert!(matches!(outcome, WriteOutcome::Stale { .. }));
        assert!(!fake.state.lock().unwrap().calls.iter().any(|call| call == "update"));
        let mut read_only = scan.families[0].clone();
        read_only.read_only = true;
        let error = apply_write(&fake, &mut exporter, "{NB}", "k", &read_only, "old", &change_set("old", "X"), Guard::Off, &mut StoredSteps::default()).unwrap_err();
        assert_eq!(error.code(), "onenote-read-only");
    }

    #[test]
    fn a_family_with_future_content_in_the_page_read_is_not_written() {
        let fake = fake();
        let scan = scan_notebook(&fake, "{NB}", "k").unwrap();
        let family = &scan.families[0];
        assert!(!family.future_content());
        {
            let mut state = fake.state.lock().unwrap();
            let page = state.pages.get_mut("{P1}").unwrap();
            *page = page.replace("pageLevel=", "hasFutureContent=\"true\" pageLevel=");
        }
        let mut exporter = Exporter::default();
        let read = exporter.export(&fake, family).unwrap();
        assert!(read.future_content);
        let steps = &mut StoredSteps::default();
        let result = apply_write(&fake, &mut exporter, "{NB}", "k", family, &read.revision,
            &change_set(&read.revision, "X"), Guard::Off, steps);
        assert!(matches!(result, Err(WriteError::OneNote(OneNoteError::FutureContent))));
        assert!(steps.step_result(PAGES_KEY).is_none());
        assert!(!fake.state.lock().unwrap().calls.iter().any(|call| call == "update"));
    }

    #[test]
    fn renames_and_deletes_whole_families() {
        let fake = fake();
        let scan = scan_notebook(&fake, "{NB}", "k").unwrap();
        let mut exporter = Exporter::default();
        let read = exporter.export(&fake, &scan.families[1]).unwrap();
        retitle_family(&fake, &scan.families[1], "Circles & arcs", &read.page_times["{P3}"]).unwrap();
        let page = fake.state.lock().unwrap().pages["{P3}"].clone();
        assert!(page.contains("Circles &amp;amp; arcs"), "{page}");
        let read = exporter.export(&fake, &scan.families[0]).unwrap();
        delete_family(&fake, &scan.families[0], &read.page_times).unwrap();
        let calls = fake.state.lock().unwrap().calls.clone();
        assert!(calls.ends_with(&["delete-page:{P2}".to_string(), "delete-page:{P1}".to_string()]), "{calls:?}");
    }

    #[test]
    fn only_notebook_links_open() {
        assert!(allowed_notebook_link("https://contoso.sharepoint.com/sites/x/Maths"));
        assert!(allowed_notebook_link("https://onedrive.live.com/edit?id=1"));
        assert!(allowed_notebook_link("https://1drv.ms/o/s!abc"));
        assert!(allowed_notebook_link("onenote:https://d.docs.live.net/x/Notes/"));
        assert!(!allowed_notebook_link("https://evil.com/sharepoint.com"));
        assert!(!allowed_notebook_link("https://user@contoso.sharepoint.com.evil.com"));
        assert!(!allowed_notebook_link("https://sharepoint.com.evil.com/"));
        assert!(!allowed_notebook_link("file:///C:/Windows"));
        assert!(!allowed_notebook_link("http://contoso.sharepoint.com/x"));
        assert!(!allowed_notebook_link("onenote:"));
    }
}
