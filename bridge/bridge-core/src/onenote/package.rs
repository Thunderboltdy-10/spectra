//! The family package: one deterministic ZIP holding every page of a family,
//! the native payload Spectra reads and whose SHA-256 is the revision.
//!
//! ```text
//! manifest.json        what is inside (no times, no device facts)
//! pages/001.xml        canonical page XML, in family order
//! blobs/<sha256>       every binary (ink, images, files), deduplicated
//! ```
//!
//! Binaries are fetched one by one with `GetBinaryPageContent` (the inline
//! flags drop images, spike S-11) and replaced in the XML by
//! `<spectra:Blob sha256 size/>`. A binary OneNote cannot hand over yet is
//! `<spectra:Blob unavailable="true" code/>` and the package is incomplete:
//! nothing is ever dropped silently, and no change set is applied on top of
//! an incomplete read.

use std::collections::{BTreeMap, HashMap};
use std::io::{Read, Write};

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::xml::{self, Element, Node};
use super::{OneNoteApi, OneNoteError, PageInfo};

pub const PACKAGE_KIND: &str = "spectra.onenote-family";
pub const PACKAGE_VERSION: u32 = 1;
/// The ZIP format without ZIP64 caps entries; a family this large is refused as too large.
const MAX_ENTRIES: usize = 60_000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Manifest {
    pub package: String,
    pub version: u32,
    pub schema: String,
    pub complete: bool,
    pub access: String,
    pub title: String,
    pub pages: Vec<ManifestPage>,
    pub blobs: Vec<BlobInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ManifestPage {
    pub entry: String,
    pub level: u32,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
pub struct BlobInfo {
    pub sha256: String,
    pub size: u64,
    pub kind: String,
    pub format: String,
}

/// One page read from OneNote, canonical, with its binaries resolved.
#[derive(Debug, Clone)]
pub struct ExportedPage {
    pub id: String,
    pub level: u32,
    pub title: String,
    pub xml: String,
    pub last_modified: String,
    pub complete: bool,
    pub future_content: bool,
    pub blobs: Vec<BlobInfo>,
}

#[derive(Debug, Clone)]
pub struct FamilyPackage {
    pub bytes: Vec<u8>,
    pub revision: String,
    pub complete: bool,
    pub future_content: bool,
    /// Device-local. The guard must come from the same read as the revision.
    pub page_times: BTreeMap<String, String>,
}

/// Binary content by hash, and which callback id gave which hash. Callback ids
/// name immutable content, so a cached callback is never fetched again.
#[derive(Default)]
pub struct BlobCache {
    by_callback: HashMap<String, String>,
    bytes: HashMap<String, Vec<u8>>,
    total: usize,
}

/// Above this the cache forgets everything and refills from OneNote.
const BLOB_CACHE_BYTES: usize = 256 * 1024 * 1024;

impl BlobCache {
    pub fn put(&mut self, data: Vec<u8>) -> String {
        let sha = hex::encode(Sha256::digest(&data));
        if !self.bytes.contains_key(&sha) {
            if self.total + data.len() > BLOB_CACHE_BYTES {
                self.bytes.clear();
                self.by_callback.clear();
                self.total = 0;
            }
            self.total += data.len();
            self.bytes.insert(sha.clone(), data);
        }
        sha
    }

    pub fn get(&self, sha: &str) -> Option<&[u8]> {
        self.bytes.get(sha).map(Vec::as_slice)
    }

    fn by_callback(&self, callback: &str) -> Option<String> {
        self.by_callback.get(callback).filter(|sha| self.bytes.contains_key(*sha)).cloned()
    }
}

/// `pathCache` names a temporary copy of an attached file or printout that
/// OneNote makes afresh on every read: kept, no two reads of a page with a
/// printout would match and every save would look like an edit in OneNote.
const VOLATILE_ATTRIBUTES: &[&str] = &["selected", "isCurrentlyViewed", "isUnread", "pathCache"];

fn blob_kind(parent: &str) -> &'static str {
    match parent {
        "InkDrawing" | "InkWord" | "InkParagraph" | "InkLine" => "ink",
        "Image" => "image",
        "InsertedFile" => "file",
        "MediaFile" => "media",
        _ => "binary",
    }
}

pub fn sniff_format(data: &[u8]) -> &'static str {
    match data {
        [0x89, b'P', b'N', b'G', ..] => "png",
        [0xFF, 0xD8, 0xFF, ..] => "jpeg",
        [b'G', b'I', b'F', b'8', ..] => "gif",
        [b'B', b'M', ..] => "bmp",
        [b'I', b'I', 0x2A, 0x00, ..] | [b'M', b'M', 0x00, 0x2A, ..] => "tiff",
        [0x01, 0x00, 0x00, 0x00, ..] => "emf",
        [0xD7, 0xCD, 0xC6, 0x9A, ..] => "wmf",
        [b'%', b'P', b'D', b'F', ..] => "pdf",
        [b'P', b'K', 0x03, 0x04, ..] => "zip",
        [0x00, ..] => "isf",
        _ => "bin",
    }
}

fn blob_element(sha: &str, size: usize) -> Element {
    Element::new("spectra:Blob").with_attr("sha256", sha).with_attr("size", size.to_string())
}

struct Resolver<'a> {
    api: &'a dyn OneNoteApi,
    page_id: &'a str,
    cache: &'a mut BlobCache,
    blobs: BTreeMap<String, BlobInfo>,
    complete: bool,
    /// The page read once more with inline binaries, by object id: only when
    /// a callback was refused.
    inline: Option<BTreeMap<String, String>>,
}

impl Resolver<'_> {
    fn record(&mut self, sha: &str, size: usize, kind: &str) {
        let format = self.cache.get(sha).map(sniff_format).unwrap_or("bin");
        self.blobs.entry(sha.to_string()).or_insert_with(|| BlobInfo {
            sha256: sha.to_string(),
            size: size as u64,
            kind: kind.to_string(),
            format: if kind == "ink" { "isf".into() } else { format.to_string() },
        });
    }

    /// Base64 of an object as the inline read has it. A picture in an outline
    /// has no id of its own: its paragraph's (`one:OE`) names it.
    fn inline_data(&mut self, key: &str) -> Option<String> {
        if self.inline.is_none() {
            let mut found = BTreeMap::new();
            if let Ok(source) = self.api.page_content(self.page_id, PageInfo::BinaryData) {
                if let Ok(page) = xml::parse(&source) {
                    collect_inline(&page, None, &mut found);
                }
            }
            self.inline = Some(found);
        }
        self.inline.as_ref().and_then(|found| found.get(key)).cloned()
    }

    fn resolve(&mut self, element: &mut Element) {
        self.resolve_in(element, None);
    }

    fn resolve_in(&mut self, element: &mut Element, parent_id: Option<&str>) {
        let kind = blob_kind(element.local());
        let key = element.attr("objectID").or(parent_id).map(str::to_owned);
        for child in element.children.iter_mut() {
            let Node::Element(child) = child else { continue };
            if child.is_one("Data") {
                let encoded: String = child.text().chars().filter(|c| !c.is_whitespace()).collect();
                if encoded.is_empty() {
                    continue;
                }
                match base64::engine::general_purpose::STANDARD.decode(encoded.as_bytes()) {
                    Ok(data) => {
                        let size = data.len();
                        let sha = self.cache.put(data);
                        self.record(&sha, size, kind);
                        child.children = vec![Node::Element(blob_element(&sha, size))];
                    }
                    Err(_) => {
                        self.complete = false;
                        child.children = vec![Node::Element(Element::new("spectra:Blob").with_attr("unavailable", "true").with_attr("code", "undecodable"))];
                    }
                }
            } else if child.is_one("CallbackID") {
                let callback = child.attr("callbackID").unwrap_or_default().to_string();
                let decode = |encoded: String| {
                    let compact: String = encoded.chars().filter(|c| !c.is_whitespace()).collect();
                    // An empty answer is a picture OneNote has not brought down yet.
                    if compact.is_empty() {
                        return Err(OneNoteError::NotDownloaded);
                    }
                    base64::engine::general_purpose::STANDARD
                        .decode(compact.as_bytes())
                        .map_err(|_| OneNoteError::Unavailable("undecodable binary".into()))
                };
                let fetched = match self.cache.by_callback(&callback) {
                    Some(sha) => Ok(sha),
                    None => {
                        // A page read whole already carries it: the same bytes as
                        // the callback answers, without a call per stroke.
                        let prefetched = self.inline.as_ref().and_then(|found| key.as_deref().and_then(|key| found.get(key))).cloned();
                        let read = match prefetched.map(decode) {
                            Some(Ok(data)) => Ok(data),
                            _ => self.api.binary(self.page_id, &callback).and_then(decode),
                        };
                        // Refused: the inline read may still carry it (printouts do).
                        let read = match read {
                            Err(error) if kind != "ink" => match key.as_deref().and_then(|key| self.inline_data(key)) {
                                Some(encoded) => decode(encoded),
                                None => Err(error),
                            },
                            other => other,
                        };
                        read.map(|data| {
                            let sha = self.cache.put(data);
                            self.cache.by_callback.insert(callback.clone(), sha.clone());
                            sha
                        })
                    }
                };
                match fetched {
                    Ok(sha) => {
                        let size = self.cache.get(&sha).map(<[u8]>::len).unwrap_or_default();
                        self.record(&sha, size, kind);
                        *child = blob_element(&sha, size);
                    }
                    Err(error) => {
                        self.complete = false;
                        let code = match error {
                            OneNoteError::NotDownloaded | OneNoteError::NotFound => "not-downloaded",
                            ref other => other.code(),
                        };
                        *child = Element::new("spectra:Blob").with_attr("unavailable", "true").with_attr("code", code).with_attr("kind", kind);
                    }
                }
            } else {
                self.resolve_in(child, key.as_deref());
            }
        }
    }
}

/// Every object with inline `one:Data`, by its id (or its paragraph's).
fn collect_inline(element: &Element, parent_id: Option<&str>, found: &mut BTreeMap<String, String>) {
    let key = element.attr("objectID").or(parent_id);
    for child in element.elements() {
        if child.is_one("Data") {
            if let Some(key) = key {
                found.entry(key.to_owned()).or_insert_with(|| child.text());
            }
        } else {
            collect_inline(child, key, found);
        }
    }
}

/// Read one page and make it canonical. Transient OneNote states (busy,
/// closed) surface as errors; a missing binary only marks the page incomplete.
pub fn export_page(api: &dyn OneNoteApi, page_id: &str, cache: &mut BlobCache) -> Result<ExportedPage, OneNoteError> {
    export_page_fetching(api, page_id, cache, true)
}

/// `fetch`: render the page once to make OneNote download pictures it keeps
/// in the cloud. That can take minutes on a page of printouts, so only for a
/// page someone is waiting to see.
pub fn export_page_fetching(api: &dyn OneNoteApi, page_id: &str, cache: &mut BlobCache, fetch: bool) -> Result<ExportedPage, OneNoteError> {
    let exported = export_page_once(api, page_id, cache)?;
    if exported.complete || !fetch || !exported.xml.contains(r#"code="not-downloaded""#) || !fetch_missing(api, page_id) {
        return Ok(exported);
    }
    export_page_once(api, page_id, cache)
}

/// OneNote keeps some pictures and printouts in the cloud until the page is
/// shown. Rendering the page to a throwaway PDF makes it fetch them without
/// opening anything; the file is deleted at once. A page is tried at most
/// once every few minutes so an offline notebook is not rendered on every read.
fn fetch_missing(api: &dyn OneNoteApi, page_id: &str) -> bool {
    use std::sync::{Mutex, OnceLock};
    use std::time::{Duration, Instant};
    static TRIED: OnceLock<Mutex<std::collections::HashMap<String, Instant>>> = OnceLock::new();
    {
        let mut tried = TRIED.get_or_init(Default::default).lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        tried.retain(|_, at| at.elapsed() < Duration::from_secs(300));
        if tried.contains_key(page_id) {
            return false;
        }
        tried.insert(page_id.to_string(), Instant::now());
    }
    let dir = std::env::temp_dir().join("spectra-bridge-onenote");
    if std::fs::create_dir_all(&dir).is_err() {
        return false;
    }
    let path = dir.join(format!("{}.pdf", uuid::Uuid::new_v4()));
    let fetched = api.publish(page_id, &path.to_string_lossy(), super::PublishFormat::Pdf).is_ok();
    let _ = std::fs::remove_file(&path);
    fetched
}

/// Binaries not cached above which a page is read once with them inline.
const INLINE_READ_FROM: usize = 16;

fn export_page_once(api: &dyn OneNoteApi, page_id: &str, cache: &mut BlobCache) -> Result<ExportedPage, OneNoteError> {
    let source = api.page_content(page_id, PageInfo::Basic)?;
    let mut page = xml::parse(&source).map_err(|error| OneNoteError::Unavailable(error.0))?;
    if !page.is_one("Page") {
        return Err(OneNoteError::Unavailable("not a page".into()));
    }
    page.walk_mut(&mut |element| {
        for name in VOLATILE_ATTRIBUTES {
            element.remove_attr(name);
        }
    });
    let mut resolver = Resolver { api, page_id, cache, blobs: BTreeMap::new(), complete: true, inline: None };
    // Many binaries not seen yet (a page of handwriting has one per stroke):
    // one read with them inline takes seconds where a call each takes minutes.
    let mut uncached = 0;
    page.walk(&mut |element| {
        if element.is_one("CallbackID") && resolver.cache.by_callback(element.attr("callbackID").unwrap_or_default()).is_none() {
            uncached += 1;
        }
    });
    if uncached > INLINE_READ_FROM {
        resolver.inline_data("");
    }
    resolver.resolve(&mut page);
    let (blobs, complete) = (resolver.blobs.into_values().collect(), resolver.complete);
    let id = page.attr("ID").unwrap_or(page_id).to_string();
    page.walk_mut(&mut |element| {
        if element.is_one("T") {
            for child in &mut element.children {
                if let Node::Text(text) = child {
                    *text = xml::map_links(text, xml::local_link_key);
                }
            }
        }
        for (name, value) in &mut element.attrs {
            if name == "ID" || name == "objectID" {
                *value = xml::opaque_id(value);
            }
        }
        if let Some(path) = element.attr("pathSource") {
            if element.attr("preferredName").is_none() {
                if let Some(name) = path.rsplit(['/', '\\']).next().filter(|name| !name.is_empty()) {
                    element.set_attr("preferredName", name.to_owned());
                }
            }
            element.remove_attr("pathSource");
        }
    });
    Ok(ExportedPage {
        id,
        level: page.attr("pageLevel").and_then(|value| value.parse().ok()).unwrap_or(1),
        title: page.attr("name").unwrap_or_default().to_string(),
        last_modified: page.attr("lastModifiedTime").unwrap_or_default().to_string(),
        future_content: page.attr("hasFutureContent").is_some_and(|value| value == "true"),
        xml: xml::serialize(&page),
        complete,
        blobs,
    })
}

/// Compose the family package from exported pages, root first.
pub fn build_family_package(pages: &[ExportedPage], read_only: bool, cache: &BlobCache) -> Result<FamilyPackage, OneNoteError> {
    let mut blobs: BTreeMap<String, BlobInfo> = BTreeMap::new();
    for page in pages {
        for blob in &page.blobs {
            blobs.entry(blob.sha256.clone()).or_insert_with(|| blob.clone());
        }
    }
    if pages.len() + blobs.len() + 1 > MAX_ENTRIES {
        return Err(OneNoteError::Unavailable("too-large".into()));
    }
    let complete = pages.iter().all(|page| page.complete);
    let manifest = Manifest {
        package: PACKAGE_KIND.into(),
        version: PACKAGE_VERSION,
        schema: "xs2013".into(),
        complete,
        access: if read_only { "read-only" } else { "read-write" }.into(),
        title: pages.first().map(|page| page.title.clone()).unwrap_or_default(),
        pages: pages
            .iter()
            .enumerate()
            .map(|(index, page)| ManifestPage { entry: page_entry(index), level: page.level, title: page.title.clone() })
            .collect(),
        blobs: blobs.values().cloned().collect(),
    };
    let mut entries: Vec<(String, Vec<u8>, bool)> = Vec::with_capacity(pages.len() + blobs.len() + 1);
    entries.push(("manifest.json".into(), serde_json::to_vec(&manifest).expect("manifest serialises"), true));
    for (index, page) in pages.iter().enumerate() {
        entries.push((page_entry(index), page.xml.as_bytes().to_vec(), true));
    }
    for sha in blobs.keys() {
        let data = cache.get(sha).ok_or_else(|| OneNoteError::Unavailable("binary left the cache during export".into()))?;
        entries.push((format!("blobs/{sha}"), data.to_vec(), false));
    }
    let bytes = write_zip(&entries);
    let revision = hex::encode(Sha256::digest(&bytes));
    Ok(FamilyPackage { bytes, revision, complete, future_content: pages.iter().any(|page| page.future_content),
        page_times: pages.iter().map(|page| (page.id.clone(), page.last_modified.clone())).collect() })
}

pub fn page_entry(index: usize) -> String {
    format!("pages/{:03}.xml", index + 1)
}

// ---- ZIP, written by hand so the bytes depend on nothing but the content ----

const DOS_DATE_1980_01_01: u16 = (0 << 9) | (1 << 5) | 1;

pub fn write_zip(entries: &[(String, Vec<u8>, bool)]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut central = Vec::new();
    for (name, data, deflate) in entries {
        let crc = crc32fast::hash(data);
        let (method, body): (u16, Vec<u8>) = if *deflate {
            let mut encoder = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::new(6));
            encoder.write_all(data).expect("deflate in memory");
            (8, encoder.finish().expect("deflate in memory"))
        } else {
            (0, data.clone())
        };
        let offset = out.len() as u32;
        let header = |signature: u32, central: bool| {
            let mut bytes = Vec::with_capacity(46 + name.len());
            bytes.extend(signature.to_le_bytes());
            if central {
                bytes.extend(20u16.to_le_bytes()); // made by
            }
            bytes.extend(20u16.to_le_bytes()); // needed
            bytes.extend(0x0800u16.to_le_bytes()); // UTF-8 names
            bytes.extend(method.to_le_bytes());
            bytes.extend(0u16.to_le_bytes()); // time
            bytes.extend(DOS_DATE_1980_01_01.to_le_bytes());
            bytes.extend(crc.to_le_bytes());
            bytes.extend((body.len() as u32).to_le_bytes());
            bytes.extend((data.len() as u32).to_le_bytes());
            bytes.extend((name.len() as u16).to_le_bytes());
            bytes.extend(0u16.to_le_bytes()); // extra
            if central {
                bytes.extend(0u16.to_le_bytes()); // comment
                bytes.extend(0u16.to_le_bytes()); // disk
                bytes.extend(0u16.to_le_bytes()); // internal attributes
                bytes.extend(0u32.to_le_bytes()); // external attributes
                bytes.extend(offset.to_le_bytes());
            }
            bytes.extend(name.as_bytes());
            bytes
        };
        out.extend(header(0x0403_4b50, false));
        out.extend(&body);
        central.extend(header(0x0201_4b50, true));
    }
    let central_offset = out.len() as u32;
    out.extend(&central);
    out.extend(0x0605_4b50u32.to_le_bytes());
    out.extend([0u8; 4]); // disk numbers
    out.extend((entries.len() as u16).to_le_bytes());
    out.extend((entries.len() as u16).to_le_bytes());
    out.extend((central.len() as u32).to_le_bytes());
    out.extend(central_offset.to_le_bytes());
    out.extend(0u16.to_le_bytes());
    out
}

/// Read a ZIP (stored or deflated entries, no ZIP64) into entries in
/// archive order. Used for change sets the lens built.
pub fn read_zip(bytes: &[u8]) -> Result<Vec<(String, Vec<u8>)>, String> {
    let u16_at = |at: usize| bytes.get(at..at + 2).map(|b| u16::from_le_bytes([b[0], b[1]])).ok_or("truncated");
    let u32_at = |at: usize| bytes.get(at..at + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]])).ok_or("truncated");
    let end = (0..bytes.len().saturating_sub(21)).rev().find(|&at| u32_at(at) == Ok(0x0605_4b50)).ok_or("no end of archive")?;
    let count = u16_at(end + 10)? as usize;
    let mut at = u32_at(end + 16)? as usize;
    let mut entries = Vec::with_capacity(count);
    for _ in 0..count {
        if u32_at(at)? != 0x0201_4b50 {
            return Err("bad central directory".into());
        }
        let method = u16_at(at + 10)?;
        let compressed = u32_at(at + 20)? as usize;
        let size = u32_at(at + 24)? as usize;
        let name_len = u16_at(at + 28)? as usize;
        let extra_len = u16_at(at + 30)? as usize;
        let comment_len = u16_at(at + 32)? as usize;
        let local = u32_at(at + 42)? as usize;
        let name = String::from_utf8(bytes.get(at + 46..at + 46 + name_len).ok_or("truncated")?.to_vec()).map_err(|_| "bad name")?;
        at += 46 + name_len + extra_len + comment_len;
        if u32_at(local)? != 0x0403_4b50 {
            return Err("bad local header".into());
        }
        let start = local + 30 + u16_at(local + 26)? as usize + u16_at(local + 28)? as usize;
        let body = bytes.get(start..start + compressed).ok_or("truncated entry")?;
        let data = match method {
            0 => body.to_vec(),
            8 => {
                let mut data = Vec::with_capacity(size);
                flate2::read::DeflateDecoder::new(body).take(size as u64 + 1).read_to_end(&mut data).map_err(|error| error.to_string())?;
                data
            }
            other => return Err(format!("unsupported compression {other}")),
        };
        if data.len() != size {
            return Err(format!("{name}: size mismatch"));
        }
        entries.push((name, data));
    }
    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::onenote::FakeOneNote;

    fn page(id: &str, body: &str) -> String {
        format!(
            r#"<?xml version="1.0"?><one:Page xmlns:one="http://schemas.microsoft.com/office/onenote/2013/onenote" ID="{id}" name="Quadratics" pageLevel="1" lastModifiedTime="2026-11-13T10:20:34.000Z" isCurrentlyViewed="true"><one:Title><one:OE objectID="{{T}}{{1}}{{B0}}"><one:T><![CDATA[Quadratics]]></one:T></one:OE></one:Title>{body}</one:Page>"#
        )
    }

    fn fake() -> FakeOneNote {
        let fake = FakeOneNote::new("");
        let ink = base64::engine::general_purpose::STANDARD.encode([0u8, 1, 2, 3]);
        let png = base64::engine::general_purpose::STANDARD.encode([0x89, b'P', b'N', b'G', 9, 9]);
        {
            let mut state = fake.state.lock().unwrap();
            state.pages.insert("{P1}".into(), page("{P1}", &format!(
                r#"<one:InkDrawing objectID="{{I1}}{{1}}{{B0}}"><one:Position x="10" y="20" z="0"/><one:Size width="5" height="5"/><one:Data>{ink}</one:Data></one:InkDrawing><one:Image objectID="{{M1}}{{1}}{{B0}}"><one:Size width="50" height="40"/><one:CallbackID callbackID="cb-1"/></one:Image><one:Image objectID="{{M2}}{{1}}{{B0}}"><one:CallbackID callbackID="cb-missing"/></one:Image>"#
            )));
            state.pages.insert("{P2}".into(), page("{P2}", ""));
            state.binaries.insert(("{P1}".into(), "cb-1".into()), png);
        }
        fake
    }

    #[test]
    fn exports_are_canonical_and_resolve_every_binary() {
        let fake = fake();
        let mut cache = BlobCache::default();
        let exported = export_page(&fake, "{P1}", &mut cache).unwrap();
        assert!(!exported.xml.contains("isCurrentlyViewed"));
        assert!(!exported.xml.contains("cb-1"), "callback ids stay on this computer");
        assert!(exported.xml.contains(r#"<spectra:Blob code="not-downloaded" kind="image" unavailable="true"/>"#), "{}", exported.xml);
        assert!(!exported.complete);
        assert_eq!(exported.blobs.len(), 2);
        assert_eq!(exported.blobs.iter().map(|blob| blob.kind.as_str()).collect::<Vec<_>>().len(), 2);
        assert!(exported.blobs.iter().any(|blob| blob.kind == "image" && blob.format == "png"));
        assert!(exported.blobs.iter().any(|blob| blob.kind == "ink" && blob.format == "isf"));
    }

    #[test]
    fn a_refused_picture_comes_from_the_inline_read() {
        let fake = fake();
        let jpeg = base64::engine::general_purpose::STANDARD.encode([0xFF, 0xD8, 0xFF, 7]);
        let gif = base64::engine::general_purpose::STANDARD.encode(*b"GIF89a");
        {
            let mut state = fake.state.lock().unwrap();
            // A printout the callback refuses, and a picture in an outline named by its paragraph.
            state.pages.insert("{P3}".into(), page("{P3}", r#"<one:Image objectID="{M3}{1}{B0}" isPrintOut="true"><one:CallbackID callbackID="cb-3"/></one:Image><one:Outline><one:OEChildren><one:OE objectID="{O4}{1}{B0}"><one:Image><one:CallbackID callbackID="cb-4"/></one:Image></one:OE></one:OEChildren></one:Outline><one:Image objectID="{M5}{1}{B0}"><one:CallbackID callbackID="cb-5"/></one:Image>"#));
            state.inline_pages.insert("{P3}".into(), page("{P3}", &format!(r#"<one:Image objectID="{{M3}}{{1}}{{B0}}" isPrintOut="true"><one:Data>{jpeg}</one:Data></one:Image><one:Outline><one:OEChildren><one:OE objectID="{{O4}}{{1}}{{B0}}"><one:Image><one:Data>{gif}</one:Data></one:Image></one:OE></one:OEChildren></one:Outline>"#)));
        }
        let exported = export_page(&fake, "{P3}", &mut BlobCache::default()).unwrap();
        assert!(exported.blobs.iter().any(|blob| blob.format == "jpeg"));
        assert!(exported.blobs.iter().any(|blob| blob.format == "gif"));
        assert_eq!(exported.xml.matches("not-downloaded").count(), 1, "a picture neither read gives stays marked");
        assert_eq!(fake.state.lock().unwrap().calls.iter().filter(|call| call.as_str() == "get:{P3}").count(), 2, "one inline read for the page");
    }

    #[test]
    fn a_picture_left_in_the_cloud_is_fetched_by_rendering_the_page() {
        let fake = fake();
        let png = base64::engine::general_purpose::STANDARD.encode([0x89, b'P', b'N', b'G', 6]);
        {
            let mut state = fake.state.lock().unwrap();
            state.pages.insert("{P6}".into(), page("{P6}", r#"<one:Image objectID="{M6}{1}{B0}"><one:CallbackID callbackID="cb-6"/></one:Image>"#));
            state.downloads.insert(("{P6}".into(), "cb-6".into()), png);
        }
        let exported = export_page(&fake, "{P6}", &mut BlobCache::default()).unwrap();
        assert!(exported.complete, "{}", exported.xml);
        assert!(exported.blobs.iter().any(|blob| blob.format == "png"));
        // Tried once: a page that still cannot fetch is not rendered on every read.
        fake.state.lock().unwrap().pages.insert("{P6}".into(), page("{P6}", r#"<one:Image objectID="{M7}{1}{B0}"><one:CallbackID callbackID="cb-7"/></one:Image>"#));
        let again = export_page(&fake, "{P6}", &mut BlobCache::default()).unwrap();
        assert!(!again.complete);
        assert_eq!(fake.state.lock().unwrap().calls.iter().filter(|call| call.starts_with("publish:")).count(), 1);
    }

    #[test]
    fn an_empty_binary_is_not_a_picture() {
        let fake = fake();
        {
            let mut state = fake.state.lock().unwrap();
            state.pages.insert("{P8}".into(), page("{P8}", r#"<one:Image objectID="{M8}{1}{B0}"><one:CallbackID callbackID="cb-8"/></one:Image>"#));
            state.binaries.insert(("{P8}".into(), "cb-8".into()), String::new());
        }
        let exported = export_page(&fake, "{P8}", &mut BlobCache::default()).unwrap();
        assert!(!exported.complete);
        assert!(exported.blobs.is_empty());
        assert!(exported.xml.contains(r#"code="not-downloaded""#), "{}", exported.xml);
    }

    #[test]
    fn the_same_family_always_gives_the_same_bytes() {
        let fake = fake();
        let mut first_cache = BlobCache::default();
        let first: Vec<_> = ["{P1}", "{P2}"].iter().map(|id| export_page(&fake, id, &mut first_cache).unwrap()).collect();
        let a = build_family_package(&first, false, &first_cache).unwrap();
        let mut second_cache = BlobCache::default();
        let second: Vec<_> = ["{P1}", "{P2}"].iter().map(|id| export_page(&fake, id, &mut second_cache).unwrap()).collect();
        let b = build_family_package(&second, false, &second_cache).unwrap();
        assert_eq!(a.bytes, b.bytes);
        assert_eq!(a.revision, b.revision);
        assert!(!a.complete);

        let entries = read_zip(&a.bytes).unwrap();
        let names: Vec<_> = entries.iter().map(|(name, _)| name.as_str()).collect();
        assert_eq!(&names[..3], &["manifest.json", "pages/001.xml", "pages/002.xml"]);
        assert!(names[3..].iter().all(|name| name.starts_with("blobs/")));
        let manifest: Manifest = serde_json::from_slice(&entries[0].1).unwrap();
        assert_eq!(manifest.package, PACKAGE_KIND);
        assert_eq!(manifest.pages.len(), 2);
        assert_eq!(manifest.blobs.len(), 2);
    }

    #[test]
    fn zip_round_trips_stored_and_deflated_entries() {
        let entries = vec![("a.json".to_string(), b"{\"x\":1}".to_vec(), true), ("blobs/b".to_string(), vec![1, 2, 3], false)];
        let bytes = write_zip(&entries);
        let read = read_zip(&bytes).unwrap();
        assert_eq!(read, vec![("a.json".to_string(), b"{\"x\":1}".to_vec()), ("blobs/b".to_string(), vec![1, 2, 3])]);
    }
}
