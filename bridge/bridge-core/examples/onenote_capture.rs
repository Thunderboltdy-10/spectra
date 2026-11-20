//! Read-only capture of real family packages for local lens validation.
//! Writes the N most recently modified families that hold ink into
//! `.spectra-local/onenote-private/families/` (gitignored, never committed)
//! and prints counts only: no names, ids or content.
//!
//!   cargo run -p spectra-bridge-core --example onenote_capture -- 6

#[cfg(windows)]
fn main() {
    use spectra_bridge_core::onenote::com::ComOneNote;
    use spectra_bridge_core::onenote::package::{build_family_package, export_page, BlobCache};
    use spectra_bridge_core::onenote::{Hierarchy, OneNoteApi, Scope};

    let wanted: usize = std::env::args().nth(1).and_then(|value| value.parse().ok()).unwrap_or(6);
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../.spectra-local/onenote-private/families");
    std::fs::create_dir_all(&root).expect("private capture folder");

    let (onenote, _thread) = ComOneNote::start();
    onenote.launch().expect("connect to OneNote");
    let hierarchy = Hierarchy::parse(&onenote.hierarchy("", Scope::Pages).expect("hierarchy")).expect("parse");
    let mut families: Vec<_> = (0..hierarchy.sections.len())
        .filter(|&index| !hierarchy.sections[index].locked)
        .flat_map(|index| hierarchy.families(index))
        .collect();
    families.sort_by(|a, b| {
        let newest = |family: &spectra_bridge_core::onenote::hierarchy::Family| family.pages.iter().map(|page| page.last_modified.clone()).max();
        newest(b).cmp(&newest(a))
    });
    let mut written = 0;
    let mut cache = BlobCache::default();
    for family in families {
        if written >= wanted {
            break;
        }
        let Ok(pages) = family.pages.iter().map(|page| export_page(&onenote, &page.id, &mut cache)).collect::<Result<Vec<_>, _>>() else { continue };
        let ink: usize = pages.iter().map(|page| page.xml.matches("<one:InkDrawing").count()).sum();
        if ink == 0 {
            continue;
        }
        let Ok(package) = build_family_package(&pages, hierarchy.sections[family.section].read_only, &cache) else { continue };
        written += 1;
        std::fs::write(root.join(format!("{written:03}.onepage")), &package.bytes).expect("write capture");
        let count = |tag: &str| pages.iter().map(|page| page.xml.matches(tag).count()).sum::<usize>();
        println!(
            "family {written}: {} pages, {} bytes, {ink} ink drawings, {} outlines, {} images, complete {}",
            pages.len(),
            package.bytes.len(),
            count("<one:Outline"),
            count("<one:Image"),
            package.complete
        );
    }
    println!("captured {written} families");
}

#[cfg(not(windows))]
fn main() {}
