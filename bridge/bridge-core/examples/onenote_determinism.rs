//! Exports one page family twice and says whether the two packages match.
//! Prints counts and hashes only: no names, ids or content.
//!
//!   cargo run -p spectra-bridge-core --example onenote_determinism -- "<page name>" [index]

#[cfg(windows)]
fn main() {
    use spectra_bridge_core::onenote::com::ComOneNote;
    use spectra_bridge_core::onenote::package::{build_family_package, export_page, BlobCache};
    use spectra_bridge_core::onenote::{Hierarchy, OneNoteApi, Scope};

    let name = std::env::args().nth(1).expect("page name");
    let index: usize = std::env::args().nth(2).and_then(|value| value.parse().ok()).unwrap_or(0);
    let (onenote, _thread) = ComOneNote::start();
    onenote.launch().expect("connect to OneNote");
    let hierarchy = Hierarchy::parse(&onenote.hierarchy("", Scope::Pages).expect("hierarchy")).expect("parse");
    let family = (0..hierarchy.sections.len())
        .flat_map(|section| hierarchy.families(section))
        .filter(|family| family.pages.first().is_some_and(|page| page.name == name))
        .nth(index)
        .expect("family");
    let read_only = hierarchy.sections[family.section].read_only;
    let mut runs = Vec::new();
    // The second run keeps the first run's blob cache, as the Bridge does.
    let mut cache = BlobCache::default();
    for run in 0..2 {
        let started = std::time::Instant::now();
        let pages: Vec<_> = family.pages.iter().map(|page| export_page(&onenote, &page.id, &mut cache).expect("export")).collect();
        let package = build_family_package(&pages, read_only, &cache).expect("package");
        println!(
            "run {run}: {} pages, {} bytes, complete {}, {} ms, revision {}",
            pages.len(),
            package.bytes.len(),
            package.complete,
            started.elapsed().as_millis(),
            &package.revision[..12]
        );
        runs.push(pages);
    }
    for (page, (a, b)) in runs[0].iter().zip(runs[1].iter()).enumerate() {
        if a.xml != b.xml {
            let differing = a.xml.lines().zip(b.xml.lines()).filter(|(x, y)| x != y).count();
            let (la, lb) = (a.xml.len(), b.xml.len());
            // Where the first difference is, as a byte offset and the element kind around it.
            let at = a.xml.bytes().zip(b.xml.bytes()).position(|(x, y)| x != y).unwrap_or(la.min(lb));
            let open = a.xml[..at].rfind('<').map(|start| a.xml[start..].split(|c: char| c.is_whitespace() || c == '>').next().unwrap_or("").to_owned()).unwrap_or_default();
            let attr = a.xml[..at].rsplit(' ').next().unwrap_or("").split('=').next().unwrap_or("").to_owned();
            println!("page {page}: xml differs ({differing} lines, {la} vs {lb} bytes), first at {at} in {open} attr {attr}");
        }
    }
}

#[cfg(not(windows))]
fn main() {}
