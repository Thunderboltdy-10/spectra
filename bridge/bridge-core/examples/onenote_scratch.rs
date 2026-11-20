//! Write spike against the scratch notebook "Spectra Test" only. Creates the
//! notebook under Documents\OneNote Notebooks if it is missing. Never touches
//! any other notebook. Prints outcomes only.
//!
//!   cargo run -p spectra-bridge-core --example onenote_scratch

#[cfg(windows)]
fn main() {
    use spectra_bridge_core::onenote::com::ComOneNote;
    use spectra_bridge_core::onenote::hierarchy::ole_date;
    use spectra_bridge_core::onenote::{CreateKind, Hierarchy, OneNoteApi, Scope};

    const NOTEBOOK: &str = "Spectra Test";
    const NS: &str = "http://schemas.microsoft.com/office/onenote/2013/onenote";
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
    println!("scratch section ready");

    let page_time = |page: &str| {
        let xml = onenote.hierarchy(page, Scope::SelfOnly).unwrap();
        Hierarchy::parse(&xml).unwrap().loose_pages[0].last_modified.clone()
    };

    // 1. Create a page and give it content without a guard.
    let page = onenote.create_page(&section_id).expect("create page");
    let body = |text: &str| format!(r#"<?xml version="1.0"?><one:Page xmlns:one="{NS}" ID="{page}"><one:Title><one:OE><one:T><![CDATA[Guard test]]></one:T></one:OE></one:Title><one:Outline><one:OEChildren><one:OE><one:T><![CDATA[{text}]]></one:T></one:OE></one:OEChildren></one:Outline></one:Page>"#);
    println!("unguarded update: {:?}", onenote.update_page(&body("one"), None));
    std::thread::sleep(std::time::Duration::from_millis(1500));

    // 2. Which DATE matches lastModifiedTime: UTC, or local time?
    let iso = page_time(&page);
    let utc = ole_date(&iso).unwrap();
    let offset_minutes = {
        // Local offset from the system clock, via the C runtime's view of time.
        let output = std::process::Command::new("powershell").args(["-NoProfile", "-Command", "[int]([TimeZoneInfo]::Local.GetUtcOffset([DateTime]::UtcNow).TotalMinutes)"]).output().unwrap();
        String::from_utf8_lossy(&output.stdout).trim().parse::<i32>().unwrap_or(0)
    };
    let local = utc + f64::from(offset_minutes) / 1440.0;
    println!("local offset: {offset_minutes} min");
    println!("stale guard (one hour off): {:?}", onenote.update_page(&body("stale"), Some(utc - 1.0 / 24.0)));
    println!("utc guard: {:?}", onenote.update_page(&body("utc"), Some(utc)));
    std::thread::sleep(std::time::Duration::from_millis(1500));
    let iso = page_time(&page);
    let utc = ole_date(&iso).unwrap();
    println!("local guard: {:?}", onenote.update_page(&body("local"), Some(utc + f64::from(offset_minutes) / 1440.0)));
    let _ = local;

    // 3. Placement: a second page, made a sub-page right after the first.
    let second = onenote.create_page(&section_id).expect("second page");
    let placed = spectra_bridge_core::onenote::apply::place_page(&onenote, &section_id, &second, &page, 2);
    let section = Hierarchy::parse(&onenote.hierarchy(&section_id, Scope::Pages).unwrap()).unwrap();
    let pages = &section.sections[0].pages;
    let at = pages.iter().position(|p| p.id == page).unwrap();
    println!("place as sub-page: {placed:?}; next page is it: {}, level {}", pages.get(at + 1).is_some_and(|p| p.id == second), pages.get(at + 1).map(|p| p.level).unwrap_or(0));

    // 4. Clean up into the recycle bin.
    println!("delete pages: {:?} {:?}", onenote.delete_hierarchy(&second, None), onenote.delete_hierarchy(&page, None));
}

#[cfg(not(windows))]
fn main() {}
