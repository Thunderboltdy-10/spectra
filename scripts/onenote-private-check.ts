/**
 * Local-only check of the OneNote lens against private captures in
 * `.spectra-local/onenote-private/families/` (written by the Bridge example
 * `onenote_capture`, gitignored). Prints counts and agreement rates only:
 * never names, text, ids or coordinates.
 *
 *   npx tsx scripts/onenote-private-check.ts
 */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { decodeIsf, HIMETRIC_PER_POINT } from "../src/features/spectra/lenses/onenote/isf";
import { openFamily } from "../src/features/spectra/lenses/onenote/board";
import { buildChangeSet } from "../src/features/spectra/lenses/onenote/changeset";
import { mergeBoards } from "../src/features/spectra/lenses/onenote/merge";
import { readFamilyPackage } from "../src/features/spectra/lenses/onenote/package";
import { normalizeWhiteboardContent } from "../src/features/spectra/whiteboard/model";
import { boundsOf, inkContent, strokeToBoard } from "../src/features/spectra/whiteboard/ink";
import { nativeKey } from "../src/features/spectra/lenses/onenote/hash";
import { child, parseXml, serializeXml, walk } from "../src/features/spectra/lenses/onenote/xml";

const folder = join(process.cwd(), ".spectra-local/onenote-private/families");
if (!existsSync(folder)) {
  console.log("no private captures");
  process.exit(0);
}
async function main() {
let strokes = 0, failed = 0, points = 0, placed = 0, offBy = 0, packetOffsets = 0, offsetSizesMatch = 0, missingPlacement = 0;
let pressure = 0, highlighter = 0, roundTrips = 0, pages = 0;
const failures = new Map<string, number>();
// The lens over whole families: opened, idle (no change set), merged to itself.
const lens = { families: 0, opened: 0, openFailed: 0, idle: 0, idleWrote: 0, mergeStable: 0, nodes: 0, drawings: 0, readOnly: 0 };
const headers = new Map<string, number>();
for (const file of readdirSync(folder).filter((name) => name.endsWith(".onepage"))) {
  const bytes = readFileSync(join(folder, file));
  const entries = unzipSync(bytes);
  const boardStrokes = new Map<string, ReturnType<typeof boundsOf>>();
  if (entries["manifest.json"]) {
    lens.families += 1;
    try {
      const pkg = readFamilyPackage(new Uint8Array(bytes));
      const opened = openFamily(pkg);
      lens.opened += 1;
      lens.nodes += opened.content.nodes.length;
      lens.drawings += opened.content.nodes.filter((node) => node.type === "drawing").length;
      for (const node of opened.content.nodes) {
        if (node.type !== "drawing") continue;
        const ink = inkContent(node.content);
        for (const stroke of ink.strokes) if (stroke.n) boardStrokes.set(stroke.n, boundsOf(strokeToBoard(node, ink.box, stroke)));
      }
      if (opened.readOnly) lens.readOnly += 1;
      const same = normalizeWhiteboardContent(structuredClone(opened.content));
      if ((await buildChangeSet(pkg, "base", opened, same as typeof opened.content, { expectedDigest: "d" })) === undefined) lens.idle += 1;
      else lens.idleWrote += 1;
      const merged = mergeBoards(opened.content, opened.content, opened.content).content;
      if (JSON.stringify(normalizeWhiteboardContent(merged)) === JSON.stringify(same)) lens.mergeStable += 1;
    } catch {
      // Counted only: a message could carry a page's words.
      lens.openFailed += 1;
    }
  }
  for (const [name, data] of Object.entries(entries)) {
    if (!name.startsWith("pages/")) continue;
    pages += 1;
    const source = new TextDecoder().decode(data);
    const page = parseXml(source);
    if (serializeXml(page) === source) roundTrips += 1;
    walk(page, (element) => {
      if (element.name !== "one:InkDrawing") return;
      const blob = child(child(element, "one:Data") ?? element, "spectra:Blob");
      const sha = blob?.attrs.sha256;
      if (!sha || !entries[`blobs/${sha}`]) return;
      const bytes = entries[`blobs/${sha}`]!;
      try {
        const decoded = decodeIsf(bytes);
        for (const stroke of decoded) {
          strokes += 1;
          points += stroke.x.length;
          if (stroke.pressure) pressure += 1;
          if (stroke.attrs.highlighter) highlighter += 1;
          const position = child(element, "one:Position");
          const minX = Math.min(...stroke.x) / HIMETRIC_PER_POINT;
          const minY = Math.min(...stroke.y) / HIMETRIC_PER_POINT;
          if (position && decoded.length === 1) {
            const pointX = Number(position.attrs.x), pointY = Number(position.attrs.y);
            // ISF packet coordinates can retain the stroke's old origin after
            // OneNote moves it. Position sets the current origin on the page.
            if (Math.abs(minX - pointX) > 1.5 || Math.abs(minY - pointY) > 1.5) {
              packetOffsets += 1;
              const size = child(element, "one:Size");
              const bounds = boundsOf(stroke);
              if (Math.abs(bounds.width / HIMETRIC_PER_POINT - Number(size?.attrs.width)) <= 1.5 &&
                  Math.abs(bounds.height / HIMETRIC_PER_POINT - Number(size?.attrs.height)) <= 1.5) offsetSizesMatch += 1;
            }
            const board = element.attrs.objectID && boardStrokes.get(nativeKey(element.attrs.objectID));
            if (!board) missingPlacement += 1;
            else {
              placed += 1;
              if (Math.abs(board.x * 0.75 - pointX) > 1.5 || Math.abs(board.y * 0.75 - pointY) > 1.5) offBy += 1;
            }
          }
        }
      } catch (error) {
        failed += 1;
        const message = error instanceof Error ? error.message.replace(/\d+/g, "#") : "unknown";
        failures.set(message, (failures.get(message) ?? 0) + 1);
        const key = bytes.slice(0, 1).join(",");
        headers.set(key, (headers.get(key) ?? 0) + 1);
      }
    });
  }
}
console.log({ pages, canonicalRoundTrips: roundTrips, strokes, failed, points, pressure, highlighter, placed, positionMismatch: offBy, missingPlacement, packetOffsets, offsetSizesMatch });
console.log("lens", lens);
if (failures.size) console.log("failures", Object.fromEntries(failures));
}

void main();
