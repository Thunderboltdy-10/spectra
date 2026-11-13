# 07 · Whiteboard engine and studio

Today the whole board is one component (`components/whiteboard-studio.tsx`, 4,247 lines): every
node is a DOM element, edges are one `<svg className="whiteboard-edges">`, the whole content is
normalised on every change, and a pointer move re-renders React. There is no ink. That shape
cannot reach "type, draw, embed, never lag" on a page with 300 strokes, let alone a real
OneNote page.

Decision (01 D9): an in-repo hybrid engine. Canvas for what is many and simple (ink, connectors,
shapes, frames, selection), DOM for what is few and rich (notes being read or edited, tables,
embeds). No new runtime dependency; `yjs`, `@tiptap/core` and the shared rich-content renderer
are reused.

## 1. Layout

```
src/features/spectra/whiteboard/
  model.ts                 W2 types and pure helpers (06)
  engine/
    store.ts               scene store: nodes by id, per-page order, dirty sets, subscriptions
    spatial.ts             uniform-grid spatial index (insert, remove, query rect, query point)
    camera.ts              pan/zoom state, screen ⇄ board transforms, fit, animate
    bands.ts               splits a page's stacking order into canvas and DOM bands (§3.2)
    render/
      ink-tiles.ts         tiled bitmap cache for committed ink
      live-ink.ts          the stroke under the pen, and peers' live strokes
      vector.ts            shapes, frames, connectors, selection chrome
      islands.tsx          DOM islands: notes, tables, embeds, images, files
      stroke-outline.ts    points + pressure → filled outline polygon (Path2D)
      lod.ts               level-of-detail decisions per node at the current zoom
      static.ts            headless renderer: page → canvas or SVG (§9)
      hit.ts               hit testing and target rectangles (§8)
    input/
      pointer.ts           normalised pointer stream: coalesced + predicted events, pen/touch/mouse
      gestures/            pan-zoom, select, move, resize, rotate, draw, erase, lasso, connect,
                           create, edit-text; each a small state machine
      keyboard.ts          shortcuts and keyboard-only manipulation
    ink/
      pack.ts              packed points codec (06 §2.2)
      grouping.ts          stroke → ink node rules (06 §2.2, 05 §3.4)
      smooth.ts            streamline + simplification
      recognise.ts         hold-to-straighten: line, arrow, rectangle, ellipse, triangle
      erase.ts             stroke and partial erasing, geometry only
    engine.ts              public façade used by the studio and by collaboration
  studio/
    whiteboard-studio.tsx  the React shell: mounts the engine, panels, workbar
    tools.ts               tool definitions and options
    panels/                pages, layers, sources
  board-view.tsx           read-only view (uses render/static + islands when interactive)
  page-thumbnail.tsx       uses render/static
  io.ts                    import/export (uses render/static)
```

`components/whiteboard-studio.tsx` is deleted at the end of Phase 3, not kept beside the new
one. Its six test files are ported, not dropped (11 §1).

## 2. The scene store

The engine never holds React state for board content.

- `store.ts` keeps `Map<id, BoardNode>`, `Map<id, BoardEdge>`, per-page sorted order, and the
  spatial index. It exposes `subscribe(nodeId | "page" | "selection", fn)` so a DOM island
  re-renders only when its own node changes (`useSyncExternalStore`).
- **In:** the store is fed by Yjs. `use-artifact-live-model` gives the projection today; add a
  delta feed for whiteboards: `observeDeep` on the board's collections is translated to the same
  `BoardDelta` union the writer uses (06 §4.3) and applied with `applyBoardDeltas`. A full
  projection replaces the store only on load, restore and reconnect resync. Nothing calls
  `normalizeBoardContent` on a hot path.
- **Out:** a gesture produces `BoardDelta[]` once, on release (or on a 300 ms idle for typing),
  through `engine.commit(deltas, { label })` → the live model's delta path → one Yjs
  transaction. The store applies its own commit optimistically and ignores the echo by origin.
- **Drafts:** while a gesture runs, its effect lives in `store.draft` (a small overlay: moved
  boxes, the live stroke, a marquee). Renderers read `draft ?? committed`. A cancelled gesture
  discards the draft; nothing touched the document. This is what keeps drags and pen strokes off
  React and off Yjs.
- Selection, tool, camera and hover are engine state, mirrored to presence, never in content.

## 3. Rendering

### 3.1 Camera

One element (`.board-world`) carries `transform: translate3d(x, y, 0) scale(z)`. Pan and zoom
change that one style in a `requestAnimationFrame` callback; no React render, no layout. Zoom
range 5 % to 800 %. Wheel/trackpad: pinch and ctrl-wheel zoom about the pointer, two-finger
scroll pans. Zoom gestures scale the existing bitmaps first and re-rasterise when the zoom
settles (150 ms), so zooming never waits for drawing.

The person's camera is local (06 §2.6). `home` is used on first open; after that the last
camera per work is restored from local storage.

### 3.2 Bands (correct stacking with two technologies)

OneNote lets ink sit above or below text, and W2 orders everything with one `order` key. A
fixed "canvas under DOM" split would get that wrong. So the page's stacking order is cut into
**bands**: maximal runs of nodes drawn by the same technology. Each band is one element inside
`.board-world`: a canvas band or a DOM band, in order.

- Canvas-drawn: `ink`, `shape` without text being edited, `frame` outline, `group`, edges,
  `image` at low zoom, anything under LOD.
- DOM-drawn: `text`, `note`, `card`, `table`, `embed`, `file`, `opaque`, shapes with text,
  `image` at normal zoom.
- Typical pages need 1 to 3 bands (typed notes below, ink above). Cap at 12; beyond that
  neighbouring bands merge and the few nodes that end up in the wrong order are listed in a dev
  warning. Record how often this happens on the test corpus; if it is common, raise the cap.
- Bands are recomputed only when order or node type changes, not on move.

### 3.3 Committed ink

- Each stroke becomes a filled outline polygon: `stroke-outline.ts` takes points and pressure
  and returns a `Path2D` (round caps and joins; width × pressure curve for pens; constant width
  and multiply blending for highlighters). Deterministic, pure, shared with the static renderer.
- Paths are cached per stroke id. Bitmaps are cached per **tile**: 512 × 512 device pixels at a
  zoom bucket (steps of √2). A tile is redrawn only when a stroke touching it is added, removed
  or its node moves. Moving an ink node while dragging translates the node's tiles as a draft
  and re-tiles once on release.
- Tile raster work is time-sliced (4 ms budget per frame, nearest-to-viewport first). On engines
  with `OffscreenCanvas` in workers, move it to a worker **only if** the perf harness shows the
  main thread missing frames with it inline; measure before adding the complexity.
- Sealed chunks (06 §6) are fetched for visible tiles only and decoded straight to paths.
- Memory cap: 96 MB of tiles, least-recently-used eviction.

### 3.4 Live ink (the latency path)

This is the part people feel. Rules:

1. Pointer events for the active pen are handled outside React, on the engine's own listener,
   with `touch-action: none` on the board.
2. Use `pointerrawupdate` where available, else `pointermove` with `getCoalescedEvents()`.
   Every coalesced point is kept: they are the stroke's real resolution.
3. Draw to a dedicated overlay canvas created with `{ desynchronized: true }`. Each frame draws
   only the new segment plus a short predicted tail from `getPredictedEvents()`, which is
   erased and redrawn next frame. Never clear and redraw the whole stroke while drawing.
4. No document write, no store commit, no awareness payload larger than §08's live-stroke
   message until the pen lifts.
5. On lift: `smooth.ts` (light streamline for pen, stronger for mouse and touch), simplify
   (Ramer-Douglas-Peucker, 0.25 px), `pack.ts`, grouping rule, one `stroke.add` delta. The
   overlay keeps showing the stroke until the committed tile containing it has been drawn, so
   there is no flash.
6. Palm rejection: when a pen has been seen in the last 10 minutes, touch input pans and
   zooms and never draws. A "Draw with touch" switch in the Draw tab overrides it.
7. Pen barrel button and eraser end (`pointerType`, `buttons` 32) switch to the eraser while
   held.

Budget: pen-down to first pixel and each further segment within one frame of the event on the
reference laptop (11 §5), 60 Hz minimum, 120 Hz where the display supports it.

### 3.5 Vector layer

Shapes, frames, connectors, labels on connectors, and selection chrome are drawn on canvas from
the store. Connector routing (`straight`, `elbow`, `curve`, waypoints, anchors) is a pure
function reused by the static renderer and by the lens when it turns a connector into ink (05
§4). Text inside shapes is a DOM island only while being edited or when zoom ≥ 35 %; otherwise it
is drawn with canvas text.

### 3.6 DOM islands

- Mounted only for nodes intersecting the viewport plus one screen of overscan (spatial index
  query on camera settle; during a pan the previous set stays mounted).
- A note that is not being edited renders through the shared rich-content renderer
  (`rich-content/` → React), memoised on the node's content identity.
- Exactly **one** editor instance exists at a time: the TipTap editor mounts into the note that
  has the caret and unmounts on blur. Entering a note must take under 50 ms.
- Tables render with the shared table block renderer; cell editing mounts the same single editor
  inside the cell.
- Embeds use the existing embed faces (`artifact-embed-faces.tsx`). An embed shows a static face
  until it is on screen for 300 ms and zoom ≥ 50 %, then goes live. At most 6 live embeds; the
  rest stay static. This is what makes "insert artifact embeds" safe for performance.
- Each island carries `data-spectra-target="/content/nodes/<id>"` (and block-level targets
  inside notes) so presence and choreography keep working unchanged for DOM nodes.

### 3.7 Level of detail

`lod.ts` decides per node from its on-screen size:

| On-screen size | Notes, tables | Embeds | Ink |
| --- | --- | --- | --- |
| normal | DOM | live or static face | tiles |
| small (text under 6 px) | cached bitmap of the island (captured once, off the hot path) | static face bitmap | tiles at lower bucket |
| tiny (node under 12 px) | filled rectangle in the node colour | rectangle | tiles |

This keeps a zoomed-out 5,000-node board at a few dozen draw calls.

## 4. Tools

| Tool | Key | Behaviour |
| --- | --- | --- |
| Select | V | Click, shift-click, marquee; drag to move; handles to resize and rotate; double-click to edit text; alt-drag duplicates |
| Hand | H, hold Space | Pan |
| Text | T | Click anywhere and type, as in OneNote: the caret appears at once, a note container is created on the first character and grows with the text. Clicking away from an empty one leaves nothing behind |
| Pen | P | Colours, widths, pressure. Options remembered per tool |
| Highlighter | Shift+P | Flat tip, multiply blend, drawn under text of the same band where possible |
| Eraser | E | Stroke eraser (default) or partial eraser; size option. Erases ink only |
| Lasso | L | Free-form selection of strokes and nodes; selected strokes can be moved, scaled, recoloured, deleted, or split into their own ink node |
| Sticky note | N | |
| Shape | R, O, … | Rectangle, ellipse, diamond, triangle, and the existing set |
| Connector | C | Snaps to anchors; elbow by default |
| Frame | F | |
| Table | | Insert n × m; Tab moves between cells; Tab in the last cell adds a row |
| Image, File, Embed | | Insert from device, paste, drag in, or pick a work |
| Laser | K | Presence-only trail, never stored |

Details that matter:

- **Hold to straighten.** Holding the pen still for 450 ms at the end of a stroke runs
  `recognise.ts`; a confident match replaces the live stroke with a clean line, arrow,
  rectangle, ellipse or triangle. It stays ink (so it round-trips to OneNote as ink) and carries
  `shapeHint`; "Convert to shape" turns it into a `shape` node.
- **Erasing** works on geometry: stroke eraser removes any stroke the eraser path crosses;
  partial eraser splits strokes at the eraser's edge. One `stroke.remove` (+ `stroke.add` for
  pieces) delta per gesture, on release; during the gesture erased strokes are hidden through
  the draft.
- **Selection of ink** highlights strokes, not the node's box, when the lasso picked a subset.
- **Ruler / snapping.** Nodes snap to each other's edges and centres and to the grid when
  enabled; hold Alt to suspend. A drawable ruler is "Later".
- **Paste.** Text → note at the pointer; image → image node; Spectra nodes → nodes with new ids
  (and re-keyed strokes, blocks, edges); a link to a work → embed; a table from Sheets or Excel
  → table node; SVG → ink when it is paths only, else image.
- **Keyboard only.** Every node is reachable in `accessibilityOrder` (default: reading order by
  position), arrow keys move by grid step, Shift+arrows resize, Enter edits, Esc leaves.
- Locked layers and nodes (06 §2.7) refuse every tool with one consistent reason shown in the
  status line ("Read-only in OneNote" or "Locked").

## 5. Typing

Notes are the shared rich-content model, so everything the document editor's inline layer can
do works in a note: marks, links, lists, checklists, headings, code, equations, mentions of
works. Added for boards: table blocks, image blocks, block indent (Tab / Shift+Tab), block tags.
The floating format bar and slash menu are the shared ones (EDITORS.md); do not build board
copies.

A note commits per block (06 §2.1) on a 300 ms idle and on blur, as `block.set` deltas. While
typing, the block is leased the way document blocks are (08 §2).

## 6. Pages, layers, sources

- Pages panel: thumbnails from the static renderer, add, reorder, rename, duplicate, delete,
  indent and outdent (`level`, 06 §2.8; Tab / Shift+Tab on a selected page). Sub-pages can be
  collapsed under their parent. Only the visible page's nodes are in the scene store's spatial
  index; switching page swaps the index, so an 18-page board costs what one page costs.
- On a board linked to OneNote each page is a OneNote page (01 D2). The panel shows, per page,
  its own state joined from its replica (03 §2.5): loaded or "Not loaded yet", read-only lock,
  waiting, conflict. Adding, deleting, reordering and indenting pages are structure requests
  (03 §5) and follow the sync policy; deleting asks first (10 §4). A page that is not loaded
  shows the page shell with "Loading from OneNote…" and takes no input until it is.
- Layers panel: order, show/hide, lock, rename. Native layers show their lock reason.
- Sources: unchanged.

## 7. Workbar

`components/workbar-plans.ts`, `capabilities/studios.ts`, `commands/registry.ts`. Tabs:

| Tab | Contents | Shown when |
| --- | --- | --- |
| General | Undo, redo, select, hand, zoom, opening view, page | always |
| Insert | Text, sticky, shape, connector, frame, table, image, file, embed | always |
| Draw | Pen presets (4 slots), highlighter, eraser + mode, lasso, colour, width, draw with touch, hold-to-straighten | always; pinned open on pen-capable devices after first pen contact |
| Arrange | Order, align, distribute, group, lock, layer | selection |
| Shape | Fill, outline, corner, text | shape, sticky, card, frame selected |
| Note | The shared text formatting groups | caret in a note |
| Table | Rows, columns, header, shading, borders | caret in a table |
| Ink | Colour, width, convert to shape, convert to text (when `recognizedText` exists), split, merge | ink selected |

Every control is a command in the registry with a capability entry, so `check:capabilities`
covers it and AI reach (`commands/ai-reach.ts`) is defined for each (09 §6). Collapse plans
follow the existing workbar rules; the Draw tab collapses pen presets last.

Controls that a linked OneNote page cannot represent are still shown under the `enhanced`
profile and disabled with a reason under `strict-native` (05 §4), driven by
`lens.capabilities`, not by `if (onenote)` in the studio.

## 8. Hit testing and targets

Presence, cursors, AI choreography and control descriptors address things by path
(`/content/nodes/<id>`…). DOM islands answer through `data-spectra-target`. Canvas-drawn things
have no element, so `hit.ts` is the second resolver:

```ts
engine.targetAt(clientX, clientY): string | null          // path of the topmost thing there
engine.rectFor(path: string): DOMRect | null               // on-screen box of a node, edge, stroke or block
engine.reveal(path: string, opts?): Promise<void>          // pan/zoom so the target is comfortably visible
```

- The collaboration layer's target lookup (`target-attributes.ts`, `interaction-geometry.ts`,
  `presence-anchor.ts`) tries the DOM first and falls back to the active engine's `rectFor`.
  Register the engine through a small registry keyed by work id so two boards on one screen
  (an embed inside a board) resolve correctly.
- Ink hit testing uses the spatial index, then distance to the stroke polyline (tolerance =
  half width + 4 px on screen).
- Accessibility mirror: a visually hidden list mirrors the canvas-drawn nodes of the current
  page (`role="list"`, one focusable item per node with a label from `nodePlainText` or
  "Ink, 42 strokes" / `recognizedText`). Focus on an item selects the node and draws the focus
  ring on canvas.

## 9. Static renderer

`render/static.ts`: `renderBoardPage(content, pageId, { width, scale, theme, assets }) →
{ canvas } | { svg }`. Pure with respect to its inputs; no engine, no store.

Used by: `board-view.tsx` (first paint of read-only boards and embeds), `page-thumbnail.tsx`,
work cards and previews (`artifacts/work-preview.ts`), exports in `io.ts` (PNG, SVG, PDF),
the public share shell, history thumbnails, and conflict previews in the lens route.

- Ink, shapes, frames and connectors are exact (same path code as the live engine).
- Notes and tables: on the client, rendered through the DOM once and captured; on the server
  (lens route, previews), laid out by a small deterministic line breaker with bundled font
  metrics into SVG text. Server output is a preview, not a pixel match; say so in 11's
  tolerances.
- Embeds render as their static face.

## 10. Budgets

Measured by the perf harness (11 §5) on the reference laptop, Chromium, production build.

| Scenario | Budget |
| --- | --- |
| Pen-down to first pixel; segment latency while drawing | ≤ 1 frame (16.7 ms at 60 Hz), p95 |
| Drawing on a page that already has 2,000 strokes and 200 notes | same as an empty page, within 10 % |
| Pan and zoom, 5,000 nodes / 20,000 strokes on the page | no frame over 20 ms; p95 ≤ 12 ms |
| Drag 200 selected nodes | no frame over 20 ms |
| Open a board of 5,000 nodes / 20,000 strokes (after data arrives) | first paint ≤ 400 ms, fully sharp ≤ 1.5 s |
| Open a typical OneNote page (300 strokes, 3 notes, 5 images) | first paint ≤ 150 ms |
| Enter a note (click to caret) | ≤ 50 ms |
| Commit a stroke (lift to Yjs update sent) | ≤ 30 ms, update ≤ 2 KB for a 100-point stroke |
| Remote stroke arrives → drawn | ≤ 1 frame after the update is applied |
| Memory, 20,000-stroke board | ≤ 350 MB tab total |
| React commits during a drag or a stroke | 0 |

The last row is checked by a test that counts commits with the React profiler API.

## 11. Order of work inside the engine phases

Phase 3 (parity of features, not of data): before writing engine code, the implementing agent
reads `whiteboard-studio.tsx` end to end and writes `docs/onenote/board-features.md`: every
behaviour, shortcut, menu item, panel and edge case the current studio has. That list is the
acceptance checklist for Phase 3; each line ends "kept", "improved (how)" or "dropped (why:
it cannot exist in the new engine, or a listed feature replaces it)"; anything else is kept. It exists so the rebuild loses no capability; it has nothing to do with old
boards, which are not carried over (01 D21). Then: store → camera → vector layer → islands →
gestures → panels → workbar → delete the old component in the same change.

Phase 4 (ink): pack → stroke outline → live ink → tiles → grouping → eraser → lasso → recognise
→ perf pass. Phase 4b: sealing.

Phase 5 (notes, tables, images, files, layers, LOD, static renderer adoption everywhere).
