import { childOrderIndex } from "@ariadng/office/schema";
import { parseXml, type XmlElement } from "@ariadng/office/xml";
import { unzipSync } from "fflate";

/**
 * What Word, Excel or PowerPoint would object to in a file: a prefix nothing
 * declares, an element where the format has no place for it, or one that comes
 * after something it must stand before. Our own reader forgives all three, so
 * a file can look fine here and still open as "damaged" there.
 */
export function officeFileProblems(payload: Uint8Array) {
  const problems = new Set<string>();
  for (const [name, bytes] of Object.entries(unzipSync(payload))) {
    if (!/\.(?:xml|rels)$/.test(name) || !bytes.length) continue;
    const check = (node: XmlElement) => {
      const own = node.namespaceUri();
      if (node.prefix && !own) problems.add(`${name}: <${node.prefix}:${node.localName}> uses a prefix nobody declares`);
      for (const attribute of node.attributes)
        if (attribute.prefix && attribute.prefix !== "xml" && attribute.prefix !== "xmlns" && !node.resolvePrefix(attribute.prefix))
          problems.add(`${name}: ${attribute.prefix}:${attribute.localName} on <${node.localName}> uses a prefix nobody declares`);
      let last = -1;
      let before = "";
      const known = node.elements().some((child) => childOrderIndex(own, node.localName, child.namespaceUri(), child.localName) !== undefined);
      for (const child of node.elements()) {
        const place = childOrderIndex(own, node.localName, child.namespaceUri(), child.localName);
        if (known && place === undefined && child.namespaceUri() === own) problems.add(`${name}: <${child.localName}> has no place in <${node.localName}>`);
        if (place !== undefined && place < last) problems.add(`${name}: <${child.localName}> stands after <${before}> in <${node.localName}>`);
        if (place !== undefined && place >= last) { last = place; before = child.localName; }
        check(child);
      }
    };
    check(parseXml(bytes).root);
  }
  return [...problems];
}
