# 06 · Whiteboard content model and Yjs shape

The current model (`whiteboard/model.ts`) is a flat list of boxes with untyped `content`,
addressed by array index, with a shared `zOrder` array and a `drawing` type that nothing draws.
This file defines its replacement. Call the current stored shape **W1** and the new one **W2**
(bump the whiteboard schema version in the registry by one). W2 replaces W1 outright: there are
no boards to keep, so nothing here reads, converts or tolerates W1 (01 D21).

## 1. Principles

1. One board page can hold everything a OneNote page holds, and everything the current studio
   can make. A board holds a OneNote page together with its sub-pages, one per board page.
2. Every element that two people can add at the same time lives in an identity collection.
3. Every path used for presence, regions, choreography and AI is keyed by id, never by index.
4. A pointer gesture produces one small document change, on release.
5. Ink is compact, append-friendly and bounded.
6. Stored content stays arrays-of-records, so Convex value limits (1,024 fields per object,
   nesting depth) never depend on board size.

## 2. Content schema (W2)

`src/features/spectra/whiteboard/model.ts` (types and pure helpers) and
`artifacts/schemas.ts` (`whiteboardContentSchema`, strict zod).

```ts
type BoardContent = {
  schema: 2;
  home: { x: number; y: number; zoom: number; pageId: string };   // opening view; replaces `viewport` (§2.6)
  pages: Array<{ id: string; name: string; level?: 1 | 2 | 3;      // indent in the Pages panel (§2.8)
                 background?: PageBackground }>;
  layers: Array<{ id: string; pageId: string; name: string; visible: boolean; locked: boolean;
                  origin?: "native" }>;                                  // §2.7
  nodes: BoardNode[];
  edges: BoardEdge[];
  sources?: Array<{ id: string; label: string; url?: string; artifactId?: string }>;
  settings?: { gridSize?: number; snapToGrid?: boolean; showGrid?: boolean; canvasColor?: string;
               ruleLines?: "none" | "ruled" | "grid"; ruleSpacing?: number };
};

type BoardNodeBase = {
  id: string;                       // ^[a-z][a-z0-9_-]{2,63}$  (never purely numeric; see §3)
  pageId: string; layerId: string;
  x: number; y: number; width: number; height: number; rotation: number;
  order: string;                    // fractional order key (§2.5); replaces zIndex and zOrder
  parentId?: string; frameId?: string;
  locked?: boolean; hidden?: boolean;
  semanticLabel?: string; accessibilityOrder?: number;
  provenance?: { source?: string; sourceId?: string; createdAt?: number; by?: string };
  style?: NodeStyle;
};

type BoardNode = BoardNodeBase & (
  | { type: "text";   content: { doc: NoteDoc; autoHeight: true } }                 // a note container (OneNote outline)
  | { type: "note";   content: { doc: NoteDoc } }                                   // sticky
  | { type: "card";   content: { doc: NoteDoc } }
  | { type: "shape";  content: { shape: ShapeKind; doc?: NoteDoc } }
  | { type: "frame";  content: { title: string } }
  | { type: "group";  content: Record<string, never> }
  | { type: "image";  content: { assetId: string; alt?: string; link?: string; natural?: [number, number];
                                 crop?: [number, number, number, number]; background?: boolean } }
  | { type: "embed";  content: { artifactId: string; view?: string; title?: string } }   // unchanged semantics
  | { type: "table";  content: { table: TableBlock } }                              // same model as a table block in a note
  | { type: "ink";    content: InkContent }                                         // replaces "drawing"
  | { type: "file";   content: { name: string; assetId?: string; media?: "audio" | "video"; previewAssetId?: string } }
  | { type: "opaque"; content: { label: string; previewAssetId?: string; origin: "onenote" } }  // PRESERVED native object
);
```

`content` is no longer `unknown`. `normalizeBoardContent` is the only place that accepts loose
input; everything downstream is typed.

### 2.1 Notes (`NoteDoc`)

```ts
type NoteDoc = { v: 3; blocks: RichBlock[] };   // the shared rich-content AST, blocks carry ids
```

Uses `src/features/spectra/rich-content/` (EDITORS.md: one model, one renderer). The AST gains,
at `SPECTRA_RICH_CONTENT_VERSION = 3`:

- `table` block: `{ id, kind: "table", columns: [{ id, width }], rows: [{ id, cells: [{ id, shade?, blocks }] }], header?, borders? }`.
  If the document editor already has a table representation outside this AST, unify on this one
  in the same step; do not ship two.
- `image` block: `{ id, kind: "image", assetId, alt?, width?, link? }`.
- `inkLine` block: `{ id, kind: "inkLine", strokes: InkContent, recognizedText? }` (handwriting
  inside a note; read-only in v1).
- Block attributes: `depth` (indent level), `tags?: [{ name, symbol }]`, `align`, `rtl`.
- Checklist items already exist (`RichListItem.checked`).

Text inside a block is edited through the shared TipTap-based editor. Concurrency granularity is
the **block**: two people typing in different paragraphs of one note merge; two people typing in
the same paragraph resolve last-writer-wins for that paragraph. This matches OneNote's own
paragraph-level merge and the lens's per-block reconcile. (Character-level co-editing inside a
block is a possible later upgrade by storing block text as Y.Text; the schema allows it because
blocks are records in a collection.)

### 2.2 Ink (`InkContent`)

```ts
type InkContent = {
  box: [number, number];                 // intrinsic width, height; strokes are in this space
  origin?: [number, number];             // offset of stroke space inside the box (default 0, 0); lets the box grow left/up without rewriting strokes
  styles: InkStyle[];                    // identity collection, small
  strokes: InkStroke[];                  // identity collection, "live" strokes
  sealed?: InkChunkRef[];                // identity collection, immutable chunks (§6)
  shapeHint?: { isLine: boolean; anchors: [number, number][] };
  recognizedText?: string;
};
type InkStyle  = { id: string; tool: "pen" | "highlighter" | "pencil"; color: string; width: number;
                   opacity?: number; tip?: "round" | "flat"; pressure?: boolean };
type InkStroke = { id: string; s: string; p: string; t?: number };     // s = style id, p = packed points
type InkChunkRef = { id: string; ref: string; count: number; bbox: [number, number, number, number];
                     erased?: string };  // ref = content hash of the chunk asset; erased = packed list of stroke ordinals
```

Packed points (`p`), defined in `whiteboard/ink/pack.ts` with a pure encoder/decoder and a
property test (decode(encode(x)) = x):

- base64url of: flags byte (bit 0 pressure present, bit 1 time present), varint point count,
  then per point zigzag-varint Δx, Δy in **1/16 px**, optional pressure byte (0 to 255), optional
  varint Δt in ms.
- Typical cost 2 to 3 bytes per point. Hard limits: 8,192 points per stroke (longer strokes are
  split at capture), 24,000 characters per packed string.

The node's `x, y, width, height` place and scale the group; moving or resizing an ink group
changes four numbers and never rewrites strokes.

Grouping rule for hand-drawn ink (`whiteboard/ink/grouping.ts`): a new stroke joins the author's
most recent ink node when it starts within 1.5 s of the previous stroke's end, lies within 48 px
of that node's box, uses the same layer, and the node has fewer than 400 live strokes; otherwise
a new ink node is created. Joining may grow `box` and the node box; origin shifts are expressed
by updating `x, y` and `content.origin` so existing packed strokes are not rewritten.

Ink imported from OneNote arrives as one object per stroke and is grouped by the lens with a
spatial rule of the same shape and the same 400-stroke cap (05 §3.4). Both rules live in
`whiteboard/ink/grouping.ts` and share their constants, so hand-drawn and imported ink produce
nodes of similar size. "Group" and "Ungroup ink" commands let a person override either.

Colours are palette tokens (`ink-black`, `ink-blue`, `ink-red`, `ink-green`, `ink-gold`,
`ink-violet`, plus highlighter tokens) or `#rrggbb`. Tokens resolve per theme at render time and
to fixed RGB in the lens.

### 2.3 Edges

```ts
type BoardEdge = { id: string; pageId: string; layerId: string; from: string; to: string;
                   fromAnchor?: Anchor; toAnchor?: Anchor; route?: "straight" | "elbow" | "curve";
                   waypoints?: [number, number][]; label?: string; order: string;
                   style?: EdgeStyle; locked?: boolean };
```

### 2.4 Styles

`NodeStyle` and `EdgeStyle` become closed types (fill, stroke, strokeWidth, radius, color, font
defaults, shadow, dash) with token-or-hex colours, replacing `Record<string, unknown>`.

### 2.5 Order keys

`shared/fractional-order.ts`: base-62 strings, `orderBetween(a?: string, b?: string): string`,
with two random trailing characters so concurrent inserts at the same place do not collide.
Stacking order = sort by `(order, id)`. `zOrder` and `zIndex` are removed from stored content.
`orderedNodes(content, pageId)` is the one helper every reader uses.

### 2.6 Viewport

The shared opening view is `home`, written only by the explicit command "Set as opening view".
A person's own pan and zoom, per board page, are stored locally per work (IndexedDB/localStorage,
wrapped in try/catch) and broadcast through presence (for follow mode), never written to the
document.

### 2.7 Layers and read-only native content

Layers are per page; every page has a default layer `main` that is created by
`normalizeBoardContent` when absent. Layers order above/below each other by array position;
`order` keys sort nodes within a layer.

A board page whose effective access is **read-only** (01 D16: OneNote says so, or the person
chose to follow only) has two layers, created by the lens adapter: `onenote` (`origin: "native"`, `locked: true`, name "From OneNote") holding everything
that came from OneNote, and `mine` ("My notes") above it for everything added in Spectra. Rules
enforced in one place, `canEditNode(content, node, actor)` in `model.ts`, used by the engine,
the commands, the Yjs delta planner and AI authoring alike:

- A node on a layer with `origin: "native"` and `locked: true` cannot be changed or removed by
  any actor except the native reconcile (`origin` `native:<operationId>`).
- New nodes go to the topmost unlocked layer of the page.
- The layer's `locked` flag cannot be cleared from the layers panel while `origin` is `native`;
  it clears only when the lens reports the page writable.

This is also the general mechanism for "lock the background" on any board.

### 2.8 Pages

A board is a list of pages. For a board linked to OneNote each page is one OneNote page: page 1
is the top-level page, the rest are its sub-pages in OneNote's order (01 D2).

- `level` (default 1) is the indent shown in the Pages panel. Page 1 is always level 1. A page
  may be at most one level deeper than the page before it; `normalizeBoardContent` clamps.
  On an unlinked board it is plain organisation; on a linked board it is OneNote's `pageLevel`
  relative to the root and changing it is a structure request (03 §5).
- `name` is the page's title. On a linked board, page 1's name and the board's title are the
  same value; the studio edits one field.
- Page order is the array order. `pages` is an identity collection (§3), so two people adding
  pages at once both succeed, and a reorder is a move, not a rewrite.
- Nothing about sync state is stored in content. Whether a page is loaded, read-only, waiting or
  conflicted comes from its replica (03 §2.5) and is joined in the studio.
- Moving a page to another board (`boards.movePages`, 03 §2.6) moves its `pages` entry, its
  layers, nodes, edges whose two ends are on it, and sealed-chunk references, keeping every id.
  Edges that would cross boards cannot exist: an edge's ends are always on one page.

### 2.9 Limits (enforced by the zod schema and by `whiteboardProblems`)

| Thing | Limit |
| --- | --- |
| Pages | 500 (unchanged); the largest real OneNote family measured is 18 |
| Nodes per board | 20,000 |
| Edges per board | 10,000 |
| Coordinates | ±1,000,000 (unchanged); width/height 1 to 100,000 (ink and text may be smaller than today's 20 minimum) |
| Live strokes per ink node | 400 (then a new node) |
| Blocks per note | 2,000 |
| Table | 200 rows × 50 columns |
| Board JSON after sealing | ≤ 600,000 characters (hard ceiling `MAX_PROJECTION_JSON_CHARS` 900,000) |

## 3. Id-keyed paths

Today `/content/nodes/12/x`. From now on `/content/nodes/n_8fk2/x`.

Rule (general, enabled for whiteboard first): **when a path token addresses an element of an
array whose elements carry `id`, the token is that element's id.** A token made only of digits
still means an index, for arrays without ids. Ids are constrained to never be purely numeric
(§2), and JSON-pointer escaping (`~0`, `~1`) applies to ids as to any token.

Changes:

| File | Change |
| --- | --- |
| `collaboration/artifact-live-preview.ts` `valueAtPath`, `pointer`, `withStringAt`, `collectStringChanges` | Resolve/emit id tokens for identity arrays. Add `pointerFor(root, pathSegments)` that walks the value and substitutes ids. |
| `collaboration/performance.ts` `setPointer`, `diffPaths`, `performancePatches` | Same resolution. For identity arrays, diff **per element**: added element → patch at `/…/<id>` with the element; removed → patch at `/…/<id>` with `undefined`; changed → recurse. The rule "lists that change length travel whole" then applies only to arrays without ids. Order is carried by each node's `order` key, so no list needs to travel. |
| `collaboration/control-descriptors.ts` | Patterns such as `/nodes/*` already match one token; labels resolve the node by id ("Note", "Ink", "Table" + ordinal or first words) instead of "Card N". |
| `collaboration/interaction-choreography.ts` | `spatialBeats` regex becomes `/content/nodes/([^/]+)/(x|y|width|height)`. |
| `artifacts/registry.ts` whiteboard regions | Region path `["nodes", node.id]`. |
| DOM contract | `data-spectra-target="/content/nodes/<id>"`; canvas-rendered nodes get their target from the engine's hit map instead of the DOM (07 §8). |
| Gateway `scripts/collaboration-native-projection.mjs` `nativeChangedRegionIds` | Uses ids already; verify no index paths leak into region derivation. |

Mixed-version rooms during rollout: a client that does not understand id tokens would fail to
resolve a presence target and show no cursor there, which is acceptable for the length of a
deploy; it must not throw. Add a defensive test: unknown token on an array → `undefined`, no
exception. Bump the interaction protocol's minor version so newer clients can detect older peers
and send index paths to them only if the implementing agent finds a cheap way; otherwise accept
the degradation.

## 4. Yjs shape

### 4.1 Identity collections, scoped by type

`shared/yjs-collections.mjs` has one global `IDENTITY_FIELDS` set. It lacks `nodes` and `edges`,
so an empty board's `nodes` is a plain Y.Array until the first node arrives, and two people
adding the first node concurrently each create a separate collection, losing one (13 §1).

Fix: make identity fields a function of the type.

```js
export function identityFieldsFor(typeKey) { … }   // global set ∪ per-type additions
// whiteboard additions: pages, layers, nodes, edges, strokes, styles, sealed, blocks, rows, cells, columns
```

Per-type scoping matters: `rows`, `cells`, `columns` must not become collections for sheets,
which has its own cell encoding. Thread `typeKey` through every caller (`structured-adapters.ts`,
the gateway mirror, any Convex-side reader).

### 4.2 Atomic and text fields

- `p` (packed strokes), `erased`, `ref`, `order` are **atomic strings**: add to
  `ATOMIC_STRING_FIELDS` in both `structured-adapters.ts` and
  `scripts/collaboration-native-projection.mjs`. The fallback regex that treats keys ending in
  `Text|Notes|Description|Prompt|Content` as Y.Text must not catch `recognizedText` (make it
  atomic explicitly).
- Number arrays that are tuples (`box`, `bbox`, `natural`, `crop`, `waypoints` items) are atomic
  values; confirm the adapter replaces them as a unit and does not diff by element.
- Block inline runs inside a `RichBlock` are stored as one atomic JSON value per block (§2.1).

### 4.3 The whiteboard adapter and delta plan

Replace `new StructuredWorkYjsAdapter("whiteboard", normalizeWhiteboardContent)` with a
`WhiteboardWorkYjsAdapter` that extends the structured adapter and adds a delta path, on the
model of `planSheetsCellProjection` / `applySheetsCellProjection`.

```ts
type BoardDelta =
  | { op: "node.add"; node: BoardNode }
  | { op: "node.patch"; id: string; set: Partial<…top-level node fields…>; content?: Partial<…> }
  | { op: "node.remove"; id: string }
  | { op: "edge.add" | "edge.patch" | "edge.remove"; … }
  | { op: "stroke.add"; nodeId: string; strokes: InkStroke[]; styles?: InkStyle[]; box?: [number, number] }
  | { op: "stroke.remove"; nodeId: string; ids: string[] }
  | { op: "block.set"; nodeId: string; block: RichBlock; after?: string | null }   // add or replace by id
  | { op: "block.remove"; nodeId: string; id: string }
  | { op: "cell.set"; nodeId: string; rowId: string; cellId: string; blocks: RichBlock[] }
  | { op: "page.add" | "page.patch" | "page.remove"; … }
  | { op: "layer.add" | "layer.patch" | "layer.remove"; … }
  | { op: "settings.patch"; set: Partial<BoardContent["settings"]> }
  | { op: "home.set"; home: BoardContent["home"] };

planBoardDeltas(deltas): { regionIds: string[]; apply(doc: Y.Doc, origin): void; bytesEstimate: number }
```

- `NativeArtifactYjsModel.replaceSnapshot` gets a whiteboard branch like the sheets one: when the
  studio submits deltas, claim the regions of the touched nodes (not `artifact:structure`) and
  apply the plan in one transaction. Full `applyProjection` remains for import, restore,
  AI whole-board replace.
- Each delta touches only the Y.Map entries it names. Cost is proportional to the change.
- A plan whose estimate exceeds 600 KB is split into several transactions (large paste, ink
  import), each under `MAX_DURABLE_UPDATE_BYTES` (760 KB), sharing one change group so undo and
  history treat them as one step. Use `shared/collaboration-change-group-capacity.ts` to size.
- Undo: `Y.UndoManager(workRoot)` already tracks `localHuman` and `referenceInsertion`. Add the
  origin used for strokes to the tracked set and set `captureTimeout` so strokes drawn within
  600 ms group into one undo step.
- `WorkTransactionKind` gains nothing; strokes are `local_human` or `ai_semantic_edit`.
- `deriveSemanticRegions` returns one region per node (id = node id, as today), plus page, layer,
  source and settings regions. Region kinds: `canvas_note`, `canvas_ink`, `canvas_table`,
  `canvas_image`, `canvas_node` (others), `canvas_edge`.

### 4.4 Gateway mirror

`scripts/collaboration-native-projection.mjs` duplicates the adapter in plain JS. Every rule in
§4.1 to §4.3 that affects how a projection is read from or written to the Y.Doc must be mirrored
there in the same commit, and `collaboration-native-projection.test.mjs` plus
`native-yjs-models.test.ts` must assert **cross-implementation equality**: build a W2 board,
apply it with the TypeScript adapter, project it with the gateway code, and deep-compare; then
the reverse. Add this as a fixture-driven test over at least: empty board, 1 node of every type,
ink node with 400 strokes, sealed ink, note with a table, 5,000 mixed nodes.

(Improvement worth doing here: move the shared field sets and collection helpers into `shared/`
as `.mjs` so both sides import the same file, the way `yjs-collections.mjs` already works. See
13 §3.)

## 5. Projection size and out-of-line content

`MAX_PROJECTION_JSON_CHARS` / `UTF8_BYTES` (900,000), `MAX_DURABLE_UPDATE_BYTES` (760 KB),
`MAX_REALTIME_MESSAGE_BYTES` (1 MB). Whiteboard is already in
`CONTENT_ADDRESSED_BLUEPRINT_KEYS`, and `convex/collaborationDurablePayload.ts` supports
`spectraContentRef`. During Phase 2 confirm exactly which paths those cover for whiteboards
(snapshots, versions, durable updates) and write the result into this file. The design below
does not depend on raising any limit.

## 6. Sealing ink

Goal: a board with tens of thousands of strokes keeps a small Y.Doc and a bounded projection.

- A **chunk** is an immutable asset (`convex/artifactAssets.ts`, new kind `ink-chunk`,
  content-addressed by SHA-256): header (version, stroke count, style table) + concatenated
  packed strokes with a per-stroke offset index and bbox.
- **When:** an ink node is sealed when it has had no stroke added or removed for 10 minutes and
  holds more than 150 live strokes, or when the board's projection exceeds 600,000 characters
  (seal the largest idle groups until under 400,000).
- **Who:** one authority, the gateway, as a `normalization` transaction, so two clients never
  seal the same strokes differently. The gateway writes the chunk asset, then in one Y
  transaction removes the sealed strokes from `strokes` and adds the `sealed` entry. Clients
  treat a stroke id that disappears from `strokes` and appears in a chunk as the same stroke (no
  flicker: the renderer keeps its cached bitmap).
- **Erasing a sealed stroke** records its ordinal in the chunk ref's `erased` (packed sorted
  ordinals), a small atomic string. A chunk with more than 60 percent erased is rewritten by the
  gateway.
- **Editing a sealed group's geometry** (move/scale) is still just the node box.
- **Reading:** the engine fetches chunks for visible ink only, caches them in memory and
  IndexedDB by hash. The lens route and exports fetch chunks server-side.
- **AI and search** never read chunks; they use `recognizedText`, bbox and counts.
- Undo of an erase on a sealed stroke restores the ordinal; undo never needs to unseal.

Sealing is Phase 4b. The schema includes `sealed` from Phase 2 so it does not change again.

## 7. Replacing W1 (no migration)

Decided (01 D21): no existing board has to survive. Therefore:

- `normalizeBoardContent(value)` accepts W2 only. It fills defaults and repairs small
  inconsistencies (missing default layer, page levels, duplicate order keys) and nothing else.
  Content without `schema: 2` is rejected by the zod schema like any other invalid content.
- No dual-read, no W1 branch anywhere, no gateway room migration, no stored-content migration,
  no forward-compatible reader, no staged switch.
- `WORK_YJS_SCHEMA_VERSION` moves 2 → 3. A whiteboard room stored at version 2 is not loaded;
  the gateway answers with the existing "can't open this" path. Rooms of other work types are
  untouched by the bump only if the version is per type; check, and if it is one global number,
  version the whiteboard adapter separately instead (`whiteboardShapeVersion` inside the room's
  meta map) so no other type is affected.
- Before the switch, one script prints how many whiteboard works, versions and device-store rooms
  exist, per account, counts only, and the counts go in the step note (expected: none). If any
  exist they stay stored and show the existing "can't open this" state; nothing deletes them
  automatically. This is the entire compatibility budget.
- Board blueprints (`artifacts/blueprint-catalog.ts`), showcase and landing boards, eval
  fixtures and test fixtures are rewritten by hand in W2.
- The Spectra package format (`lenses/spectra-package.ts`) bumps its whiteboard `schemaVersion`;
  older whiteboard packages are refused with the existing "made by a different version" message.
- Bridge local store (`bridge-core/src/works.rs`) holds opaque Yjs updates; add a test that a
  W2 room round-trips through the device store.

Acceptance: `grep` finds no reader of `zOrder`, `zIndex`, `viewport` or `drawing` on a board
outside git history; every scenario in the six existing whiteboard test files has a W2 test.

## 8. Helper API (replaces `whiteboardNodeText` and friends)

`whiteboard/model.ts` exports, all pure:

- `normalizeBoardContent`, `createBoardNode(kind, at, defaults)`, `orderedNodes`, `nodeById`,
  `nodePlainText(node)`, `boardPlainText(content)`, `nodeBounds`, `boardBounds(pageId)`,
  `applyBoardDeltas(content, deltas)` (the pure twin of the Yjs plan, used by the engine store,
  tests, AI authoring and the reference applier), `boardProblems(content)`.
- `applyBoardDeltas` and the Yjs plan must agree: property test that applying random deltas to a
  board through both yields equal projections.

Callers to update are listed in [00-impact.md](00-impact.md) §E to §I; notably
`convex/spectraShared.ts` (summaries: counts of notes, ink groups, tables, images; "hollow"
checks must treat an ink-only board as non-empty), `shared/semantic-chunks.ts` (`whiteboardUnits`
emits one unit per note, table and recognised ink text, grouped by frame then page), and
`shared/artifact-embed-placement.ts`.
