//! A small owned XML tree for OneNote documents: parse (through roxmltree),
//! rewrite, and serialise deterministically.
//!
//! Serialisation is canonical: attributes sorted by qualified name, text
//! escaped (CDATA becomes escaped text, which is the same XML), `\n` line
//! endings, the OneNote and Spectra namespaces declared once on the root
//! with fixed prefixes. Exporting the same page twice gives the same bytes.

use std::fmt::Write as _;
use std::sync::OnceLock;

use regex::{Captures, Regex};

pub const ONE_NS: &str = "http://schemas.microsoft.com/office/onenote/2013/onenote";
pub const SPECTRA_NS: &str = "urn:spectra:onenote-package:1";
pub(crate) const WRITE_CHECKPOINT: &str = "SpectraWriteCheckpoint";

pub(crate) fn is_write_checkpoint(element: &Element) -> bool {
    element.is_one("Meta") && element.attr("name").is_some_and(|name| name.eq_ignore_ascii_case(WRITE_CHECKPOINT))
}

/// The two UTF-16 hash lanes used by the lens. Prefixing the digest lets the
/// lens keep the board identities it previously derived from raw COM ids.
pub fn opaque_id(value: &str) -> String {
    fn lane(value: &str, seed: u32) -> u32 {
        let mut hash = seed;
        for unit in value.encode_utf16() {
            hash = (hash ^ u32::from(unit)).wrapping_mul(0x01000193);
        }
        hash = (hash ^ (hash >> 16)).wrapping_mul(0x85ebca6b);
        hash = (hash ^ (hash >> 13)).wrapping_mul(0xc2b2ae35);
        hash ^ (hash >> 16)
    }
    format!("onekey:{:08x}{:08x}", lane(value, 0x811c9dc5), lane(value, 0x9747b28c))
}

pub fn is_opaque_id(value: &str) -> bool {
    value.strip_prefix("onekey:").is_some_and(|hash| hash.len() == 16 && hash.bytes().all(|byte| byte.is_ascii_hexdigit()))
}

/// COM links can carry local file paths, page ids and section ids. Keep their
/// labels and round-trip the destination using only an opaque key on the wire.
pub fn map_links(html: &str, mut map: impl FnMut(&str) -> Option<String>) -> String {
    static HREF: OnceLock<Regex> = OnceLock::new();
    HREF.get_or_init(|| Regex::new(r#"(?i)(<a\s+[^<>]*?\bhref\s*=\s*)(?:"([^"]*)"|'([^']*)')"#).expect("href pattern"))
        .replace_all(html, |captures: &Captures<'_>| {
            let (quote, link) = if let Some(value) = captures.get(2) { ('"', value.as_str()) } else { ('\'', &captures[3]) };
            match map(link) {
                Some(value) => format!("{}{quote}{}{quote}", &captures[1], value.replace(quote, if quote == '"' { "&quot;" } else { "&#39;" })),
                None => captures[0].to_string(),
            }
        }).into_owned()
}

pub fn local_link_key(link: &str) -> Option<String> {
    let lower = link.trim_start().to_ascii_lowercase();
    (lower.starts_with("onenote:") || lower.starts_with("file:") || lower.starts_with("\\\\") ||
        (lower.as_bytes().get(1) == Some(&b':') && lower.as_bytes().get(2).is_some_and(|value| matches!(value, b'\\' | b'/'))) ||
        (lower.contains("section-id=") && lower.contains("page-id=")))
        .then(|| format!("onenote:{}", opaque_id(link)))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Node {
    Element(Element),
    Text(String),
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Element {
    /// Qualified name with a fixed prefix: `one:Outline`, `spectra:Blob`, or a bare name.
    pub name: String,
    pub attrs: Vec<(String, String)>,
    pub children: Vec<Node>,
}

impl Element {
    pub fn new(name: impl Into<String>) -> Self {
        Self { name: name.into(), ..Default::default() }
    }

    pub fn attr(&self, name: &str) -> Option<&str> {
        self.attrs.iter().find(|(key, _)| key == name).map(|(_, value)| value.as_str())
    }

    pub fn set_attr(&mut self, name: &str, value: impl Into<String>) {
        let value = value.into();
        match self.attrs.iter_mut().find(|(key, _)| key == name) {
            Some(slot) => slot.1 = value,
            None => self.attrs.push((name.to_string(), value)),
        }
    }

    pub fn remove_attr(&mut self, name: &str) {
        self.attrs.retain(|(key, _)| key != name);
    }

    pub fn with_attr(mut self, name: &str, value: impl Into<String>) -> Self {
        self.set_attr(name, value);
        self
    }

    pub fn local(&self) -> &str {
        self.name.rsplit(':').next().unwrap_or(&self.name)
    }

    pub fn is_one(&self, local: &str) -> bool {
        self.name.strip_prefix("one:") == Some(local)
    }

    pub fn elements(&self) -> impl Iterator<Item = &Element> {
        self.children.iter().filter_map(|node| match node {
            Node::Element(element) => Some(element),
            Node::Text(_) => None,
        })
    }

    pub fn elements_mut(&mut self) -> impl Iterator<Item = &mut Element> {
        self.children.iter_mut().filter_map(|node| match node {
            Node::Element(element) => Some(element),
            Node::Text(_) => None,
        })
    }

    pub fn child(&self, local: &str) -> Option<&Element> {
        self.elements().find(|element| element.is_one(local))
    }

    pub fn text(&self) -> String {
        let mut out = String::new();
        for node in &self.children {
            match node {
                Node::Text(text) => out.push_str(text),
                Node::Element(element) => out.push_str(&element.text()),
            }
        }
        out
    }

    /// Depth-first visit of this element and every descendant.
    pub fn walk<'a>(&'a self, visit: &mut impl FnMut(&'a Element)) {
        visit(self);
        for child in self.elements() {
            child.walk(visit);
        }
    }

    pub fn walk_mut(&mut self, visit: &mut impl FnMut(&mut Element)) {
        visit(self);
        for child in self.elements_mut() {
            child.walk_mut(visit);
        }
    }
}

#[derive(Debug, thiserror::Error)]
#[error("invalid XML: {0}")]
pub struct XmlError(pub String);

fn qualified(name: roxmltree::ExpandedName<'_, '_>) -> String {
    match name.namespace() {
        Some(ONE_NS) => format!("one:{}", name.name()),
        Some(SPECTRA_NS) => format!("spectra:{}", name.name()),
        // Any other namespace keeps its local name only; OneNote 2013 pages
        // use exactly the two above.
        _ => name.name().to_string(),
    }
}

fn convert(node: roxmltree::Node<'_, '_>) -> Element {
    let mut element = Element::new(qualified(node.tag_name()));
    for attribute in node.attributes() {
        let name = match attribute.namespace() {
            Some(ONE_NS) => format!("one:{}", attribute.name()),
            Some(SPECTRA_NS) => format!("spectra:{}", attribute.name()),
            _ => attribute.name().to_string(),
        };
        element.attrs.push((name, attribute.value().to_string()));
    }
    for child in node.children() {
        if child.is_element() {
            element.children.push(Node::Element(convert(child)));
        } else if child.is_text() {
            let text = child.text().unwrap_or_default();
            // Whitespace between elements carries nothing in OneNote XML.
            if !text.trim().is_empty() || node.tag_name().name() == "T" {
                element.children.push(Node::Text(text.replace("\r\n", "\n")));
            }
        }
    }
    element
}

pub fn parse(xml: &str) -> Result<Element, XmlError> {
    let options = roxmltree::ParsingOptions { allow_dtd: false, nodes_limit: 50_000_000 };
    let document = roxmltree::Document::parse_with_options(xml, options).map_err(|error| XmlError(error.to_string()))?;
    Ok(convert(document.root_element()))
}

fn escape_into(out: &mut String, value: &str, attribute: bool) {
    for character in value.chars() {
        match character {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' if attribute => out.push_str("&quot;"),
            '\n' if attribute => out.push_str("&#10;"),
            '\r' => {}
            '\t' if attribute => out.push_str("&#9;"),
            other => out.push(other),
        }
    }
}

fn write_element(out: &mut String, element: &Element, root: bool) {
    out.push('<');
    out.push_str(&element.name);
    if root {
        let _ = write!(out, " xmlns:one=\"{ONE_NS}\"");
        if uses_spectra(element) {
            let _ = write!(out, " xmlns:spectra=\"{SPECTRA_NS}\"");
        }
    }
    let mut attrs: Vec<&(String, String)> = element.attrs.iter().collect();
    attrs.sort_by(|a, b| a.0.cmp(&b.0));
    for (name, value) in attrs {
        out.push(' ');
        out.push_str(name);
        out.push_str("=\"");
        escape_into(out, value, true);
        out.push('"');
    }
    if element.children.is_empty() {
        out.push_str("/>");
        return;
    }
    out.push('>');
    for child in &element.children {
        match child {
            Node::Text(text) => escape_into(out, text, false),
            Node::Element(child) => write_element(out, child, false),
        }
    }
    out.push_str("</");
    out.push_str(&element.name);
    out.push('>');
}

fn uses_spectra(element: &Element) -> bool {
    element.name.starts_with("spectra:")
        || element.attrs.iter().any(|(name, _)| name.starts_with("spectra:"))
        || element.elements().any(uses_spectra)
}

pub fn serialize(root: &Element) -> String {
    let mut out = String::with_capacity(4096);
    out.push_str("<?xml version=\"1.0\"?>\n");
    write_element(&mut out, root, true);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_round_trip_sorts_attributes_and_keeps_text() {
        let xml = r#"<?xml version="1.0"?>
<one:Page xmlns:one="http://schemas.microsoft.com/office/onenote/2013/onenote" name="A &amp; B" ID="{1}">
  <one:Title><one:OE><one:T><![CDATA[<span>hi</span>]]></one:T></one:OE></one:Title>
</one:Page>"#;
        let page = parse(xml).unwrap();
        assert_eq!(page.attr("name"), Some("A & B"));
        let out = serialize(&page);
        assert!(out.contains(r#"<one:Page xmlns:one="http://schemas.microsoft.com/office/onenote/2013/onenote" ID="{1}" name="A &amp; B">"#), "{out}");
        assert!(out.contains("<one:T>&lt;span&gt;hi&lt;/span&gt;</one:T>"));
        assert_eq!(serialize(&parse(&out).unwrap()), out, "canonical form is a fixed point");
    }
}
