//! OneNote's hierarchy (`GetHierarchy(…, hsPages)`) as the provider sees it:
//! live sections in document order, each with its live pages, and pages
//! grouped into families.
//!
//! Recycle bins, deleted pages and the section groups that hold them are
//! never reported. Attribute names are the measured ones (spike runs 1–2);
//! missing attributes take their defaults.

use sha2::{Digest, Sha256};

use super::xml::{self, Element, XmlError};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NotebookNode {
    pub id: String,
    pub name: String,
    /// The SharePoint/OneDrive URL of a cloud notebook, or its folder on this computer.
    pub path: String,
}

impl NotebookNode {
    pub fn is_cloud(&self) -> bool {
        self.path.starts_with("https://")
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SectionNode {
    pub id: String,
    pub name: String,
    /// Index into `Hierarchy::notebooks`; absent when the read started below a notebook.
    pub notebook: Option<usize>,
    /// Names of the section groups between the notebook and this section.
    pub groups: Vec<String>,
    pub read_only: bool,
    pub all_pages_available: bool,
    /// Password-protected and not unlocked: its pages cannot be read.
    pub locked: bool,
    pub last_modified: String,
    pub pages: Vec<PageNode>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PageNode {
    pub id: String,
    pub name: String,
    pub last_modified: String,
    pub level: u32,
    /// Index among the section's live pages.
    pub order: u32,
    pub future_content: bool,
    pub currently_viewed: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Hierarchy {
    pub notebooks: Vec<NotebookNode>,
    pub sections: Vec<SectionNode>,
    /// Pages read under a page root (`GetHierarchy(pageId, hsSelf)`), with no section.
    pub loose_pages: Vec<PageNode>,
}

/// A top-level page and the deeper pages that follow it: one board.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Family {
    pub section: usize,
    pub pages: Vec<PageNode>,
}

impl Family {
    pub fn root(&self) -> &PageNode {
        &self.pages[0]
    }

    /// Changes whenever anything the family package depends on in the
    /// hierarchy changes: a member's content time, title, level or the
    /// membership itself. Cheap: no page is read.
    pub fn change_token(&self) -> String {
        let mut hash = Sha256::new();
        for page in &self.pages {
            hash.update(page.id.as_bytes());
            hash.update([0]);
            hash.update(page.last_modified.as_bytes());
            hash.update([0]);
            hash.update(page.level.to_le_bytes());
            hash.update(page.name.as_bytes());
            hash.update([1]);
        }
        hex::encode(&hash.finalize()[..16])
    }

    pub fn future_content(&self) -> bool {
        self.pages.iter().any(|page| page.future_content)
    }

    pub fn being_viewed(&self) -> bool {
        self.pages.iter().any(|page| page.currently_viewed)
    }

    pub fn contains(&self, page_id: &str) -> bool {
        self.pages.iter().any(|page| page.id == page_id)
    }
}

fn flag(element: &Element, name: &str, default: bool) -> bool {
    match element.attr(name) {
        Some(value) => value.eq_ignore_ascii_case("true"),
        None => default,
    }
}

fn page_node(element: &Element, order: u32) -> PageNode {
    PageNode {
        id: element.attr("ID").unwrap_or_default().to_string(),
        name: element.attr("name").unwrap_or_default().to_string(),
        last_modified: element.attr("lastModifiedTime").unwrap_or_default().to_string(),
        level: element.attr("pageLevel").and_then(|value| value.parse().ok()).unwrap_or(1).max(1),
        order,
        future_content: flag(element, "hasFutureContent", false),
        currently_viewed: flag(element, "isCurrentlyViewed", false),
    }
}

impl Hierarchy {
    pub fn parse(source: &str) -> Result<Self, XmlError> {
        let root = xml::parse(source)?;
        let mut hierarchy = Hierarchy::default();
        hierarchy.visit(&root, None, &mut Vec::new());
        Ok(hierarchy)
    }

    fn visit(&mut self, element: &Element, notebook: Option<usize>, groups: &mut Vec<String>) {
        match element.local() {
            "Notebooks" => {
                for child in element.elements() {
                    self.visit(child, None, &mut Vec::new());
                }
            }
            "Notebook" => {
                self.notebooks.push(NotebookNode {
                    id: element.attr("ID").unwrap_or_default().into(),
                    name: element.attr("nickname").or(element.attr("name")).unwrap_or_default().into(),
                    path: element.attr("path").unwrap_or_default().into(),
                });
                let index = self.notebooks.len() - 1;
                for child in element.elements() {
                    self.visit(child, Some(index), &mut Vec::new());
                }
            }
            "SectionGroup" => {
                if flag(element, "isRecycleBin", false) {
                    return;
                }
                groups.push(element.attr("name").unwrap_or_default().into());
                for child in element.elements() {
                    self.visit(child, notebook, groups);
                }
                groups.pop();
            }
            "Section" => {
                if flag(element, "isInRecycleBin", false) || flag(element, "isDeletedPages", false) {
                    return;
                }
                let mut pages = Vec::new();
                for page in element.elements().filter(|child| child.is_one("Page")) {
                    if flag(page, "isInRecycleBin", false) {
                        continue;
                    }
                    pages.push(page_node(page, pages.len() as u32));
                }
                self.sections.push(SectionNode {
                    id: element.attr("ID").unwrap_or_default().into(),
                    name: element.attr("name").unwrap_or_default().into(),
                    notebook,
                    groups: groups.clone(),
                    read_only: flag(element, "readOnly", false),
                    all_pages_available: flag(element, "areAllPagesAvailable", true),
                    locked: flag(element, "encrypted", false) && flag(element, "locked", false),
                    last_modified: element.attr("lastModifiedTime").unwrap_or_default().into(),
                    pages,
                });
            }
            "Page" => {
                if !flag(element, "isInRecycleBin", false) {
                    let order = self.loose_pages.len() as u32;
                    self.loose_pages.push(page_node(element, order));
                }
            }
            _ => {}
        }
    }

    pub fn page_count(&self) -> usize {
        self.sections.iter().map(|section| section.pages.len()).sum()
    }

    /// Every family of a section, in page order. A section that starts with a
    /// sub-page (never measured, but legal) starts its first family there.
    pub fn families(&self, section: usize) -> Vec<Family> {
        group_families(&self.sections[section].pages)
            .into_iter()
            .map(|pages| Family { section, pages })
            .collect()
    }

    /// The family a page belongs to, wherever it is.
    pub fn family_of(&self, page_id: &str) -> Option<Family> {
        self.sections.iter().enumerate().find_map(|(index, section)| {
            section.pages.iter().any(|page| page.id == page_id).then(|| {
                self.families(index).into_iter().find(|family| family.contains(page_id)).expect("page is in a family")
            })
        })
    }

    pub fn section_of(&self, page_id: &str) -> Option<&SectionNode> {
        self.sections.iter().find(|section| section.pages.iter().any(|page| page.id == page_id))
    }

    pub fn section_path(&self, section: usize) -> Vec<String> {
        let node = &self.sections[section];
        let mut path = node.groups.clone();
        path.push(node.name.clone());
        path
    }

    /// `Group/Section/Title.onepage`, unique within the section: a repeated
    /// title gets ` (2)`, ` (3)` in page order.
    pub fn relative_path(&self, family: &Family) -> String {
        let mut path: Vec<String> = self.section_path(family.section).iter().map(|part| display_name(part)).collect();
        let title = page_title(family.root());
        let earlier = self
            .families(family.section)
            .iter()
            .take_while(|other| other.root().id != family.root().id)
            .filter(|other| page_title(other.root()).eq_ignore_ascii_case(&title))
            .count();
        let name = if earlier == 0 { title } else { format!("{title} ({})", earlier + 1) };
        path.push(format!("{}.onepage", display_name(&name)));
        path.join("/")
    }
}

/// Families of one section's pages, in order: a page of level 1 starts one,
/// deeper pages join the current one.
pub fn group_families(pages: &[PageNode]) -> Vec<Vec<PageNode>> {
    let mut families: Vec<Vec<PageNode>> = Vec::new();
    for page in pages {
        match families.last_mut() {
            Some(current) if page.level > 1 => current.push(page.clone()),
            _ => families.push(vec![page.clone()]),
        }
    }
    families
}

/// The family of a page mounted on its own: the page and the deeper pages
/// that follow it, whatever its level.
pub fn family_from(pages: &[PageNode], root_id: &str) -> Option<Vec<PageNode>> {
    let start = pages.iter().position(|page| page.id == root_id)?;
    let root_level = pages[start].level;
    let mut family = vec![pages[start].clone()];
    family.extend(pages[start + 1..].iter().take_while(|page| page.level > root_level).cloned());
    Some(family)
}

pub fn page_title(page: &PageNode) -> String {
    let title = page.name.trim();
    if title.is_empty() { "Untitled page".into() } else { title.into() }
}

/// A name usable as one path segment: no separators, no control characters.
pub fn display_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|character| match character {
            '/' | '\\' => '∕',
            character if character.is_control() => ' ',
            character => character,
        })
        .collect();
    let trimmed = cleaned.trim().trim_end_matches('.').trim();
    if trimmed.is_empty() { "Untitled".into() } else { trimmed.into() }
}

/// `2026-11-13T10:20:34.000Z` → an OLE automation date (days since
/// 1899-12-30, UTC). `None` when the value is not an ISO time.
pub fn ole_date(iso: &str) -> Option<f64> {
    let (date, time) = iso.trim_end_matches('Z').split_once('T')?;
    let mut date_parts = date.split('-').map(|part| part.parse::<i64>().ok());
    let (year, month, day) = (date_parts.next()??, date_parts.next()??, date_parts.next()??);
    let mut time_parts = time.split(':');
    let hour: f64 = time_parts.next()?.parse().ok()?;
    let minute: f64 = time_parts.next()?.parse().ok()?;
    let second: f64 = time_parts.next().unwrap_or("0").parse().ok()?;
    // Days from civil (Howard Hinnant), relative to 1970-01-01.
    let year_adjusted = if month <= 2 { year - 1 } else { year };
    let era = year_adjusted.div_euclid(400);
    let year_of_era = year_adjusted - era * 400;
    let day_of_year = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    let unix_days = era * 146_097 + day_of_era - 719_468;
    // 1899-12-30 is 25,569 days before 1970-01-01.
    Some((unix_days + 25_569) as f64 + (hour * 3600.0 + minute * 60.0 + second) / 86_400.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    pub const SAMPLE: &str = r#"<?xml version="1.0"?>
<one:Notebooks xmlns:one="http://schemas.microsoft.com/office/onenote/2013/onenote">
 <one:Notebook name="Maths" nickname="Maths" ID="{NB1}" path="https://contoso.sharepoint.com/sites/x/Maths" lastModifiedTime="2026-11-13T10:00:00.000Z">
  <one:Section name="Algebra" ID="{S1}" lastModifiedTime="2026-11-13T10:00:00.000Z" areAllPagesAvailable="true">
   <one:Page ID="{P1}" name="Quadratics" lastModifiedTime="2026-11-13T10:20:34.000Z" pageLevel="1"/>
   <one:Page ID="{P2}" name="Worked examples" lastModifiedTime="2026-11-13T10:21:00.000Z" pageLevel="2"/>
   <one:Page ID="{P3}" name="Harder" lastModifiedTime="2026-11-13T10:22:00.000Z" pageLevel="3"/>
   <one:Page ID="{P4}" name="Quadratics" lastModifiedTime="2026-11-13T10:23:00.000Z" pageLevel="1"/>
   <one:Page ID="{PX}" name="Old" pageLevel="1" isInRecycleBin="true"/>
   <one:Page ID="{P5}" name="" lastModifiedTime="2026-11-13T10:24:00.000Z" pageLevel="2" isCurrentlyViewed="true"/>
  </one:Section>
  <one:SectionGroup name="Content Library" ID="{G1}">
   <one:Section name="Notes / handouts" ID="{S2}" readOnly="true" areAllPagesAvailable="false">
    <one:Page ID="{P6}" name="Week 1" lastModifiedTime="2026-11-13T09:00:00.000Z" pageLevel="1"/>
   </one:Section>
  </one:SectionGroup>
  <one:SectionGroup name="OneNote_RecycleBin" ID="{RB}" isRecycleBin="true">
   <one:Section name="Deleted Pages" ID="{S3}" isInRecycleBin="true" isDeletedPages="true"><one:Page ID="{P7}" name="x" pageLevel="1"/></one:Section>
  </one:SectionGroup>
 </one:Notebook>
</one:Notebooks>"#;

    #[test]
    fn parses_live_content_and_skips_recycle_bins() {
        let hierarchy = Hierarchy::parse(SAMPLE).unwrap();
        assert_eq!(hierarchy.notebooks.len(), 1);
        assert!(hierarchy.notebooks[0].is_cloud());
        assert_eq!(hierarchy.sections.len(), 2);
        assert_eq!(hierarchy.page_count(), 6);
        let library = &hierarchy.sections[1];
        assert!(library.read_only && !library.all_pages_available);
        assert_eq!(library.groups, vec!["Content Library".to_string()]);
        assert_eq!(hierarchy.sections[0].pages.iter().map(|page| page.order).collect::<Vec<_>>(), vec![0, 1, 2, 3, 4]);
    }

    #[test]
    fn groups_pages_into_families() {
        let hierarchy = Hierarchy::parse(SAMPLE).unwrap();
        let families = hierarchy.families(0);
        assert_eq!(families.len(), 2);
        assert_eq!(families[0].pages.iter().map(|page| page.id.as_str()).collect::<Vec<_>>(), vec!["{P1}", "{P2}", "{P3}"]);
        assert_eq!(families[1].pages.len(), 2);
        assert!(families[1].being_viewed());
        assert_eq!(hierarchy.family_of("{P3}").unwrap().root().id, "{P1}");
        // Every page is in exactly one family, in order.
        let flattened: Vec<_> = families.iter().flat_map(|family| family.pages.iter().map(|page| page.id.clone())).collect();
        let pages: Vec<_> = hierarchy.sections[0].pages.iter().map(|page| page.id.clone()).collect();
        assert_eq!(flattened, pages);
    }

    #[test]
    fn a_mounted_sub_page_takes_its_own_followers() {
        let hierarchy = Hierarchy::parse(SAMPLE).unwrap();
        let family = family_from(&hierarchy.sections[0].pages, "{P2}").unwrap();
        assert_eq!(family.iter().map(|page| page.id.as_str()).collect::<Vec<_>>(), vec!["{P2}", "{P3}"]);
    }

    #[test]
    fn paths_are_unique_and_safe() {
        let hierarchy = Hierarchy::parse(SAMPLE).unwrap();
        let families = hierarchy.families(0);
        assert_eq!(hierarchy.relative_path(&families[0]), "Algebra/Quadratics.onepage");
        assert_eq!(hierarchy.relative_path(&families[1]), "Algebra/Quadratics (2).onepage");
        let library = hierarchy.families(1);
        assert_eq!(hierarchy.relative_path(&library[0]), "Content Library/Notes ∕ handouts/Week 1.onepage");
    }

    #[test]
    fn change_token_follows_content_time_title_and_membership() {
        let hierarchy = Hierarchy::parse(SAMPLE).unwrap();
        let family = hierarchy.families(0).remove(0);
        let token = family.change_token();
        let mut edited = family.clone();
        edited.pages[1].last_modified = "2026-11-13T10:30:00.000Z".into();
        assert_ne!(edited.change_token(), token);
        let mut shorter = family.clone();
        shorter.pages.pop();
        assert_ne!(shorter.change_token(), token);
        assert_eq!(family.change_token(), token);
    }

    #[test]
    fn ole_dates_match_known_values() {
        assert_eq!(ole_date("1899-12-30T00:00:00.000Z"), Some(0.0));
        assert_eq!(ole_date("1970-01-01T00:00:00Z"), Some(25_569.0));
        let value = ole_date("2026-11-13T12:00:00.000Z").unwrap();
        assert!((value - 46_339.5).abs() < 1e-9, "{value}");
    }
}
