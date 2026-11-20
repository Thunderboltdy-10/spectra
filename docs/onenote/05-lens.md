# 05 · The OneNote lens

Location: `src/features/spectra/lenses/onenote/`. It follows the two-layer pattern of the Office
lenses: a format-near **projection** (`OnenoteProjection`, like `DocxProjection`) and an
**adapter** to the work's content (`onenote-adapter.ts`, like `docx-adapter.ts`).

**Scope: one OneNote page ⇄ one board page.** A board can span several OneNote pages (a page
and its sub-pages, 01 D2, D19). The lens never sees the family: every call (`open`,
`materialize`, `confirm`, `reconcile`) is given one page package and the board page it is bound
to (`part`, 03 §2.5), and reads or writes only that board page. Grouping, page order and levels
are the server's business. This keeps the lens identical for a one-page and an 18-page board.

```
onenote/
  lens.ts            SpectraLens<OnenoteProjection, OnenoteSemanticDelta>, writeMode "changeset"
  package.ts         read/write the page package and the change-set package (fflate)
  page-xml.ts        tolerant parser + canonical serialiser (@xmldom/xmldom)
  outline.ts         OE tree ⇄ rich content blocks; T (CDATA HTML subset) ⇄ inline marks
  table.ts           one:Table ⇄ table block
  ink.ts             InkDrawing/InkWord ⇄ strokes; coordinate mapping
  ink-grouping.ts    strokes ⇄ board ink nodes (deterministic clustering, sticky membership)
  isf/               decoder.ts, encoder.ts, huffman.ts, tags.ts, subset.ts (stroke subsetting)
  shapes.ts          Spectra shapes/connectors/frames → stroke geometry
  manifest.ts        spectra.* Meta read/write, chunking
  anchors.ts         anchor map, id assignment, signature matching
  fidelity.ts        fidelity map
  merge.ts           three-way merge per object, conflict previews
  changeset.ts       projection diff → change-set package
  readback.ts        semantic digest, benign-normalisation rules, confirm
  onenote-adapter.ts OnenoteProjection ⇄ one BoardPage of WhiteboardContent (never the whole board)
```

## 1. Page package (input)

Produced by the Bridge (04 §6): `manifest.json`, `page.xml` (canonical, binaries replaced by
`<spectra:Blob sha256 size/>`), `blobs/<sha256>`. The lens validates: manifest version, every
referenced blob present with matching hash, XML root is `one:Page` in the 2013 namespace.
A `<spectra:Blob unavailable="true"/>` is valid: the object opens as a placeholder node
("Not downloaded yet") with its box, OCR text and alt text, classed PRESERVED. A package with
`complete: false` opens read-only (`capabilities` reports no write operations, reason "OneNote
is still downloading this page") until a complete package replaces it.
Unknown elements and attributes are kept in the parsed tree (never dropped) so untouched
subtrees can be re-emitted verbatim.

## 2. Projection

`onenoteProjectionSchema` in `projection-contracts.ts`:

```ts
type OnenoteProjection = {
  version: 1;
  title: { text: string; rich?: InlineRun[]; showDate: boolean; showTime: boolean };
  page: { color?: string; ruleLines?: "none"|"ruled"|"grid"; ruleSpacing?: number; rtl?: boolean;
          size?: { width: number; height: number } | "auto"; pageLevel: number; lang?: string;
          readOnly?: "future-content" | "legacy" | "section-read-only" };
  objects: OnenoteObject[];          // z order, lowest first
  tagDefs: TagDef[];
  extension: BoardManifest | null;   // decoded spectra.board Meta
  pageId?: string;                   // decoded spectra.page Meta (the board page id)
};

type OnenoteObject = { key: string;            // stable within this projection (node id once assigned)
                       box: { x: number; y: number; width: number; height: number; z: number;
                              widthSetByUser?: boolean };
                       meta?: { nodeId?: string; kind?: string };
                       author?: { name?: string; initials?: string; at?: string } } & (
  | { kind: "outline"; blocks: OutlineBlock[]; indents?: number[] }
  | { kind: "image"; blob: string; format: "png"|"jpg"|"emf"|"auto"; alt?: string; hyperlink?: string;
      printout?: boolean; background?: boolean; ocrText?: string }
  | { kind: "ink"; blob: string; strokeCount: number;      // one InkDrawing; in practice one stroke (§3.4)
      shape?: { isLine: boolean; anchors: [number, number][] } }
  | { kind: "file"; name: string; media?: "audio"|"video"; previewBlob?: string }
  | { kind: "opaque"; element: string }       // FutureObject and anything unrecognised
);

type OutlineBlock = { key: string; depth: number; align?: "left"|"center"|"right"; rtl?: boolean;
                      list?: { kind: "bullet"|"number"; format?: string; restartAt?: number };
                      tags?: { def: number; completed?: boolean }[]; quickStyle?: string } & (
  | { kind: "paragraph"; runs: InlineRun[] }          // text, marks, links, math, inline ink words
  | { kind: "table"; table: TableProjection }
  | { kind: "image"; image: …same as page image… }
  | { kind: "ink"; ink: …same as page ink… }
  | { kind: "file"; … }
  | { kind: "opaque"; element: string }
);
```

Units in the projection are **points**, as in the XML. Conversion to board pixels happens once,
in the adapter (`px = pt × 4/3`).

`semanticDigest` (extend the function in `seam-contract.ts`): a SHA-256 over the projection
with these removed: object ids, timestamps, authors, `key`s, blob ids replaced by the blob's
content hash, positions rounded to 0.05 pt, auto heights (height where `widthSetByUser` is false
and the object is an outline) dropped, ISF replaced by a decoded-geometry hash (points rounded
to 0.01 mm). Ink is digested as the **set of strokes** on the page (geometry hash + style +
relative z rank), independent of how strokes are grouped into board nodes and of how they are
split across `InkDrawing` elements. The digest answers "does the page say the same thing", which
is what readback confirmation needs.

## 3. Reading objects

### 3.1 Outlines → notes

- One `one:Outline` becomes one note node (board type `text`, 06 §2). `Position` → x, y;
  `Size.width` → width; height is derived by layout in Spectra and not authoritative.
- `OEChildren` nesting becomes `depth`. `one:List` becomes list marks. Collapsed state is
  PRESERVED.
- `one:T` CDATA is parsed as an HTML fragment with a strict allowlist: `span[style]` (font-family,
  font-size, color, background, font-weight, font-style, text-decoration, vertical-align), `a[href]`,
  `b`, `i`, `u`, `strike`/`del`, `sub`, `sup`, `br`. Anything else is kept as an opaque inline with
  its source so it can be re-emitted.
- Math: MathML inside the conditional comment maps through `equation-interchange.ts` to the
  shared equation inline. If conversion fails the run is opaque (PRESERVED) and rendered from
  its fallback text.
- `QuickStyleDef` (heading 1 to 6, title, cite, quote, code, normal) maps to rich-content block
  styles; the index is kept so an unchanged block re-emits the same style.
- Tags: `TagDef` type "To Do" (symbol 3) ↔ checklist item with `completed`. Other tags ↔ a block
  tag mark `{ name, symbol }` shown as a small icon; unknown symbols show a generic tag.
- `InkWord` runs inside an OE (handwriting in an outline) become **inline ink** runs: decoded for
  display, `recognizedText` kept for search and AI reads. They are PRESERVED in v1 (not editable
  in place); the surrounding typed text is editable.

### 3.2 Tables

`one:Table` → table block: column widths (points), `bordersVisible`, `hasHeaderRow`, cell
`shadingColor`, each cell a list of outline blocks (recursive). Tables can nest.

### 3.3 Images

`one:Image` → image node (page level) or image block (inside an outline). The blob is offered to
the asset layer through the new media route (`/api/spectra/lenses/onenote/media`, modelled on
`office/media/route.ts` and `asset-resolver-server.ts`). `isPrintOut` or `backgroundImage` images
become PRESERVED background nodes: visible, locked, drawn underneath, not editable (people ink
on top of printouts, which is the main OneNote workflow for PDFs). `OCRData/OCRText` feeds search
and AI reads.

### 3.4 Ink

**Measured:** OneNote writes one `one:InkDrawing` per pen stroke. A handwritten page is hundreds
of page-level ink objects, each with its own `objectID`, `lastModifiedTime` and `z`. So:

- One `InkDrawing` → one projection object of kind `ink`. Decode its ISF (§6); nearly always one
  stroke. A drawing with several strokes (older content, other tools) yields several strokes
  that share the object id and are distinguished by ordinal.
- The **adapter** groups strokes into board ink nodes (`ink-grouping.ts`), because a board node
  per stroke would mean thousands of nodes per page for selection, regions, AI reads and Yjs.

Grouping on first import (deterministic for a given package):

1. Order strokes by `z` (OneNote assigns z in drawing order; measured range 8..73 for 66
   strokes).
2. Walk in that order. A stroke joins the current group when all hold: same tool class (pen vs
   highlighter); no non-ink page object sits between them in z; its box, grown by 18 pt, touches
   the group's box; the group would stay under 400 strokes and under 1,200 × 800 pt. Otherwise it
   starts a new group.
3. Merge pass: two groups whose boxes overlap by more than half the smaller one and that are
   adjacent in z merge (same limits). This reunites a line of writing that was interrupted.
4. Group node id = `on_` + hash of its first stroke's id; box = union of stroke boxes.

Membership is **sticky**: once a stroke belongs to a node, the anchor map records it and later
opens never regroup it. A stroke that appears later in OneNote joins the nearest existing node
by the rule in step 2 (against that node's current box), else starts a new node. Without
stickiness, one new stroke could reshuffle every group and turn into a board-wide diff.

`ShapeInfo` (a shape drawn from OneNote's Draw tab) is kept on the stroke and surfaced on a
single-stroke node as `content.shapeHint`, so Spectra can offer "Convert to shape" and so an
unchanged hint is re-emitted. Not present on the handwritten pages sampled; S-10 captures one.

### 3.5 Everything else

`InsertedFile`, `MediaFile` → file node (PRESERVED): name, icon, preview image if present.
"Open in OneNote" is the action. `FutureObject` and unknown elements → opaque node with a neutral
placeholder ("Made in OneNote. Open in OneNote to edit."). `MeetingInfo`, `LinkedNote`,
`MediaIndex`, `OutlookTask` → kept in the tree, no node.

## 4. Fidelity map

Stored maps keep only rows that restrict editing (`shared/fidelity-map-storage.ts`, 15 §2). The
map below is the lens's in-memory map. What must survive between writes per object (OneNote
object ids, anchors) goes in the anchor map behind `anchorMapRef`, never in the stored map. A
read-only page's restriction is stored as one region row.

`fidelity.ts` builds a `LensFidelityMap` with one entry per object (using the new
`objectId` owner field) plus page-level entries.

| Feature | Class | Notes |
| --- | --- | --- |
| Page title | NATIVE | Rich formatting in titles is PRESERVED until the title is changed from Spectra |
| Outline position, width, paragraphs, marks, links, lists, indent, alignment | NATIVE | |
| Heading and paragraph styles (QuickStyle) | NATIVE | |
| To Do tags | NATIVE | checklist |
| Other tags | EQUIVALENT | icon + name |
| Tables: structure, widths, borders, header row, shading, cell content | NATIVE | |
| Images: bytes, position, size, alt text, link | NATIVE | EMF is PRESERVED (shown via preview) |
| Ink strokes: geometry, colour, width, highlighter, pressure | NATIVE | one OneNote ink object per stroke |
| Ink z-order, position, scale | NATIVE | how a move is written depends on S-5 (§6.2) |
| Grouping of strokes into ink nodes | EXTENSION | OneNote has no such grouping; kept in the anchor map and the board |
| Stroke tilt and other pen channels | PRESERVED | carried in the original ISF; lost only if Spectra re-encodes a stroke (partial erase) |
| Objects whose binary is still in the cloud | PRESERVED | placeholder until downloaded; page not writable meanwhile |
| Everything on a read-only page | PRESERVED as a locked base layer | additions live on a Spectra-only layer (below) |
| Page colour, rule lines | NATIVE | board background and grid |
| Math | EQUIVALENT | via equation interchange |
| Handwriting inside outlines (InkWord) | PRESERVED (v1) | shown, searchable, not editable |
| Printouts, background images | PRESERVED | locked background |
| Inserted files, audio, video, audio sync indexes | PRESERVED | |
| Authors, edit times, collapsed state, language | PRESERVED | |
| Future objects, meeting details, linked notes, Outlook tasks | PRESERVED | |
| Spectra sticky note, card | EQUIVALENT | outline holding a one-cell table with `shadingColor` = the note colour |
| Spectra shape with text | EQUIVALENT | ink outline of the shape + a centred text outline; fills are not shown in OneNote (recorded as a downgrade) |
| Spectra connector | EQUIVALENT | ink line with arrowhead + label outline; bindings in the manifest |
| Spectra frame | EQUIVALENT | ink rounded rectangle + title outline; membership in the manifest |
| Spectra embed of another work | EQUIVALENT | outline with the work's title as a link and one line of type/summary |
| Rotation of notes, layers, lock, hidden, groups, semantic labels, sources | EXTENSION | manifest only |
| Board pages beyond the first | not representable | linking requires one page (D2) |

Capabilities (`capabilities(profile, fidelityMap)`):

- `strict-native`: only NATIVE features are offered in the studio; shape, sticky, connector,
  frame and embed tools are unavailable with the reason "Not available on a OneNote page".
- `enhanced` (default for linked boards): everything is offered; EQUIVALENT and EXTENSION items
  are listed in the save receipt.
- `spectra-native`: an unlinked board; no restrictions.
- `aiOperations` lists the authoring operations (09) allowed under the profile, so AI and people
  are restricted identically (R6).

### Read-only pages (01 D16)

When the part's effective access is read-only (03 §8.2: OneNote reports the section read-only,
or the person chose "Follow OneNote"). This is per board page: one board can hold both kinds.

- Every node that comes from OneNote is placed on layer `onenote` (name "From OneNote",
  `locked: true`, `origin: "native"`; 06 §2.7). People and AI cannot edit, move or delete those
  nodes; the studio shows the lock reason "Read-only in OneNote".
- A second layer `mine` (name "My notes") sits above it and takes everything added in Spectra:
  ink, highlights, notes, shapes, embeds. All tools work there.
- `materialize` is never called. The save state reads "Read-only in OneNote. Your notes stay in
  Spectra." and the receipt area lists nothing as pending.
- External changes replace the `onenote` layer's nodes through the normal reconcile, keeping
  node ids via the anchor map. Since nobody can edit that layer in Spectra, there is no "ours"
  side and no conflict is possible. Notes on `mine` stay where they are. Each `mine` node
  records `over?: nodeId` (the native node under its centre when it was made, if any). When a
  reconcile moves or removes that node, the page gets the one-time notice "The page underneath
  changed" with a before/after view (the pre-change base layer is the replica's previous
  projection base). Nothing is moved automatically; automatic re-anchoring is in 12 "Later".
- If the section becomes writable later, the page stays as it is and the status offers "Send my
  notes to OneNote", which moves `mine` nodes to the default layer and queues a normal write.
- "Copy to my section" creates a new page (structure request `create`) in a writable section
  of a granted notebook, writes the base content into it and the person's notes as real OneNote
  content, and binds the board page to the copy. The original stays available as a read-only
  board. Gated by spike S-15; not offered until the copy is proven faithful (ink and images
  included).

## 5. Identity and the anchor map

`anchors.ts`. The anchor map is stored per local replica as a payload (`anchorMapRef`):

```ts
type AnchorMap = { version: 1; objects: Array<{
  nodeId: string; objectId?: string; kind: string; signature: string;
  children?: Array<{ blockId: string; objectId?: string; signature: string }>;  // OEs, rows, cells
  strokes?: Array<{ strokeId: string; objectId?: string; ordinal?: number; geometryHash: string }>;
}> };
```

For an ink node, `objectId` on the node itself is absent: the node is a Spectra grouping. Each
stroke maps to its own `InkDrawing` object id (`ordinal` only when a drawing holds several
strokes). A page with 2,000 strokes gives an anchor map of about 150 KB as JSON; store it
deflated.

Node id assignment on open, in order, deterministic for a given (package, previous anchor map):

1. `spectra.node` Meta present → that id. If two objects carry the same id (copy/paste in
   OneNote), the first in document order keeps it; later ones go to step 4.
2. Object id found in the previous anchor map → that node id.
3. Signature match among still-unmatched objects of the same kind (kind + content hash, then
   kind + box within 2 pt) → that node id. This survives object-id churn.
4. New id: `on_` + first 16 hex of SHA-256(`workId` | object id or signature | ordinal).

Block ids inside notes use the same ladder with OE object ids; when ids are absent, align by a
longest-common-subsequence over block text hashes. Stroke ids are `k_` + first 10 hex of the
decoded geometry hash, with an ordinal for exact duplicates, so they are the same on every
device and survive object-id churn. Matching a stroke on re-open: by `InkDrawing` object id
first, then by geometry hash (which also recognises a stroke OneNote re-created under a new id,
for example after its own lasso move if the geometry is unchanged relative to its box), then it
is a new stroke.

Page identity: `spectra.page` Meta = `<board page id>`, written on the first change set. It is
the page's identity, not the board's: which board a page belongs to is decided by OneNote's
hierarchy (03 §2.5), and a page that is promoted or demoted keeps its id while it changes
boards. On discovery, a page carrying a `spectra.page` value known to the same account attaches
to that board page (another device's replica of the same page) instead of importing a new one.
A value from another account, or one already bound to a different live OneNote page (the page
was duplicated in OneNote, which copies Meta), is ignored and replaced on first write.

### The board manifest (EXTENSION carrier)

`manifest.ts` writes `one:Meta name="spectra.board.<n>"` on the page: UTF-8 JSON, deflated,
base64, split into chunks of 200,000 characters. Content: manifest version; for each Spectra-only
node its full node JSON minus anything derivable from the OneNote objects; for each EQUIVALENT
node the list of `spectra.node` ids of the OneNote objects that represent it; connector bindings;
frame membership; layers; page settings. It never holds another page's content or anything
about the board as a whole. Rule: **opening a materialised package with no other input
reproduces the board exactly** (this is the seam contract, §10). Cap the manifest at 2 MB; above
that, the save receipt says which Spectra-only details were not carried and those features are
downgraded for that page.

## 6. Ink codec

### 6.1 Decoder (`isf/decoder.ts`)

Port the read path of dotnet/wpf `InkSerializedFormat` (MIT, keep attribution in the file
header). Must handle: multi-byte encoded integers (unsigned and signed), the GUID table, drawing
attribute blocks and tables, stroke descriptor blocks and tables, metric blocks, transform
blocks (all six kinds: isotropic scale, anisotropic scale, rotate, translate, scale-and-translate,
full matrix), stroke blocks with packet data compressed by bit-packing or adaptive Huffman with
delta-delta transforms, button data, stroke- and ink-level extended properties (kept as opaque
bytes keyed by GUID), and the compatibility header variants. Unknown tags are skipped by size.

Output per stroke: `{ x: Int32Array, y: Int32Array, pressure?: Uint16Array, attrs: { color,
width, height, tip, transparency, rasterOp, fitToCurve, ignorePressure }, transform, ext }` in
ink space (HIMETRIC after transform).

### 6.2 Coordinate mapping (`ink.ts`) **(gate S-5)**

**Read side, measured (spike run 1):** ISF coordinates are HIMETRIC in **absolute page space**.
`pt = himetric × 72 / 2540`. The XML `Position` equals the minimum x and y of the stroke's
points and `Size` their extent, both without pen width (verified on six strokes to within
0.6 pt). `inkOriginX/Y` were absent. So on read the lens takes geometry from the ISF and uses
`Position`/`Size` as a cross-check: if they disagree with the decoded bounds by more than 1 pt,
treat `Position`/`Size` as a placement transform of the ISF bounds (this is what a move or
resize inside OneNote may produce; S-5 confirms) and apply it. `inkToPage(stroke, position,
size)` is the single place this lives.

**Write side, open (S-5):** when Spectra moves or scales a stroke, either OneNote honours a
changed `Position`/`Size` with the original ISF (then moves re-send original bytes: exact and
cheap), or it ignores them and the ISF must carry the new coordinates. In the second case use
`isf/retarget.ts`: rewrite only the stroke's transform block (translate/scale) and leave packet
data untouched, so pressure and tilt survive. Re-encoding from board points is the last resort.
The change-set builder calls `inkPlacement(stroke, newBox)` and does not know which strategy is
in force.

Board representation: an ink node whose box is the union of its strokes' boxes in pixels,
`content.box` = intrinsic size, strokes packed relative to the node origin (06 §2.2). Moving the
node on the board changes four numbers; the lens turns that into per-stroke placements.

Style mapping: `rasterOp = MaskPen` or transparency with a wide rectangular tip → highlighter;
otherwise pen. Colour → palette token on exact match, else hex. Width in HIMETRIC → pixels.

### 6.3 Encoder (`isf/encoder.ts`) **(gate S-5, S-7)**

Only for strokes created or edited in Spectra. **One stroke per stream, one `InkDrawing` per
stroke**, matching what OneNote itself writes, so OneNote's lasso, eraser and ink-to-text treat
Spectra's ink like its own (S-13 confirms; a multi-stroke drawing is the fallback if OneNote
copes better with it for very large inserts). Emit the simplest stream WPF and OneNote accept:
one drawing-attributes block, one stroke descriptor (X, Y, and NormalPressure when the stroke
has pressure), HIMETRIC absolute page coordinates, no transform block, packet data with the
bit-packing compression (no Huffman). `Position` and `Size` are computed from the points
without pen width, as OneNote does. Optionally a stroke extended property with the Spectra
stroke id under a fixed Spectra GUID (kept only if S-6 passes).

Real strokes carry five packet properties and seven extended properties (measured). The encoder
does not try to reproduce those; S-7 checks that OneNote accepts strokes without them and
whether ink-to-text and ink replay still work on such strokes. If they do not, copy the
descriptor and the constant extended properties from a captured OneNote stroke of the same tool.

Acceptance: for the harness corpus, `StrokeCollection` loads every encoded stream and reports the
same point count, coordinates within 1 HIMETRIC unit, the same colour, width and highlighter
flag; OneNote accepts it and returns equivalent geometry on readback.

Fallback (D7-B): if acceptance is not met by the end of Phase 9, add `onenote/ink_transcode.rs`
to the Bridge using WinRT `InkStrokeBuilder` / `InkStrokeContainer.SaveAsync(Isf)`; the change set
then carries `<spectra:Strokes ref="blobs/…json"/>` and the Bridge substitutes ISF at apply time.
The lens interface does not change.

### 6.4 Subsetting (`isf/subset.ts`)

Rarely needed now that one drawing is one stroke: erasing a whole stroke is a delete step for its
object, and the other strokes are not touched at all. Subsetting applies only to a multi-stroke
`InkDrawing`: decode the original ISF from the carry, drop the erased strokes, and re-emit the
remaining strokes' original packet data and attributes unchanged.

Partial erase (the eraser cuts a stroke in two): delete the original object and add the pieces
as new strokes. The pieces are built from the original decoded packets (so pressure survives),
not from board points.

## 7. Materialise: building a change set

`changeset.ts`. Inputs: `carry` (base package + base projection), current projection (from the
adapter), the anchor map.

1. Convert the current board to an `OnenoteProjection` through the adapter (EQUIVALENT nodes
   expand to their OneNote objects, §4).
2. Diff base → current at page-object granularity, keyed by node id:
   - **Unchanged** objects are omitted. PRESERVED objects are always omitted.
   - **Changed outline**: OneNote replaces an outline whole, so emit the full outline, built by
     *surgery on the base XML subtree*: unchanged `one:OE` subtrees are copied verbatim (keeping
     ids, authors, styles, unknown children); changed blocks are regenerated with their existing
     `objectID`; new blocks have none.
   - **Changed image**: full element with existing `objectID`; `one:Data` is the original blob
     unless the bytes changed.
   - **Ink is diffed per stroke**, not per ink node. For each stroke of each changed ink node:
     unchanged and node box unchanged → omitted; node moved, scaled or re-ordered → the stroke's
     `InkDrawing` with its `objectID` and new placement (§6.2); new stroke → new `InkDrawing`
     without `objectID`; erased stroke → delete step for its object id; partially erased →
     delete + new pieces (§6.4). Moving a 300-stroke node is 300 small elements in one update
     step (about 200 KB of XML), which is fine; S-9 measures it.
   - **Regrouping only** (strokes moved between ink nodes in Spectra, nothing visible changed):
     no change set at all; the anchor map is updated locally.
   - **New object**: element without `objectID`, with `one:Meta name="spectra.node"`.
   - **Deleted object**: a delete step with its object id from the anchor map. An object with no
     known id cannot be deleted blind; the lens then fails the materialisation with
     `anchor-missing`, the client re-opens the latest package, and retries.
   - **Title, page settings**: included only if changed.
   - **Meta**: `spectra.page` if absent; `spectra.board.*` if the manifest changed (all chunks
     re-sent, stale higher-numbered chunks emptied).
3. Z order: OneNote's `Position z`, an integer per object (per stroke for ink). The board's
   `order` keys map to z by rank. Strokes inside one ink node keep consecutive z values in
   stroke order. Only objects whose relative order changed are re-sent; new objects take z
   values above the page's current maximum unless placed below something on purpose.
4. Colours: resolve theme tokens to fixed light-theme RGB through a table in `ink.ts` /
   `outline.ts` (same idea as `drawingml-colors.ts`).
5. Validate every step's XML against the 2013 schema (fixture XSD) before returning. Invalid →
   throw `onenote-changeset-invalid` with the step; never send unvalidated XML to a Bridge.
6. Compute `expectedDigest` = semantic digest of the intended projection.
7. Package (04 §7 layout). Return `{ mode: "changeset", payload, expectedDigest, summary }`.

Preservation proof (`preservation-proof.ts`, new intent `changeset`): assert that every object id
in the base package that is neither in an update step nor a delete step is absent from the change
set entirely, and that every verbatim-copied OE subtree is byte-equal to its base. This runs in
the route before queuing, like the Office proofs.

`mutate(carry, delta)` is implemented for AI and command edits that arrive as
`OnenoteSemanticDelta` (insert/update/delete object, edit outline blocks, add/remove strokes):
it applies the delta to the base projection and calls the same change-set builder.

## 8. Confirm (readback)

`readback.ts`, `lens.confirm`:

1. Open the readback package; assign ids with the *expected* mapping: new objects are matched to
   the nodes the change set created by `spectra.node` Meta, then by signature.
2. Compute the digest. Equal → `{ confirmed: true }`, new anchor map (now with OneNote's ids).
3. Not equal → compute `differences`. Run them through **benign-normalisation rules**
   (`readback-normalisation.ts`): a data table of known, harmless OneNote rewrites (for example
   an outline's height recomputed, a font-size rounded, an empty trailing paragraph added). Each
   rule names the fixture that justifies it. If every difference is benign → confirmed, and the
   projection base becomes the readback so the difference does not reappear as an external edit.
4. Otherwise → `{ confirmed: false, differences }`; the route runs the normal reconcile path.

Rules may only be added with a harness fixture that shows OneNote doing it. No heuristics.

## 9. Reconcile external changes

The merged board reaches Yjs as the smallest edit, keyed by node id, as documents do since
`document-fragment-sync.ts` (15 §4): one changed outline changes one node, and leases and cursors
on the others survive. External changes arrive through the server outbox with no tab open
(15 §1).

Same three-way shape as the Office lenses, per object, using `three-way-merge.ts`:

- base = `projectionBaseContent`, theirs = the new package's projection, ours = the live board.
- Node added on one side → kept. Deleted on one side and untouched on the other → deleted.
  Deleted on one side and edited on the other → conflict.
- Notes: merge per block; within a block, text changed on both sides differently → conflict for
  that note.
- Tables: per cell.
- Ink: merged per stroke across the whole page, then mapped onto nodes. Adds union (a stroke new
  in OneNote joins a node by the sticky grouping rule, §3.4); deletes win; a stroke moved on one
  side and erased on the other is erased; a stroke moved differently on both sides takes the
  later change (OneNote's, as the external edit) with no conflict record, since ink positions
  are not worth interrupting someone for. An ink node whose every stroke was deleted in OneNote
  is removed.
- Images: bytes or box changed on both sides differently → conflict.
- Spectra-only nodes have no "theirs" unless the manifest changed; if the user deleted the
  OneNote objects representing an EQUIVALENT node, that is a delete of the node.
- If the user edited the OneNote objects representing an EQUIVALENT node (moved the shape's ink,
  retyped its label): position and text changes are mapped back to the node when unambiguous;
  otherwise the node is **dissolved** into its native parts (the ink becomes an ink node, the
  label a note) and the receipt says so. Nothing is silently discarded.

Conflict previews: each side of a conflicted object is rendered with the engine's static
renderer (07 §9) to an image for the existing "Two versions" surface.

Result goes through `nativeReconciliation.commit` unchanged: checkpoint, Yjs update with
`native:<operationId>`, version, `projectionBase*`, receipt.

## 10. Production seam

`runOnenoteProductionSeam` in `seam-contract.ts`, the same contract the three Office seams
enforce, adapted to change sets:

```
open(base) → adapter → mutate board (a list of scripted mutations) → adapter back → materialize
→ apply change set to base with the reference applier → open(result) → adapter
⇒ result board ≡ mutated board (semantic digest), and preservation proof holds
```

The **reference applier** (`scripts/fidelity-harness/onenote-apply.ts`) is a pure TypeScript
simulation of `UpdatePageContent`/`DeletePageContent` semantics (replace by id, append new with
synthetic ids, leave the rest). It lets the seam run in CI without OneNote. The Windows harness
runs the same scenarios against real OneNote and asserts both produce the same digest; any
divergence becomes a fixture and either a lens fix or a benign-normalisation rule.

## 11. Route

`src/app/api/spectra/lenses/onenote/route.ts`, structured like `office/route.ts`:

- Every action takes `part` (the board page id) and touches only that board page.
- `action: "open"`: load payload by ref, `lens.open`, adapter, stage projection, return state.
- `action: "reconcile"`: three-way merge, conflict previews, commit.
- `action: "materialize"`: build change set, preservation proof, receipt, queue with
  `writeMode: "changeset"`.
- `action: "confirm"`: §8; state `write_confirmed` or fall through to reconcile.
- Bounded work: reject packages over the size limit before parsing; cap decoded stroke count per
  request (500,000) and fail with a clear reason beyond it.
- Auth and tenancy checks identical to the Office route (reuse its helpers; do not copy them).

## 12. Other providers

Out of scope (01 O-3): only the Bridge with OneNote on this computer. The lens is written
against the page package, not against COM, so nothing here would need to change if that
decision were ever revisited.
