//! Read-only probe of the OneNote provider core against the real OneNote.
//! Prints counts and timings only: no names, ids or content.
//!
//!   cargo run -p spectra-bridge-core --example onenote_probe

#[cfg(windows)]
fn main() {
    use spectra_bridge_core::onenote::com::ComOneNote;
    use spectra_bridge_core::onenote::package::{build_family_package, export_page, BlobCache};
    use spectra_bridge_core::onenote::{Hierarchy, OneNoteApi, Scope};
    use std::time::Instant;

    let (onenote, _thread) = ComOneNote::start();
    println!("running before: {}", onenote.is_running());
    let started = Instant::now();
    onenote.launch().expect("connect to OneNote");
    println!("connect: {} ms", started.elapsed().as_millis());

    let started = Instant::now();
    let xml = onenote.hierarchy("", Scope::Pages).expect("hierarchy");
    let read_ms = started.elapsed().as_millis();
    let hierarchy = Hierarchy::parse(&xml).expect("parse");
    let families: usize = (0..hierarchy.sections.len()).map(|index| hierarchy.families(index).len()).sum();
    let read_only = hierarchy.sections.iter().filter(|section| section.read_only).count();
    let not_downloaded = hierarchy.sections.iter().filter(|section| !section.all_pages_available).count();
    println!(
        "hierarchy: {read_ms} ms, {} chars, {} notebooks, {} sections ({read_only} read-only, {not_downloaded} not fully downloaded), {} pages, {families} families",
        xml.len(),
        hierarchy.notebooks.len(),
        hierarchy.sections.len(),
        hierarchy.page_count()
    );

    // Binary availability across the 40 most recently modified pages.
    let mut recent: Vec<_> = hierarchy.sections.iter().flat_map(|section| section.pages.iter()).collect();
    recent.sort_by(|a, b| b.last_modified.cmp(&a.last_modified));
    let (mut pages_with, mut ok, mut total, mut ink) = (0, 0, 0, 0);
    let binaries_started = Instant::now();
    let mut errors = std::collections::BTreeMap::<String, usize>::new();
    for page in recent.iter().take(40) {
        let Ok(raw) = onenote.page_content(&page.id, spectra_bridge_core::onenote::PageInfo::Basic) else { continue };
        ink += raw.matches("<one:InkDrawing").count();
        let callbacks: Vec<_> = raw.split("callbackID=\"").skip(1).filter_map(|rest| rest.split('"').next()).collect();
        if !callbacks.is_empty() { pages_with += 1; }
        for callback in callbacks {
            total += 1;
            match onenote.binary(&page.id, callback) {
                Ok(_) => ok += 1,
                Err(error) => *errors.entry(format!("{error:?}")).or_default() += 1,
            }
        }
    }
    println!("binary reads: {} ms", binaries_started.elapsed().as_millis());
    println!("recent 40 pages: {pages_with} with binaries, {ok}/{total} available, {ink} ink drawings, errors {errors:?}");

    // Determinism on the most recently modified family: export twice, compare.
    let newest = (0..hierarchy.sections.len())
        .flat_map(|index| hierarchy.families(index))
        .max_by(|a, b| a.pages.iter().map(|p| &p.last_modified).max().cmp(&b.pages.iter().map(|p| &p.last_modified).max()));
    if let Some(family) = newest {
        let read_only = hierarchy.sections[family.section].read_only;
        for page in &family.pages {
            let raw = onenote.page_content(&page.id, spectra_bridge_core::onenote::PageInfo::Basic).expect("page");
            if let Some(callback) = raw.split("callbackID=\"").nth(1).and_then(|rest| rest.split('"').next()) {
                match onenote.binary(&page.id, callback) {
                    Ok(data) => println!("binary: {} chars, starts {:?}", data.len(), data.chars().take(8).collect::<String>().len()),
                    Err(error) => {
                        println!("binary error: {error:?}");
                        println!("sync: {:?}", onenote.sync_hierarchy(&page.id));
                        std::thread::sleep(std::time::Duration::from_secs(5));
                        println!("binary after sync: {:?}", onenote.binary(&page.id, callback).map(|data| data.len()));
                        let total = raw.matches("callbackID=").count();
                        let mut ok = 0;
                        for other in raw.split("callbackID=\"").skip(1).filter_map(|rest| rest.split('"').next()) {
                            if onenote.binary(&page.id, other).is_ok() { ok += 1; }
                        }
                        println!("page binaries available: {ok}/{total}");
                    }
                }
                break;
            }
        }
        let mut revisions = Vec::new();
        for attempt in 0..2 {
            let mut cache = BlobCache::default();
            let started = Instant::now();
            let pages: Vec<_> = family.pages.iter().map(|page| export_page(&onenote, &page.id, &mut cache).expect("export")).collect();
            let package = build_family_package(&pages, read_only, &cache).expect("package");
            println!(
                "export {attempt}: {} ms, {} pages, {} bytes, {} blobs, complete {}",
                started.elapsed().as_millis(),
                pages.len(),
                package.bytes.len(),
                pages.iter().map(|page| page.blobs.len()).sum::<usize>(),
                package.complete
            );
            if attempt == 0 {
                let mut codes = std::collections::BTreeMap::<String, usize>::new();
                for page in &pages {
                    for part in page.xml.split("<spectra:Blob ").skip(1) {
                        let code = part.split("code=\"").nth(1).and_then(|rest| rest.split('"').next()).unwrap_or("available");
                        *codes.entry(code.to_string()).or_default() += 1;
                    }
                }
                let count = |tag: &str| pages.iter().map(|page| page.xml.matches(tag).count()).sum::<usize>();
                println!("objects: {} outlines, {} images, {} ink drawings, {} files; blobs by outcome {codes:?}", count("<one:Outline"), count("<one:Image"), count("<one:InkDrawing"), count("<one:InsertedFile"));
            }
            revisions.push(package.revision);
        }
        println!("deterministic: {}", revisions[0] == revisions[1]);
    }
}

#[cfg(not(windows))]
fn main() {}
