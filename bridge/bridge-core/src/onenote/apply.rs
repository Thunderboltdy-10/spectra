//! Applying a change set the lens built to a family in OneNote.
//!
//! ```text
//! changeset.json   { package, version, baseRevision, expectedDigest, steps: [...] }
//! steps/0001.xml   <one:Page ID="$PAGE"> with only the objects of that step
//! blobs/<sha256>   binaries the steps reference with <spectra:Blob sha256/>
//! ```
//!
//! Pages are referenced by their index in the base family package (the base
//! revision is checked first, so the indexes are the ones the lens saw) or by
//! a key a `create-page` step gave a new page. Every step's XML is validated
//! here, whatever the lens promised: root `one:Page` with `ID="$PAGE"`, no
//! hierarchy elements, every blob present. OneNote is never called with
//! `force`, and pages are only ever deleted to its recycle bin.

use std::collections::{BTreeMap, HashMap, HashSet};

use base64::Engine as _;
use serde::Deserialize;

use super::hierarchy::ole_date;
use super::package::read_zip;
use super::xml::{self, Element, Node};
use super::{OneNoteApi, OneNoteError, Scope};

pub const CHANGESET_KIND: &str = "spectra.onenote-changeset";
/// Steps whose XML is larger than this are refused: the lens splits them.
const MAX_STEP_XML_BYTES: usize = 32 * 1024 * 1024;

#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(untagged)]
pub enum PageRef {
    Index(usize),
    New(String),
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum StepSpec {
    Update { id: String, page: PageRef, entry: String },
    Delete { id: String, page: PageRef, #[serde(rename = "objectId")] object_id: String },
    CreatePage { id: String, key: String, after: PageRef, level: u32 },
    DeletePage { id: String, page: PageRef },
}

impl StepSpec {
    pub fn id(&self) -> &str {
        match self {
            Self::Update { id, .. } | Self::Delete { id, .. } | Self::CreatePage { id, .. } | Self::DeletePage { id, .. } => id,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangeSetSpec {
    pub package: String,
    pub version: u32,
    pub base_revision: String,
    pub expected_digest: String,
    pub steps: Vec<StepSpec>,
}

#[derive(Debug, Clone)]
pub struct ChangeSet {
    pub spec: ChangeSetSpec,
    /// Validated step XML by entry name, blobs already inlined, `$PAGE` still in place.
    pub xml: HashMap<String, String>,
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
#[error("{0}")]
pub struct ChangeSetInvalid(pub String);

const FORBIDDEN: &[&str] = &["Notebooks", "Notebook", "SectionGroup", "Section", "Page"];

/// Check one step document and inline its blobs. Returns XML with `$PAGE`.
fn validate_step(source: &str, blobs: &BTreeMap<String, Vec<u8>>) -> Result<String, ChangeSetInvalid> {
    if source.len() > MAX_STEP_XML_BYTES {
        return Err(ChangeSetInvalid("a step is too large".into()));
    }
    let mut page = xml::parse(source).map_err(|error| ChangeSetInvalid(error.0))?;
    if !page.is_one("Page") || page.attr("ID") != Some("$PAGE") {
        return Err(ChangeSetInvalid("a step must be one page with ID $PAGE".into()));
    }
    let mut problem: Option<String> = None;
    for child in page.elements() {
        child.walk(&mut |element| {
            if FORBIDDEN.iter().any(|name| element.is_one(name)) {
                problem.get_or_insert_with(|| format!("a step may not contain {}", element.name));
            }
            if !(element.name.starts_with("one:") || element.name == "spectra:Blob") {
                problem.get_or_insert_with(|| format!("unexpected element {}", element.name));
            }
        });
    }
    if let Some(problem) = problem {
        return Err(ChangeSetInvalid(problem));
    }
    let mut missing: Option<String> = None;
    page.walk_mut(&mut |element| {
        let is_data = element.is_one("Data");
        for child in element.children.iter_mut() {
            let Node::Element(blob) = child else { continue };
            if blob.name != "spectra:Blob" {
                continue;
            }
            let sha = blob.attr("sha256").unwrap_or_default().to_string();
            match (is_data, blobs.get(&sha)) {
                (true, Some(data)) => *child = Node::Text(base64::engine::general_purpose::STANDARD.encode(data)),
                (false, _) => {
                    missing.get_or_insert_with(|| "a binary must sit inside one:Data".into());
                }
                (true, None) => {
                    missing.get_or_insert_with(|| format!("binary {sha} is not in the change set"));
                }
            }
        }
    });
    if let Some(missing) = missing {
        return Err(ChangeSetInvalid(missing));
    }
    Ok(xml::serialize(&page))
}

pub fn parse_change_set(bytes: &[u8]) -> Result<ChangeSet, ChangeSetInvalid> {
    let entries = read_zip(bytes).map_err(ChangeSetInvalid)?;
    let mut files: BTreeMap<String, Vec<u8>> = entries.into_iter().collect();
    let spec: ChangeSetSpec = serde_json::from_slice(&files.remove("changeset.json").ok_or_else(|| ChangeSetInvalid("changeset.json is missing".into()))?)
        .map_err(|error| ChangeSetInvalid(format!("changeset.json: {error}")))?;
    if spec.package != CHANGESET_KIND || spec.version != 1 {
        return Err(ChangeSetInvalid("not a OneNote change set this Bridge reads".into()));
    }
    if spec.steps.is_empty() {
        return Err(ChangeSetInvalid("a change set has at least one step".into()));
    }
    let blobs: BTreeMap<String, Vec<u8>> = files
        .iter()
        .filter_map(|(name, data)| name.strip_prefix("blobs/").map(|sha| (sha.to_string(), data.clone())))
        .collect();
    let mut seen = std::collections::HashSet::new();
    let mut keys = std::collections::HashSet::new();
    let mut xml = HashMap::new();
    for step in &spec.steps {
        if !seen.insert(step.id().to_string()) {
            return Err(ChangeSetInvalid(format!("step {} appears twice", step.id())));
        }
        let check_ref = |page: &PageRef| match page {
            PageRef::New(key) if !keys.contains(key) => Err(ChangeSetInvalid(format!("page {key} is used before it is created"))),
            _ => Ok(()),
        };
        match step {
            StepSpec::Update { page, entry, .. } => {
                check_ref(page)?;
                let source = files.get(entry).ok_or_else(|| ChangeSetInvalid(format!("{entry} is missing")))?;
                let source = std::str::from_utf8(source).map_err(|_| ChangeSetInvalid(format!("{entry} is not UTF-8")))?;
                xml.insert(entry.clone(), validate_step(source, &blobs)?);
            }
            StepSpec::Delete { page, object_id, .. } => {
                check_ref(page)?;
                if !looks_like_object_id(object_id) {
                    return Err(ChangeSetInvalid("delete needs a OneNote object id".into()));
                }
            }
            StepSpec::CreatePage { key, after, level, .. } => {
                check_ref(after)?;
                if !(1..=3).contains(level) {
                    return Err(ChangeSetInvalid("page level is 1, 2 or 3".into()));
                }
                keys.insert(key.clone());
            }
            StepSpec::DeletePage { page, .. } => check_ref(page)?,
        }
    }
    Ok(ChangeSet { spec, xml })
}

fn looks_like_object_id(value: &str) -> bool {
    xml::is_opaque_id(value) || (value.starts_with('{') && value.ends_with('}') && value.len() < 200 && !value.contains(['<', '>', '"', '&']))
}

/// Which steps already ran for one write, so a crash never applies one twice.
pub trait StepJournal {
    fn step_result(&self, step_id: &str) -> Option<String>;
    fn record_step(&mut self, step_id: &str, result: &str);
}

#[derive(Default)]
pub struct MemoryStepJournal(pub BTreeMap<String, String>);

impl StepJournal for MemoryStepJournal {
    fn step_result(&self, step_id: &str) -> Option<String> {
        self.0.get(step_id).cloned()
    }
    fn record_step(&mut self, step_id: &str, result: &str) {
        self.0.insert(step_id.into(), result.into());
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum ApplyOutcome {
    /// Every step landed.
    Applied,
    /// OneNote changed the page between two steps; what landed stays, the
    /// readback shows the rest and the lens reconciles it.
    ChangedBetweenSteps,
}

/// How the last-modified guard is passed to OneNote.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Guard {
    /// The page's `lastModifiedTime` as a UTC OLE date. Measured (run 3):
    /// UTC matches; local time and a stale time both give 0x80042010.
    Utc,
    /// No guard (DATE 0): tests only.
    Off,
}

/// The guard for a page now. OneNote can expose an older timestamp in its
/// hierarchy even after the current content is readable.
pub fn page_time(api: &dyn OneNoteApi, page_id: &str, guard: Guard) -> Result<Option<f64>, OneNoteError> {
    if guard == Guard::Off {
        return Ok(None);
    }
    let page = read_page(api, page_id)?;
    ole_date(checked_time(&page)?).map(Some).ok_or(OneNoteError::Changed)
}

fn read_page(api: &dyn OneNoteApi, page_id: &str) -> Result<Element, OneNoteError> {
    let source = api.page_content(page_id, super::PageInfo::Basic)?;
    let page = xml::parse(&source).map_err(|_| OneNoteError::Unavailable("could not read the page".into()))?;
    if !page.is_one("Page") || page.attr("ID") != Some(page_id) {
        return Err(OneNoteError::NotFound);
    }
    Ok(page)
}

fn checked_time(page: &Element) -> Result<&str, OneNoteError> {
    if page.attr("hasFutureContent") == Some("true") {
        return Err(OneNoteError::FutureContent);
    }
    page.attr("lastModifiedTime").ok_or(OneNoteError::Changed)
}

fn object_ids(page: &Element) -> Result<HashMap<String, String>, OneNoteError> {
    let mut ids = HashMap::new();
    let mut collision = false;
    page.walk(&mut |element| {
        if let Some(id) = element.attr("objectID") {
            if let Some(previous) = ids.insert(xml::opaque_id(id), id.to_owned()) {
                collision |= previous != id;
            }
        }
    });
    if collision {
        return Err(OneNoteError::Refused("two OneNote objects share a key".into()));
    }
    Ok(ids)
}

fn restore_links(current: &Element, update: &mut Element) {
    let mut links = HashMap::new();
    current.walk(&mut |element| {
        if element.is_one("T") {
            xml::map_links(&element.text(), |link| {
                if let Some(key) = xml::local_link_key(link) { links.insert(key, link.to_owned()); }
                None
            });
        }
    });
    if links.is_empty() { return; }
    update.walk_mut(&mut |element| {
        if element.is_one("T") {
            for child in &mut element.children {
                if let Node::Text(text) = child {
                    *text = xml::map_links(text, |link| links.get(link).cloned());
                }
            }
        }
    });
}

fn deleting_unchanged_objects(before: &Element, now: &Element, keys: &HashSet<&str>) -> bool {
    fn selected<'a>(page: &'a Element, keys: &HashSet<&str>) -> HashMap<String, &'a Element> {
        let mut found = HashMap::new();
        page.walk(&mut |element| {
            if let Some(id) = element.attr("objectID") {
                let key = xml::opaque_id(id);
                if keys.contains(key.as_str()) || keys.contains(id) { found.insert(key, element); }
            }
        });
        found
    }
    let previous = selected(before, keys);
    selected(now, keys).into_iter().all(|(key, object)| previous.get(&key) == Some(&object))
}

pub struct ApplyTarget<'a> {
    pub api: &'a dyn OneNoteApi,
    pub section_id: &'a str,
    /// The family's page ids now, in order. Index `n` is page `n` of the base package.
    pub pages: Vec<String>,
    pub guard: Guard,
    pub page_times: BTreeMap<String, String>,
}

/// Run the steps in order. The caller has already checked that the family's
/// current package is the change set's base revision.
pub fn apply(target: &ApplyTarget<'_>, change_set: &ChangeSet, journal: &mut dyn StepJournal) -> Result<ApplyOutcome, OneNoteError> {
    let api = target.api;
    let mut created: HashMap<String, String> = HashMap::new();
    let mut times = target.page_times.clone();
    let resolve = |page: &PageRef, created: &HashMap<String, String>| -> Result<String, OneNoteError> {
        match page {
            PageRef::Index(index) => target.pages.get(*index).cloned().ok_or_else(|| OneNoteError::Refused("page index outside the family".into())),
            PageRef::New(key) => created.get(key).cloned().ok_or_else(|| OneNoteError::Refused(format!("page {key} was not created"))),
        }
    };
    for (index, step) in change_set.spec.steps.iter().enumerate() {
        if let Some(result) = journal.step_result(step.id()) {
            if let StepSpec::CreatePage { key, .. } = step {
                created.insert(key.clone(), result.clone());
            }
            match journal.step_result(&format!("{}:time", step.id())) {
                Some(time) => { times.insert(result, time); }
                None => { times.remove(&result); }
            }
            continue;
        }
        let guarded = |page_id: &str| -> Result<(Option<f64>, Element), OneNoteError> {
            let page = read_page(api, page_id)?;
            if target.guard == Guard::Off {
                return Ok((None, page));
            }
            let actual = checked_time(&page)?;
            if times.get(page_id).map(String::as_str) != Some(actual) {
                return Err(OneNoteError::Changed);
            }
            Ok((Some(ole_date(actual).ok_or(OneNoteError::Changed)?), page))
        };
        let outcome = (|| match step {
            StepSpec::Update { page, entry, .. } => {
                let page_id = resolve(page, &created)?;
                let (expected, current) = guarded(&page_id)?;
                let mut update = xml::parse(&change_set.xml[entry]).map_err(|_| OneNoteError::Refused("could not read the update".into()))?;
                let ids = object_ids(&current)?;
                let mut missing = false;
                update.walk_mut(&mut |element| {
                    let Some(key) = element.attr("objectID").filter(|id| xml::is_opaque_id(id)) else { return };
                    match ids.get(key) {
                        Some(id) => element.set_attr("objectID", id),
                        None => missing = true,
                    }
                });
                if missing { return Err(OneNoteError::Changed); }
                update.set_attr("ID", &page_id);
                restore_links(&current, &mut update);
                api.update_page(&xml::serialize(&update), expected).map(|_| (page_id, Some(current)))
            }
            StepSpec::Delete { page, object_id, .. } => {
                let page_id = resolve(page, &created)?;
                let (expected, current) = guarded(&page_id)?;
                let ids = object_ids(&current)?;
                let id = if xml::is_opaque_id(object_id) {
                    let Some(id) = ids.get(object_id) else { return Ok((page_id, Some(current))) };
                    id
                } else { object_id };
                match api.delete_page_object(&page_id, id, expected) {
                    // Already gone (deleted in OneNote too): the intent holds.
                    Ok(()) | Err(OneNoteError::NotFound) => Ok((page_id, Some(current))),
                    Err(error) => Err(error),
                }
            }
            StepSpec::CreatePage { key, after, level, .. } => {
                let after_id = resolve(after, &created)?;
                let page_id = match journal.step_result(&format!("{}:created", step.id())) {
                    Some(id) => id,
                    None => {
                        let id = api.create_page(target.section_id)?;
                        journal.record_step(&format!("{}:created", step.id()), &id);
                        id
                    }
                };
                // Record the new page before positioning it: a crash after this
                // point resumes with the same page instead of creating another.
                place_page(api, target.section_id, &page_id, &after_id, *level)?;
                created.insert(key.clone(), page_id.clone());
                Ok((page_id, None))
            }
            StepSpec::DeletePage { page, .. } => {
                let page_id = resolve(page, &created)?;
                let deleted = guarded(&page_id).and_then(|(expected, _)| api.delete_hierarchy(&page_id, expected));
                match deleted {
                    Err(OneNoteError::NotFound) => Ok((page_id, None)),
                    other => other.map(|_| (page_id, None)),
                }
            }
        })();
        match outcome {
            Ok((page_id, before)) => {
                journal.record_step(step.id(), &page_id);
                times.remove(&page_id);
                if target.guard == Guard::Off { continue; }
                let deletes: HashSet<&str> = change_set.spec.steps[index + 1..].iter().filter_map(|later| {
                    let StepSpec::Delete { page, object_id, .. } = later else { return None };
                    (resolve(page, &created).ok().as_deref() == Some(page_id.as_str())).then_some(object_id.as_str())
                }).collect();
                if deletes.is_empty() && !matches!(step, StepSpec::CreatePage { .. }) { continue; }
                let page = read_page(api, &page_id)?;
                if before.as_ref().is_some_and(|before| !deleting_unchanged_objects(before, &page, &deletes)) {
                    return Ok(ApplyOutcome::ChangedBetweenSteps);
                }
                let time = checked_time(&page)?;
                journal.record_step(&format!("{}:time", step.id()), time);
                times.insert(page_id, time.to_owned());
            }
            Err(OneNoteError::Changed) => return Ok(ApplyOutcome::ChangedBetweenSteps),
            Err(error) => return Err(error),
        }
    }
    Ok(ApplyOutcome::Applied)
}

/// Move a page to just after another one in its section, at a level, with
/// one `UpdateHierarchy` over the section's page list.
pub fn place_page(api: &dyn OneNoteApi, section_id: &str, page_id: &str, after_id: &str, level: u32) -> Result<(), OneNoteError> {
    let source = api.hierarchy(section_id, Scope::Pages)?;
    let mut section = xml::parse(&source).map_err(|error| OneNoteError::Unavailable(error.0))?;
    if !section.is_one("Section") {
        return Err(OneNoteError::Unavailable("not a section".into()));
    }
    let position = |section: &Element, id: &str| {
        section.children.iter().position(|node| matches!(node, Node::Element(element) if element.is_one("Page") && element.attr("ID") == Some(id)))
    };
    let from = position(&section, page_id).ok_or(OneNoteError::NotFound)?;
    let Node::Element(mut moved) = section.children.remove(from) else { unreachable!() };
    moved.set_attr("pageLevel", level.to_string());
    let anchor = position(&section, after_id).ok_or(OneNoteError::NotFound)?;
    // After the anchor and the deeper pages that follow it, so a family stays whole.
    let anchor_level = match &section.children[anchor] {
        Node::Element(element) => element.attr("pageLevel").and_then(|value| value.parse::<u32>().ok()).unwrap_or(1),
        Node::Text(_) => 1,
    };
    let mut insert_at = anchor + 1;
    while let Some(Node::Element(next)) = section.children.get(insert_at) {
        let next_level = next.attr("pageLevel").and_then(|value| value.parse::<u32>().ok()).unwrap_or(1);
        if !next.is_one("Page") || next_level <= anchor_level {
            break;
        }
        insert_at += 1;
    }
    section.children.insert(insert_at, Node::Element(moved));
    api.update_hierarchy(&xml::serialize(&section))
}

// ---- The fake OneNote's page store: enough of UpdatePageContent to test against ----

fn object_id(element: &Element) -> Option<&str> {
    element.attr("objectID")
}

fn assign_ids(element: &mut Element, next: &mut u64) {
    let carries_id = matches!(element.local(), "Outline" | "Image" | "InkDrawing" | "InsertedFile" | "MediaFile" | "OE" | "Table");
    if carries_id && object_id(element).is_none() {
        *next += 1;
        element.set_attr("objectID", format!("{{FAKE-{next}}}{{1}}{{B0}}"));
    }
    for child in element.elements_mut() {
        assign_ids(child, next);
    }
}

/// Merge an update into a stored page the way OneNote does: objects with an
/// id replace the object with that id, objects without one are added, the
/// title and Meta entries replace their counterparts.
pub fn fake_merge(pages: &BTreeMap<String, String>, update: &str, next: &mut u64) -> Result<(String, String), String> {
    let update = xml::parse(update).map_err(|error| error.0)?;
    let page_id = update.attr("ID").ok_or("no page id")?.to_string();
    let mut page = xml::parse(pages.get(&page_id).ok_or("no such page")?).map_err(|error| error.0)?;
    for child in update.elements() {
        let mut child = child.clone();
        assign_ids(&mut child, next);
        let existing = page.children.iter().position(|node| match node {
            Node::Element(element) => {
                (child.is_one("Title") && element.is_one("Title"))
                    || (child.is_one("Meta") && element.is_one("Meta") && element.attr("name") == child.attr("name"))
                    || (object_id(&child).is_some() && object_id(element) == object_id(&child))
            }
            Node::Text(_) => false,
        });
        if child.is_one("Title") {
            page.set_attr("name", child.text().trim().to_string());
        }
        match existing {
            Some(index) => page.children[index] = Node::Element(child),
            None => page.children.push(Node::Element(child)),
        }
    }
    *next += 1;
    page.set_attr("lastModifiedTime", format!("2026-11-13T11:{:02}:{:02}.000Z", (*next / 60) % 60, *next % 60));
    Ok((page_id, xml::serialize(&page)))
}

pub fn fake_delete(page: &str, object: &str) -> Result<String, String> {
    let mut page = xml::parse(page).map_err(|error| error.0)?;
    let before = page.children.len();
    page.children.retain(|node| !matches!(node, Node::Element(element) if object_id(element) == Some(object)));
    if page.children.len() == before {
        return Err("no such object".into());
    }
    Ok(xml::serialize(&page))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::onenote::package::write_zip;
    use crate::onenote::FakeOneNote;

    fn change_set(steps: serde_json::Value, files: Vec<(&str, &str)>) -> Vec<u8> {
        let mut entries = vec![(
            "changeset.json".to_string(),
            serde_json::to_vec(&serde_json::json!({
                "package": CHANGESET_KIND, "version": 1, "baseRevision": "base", "expectedDigest": "digest", "steps": steps,
            }))
            .unwrap(),
            true,
        )];
        for (name, data) in files {
            entries.push((name.to_string(), data.as_bytes().to_vec(), name.ends_with(".xml")));
        }
        write_zip(&entries)
    }

    const NS: &str = r#"xmlns:one="http://schemas.microsoft.com/office/onenote/2013/onenote""#;

    fn step(body: &str) -> String {
        format!(r#"<?xml version="1.0"?><one:Page {NS} xmlns:spectra="urn:spectra:onenote-package:1" ID="$PAGE">{body}</one:Page>"#)
    }

    #[test]
    fn refuses_hierarchy_elements_wrong_ids_and_missing_blobs() {
        let bad = |xml: String| {
            parse_change_set(&change_set(serde_json::json!([{ "id": "s1", "kind": "update", "page": 0, "entry": "steps/0001.xml" }]), vec![("steps/0001.xml", &xml)])).unwrap_err()
        };
        assert!(bad(step("<one:Section/>")).0.contains("may not contain"));
        assert!(bad(format!(r#"<one:Page {NS} ID="{{REAL}}"/>"#)).0.contains("$PAGE"));
        assert!(bad(step(r#"<one:Image><one:Data><spectra:Blob sha256="abc"/></one:Data></one:Image>"#)).0.contains("not in the change set"));
        let unknown = parse_change_set(&change_set(serde_json::json!([{ "id": "s1", "kind": "delete", "page": "n1", "objectId": "{X}" }]), vec![])).unwrap_err();
        assert!(unknown.0.contains("before it is created"));
    }

    #[test]
    fn guard_uses_current_page_content_when_hierarchy_is_older() {
        let hierarchy = format!(r#"<one:Page {NS} ID="{{P1}}" lastModifiedTime="2026-11-20T12:00:00.000Z"/>"#);
        let fake = FakeOneNote::new(&hierarchy);
        let current = "2026-11-20T12:00:30.000Z";
        let page = format!(r#"<one:Page {NS} ID="{{P1}}" lastModifiedTime="{current}"/>"#);
        fake.state.lock().unwrap().pages.insert("{P1}".into(), page.clone());
        assert_eq!(page_time(&fake, "{P1}", Guard::Utc).unwrap(), ole_date(current));
        fake.state.lock().unwrap().pages.insert("{P1}".into(), page.replace("/>", " hasFutureContent=\"true\"/>"));
        assert!(matches!(page_time(&fake, "{P1}", Guard::Utc), Err(OneNoteError::FutureContent)));
    }

    #[test]
    fn refuses_to_adopt_a_newer_guard_after_verifying_a_base() {
        let fake = FakeOneNote::new("");
        let base = "2026-11-20T12:00:00.000Z";
        let newer = "2026-11-20T12:00:30.000Z";
        let page = format!(r#"<one:Page {NS} ID="{{P1}}" lastModifiedTime="{newer}"/>"#);
        fake.state.lock().unwrap().pages.insert("{P1}".into(), page);
        let update = step("<one:Outline/>");
        let bytes = change_set(serde_json::json!([{ "id": "s1", "kind": "update", "page": 0, "entry": "steps/0001.xml" }]), vec![("steps/0001.xml", &update)]);
        let target = ApplyTarget { api: &fake, section_id: "{S1}", pages: vec!["{P1}".into()], guard: Guard::Utc,
            page_times: BTreeMap::from([("{P1}".into(), base.into())]) };
        let outcome = apply(&target, &parse_change_set(&bytes).unwrap(), &mut MemoryStepJournal::default()).unwrap();
        assert_eq!(outcome, ApplyOutcome::ChangedBetweenSteps);
        assert!(!fake.state.lock().unwrap().calls.iter().any(|call| call == "update"));
    }

    #[test]
    fn applies_updates_and_deletes_once_even_when_resumed() {
        let fake = FakeOneNote::new("");
        fake.state.lock().unwrap().pages.insert(
            "{P1}".into(),
            format!(r#"<?xml version="1.0"?><one:Page {NS} ID="{{P1}}" name="Old"><one:Title><one:OE><one:T>Old</one:T></one:OE></one:Title><one:Outline objectID="{{O1}}{{1}}{{B0}}"/><one:InkDrawing objectID="{{K1}}{{1}}{{B0}}"/></one:Page>"#),
        );
        let ink = [0u8, 7, 7];
        let sha = hex::encode(<sha2::Sha256 as sha2::Digest>::digest(ink));
        let xml = step(&format!(
            r#"<one:Title><one:OE><one:T>New</one:T></one:OE></one:Title><one:InkDrawing><one:Position x="1" y="2" z="3"/><one:Data><spectra:Blob sha256="{sha}"/></one:Data></one:InkDrawing>"#
        ));
        let mut entries = vec![(
            "changeset.json".to_string(),
            serde_json::to_vec(&serde_json::json!({
                "package": CHANGESET_KIND, "version": 1, "baseRevision": "base", "expectedDigest": "digest",
                "steps": [
                    { "id": "s1", "kind": "update", "page": 0, "entry": "steps/0001.xml" },
                    { "id": "s2", "kind": "delete", "page": 0, "objectId": xml::opaque_id("{K1}{1}{B0}") },
                ],
            }))
            .unwrap(),
            true,
        )];
        entries.push(("steps/0001.xml".into(), xml.into_bytes(), true));
        entries.push((format!("blobs/{sha}"), ink.to_vec(), false));
        let change_set = parse_change_set(&write_zip(&entries)).unwrap();
        let target = ApplyTarget { api: &fake, section_id: "{S1}", pages: vec!["{P1}".into()], guard: Guard::Off, page_times: BTreeMap::new() };
        let mut journal = MemoryStepJournal::default();
        assert_eq!(apply(&target, &change_set, &mut journal).unwrap(), ApplyOutcome::Applied);
        let page = fake.state.lock().unwrap().pages["{P1}"].clone();
        assert!(page.contains(r#"name="New""#));
        assert!(page.contains("<one:Data>AAcH</one:Data>"), "{page}");
        assert!(!page.contains("{K1}"));
        // Resuming the same write does nothing more.
        let calls = fake.state.lock().unwrap().calls.len();
        assert_eq!(apply(&target, &change_set, &mut journal).unwrap(), ApplyOutcome::Applied);
        assert_eq!(fake.state.lock().unwrap().calls.len(), calls);
    }
}
