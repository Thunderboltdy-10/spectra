# 08 · Collaboration and choreography

What changes when a board gains ink, rich notes and thousands of objects. The transport
(Hocuspocus gateway, admitted updates, leases, claims, recovery) is not replaced; this file
lists what each part must learn.

## 1. Document changes

Covered in 06 §4: per-type identity collections, atomic fields, the whiteboard delta plan, the
gateway mirror, sealing. Collaboration consequences:

- **One region per node** stays the rule (`deriveSemanticRegions`), with kinds `canvas_note`,
  `canvas_ink`, `canvas_table`, `canvas_image`, `canvas_node`, `canvas_edge`. Today every
  whiteboard edit goes through whole-model `applyProjection` and claims `artifact:structure`;
  with the delta plan an edit claims only the regions of the nodes it touches. This is the
  single largest multiplayer improvement in the plan: two people moving different notes no
  longer contend for one structural claim.
- Adding a node claims the page region briefly (`COLLECTION_CLAIM`, as other collections do)
  only if the policy registry requires it for inserts; node ids are client-generated and
  identity collections merge concurrent inserts, so the preferred policy is **no claim for
  inserts**. Confirm against `collaboration-policy-registry.ts` and register:

| Target | Operation | Policy |
| --- | --- | --- |
| `whiteboard` `control:canvasObject` | move, resize, rotate | `OBJECT_LEASE` (existing) |
| `whiteboard` `canvas_note` block | text edit | block-level lease, the same policy document blocks use |
| `whiteboard` `canvas_table` cell | text edit | cell-level lease |
| `whiteboard` `canvas_ink` | add stroke | **none** (append-only, see §3) |
| `whiteboard` `canvas_ink` | erase, move, restyle strokes | `OBJECT_LEASE` on the ink node, held for the gesture |
| `whiteboard` page, layer | add, remove, reorder | `COLLECTION_CLAIM` |
| `whiteboard` bulk (select all, relayout, paste > 200 nodes) | | `WORK_CLAIM` (existing rule for `bulk`) |

- A lease refusal during a gesture ends the gesture's draft cleanly (07 §2) with the existing
  "someone else is editing this" affordance. It must never leave a half-applied change.

## 2. Notes and tables

- The caret, selection and typing presence inside a note use the document's text presence
  unchanged: targets are `/content/nodes/<nodeId>/content/doc/blocks/<blockId>` with
  `caretOffset` / `selectionStart` / `selectionEnd`. `region-text.ts` and `text-transition.ts`
  need the id-keyed path resolution from 06 §3 and nothing else.
- Granularity is the block (06 §2.1). Two people in different paragraphs merge. Two people in
  the same paragraph: the second sees it leased and their caret is placed after the lease
  clears, exactly as in documents.
- Tables: cell targets `/content/nodes/<id>/content/table/rows/<rowId>/cells/<cellId>`.
  Row/column insert and delete take an `OBJECT_LEASE` on the table node.

## 3. Ink in real time

### 3.1 Why no lease for drawing

Strokes are independent records in an identity collection. Two people drawing in the same
place is normal, not a conflict; nothing either does invalidates the other. So adding strokes
takes no lease and no claim, and cannot be refused. Each author's strokes go to **their own**
most recent ink node (grouping is per author, 06 §2.2), so two people never race to grow the
same node's box.

Erasing and moving ink do take the node's lease, because they invalidate what a concurrent
editor of that node sees. Erasing a stroke someone else added a moment ago is allowed (it is a
shared board) and is one undo away.

### 3.2 Seeing a stroke while it is drawn

Waiting for pen-lift before peers see anything feels dead. Add a bounded, presence-only channel:

```ts
// in CollaborationPresence (collaboration/types.ts)
liveStroke?: {
  id: string;               // the stroke id it will have when committed
  pageId: string;
  style: { tool: "pen" | "highlighter"; color: string; width: number };
  at: [number, number];     // board coordinates of the first point
  p: string;                // packed points (06 §2.2) for the last ≤ 256 points
  n: number;                // total points so far, so a peer can detect gaps
  done?: true;
};
```

- Sent through awareness, throttled to 20 messages per second, each under 1.5 KB. Awareness is
  not persisted and not admitted, so it adds no document load.
- A peer draws it on its live-ink overlay (07 §3.4) by appending. If `n` shows a gap (dropped
  awareness message) the peer just connects the points it has; the committed stroke replaces
  the live one when the document update arrives, matched by `id`, without a flash.
- `done` or a 2 s silence removes a live stroke that was never committed (cancelled).
- The eraser broadcasts its path the same way (`liveStroke.style.tool` gains `"eraser"` for
  display only), so peers see strokes fade as they are erased.
- `previewGesture` in `collaboration/types.ts` gains `"drawing"`; the cursor's `mode` gains
  `"pen"`, `"highlighter"` and `"eraser"`, drawn as the matching cursor glyph (ICONS.md).

### 3.3 Laser pointer

Presence-only trail (last 1.5 s of points) using the same message with `tool: "laser"`. Never
stored.

## 4. Camera and follow

- The local camera moves out of the document (06 §2.6) and into presence:
  `viewport?: { pageId, x, y, zoom, w, h }`, throttled to 10 per second while moving.
- `follow.ts` already models following a person or the AI. For boards, following someone means
  matching their viewport: add a board branch where `noteFollowLocation` carries the viewport
  and the engine animates the camera to it (`camera.animateTo`, 250 ms, eased; MOTION.md).
  Any local pan, zoom or tool use disengages (`FollowDisengageReason: "user_input"`), as
  elsewhere.
- A peer's viewport can be shown as a faint outline on request ("Show where others are
  looking"); off by default.
- Remote cursors on a board are drawn on the overlay canvas from presence, not as DOM elements,
  so 20 collaborators cost one canvas pass. Their name labels are DOM, pooled.

## 5. Interaction acts

`interaction-model.ts` has the act union (`dragStart/Move/Release`, `resizeStart/Move/Release`,
`create`, `remove`, `reorder`, `group`, …) and a parser that maps unknown kinds to `idle`. Add:

```ts
| { kind: "strokeStart"; tool: "pen" | "highlighter" | "eraser" }
| { kind: "strokeMove"; at?: { x: number; y: number } }
| { kind: "strokeRelease" }
| { kind: "rotateStart" } | { kind: "rotateMove"; angle?: number } | { kind: "rotateRelease" }
| { kind: "connect"; from: string; to?: string }
```

- Extend the parser (around line 681) so an older client ignores them as `idle`: verify the
  default branch already does this, and add a test with each new kind against the old parser's
  behaviour.
- `reorder`'s `from`/`to` are indices today. For boards, stacking changes use order keys, so
  express them as `create`/`focus` on the node with a `focusPart: "order"`; do not overload
  `reorder` with ids.
- `control-descriptors.ts`: descriptors for the new things, each with a human label used in
  presence tooltips and AI narration: "Ink", "Note", "Paragraph", "Table", "Cell", "Image",
  "Frame", "Connector", "Page", "Layer". Labels come from the node (first words of a note,
  frame title) with an ordinal fallback; never "Card 12".
- Target resolution for canvas-drawn nodes goes through the engine (07 §8).

## 6. AI performances on a board

An AI edit is shown by a performance: `AiPerformance` (v1) carries `before`/`after` patches and
viewers replay beats locally (`performanceBeats`, `buildArtifactLivePreviewBeats`), capped at
`MAX_PERFORMANCE_BYTES = 240_000`. Three things break on W2 boards and are fixed here.

### 6.1 Patches by id

`performancePatches` diffs by array index and sends whole lists when lengths change. With
06 §3 it diffs identity arrays per element: adding three notes is three patches at
`/content/nodes/<id>`, not the whole `nodes` array. Required for boards with thousands of
nodes; without it, the first AI edit on a real OneNote page would exceed the cap.

### 6.2 Ink by reference

A drawing of 80 strokes is tens of kilobytes; a handwritten paragraph more. Performances must
not carry stroke geometry twice (before/after) or at all when avoidable.

- Add an optional field to `AiPerformance` (stay at `v: 1`; viewers that do not know it ignore
  it and fall back to showing the result when the document update lands):

```ts
ink?: Array<{ nodeId: string; strokeIds: string[] }>;   // strokes this performance draws, in order
erase?: Array<{ nodeId: string; strokeIds: string[] }>; // strokes it removes
```

- The patches for those strokes are **omitted** from `after`. The viewer already receives the
  strokes through the document update; the performance only says which ones to reveal and in
  what order. The stage hides those strokes until their beat (reveal mask in the engine:
  `engine.setInkReveal(nodeId, strokeId, fraction)`), then draws each one progressively along
  its own points.
- If the document update has not arrived when the performance starts, the stage waits up to
  the existing staleness window (`performanceIsStale`); if it never arrives the performance is
  dropped, as for any other.
- A withdrawn performance (`withdrawn: true`, the write was refused) stops the pen where it is
  and fades the revealed strokes out; they were never in the document.

### 6.3 Beats for drawing

`AiStreamBeat` already has `gesturePhase`, `focusPath`, `cursorMode`, `paced`. Add:

```ts
stroke?: { nodeId: string; strokeId: string; from: number; to: number };  // reveal fractions 0..1
```

- New `hand/ink.ts` (beside `hand/stroke.ts`, which plans cursor travel): given a stroke's
  points and the performance seed, returns beats that move the cursor along the stroke at a
  human speed. Speed follows curvature (slower in tight curves, faster on straights), 180 to
  900 px/s on screen, with a short dwell between strokes proportional to the pen-up distance
  (travel planned by the existing `planStroke` / `minimumJerk`). Deterministic from
  `performanceSeed(operationId)` so every viewer sees the same motion.
- Long drawings are bounded: total drawing time per performance is capped (8 s at tempo 1);
  beyond that, `tempoForBacklog` already speeds things up, and strokes past the budget are
  revealed in groups (a whole word or shape per beat). Never drop the reveal silently: the last
  beat always leaves everything visible.
- Erase beats: cursor in eraser mode travels over the strokes, each fades as it is crossed.
- Handwriting (`handwrite`, 09 §3) is ordinary strokes, so it needs nothing extra.

### 6.4 Spatial beats by id

`spatialBeats` in `interaction-choreography.ts` matches `/content/nodes/(\d+)/(x|y|width|height)`
today. It becomes `([^/]+)` and resolves the node by id. Moving, resizing and creating nodes
keep their existing choreography (`dragStart/Move/Release`, `create`). Creating a note then
types its text with the existing text hand (`hand/text.ts`, `hand/keystrokes.ts`) at the
block's target.

### 6.5 Carrying a work onto a board

`CarryBeat` (lift, fly, drop) describes a work carried into a document block. Boards reuse it
for embeds: `blockId` is replaced by a general `target: string` path (keep `blockId` readable
for old performances), so a work can be carried onto `/content/nodes/<embedNodeId>`. The drop
lands at the node's rectangle from `engine.rectFor`.

### 6.6 Seeing what the AI does

- Before a performance starts on a board, viewers who are following the AI (`follow-ai.ts`)
  get `engine.reveal(target)` so the area is on screen; viewers who are not following see the
  existing off-screen indicator pointing toward it. Never move a person's camera unless they
  follow.
- `choreography.target` on the performance is the first touched node's path; `region` its
  region id, unchanged.
- AI durable leases: one per touched node region for the length of the performance, as today
  for other types. An AI drawing takes the lease on the ink node it creates (new node per AI
  drawing, so it never blocks a person's ink).

## 7. Undo, history, recovery

- Undo is per person and already scoped by origin (06 §4.3). Strokes drawn within 600 ms group.
  An AI operation is one undo step for the person who asked for it (existing behaviour); verify
  it holds when the operation is split across several transactions by the change-group rule.
- History: versions store the projection (with `sealed` refs). Chunk assets referenced by any
  retained version must not be garbage-collected: add ink chunks to whatever retention walk
  protects other content-addressed payloads (`convex/collaborationDurablePayload.ts`), with a
  test that restores a version whose chunks are no longer referenced by the live board.
- Recovery (`recovery-controller.ts`, `NativeRecoveryConflict`): unchanged. Region ids are node
  ids, so a recovery conflict names the notes or ink involved.
- Offline: strokes drawn offline are ordinary local updates and merge on reconnect because they
  are inserts into identity collections. Add this as an explicit realtime test (11 §2).

## 8. Native changes arriving while people are on the board

`nativeReconciliation.commit` applies a OneNote change as a Yjs update with origin
`native:<operationId>`. On a board:

- Nodes changed by OneNote animate to their new place/content with the existing "changed
  elsewhere" treatment; new ink fades in. No performance is fabricated for native changes: they
  are not the AI and not a person in the room.
- A person mid-gesture on a node that the native update changes: the gesture's draft is
  rebased if the change is elsewhere in the node, otherwise cancelled with the standard notice.
  The lease system already orders this; add the test.
- A person typing in a note that OneNote also changed: block-level merge (05 §9); a same-block
  clash becomes the lens's conflict record, shown through the existing "Two versions" flow.

## 9. Gateway

- `scripts/collaboration-native-projection.mjs`: mirror rules (06 §4.4), sealing authority
  (06 §6).
- Admission limits: confirm `MAX_REALTIME_MESSAGE_BYTES` (1 MB) and `MAX_DURABLE_UPDATE_BYTES`
  (760 KB) against the worst realistic single commit: pasting 500 strokes (~130 KB) and
  importing a OneNote page with 2,000 strokes and 10 images (~450 KB of projection, images are
  assets). The delta planner splits above 600 KB (06 §4.3).
- Awareness payload guard: reject awareness states over 8 KB at the gateway so a faulty client
  cannot flood peers through `liveStroke`.
- Load test: 10 clients on one board, 4 drawing continuously for 5 minutes; the room's durable
  log grows by roughly stroke bytes × 1.3, gateway CPU stays flat, no client falls behind by
  more than 500 ms (11 §2).

## 10. Pages that move between boards

When OneNote regroups pages (03 §2.6) a board page can leave one room and arrive in another
while people are in both.

- The move is two `remote_native` transactions issued by the server through the gateway, one per
  room, with the same operation id. Awareness for anyone on the departing page is redirected:
  the studio shows "This page moved to <board>" with an "Open" action and switches them to the
  nearest remaining page. Nobody's unsent typing is lost: leases on the departing page are
  drained first (the gateway waits for open text transactions on that page, bounded at 5 s,
  then proceeds; anything later is rejected with the existing stale-region path and kept in the
  person's local undo so they can paste it into the new place).
- An AI run that targets the moving page is paused at its next beat and resumes against the new
  board id; the performance record keeps `artifactId` of the board where it finished and a
  `movedFrom` note. If that is not possible within 10 s the run stops with a truthful message.
- Presence regions are keyed by page id, which does not change, so follow mode and pointers
  simply reappear in the destination room.
