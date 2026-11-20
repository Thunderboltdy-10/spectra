//! Ink write spike against the scratch notebook "Spectra Test" only (S-4/S-5).
//! Writes strokes Spectra encoded, reads them back, then moves, resizes and
//! deletes one, to learn what an ink change set may send. Prints outcomes only.
//!
//!   npx tsx .spectra-local/ink-spike/make.ts      (writes pen.isf, hl.isf)
//!   cargo run -p spectra-bridge-core --example onenote_ink_spike

#[cfg(windows)]
fn main() {
    use base64::Engine;
    use spectra_bridge_core::onenote::com::ComOneNote;
    use spectra_bridge_core::onenote::hierarchy::ole_date;
    use spectra_bridge_core::onenote::{CreateKind, Hierarchy, OneNoteApi, PageInfo, Scope};

    const NOTEBOOK: &str = "Spectra Test";
    const NS: &str = "http://schemas.microsoft.com/office/onenote/2013/onenote";
    let spike = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../.spectra-local/ink-spike");
    let pen = std::fs::read(spike.join("pen.isf")).expect("run make.ts first");
    let highlighter = std::fs::read(spike.join("hl.isf")).expect("run make.ts first");
    let b64 = |bytes: &[u8]| base64::engine::general_purpose::STANDARD.encode(bytes);

    let (onenote, _thread) = ComOneNote::start();
    onenote.launch().expect("connect");
    let all = Hierarchy::parse(&onenote.hierarchy("", Scope::Notebooks).unwrap()).unwrap();
    let notebook_id = match all.notebooks.iter().find(|notebook| notebook.name == NOTEBOOK) {
        Some(notebook) => notebook.id.clone(),
        None => {
            let home = std::env::var("USERPROFILE").unwrap();
            let path = format!(r"{home}\Documents\OneNote Notebooks\{NOTEBOOK}");
            std::fs::create_dir_all(&path).unwrap();
            onenote.open_hierarchy(&path, "", CreateKind::Notebook).expect("create scratch notebook")
        }
    };
    let section_id = onenote.open_hierarchy("Scratch.one", &notebook_id, CreateKind::Section).expect("scratch section");
    let guard = |page: &str| {
        let xml = onenote.hierarchy(page, Scope::SelfOnly).unwrap();
        ole_date(&Hierarchy::parse(&xml).unwrap().loose_pages[0].last_modified).unwrap()
    };
    let page = onenote.create_page(&section_id).expect("create page");
    let wrap = |body: &str| format!(r#"<?xml version="1.0"?><one:Page xmlns:one="{NS}" ID="{page}">{body}</one:Page>"#);
    let ink_ids = |xml: &str| -> Vec<(String, String)> {
        xml.match_indices("<one:InkDrawing ").map(|(at, _)| {
            let rest = &xml[at..];
            let end = rest.find("</one:InkDrawing>").map(|end| end + 17).unwrap_or(rest.len());
            let element = &rest[..end];
            let id = element.split("objectID=\"").nth(1).and_then(|tail| tail.split('"').next()).unwrap_or("").to_string();
            (id, element.to_string())
        }).collect()
    };
    let attr = |element: &str, tag: &str, name: &str| -> Option<f64> {
        let at = element.find(&format!("<one:{tag} "))?;
        element[at..].split(&format!("{name}=\"")).nth(1)?.split('"').next()?.parse().ok()
    };

    // 1. Write two strokes with Position and Size, as the lens will.
    let body = format!(
        r#"<one:Title><one:OE><one:T><![CDATA[Ink spike]]></one:T></one:OE></one:Title><one:InkDrawing><one:Position x="100" y="170" z="0"/><one:Size width="237" height="60"/><one:Data>{}</one:Data></one:InkDrawing><one:InkDrawing><one:Position x="100" y="230" z="1"/><one:Size width="237" height="60"/><one:Data>{}</one:Data></one:InkDrawing>"#,
        b64(&pen),
        b64(&highlighter)
    );
    println!("write strokes: {:?}", onenote.update_page(&wrap(&body), Some(guard(&page))));
    std::thread::sleep(std::time::Duration::from_millis(1200));
    let xml = onenote.page_content(&page, PageInfo::Basic).unwrap();
    let strokes = ink_ids(&xml);
    println!("read back: {} ink drawings", strokes.len());
    for (index, (_, element)) in strokes.iter().enumerate() {
        println!(
            "  stroke {index}: position ({:?}, {:?}) size ({:?}, {:?}) callback {}",
            attr(element, "Position", "x"), attr(element, "Position", "y"),
            attr(element, "Size", "width"), attr(element, "Size", "height"),
            element.contains("callbackID"),
        );
        if let Some(callback) = element.split("callbackID=\"").nth(1).and_then(|tail| tail.split('"').next()) {
            if let Ok(data) = onenote.binary(&page, callback) {
                let bytes = base64::engine::general_purpose::STANDARD.decode(data.split_whitespace().collect::<String>()).unwrap_or_default();
                std::fs::write(spike.join(format!("readback-{index}.isf")), &bytes).unwrap();
                println!("  stroke {index}: {} bytes back (sent {})", bytes.len(), if index == 0 { pen.len() } else { highlighter.len() });
            }
        }
    }
    let Some((first, _)) = strokes.first().cloned() else { return };

    // 2. Move: Position only, no data.
    let moved = format!(r#"<one:InkDrawing objectID="{first}"><one:Position x="160" y="300" z="0"/></one:InkDrawing>"#);
    println!("move by position only: {:?}", onenote.update_page(&wrap(&moved), Some(guard(&page))));
    std::thread::sleep(std::time::Duration::from_millis(800));
    let after = onenote.page_content(&page, PageInfo::Basic).unwrap();
    let element = ink_ids(&after).into_iter().find(|(id, _)| *id == first).map(|(_, element)| element).unwrap_or_default();
    println!("  now at ({:?}, {:?}), same id: {}", attr(&element, "Position", "x"), attr(&element, "Position", "y"), !element.is_empty());

    // 3. Resize: Position and Size, no data.
    let resized = format!(r#"<one:InkDrawing objectID="{first}"><one:Position x="160" y="300" z="0"/><one:Size width="474" height="120"/></one:InkDrawing>"#);
    println!("resize by size: {:?}", onenote.update_page(&wrap(&resized), Some(guard(&page))));
    std::thread::sleep(std::time::Duration::from_millis(800));
    let after = onenote.page_content(&page, PageInfo::Basic).unwrap();
    let element = ink_ids(&after).into_iter().find(|(id, _)| *id == first).map(|(_, element)| element).unwrap_or_default();
    println!("  now size ({:?}, {:?})", attr(&element, "Size", "width"), attr(&element, "Size", "height"));
    if let Some(callback) = element.split("callbackID=\"").nth(1).and_then(|tail| tail.split('"').next()) {
        let bytes = base64::engine::general_purpose::STANDARD.decode(onenote.binary(&page, callback).unwrap_or_default().split_whitespace().collect::<String>()).unwrap_or_default();
        std::fs::write(spike.join("readback-resized.isf"), &bytes).unwrap();
    }

    // 4. Replace one stroke's data in place (recolour = new ISF, same id).
    let replaced = format!(r#"<one:InkDrawing objectID="{first}"><one:Position x="160" y="300" z="0"/><one:Size width="474" height="120"/><one:Data>{}</one:Data></one:InkDrawing>"#, b64(&highlighter));
    println!("replace data in place: {:?}", onenote.update_page(&wrap(&replaced), Some(guard(&page))));
    std::thread::sleep(std::time::Duration::from_millis(800));
    let after = onenote.page_content(&page, PageInfo::Basic).unwrap();
    println!("  ink drawings now {}, first id kept: {}", ink_ids(&after).len(), ink_ids(&after).iter().any(|(id, _)| *id == first));
    let element = ink_ids(&after).into_iter().find(|(id, _)| *id == first).map(|(_, element)| element).unwrap_or_default();
    println!("  now at ({:?}, {:?}) size ({:?}, {:?})", attr(&element, "Position", "x"), attr(&element, "Position", "y"), attr(&element, "Size", "width"), attr(&element, "Size", "height"));
    if let Some(callback) = element.split("callbackID=\"").nth(1).and_then(|tail| tail.split('"').next()) {
        let bytes = base64::engine::general_purpose::STANDARD.decode(onenote.binary(&page, callback).unwrap_or_default().split_whitespace().collect::<String>()).unwrap_or_default();
        std::fs::write(spike.join("readback-replaced.isf"), &bytes).unwrap();
    }

    // 5. Delete the stroke by object id.
    println!("delete stroke: {:?}", onenote.delete_page_object(&page, &first, Some(guard(&page))));
    let after = onenote.page_content(&page, PageInfo::Basic).unwrap();
    println!("  ink drawings left {}", ink_ids(&after).len());

    // 6. Clean up into the recycle bin.
    println!("delete page: {:?}", onenote.delete_hierarchy(&page, None));
}

#[cfg(not(windows))]
fn main() {}
