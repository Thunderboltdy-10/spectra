import { resolveRelationshipTarget } from "@ariadng/office/opc";
import { compareXml } from "@ariadng/office/preservation";
import { parseXml, XmlElement } from "@ariadng/office/xml";
import { ZipReader } from "@ariadng/office/zip";
import { assertPreservationKept, type PreservationInput, type PreservationProof } from "../commands/office/preservation-guard";
import { shapeIn } from "./pptx-lens";
import type { DocxOperation, DocxProjection, PptxOperation, PptxProjection, XlsxOperation, XlsxProjection } from "./projection-contracts";

const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE_REL = "http://schemas.openxmlformats.org/package/2006/relationships";
const SML = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const WML = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const PML = "http://schemas.openxmlformats.org/presentationml/2006/main";
const CHART = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const W14 = "http://schemas.microsoft.com/office/word/2010/wordml";
const P14 = "http://schemas.microsoft.com/office/powerpoint/2010/main";
const name = (value: string) => value.startsWith("/") ? value : `/${value}`;
const zipName = (value: string) => value.replace(/^\//, "");

export type PreservationIntent =
  | { format: "docx"; projection: DocxProjection; operations: readonly DocxOperation[] }
  | { format: "pptx"; projection: PptxProjection; operations: readonly PptxOperation[] }
  | { format: "xlsx"; projection: XlsxProjection; operations: readonly XlsxOperation[] };

type RemovalRoot = { part: string; owner: string; relation: readonly string[]; references: number; slide?: boolean };
type Edge = { owner: string; target: string; id: string; type: string };

function relationKind(type: string) {
  if (type.startsWith(`${REL}/`)) return type.slice(REL.length + 1);
  if (type === "http://schemas.microsoft.com/office/2014/relationships/chartEx") return "chartEx";
  if (type === "http://schemas.microsoft.com/office/2007/relationships/media") return "media";
  return undefined;
}

function elements(root: XmlElement) {
  const result: XmlElement[] = [];
  const stack = [root];
  while (stack.length) {
    const node = stack.pop()!;
    result.push(node);
    stack.push(...[...node.elements()].reverse());
  }
  return result;
}

function ancestry(node: XmlElement) {
  const path: [string | null, string][] = [];
  for (let parent = node.parent; parent; parent = parent.parent) path.push([parent.namespaceUri(), parent.localName]);
  return JSON.stringify(path);
}

function namespaceDeclaration(attribute: XmlElement["attributes"][number]) {
  return attribute.prefix === "xmlns" || attribute.prefix === null && attribute.localName === "xmlns";
}

/** The supported effect is deliberately a closed grammar, not a wildcard
 * exclusion. Unknown effect content must never disappear under this claim. */
function transitionEffect(node: XmlElement): XmlElement | null | false {
  const owner = node.parent;
  if (node.namespaceUri() !== PML || node.localName !== "transition" ||
      !owner || owner.parent || owner.namespaceUri() !== PML || owner.localName !== "sld" ||
      owner.elements().filter(child => child.namespaceUri() === PML && child.localName === "transition").length !== 1)
    return false;
  let effect: XmlElement | null = null;
  for (const child of node.elements()) {
    if (child.namespaceUri() !== PML) return false;
    if (child.localName === "sndAc" || child.localName === "extLst") continue;
    if (effect || !["fade", "push", "dissolve"].includes(child.localName)) return false;
    if (child.attributes.some(attribute => !namespaceDeclaration(attribute) &&
      !(attribute.prefix === null && (
        child.localName === "fade" && attribute.localName === "thruBlk" && ["0", "false"].includes(attribute.value) ||
        child.localName === "push" && attribute.localName === "dir" && attribute.value === "l")))) return false;
    if (child.children.some(nested => nested.kind === "element" ||
      (nested.kind === "text" || nested.kind === "cdata") &&
      (child.preservesSpace() || !/^[\t\n\r ]*$/.test(nested.text)))) return false;
    effect = child;
  }
  return effect;
}

/** Clone just this subtree and shallow ancestor context, so namespace and
 * inherited xml:space semantics survive without copying the rest of a slide. */
function cloneWithContext(node: XmlElement) {
  const result = node.clone();
  let child = result;
  for (let parent = node.parent; parent; parent = parent.parent) {
    const context = new XmlElement(parent.localName, parent.prefix);
    for (const attribute of parent.attributes)
      context.setAttribute(attribute.prefix ? `${attribute.prefix}:${attribute.localName}` : attribute.localName, attribute.value);
    context.appendChild(child);
    child = context;
  }
  return result;
}

function transitionRemainderEqual(previous: XmlElement, current: XmlElement) {
  // Unsupported transitions remain usable for unrelated slide edits when the
  // whole subtree is intact. Only actual transition changes need the grammar.
  if (compareXml(previous, current).length === 0) return true;
  const beforeEffect = transitionEffect(previous), afterEffect = transitionEffect(current);
  if (beforeEffect === false || afterEffect === false) return false;
  const beforeDuration = previous.getAttributeNs(P14, "dur"), afterDuration = current.getAttributeNs(P14, "dur");
  const durationChanged = beforeDuration !== afterDuration;
  const supportedDuration = (value: string | undefined) => value === undefined || /^\d+$/.test(value) && Number(value) <= 0xffff_ffff;
  if (durationChanged && (!supportedDuration(beforeDuration) || !supportedDuration(afterDuration))) return false;
  const before = cloneWithContext(previous), after = cloneWithContext(current);
  for (const [clone, effect] of [[before, beforeEffect], [after, afterEffect]] as const) {
    if (effect) clone.removeChild(clone.elements().find(child => child.namespaceUri() === PML && child.localName === effect.localName)!);
    if (durationChanged) clone.removeAttributeNs(P14, "dur");
  }
  return compareXml(before, after).length === 0;
}

function images(block: DocxProjection["blocks"][number]) {
  const result: { partName: string; occurrenceId?: string }[] = [];
  const stack: unknown[] = [block];
  while (stack.length) {
    const item = stack.pop();
    if (!item || typeof item !== "object") continue;
    if (Array.isArray(item)) { stack.push(...item); continue; }
    const record = item as Record<string, unknown>;
    if (record.kind === "image" && typeof record.partName === "string") {
      result.push({ partName: record.partName, ...(typeof record.occurrenceId === "string" ? { occurrenceId: record.occurrenceId } : {}) });
    } else stack.push(...Object.values(record));
  }
  return result;
}

const slidePartOf = (slide: PptxProjection["slides"][number]) => slide.partName ?? slide.id.replace(/^pptx:slide:/, "");

/** Resolve deletion intent against the original native projection, never absence in output. */
function removalRoots(intent: PreservationIntent): RemovalRoot[] {
  const roots: RemovalRoot[] = [];
  if (intent.format === "pptx") {
    for (const operation of intent.operations) {
      if (operation.kind !== "remove-slide") continue;
      const slide = intent.projection.slides.find((candidate) => candidate.id === operation.slideId);
      if (slide) roots.push({ part: slidePartOf(slide), owner: "/ppt/presentation.xml", relation: ["slide"], references: 1, slide: true });
    }
  } else if (intent.format === "xlsx") {
    for (const operation of intent.operations) {
      if (operation.kind !== "remove-sheet" && operation.kind !== "remove-chart" && operation.kind !== "remove-table") continue;
      const sheet = intent.projection.sheets.find((candidate) => candidate.id === operation.sheetId);
      if (!sheet?.partName) continue;
      if (operation.kind === "remove-sheet") roots.push({ part: sheet.partName, owner: "/xl/workbook.xml", relation: ["worksheet"], references: 1 });
      if (operation.kind === "remove-chart") {
        const chart = sheet.charts?.find((candidate) => candidate.id === operation.chartId || candidate.partName === operation.chartId);
        if (chart?.partName && chart.drawingPartName) roots.push({ part: chart.partName, owner: chart.drawingPartName, relation: ["chart", "chartEx"], references: 1 });
      }
      if (operation.kind === "remove-table") {
        const table = sheet.tables?.find((candidate) => candidate.id === operation.tableId || candidate.partName === operation.tableId || candidate.name === operation.tableId);
        if (table?.partName) roots.push({ part: table.partName, owner: sheet.partName, relation: ["table"], references: 1 });
      }
    }
  } else {
    const deletions = intent.operations.filter((operation) => operation.kind === "delete-image");
    for (const partName of new Set(deletions.map((operation) => operation.partName))) {
      const occurrences = intent.projection.blocks.flatMap((block) => images(block).filter((image) => image.partName === partName).map((image) => ({ ...image, regionId: block.id })));
      // A shared image can be released only if every original occurrence was
      // explicitly deleted. Ambiguous legacy occurrence IDs are not ownership.
      const selected = new Set<number>();
      for (const operation of deletions.filter((operation) => operation.partName === partName)) {
        const matches = occurrences.flatMap((image, index) => image.regionId === operation.regionId &&
          (!operation.occurrenceId || image.occurrenceId === operation.occurrenceId) ? [index] : []);
        if (matches.length === 1) selected.add(matches[0]!);
      }
      if (!occurrences.length || selected.size !== occurrences.length) continue;
      roots.push({ part: partName, owner: "/word/document.xml", relation: ["image"], references: occurrences.length });
    }
  }
  return roots;
}

function relationshipOwner(part: string) {
  if (part === "/_rels/.rels") return "/";
  const match = part.match(/^(.*)\/_rels\/([^/]+)\.rels$/);
  return match ? `${match[1]}/${match[2]}` : undefined;
}

function relationshipPart(owner: string) {
  const slash = owner.lastIndexOf("/");
  return `${owner.slice(0, slash)}/_rels/${owner.slice(slash + 1)}.rels`;
}

// These relationships own child content. Layouts, masters, themes, other slides,
// VBA projects and unknown relationship kinds are not deletion dependencies.
const OWNED_RELATIONS = new Set([
  "notesSlide", "chart", "chartEx", "chartUserShapes", "image", "audio", "video", "media",
  "oleObject", "package", "diagramData", "diagramLayout", "diagramQuickStyle", "diagramColors",
  "drawing", "table", "comments", "vmlDrawing",
]);

const INVALIDATES_CALC_CHAIN = new Set([
  "set-cell", "set-formula", "clear-cell", "rename-sheet", "reorder-sheets",
  "set-defined-names", "mutate-sheet-axis", "remove-sheet", "upsert-table",
]);

function isDerivedCalcChain(root: XmlElement) {
  const cacheAttributes = new Set(["r", "i", "s", "l", "t", "a"]);
  return root.namespaceUri() === SML && root.localName === "calcChain" &&
    elements(root).every((node) =>
      (node === root || node.parent === root && node.namespaceUri() === SML && node.localName === "c") &&
      node.attributes.every((attribute) => attribute.prefix === "xmlns" || attribute.prefix === null &&
        (attribute.localName === "xmlns" || node !== root && cacheAttributes.has(attribute.localName))) &&
      node.children.every((child) => child.kind === "element" ||
        (child.kind === "text" || child.kind === "cdata") && /^[\t\n\r ]*$/.test(child.text)),
    );
}

async function proveRemovals(before: ZipReader, after: ZipReader, intent?: PreservationIntent) {
  const removed = new Set(before.entries().filter((entry) => !entry.name.endsWith("/") && !after.has(entry.name)).map((entry) => name(entry.name)));
  if (!removed.size || !intent) return [];
  const roots = removalRoots(intent).filter((root) => removed.has(root.part));
  const invalidatesCalcChain = intent.format === "xlsx" && intent.operations.some((operation) => INVALIDATES_CALC_CHAIN.has(operation.kind));
  if (!roots.length && !invalidatesCalcChain) return [];
  const beforeXml = new Map<string, XmlElement>();
  const afterXml = new Map<string, XmlElement>();
  const xml = async (zip: ZipReader, cache: Map<string, XmlElement>, part: string) => {
    if (!cache.has(part)) cache.set(part, parseXml(await zip.read(zipName(part))).root);
    return cache.get(part)!;
  };
  const readEdges = async (zip: ZipReader) => {
    const result: Edge[] = [];
    for (const entry of zip.entries()) {
      const owner = relationshipOwner(name(entry.name));
      if (!owner) continue;
      const root = parseXml(await zip.read(entry.name)).root;
      if (root.namespaceUri() !== PACKAGE_REL || root.localName !== "Relationships") throw new Error("NATIVE_PRESERVATION_RELATIONSHIPS_INVALID");
      for (const relation of root.elements()) {
        if (relation.namespaceUri() !== PACKAGE_REL || relation.localName !== "Relationship") continue;
        if (relation.getAttribute("TargetMode") === "External") continue;
        const target = relation.getAttribute("Target"), id = relation.getAttribute("Id"), type = relation.getAttribute("Type");
        if (!target || !id || !type) throw new Error("NATIVE_PRESERVATION_RELATIONSHIPS_INVALID");
        result.push({ owner, id, target: resolveRelationshipTarget(owner, target), type });
      }
    }
    return result;
  };
  const originalEdges = await readEdges(before);
  const currentEdges = await readEdges(after);
  const incoming = new Map<string, Edge[]>(), outgoing = new Map<string, Edge[]>();
  for (const edge of originalEdges) {
    const targetEdges = incoming.get(edge.target) ?? [], ownerEdges = outgoing.get(edge.owner) ?? [];
    targetEdges.push(edge); ownerEdges.push(edge);
    incoming.set(edge.target, targetEdges); outgoing.set(edge.owner, ownerEdges);
  }
  if (invalidatesCalcChain) {
    const caches = (outgoing.get("/xl/workbook.xml") ?? []).filter((edge) => relationKind(edge.type) === "calcChain" && removed.has(edge.target));
    if (caches.length && after.has("xl/workbook.xml")) {
      const calcPr = (await xml(after, afterXml, "/xl/workbook.xml")).find(SML, "calcPr");
      let canRecalculate = ["1", "true"].includes(calcPr?.getAttribute("fullCalcOnLoad") ?? "") && ["1", "true"].includes(calcPr?.getAttribute("forceFullCalc") ?? "");
      if (!canRecalculate) {
        // Clearing the last formula also drops the chain, but needs no future
        // recalculation flag. Verify that case from the resulting worksheets.
        canRecalculate = true;
        for (const edge of currentEdges.filter((edge) => edge.owner === "/xl/workbook.xml" && relationKind(edge.type) === "worksheet")) {
          if (elements(await xml(after, afterXml, edge.target)).some((node) => node.namespaceUri() === SML && node.localName === "f")) { canRecalculate = false; break; }
        }
      }
      if (canRecalculate) for (const edge of caches) {
        // A standard chain is disposable derived order, not authored content.
        // Unknown XML or relationships make that assertion impossible.
        if (!before.has(zipName(relationshipPart(edge.target))) && isDerivedCalcChain(await xml(before, beforeXml, edge.target)))
          roots.push({ part: edge.target, owner: edge.owner, relation: ["calcChain"], references: 0 });
      }
    }
  }
  const currentTargets = new Set(currentEdges.map((edge) => edge.target));
  const beforeReferences = new Map<string, Map<string, number>>(), afterReferences = new Map<string, Map<string, number>>();
  const references = async (zip: ZipReader, cache: Map<string, XmlElement>, edge: Edge) => {
    if (!zip.has(zipName(edge.owner))) return 0;
    const counts = cache === beforeXml ? beforeReferences : afterReferences;
    if (!counts.has(edge.owner)) {
      const ids = new Map<string, number>();
      for (const node of elements(await xml(zip, cache, edge.owner))) for (const attribute of node.attributes) {
        if (attribute.prefix && node.resolvePrefix(attribute.prefix) === REL) ids.set(attribute.value, (ids.get(attribute.value) ?? 0) + 1);
      }
      counts.set(edge.owner, ids);
    }
    return counts.get(edge.owner)!.get(edge.id) ?? 0;
  };
  const detached = new Set<Edge>();
  const validRoots: RemovalRoot[] = [];
  for (const root of roots) {
    const ownership = (incoming.get(root.part) ?? []).filter((edge) => edge.owner === root.owner && root.relation.includes(relationKind(edge.type) ?? ""));
    let count = 0;
    for (const edge of ownership) count += await references(before, beforeXml, edge);
    if (!ownership.length || count !== root.references) continue;
    validRoots.push(root);
    for (const edge of ownership) detached.add(edge);
    // Removing a slide explicitly removes hyperlinks to it from surviving
    // slides. Its notes backlink is handled by the owned graph below.
    if (root.slide) for (const edge of incoming.get(root.part) ?? []) {
      if (edge.target === root.part && relationKind(edge.type) === "slide" && /^\/ppt\/slides\/[^/]+\.xml$/.test(edge.owner)) detached.add(edge);
    }
  }
  const candidates = new Set(validRoots.map((root) => root.part));
  const pending = [...candidates];
  while (pending.length) {
    const owner = pending.pop()!;
    for (const edge of outgoing.get(owner) ?? []) {
      if (!OWNED_RELATIONS.has(relationKind(edge.type) ?? "") || !removed.has(edge.target) || candidates.has(edge.target)) continue;
      candidates.add(edge.target);
      pending.push(edge.target);
    }
  }
  // Reject shared owners from the ORIGINAL graph even if a buggy writer also
  // erased their relationships. Iterate so an invalid root invalidates children.
  let changed = true;
  while (changed) {
    changed = false;
    for (const part of candidates) {
      let invalid = currentTargets.has(part);
      for (const edge of incoming.get(part) ?? []) {
        if (candidates.has(edge.owner)) continue;
        if (!detached.has(edge) || await references(after, afterXml, edge) > 0) { invalid = true; break; }
      }
      if (invalid) { candidates.delete(part); changed = true; }
    }
  }
  // A disconnected cycle cannot become proof after its authorized root failed.
  const reachable = new Set(validRoots.filter((root) => candidates.has(root.part)).map((root) => root.part));
  const visit = [...reachable];
  while (visit.length) {
    const owner = visit.pop()!;
    for (const edge of outgoing.get(owner) ?? []) if (OWNED_RELATIONS.has(relationKind(edge.type) ?? "") && candidates.has(edge.target) && !reachable.has(edge.target)) {
      reachable.add(edge.target); visit.push(edge.target);
    }
  }
  for (const part of [...reachable]) {
    const rels = relationshipPart(part);
    if (removed.has(rels)) reachable.add(rels);
  }
  // SDK writers may drop an empty .rels part after the final owned reference.
  // External/unknown relationships or a surviving XML consumer forbid that.
  for (const part of removed) {
    const owner = relationshipOwner(part);
    if (!owner || reachable.has(part)) continue;
    const relationships = parseXml(await before.read(zipName(part))).root.elements();
    const edges = outgoing.get(owner) ?? [];
    if (!edges.length || edges.length !== relationships.length || !edges.every((edge) => reachable.has(edge.target))) continue;
    let used = false;
    for (const edge of edges) if (await references(after, afterXml, edge) > 0) used = true;
    if (!used) reachable.add(part);
  }
  return [...reachable];
}

/** The part each header or footer edit was asked to write: the one its section shows by default. */
async function editedChromeParts(before: ZipReader, intent: PreservationIntent) {
  if (intent.format !== "docx") return [];
  const edits = intent.operations.filter((operation) => operation.kind === "update-header-footer");
  if (!edits.length || !before.has("word/document.xml") || !before.has("word/_rels/document.xml.rels")) return [];
  const sections = elements(parseXml(await before.read("word/document.xml")).root)
    .filter((node) => node.namespaceUri() === WML && node.localName === "sectPr" && node.parent?.localName !== "sectPrChange");
  const relations = parseXml(await before.read("word/_rels/document.xml.rels")).root.elements();
  return edits.flatMap((edit) => {
    const reference = (edit.sectionIndex === undefined ? sections.at(-1) : sections[edit.sectionIndex])?.elements().find((node) =>
      node.namespaceUri() === WML && node.localName === `${edit.slot}Reference` && (node.getAttributeNs(WML, "type") ?? "default") === "default");
    const id = reference?.getAttributeNs(REL, "id");
    const target = relations.find((relation) => relation.getAttribute("Id") === id && relationKind(relation.getAttribute("Type") ?? "") === edit.slot)?.getAttribute("Target");
    return target ? [resolveRelationshipTarget("/word/document.xml", target)] : [];
  });
}

/** Where in the file a graph an edit changes is shown: its slide or the document, and the relationship that names it. */
async function editedGraphPlaces(before: ZipReader, intent: PreservationIntent): Promise<Array<{ part: string; id: string }>> {
  const shownIn = (node: XmlElement | null | undefined, part: string) => {
    const id = node && elements(node).find((child) => child.namespaceUri() === CHART && child.localName === "chart")?.getAttributeNs(REL, "id");
    return id ? [{ part, id }] : [];
  };
  if (intent.format === "docx") {
    const regions = new Set(intent.operations.flatMap((operation) => operation.kind === "update-chart" ? [operation.regionId.toLowerCase()] : []));
    if (!regions.size || !before.has("word/document.xml")) return [];
    return elements(parseXml(await before.read("word/document.xml")).root)
      .filter((node) => node.namespaceUri() === WML && node.localName === "p" && regions.has(`docx:paragraph:${node.getAttributeNs(W14, "paraId")?.toLowerCase()}`))
      .flatMap((node) => shownIn(node, "/word/document.xml"));
  }
  if (intent.format !== "pptx") return [];
  const places: Array<{ part: string; id: string }> = [];
  for (const operation of intent.operations) {
    if (operation.kind !== "set-chart" && !(operation.kind === "write-object" && operation.object.type === "chart" && operation.shapeId)) continue;
    const slide = intent.projection.slides.find((candidate) => candidate.id === operation.slideId);
    const part = slide && slidePartOf(slide);
    if (part && before.has(zipName(part))) places.push(...shownIn(shapeIn(parseXml(await before.read(zipName(part))).root, operation.shapeId!), part));
  }
  return places;
}

/**
 * The graphs an edit was asked to change, each with the sheet of numbers
 * it keeps for Office. A part something else reads too is not theirs to change.
 */
async function editedGraphParts(before: ZipReader, intent: PreservationIntent) {
  const places = await editedGraphPlaces(before, intent);
  if (!places.length) return [];
  const edges: Edge[] = [];
  for (const entry of before.entries()) {
    const owner = relationshipOwner(name(entry.name));
    if (!owner) continue;
    for (const relation of parseXml(await before.read(entry.name)).root.elements()) {
      const target = relation.getAttribute("Target"), id = relation.getAttribute("Id"), type = relation.getAttribute("Type");
      if (target && id && type && relation.getAttribute("TargetMode") !== "External") edges.push({ owner, id, type, target: resolveRelationshipTarget(owner, target) });
    }
  }
  const own = (edge: Edge | undefined) => edge && edges.filter((other) => other.target === edge.target).length === 1 ? [edge.target] : [];
  const parts: string[] = [];
  for (const { part, id } of places) {
    for (const graph of own(edges.find((edge) => edge.owner === part && edge.id === id && relationKind(edge.type) === "chart")))
      parts.push(graph, ...edges.filter((edge) => edge.owner === graph && relationKind(edge.type) === "package").flatMap(own));
  }
  return parts;
}

/**
 * Called only after both payloads passed bounded lens intake. Read only changed
 * scoped XML and, for deletions, relationship/owner XML; never inflate binary
 * media again. SDK compareXml compares attached subtrees with resolved namespaces
 * and inherited xml:space, independently of its diagnostic path traversal.
 * Scope preserves the feature sequence within a fixed structural owner. It is
 * not a record locator across same-tag repeated parents; production claims are
 * rooted at the unique slide or worksheet, not individual Word paragraphs.
 */
export async function nativePreservationProof(input: PreservationInput & {
  before: Uint8Array;
  after: Uint8Array;
  intent?: PreservationIntent;
}): Promise<PreservationProof> {
  const claimsByPart = new Map<string, PreservationInput["entries"][number][]>();
  for (const entry of input.entries) {
    if ((entry.class !== "PRESERVED" && entry.readOnly !== true) || typeof entry.partName !== "string" ||
        typeof entry.pathPattern !== "string" || !entry.pathPattern) continue;
    const key = name(entry.partName), claims = claimsByPart.get(key) ?? [];
    claims.push(entry);
    claimsByPart.set(key, claims);
  }
  const changedScopes = input.parts.filter(part => part.verdict === "different" &&
    part.note !== "only in expected package" && part.note !== "only in actual package" && claimsByPart.has(name(part.name)));
  const hasRemoval = input.parts.some(part => !part.name.endsWith("/") && part.verdict === "different" && part.note === "only in expected package");
  const editsGraph = input.intent?.format === "pptx" && input.intent.operations.some((operation) => operation.kind === "set-chart" || operation.kind === "write-object") ||
    input.intent?.format === "docx" && input.intent.operations.some((operation) => operation.kind === "update-chart");
  const editsChrome = input.intent?.format === "docx" && input.intent.operations.some((operation) => operation.kind === "update-header-footer");
  if (!changedScopes.length && !hasRemoval && !editsChrome && !editsGraph) return { scopes: [], removedParts: [] };
  const before = await ZipReader.open(input.before);
  const after = await ZipReader.open(input.after);
  const scopes: PreservationProof["scopes"][number][] = [];
  for (const part of changedScopes) {
    const claims = claimsByPart.get(name(part.name))!;
    const previous = parseXml(await before.read(zipName(part.name))).root;
    const current = parseXml(await after.read(zipName(part.name))).root;
    const previousNodes = elements(previous), currentNodes = elements(current);
    for (const claim of claims) {
      const pathPattern = claim.pathPattern as string;
      const namespaceUri = typeof claim.namespaceUri === "string" ? claim.namespaceUri : undefined;
      const scopeMode = typeof claim.scopeMode === "string" ? claim.scopeMode : undefined;
      const matches = (node: XmlElement) => node.localName === pathPattern && (namespaceUri === undefined || node.namespaceUri() === namespaceUri);
      const expected = previousNodes.filter(matches), actual = currentNodes.filter(matches);
      scopes.push({ partName: name(part.name), pathPattern, ...(namespaceUri !== undefined ? { namespaceUri } : {}),
        ...(scopeMode !== undefined ? { scopeMode } : {}),
        unchanged: expected.length > 0 && expected.length === actual.length && expected.every((node, index) =>
          ancestry(node) === ancestry(actual[index]!) && (scopeMode === undefined
            ? compareXml(node, actual[index]!).length === 0
            : scopeMode === "pptx-transition-remainder" && namespaceUri === PML && pathPattern === "transition" &&
              transitionRemainderEqual(node, actual[index]!))),
      });
    }
  }
  return {
    scopes,
    removedParts: hasRemoval ? await proveRemovals(before, after, input.intent) : [],
    ...(editsChrome || editsGraph ? { editedParts: [
      ...(editsChrome ? await editedChromeParts(before, input.intent!) : []),
      ...(editsGraph ? await editedGraphParts(before, input.intent!) : []),
    ] } : {}),
  };
}

export async function assertNativePreservationKept(input: Parameters<typeof nativePreservationProof>[0]) {
  assertPreservationKept({ ...input, proof: await nativePreservationProof(input) });
}
