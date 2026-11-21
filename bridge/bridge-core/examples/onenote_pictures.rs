//! Read-only check of how many pictures an export brings across, against the
//! real OneNote. Prints counts only: no names, ids or content.
//!
//!   cargo run -p spectra-bridge-core --example onenote_pictures

#[cfg(windows)]
fn main() {
    use spectra_bridge_core::onenote::com::ComOneNote;
    use spectra_bridge_core::onenote::package::{export_page, BlobCache};
    use spectra_bridge_core::onenote::{Hierarchy, OneNoteApi, PageInfo, Scope};
    use std::collections::BTreeMap;

    let (onenote, _thread) = ComOneNote::start();
    onenote.launch().expect("connect to OneNote");
    let xml = onenote.hierarchy("", Scope::Pages).expect("hierarchy");
    let hierarchy = Hierarchy::parse(&xml).expect("parse");
    let mut recent: Vec<_> = hierarchy.sections.iter().flat_map(|section| section.pages.iter()).collect();
    recent.sort_by(|a, b| b.last_modified.cmp(&a.last_modified));
    let take: usize = std::env::args().nth(1).and_then(|n| n.parse().ok()).unwrap_or(40);
    let (mut complete, mut pages) = (0, 0);
    let mut outcomes = BTreeMap::<String, usize>::new();
    let mut inline = BTreeMap::<&str, usize>::new();
    for page in recent.iter().take(take) {
        let mut cache = BlobCache::default();
        let Ok(exported) = export_page(&onenote, &page.id, &mut cache) else {
            *outcomes.entry("export-error".into()).or_default() += 1;
            continue;
        };
        pages += 1;
        if exported.complete {
            complete += 1;
            continue;
        }
        for part in exported.xml.split("<spectra:Blob ").skip(1) {
            let code = part.split("code=\"").nth(1).and_then(|rest| rest.split('"').next()).unwrap_or("available");
            let kind = part.split("kind=\"").nth(1).and_then(|rest| rest.split('"').next()).unwrap_or("-");
            *outcomes.entry(format!("{code}/{kind}")).or_default() += 1;
        }
        // What the full read carries for the same page.
        match onenote.page_content(&page.id, PageInfo::BinaryData) {
            Ok(full) => {
                *inline.entry("data elements").or_default() += full.matches("<one:Data").count();
                *inline.entry("callbacks left").or_default() += full.matches("callbackID=").count();
            }
            Err(_) => *inline.entry("read failed").or_default() += 1,
        }
    }
    println!("{pages} pages exported, {complete} complete");
    // With "sync": ask OneNote to sync each incomplete page, then read again.
    let mode = std::env::args().nth(2).unwrap_or_default();
    if mode == "sync" || mode == "publish" {
        let incomplete: Vec<_> = recent
            .iter()
            .take(take)
            .filter(|page| {
                let mut cache = BlobCache::default();
                export_page(&onenote, &page.id, &mut cache).map(|exported| !exported.complete).unwrap_or(false)
            })
            .collect();
        let section_ids: std::collections::BTreeSet<_> = hierarchy
            .sections
            .iter()
            .filter(|section| section.pages.iter().any(|page| incomplete.iter().any(|other| other.id == page.id)))
            .map(|section| section.id.clone())
            .collect();
        if mode == "publish" {
            // Render each page to a private, throwaway file; only counts are kept.
            let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../.spectra-local/onenote-private/publish-probe");
            std::fs::create_dir_all(&dir).expect("probe dir");
            let dir = std::fs::canonicalize(&dir).expect("probe dir");
            let dir = std::path::PathBuf::from(dir.to_string_lossy().trim_start_matches(r"\?\").to_string());
            let format = if std::env::args().nth(3).as_deref() == Some("pdf") { spectra_bridge_core::onenote::PublishFormat::Pdf } else { spectra_bridge_core::onenote::PublishFormat::Mhtml };
            let mut published = BTreeMap::<String, usize>::new();
            for (index, page) in incomplete.iter().enumerate() {
                let path = dir.join(format!("p{index}.{}", if format == spectra_bridge_core::onenote::PublishFormat::Pdf { "pdf" } else { "mht" }));
                let _ = std::fs::remove_file(&path);
                let started = std::time::Instant::now();
                let outcome = match onenote.publish(&page.id, &path.to_string_lossy(), format) {
                    Ok(()) => "ok".to_string(),
                    Err(error) => format!("{error:?}").chars().take(40).collect(),
                };
                *published.entry(outcome).or_default() += 1;
                println!("publish took {} ms, wrote {} bytes", started.elapsed().as_millis(), std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0));
                let _ = std::fs::remove_file(&path);
            }
            println!("publish outcomes: {published:?}");
        } else {
            for page in &incomplete {
                let _ = onenote.sync_hierarchy(&page.id);
            }
            for id in &section_ids {
                let _ = onenote.sync_hierarchy(id);
            }
        }
        for wait in [5u64, 15, 30] {
            std::thread::sleep(std::time::Duration::from_secs(wait));
            let mut missing = 0;
            for page in &incomplete {
                let mut cache = BlobCache::default();
                if let Ok(exported) = export_page(&onenote, &page.id, &mut cache) {
                    missing += exported.xml.matches("unavailable=\"true\"").count();
                }
            }
            println!("after {mode} +{wait}s: {} incomplete pages, {missing} blobs still missing", incomplete.len());
        }
    }
    println!("blobs on incomplete pages by outcome: {outcomes:?}");
    println!("full read on incomplete pages: {inline:?}");
}

#[cfg(not(windows))]
fn main() {}
