# 12 · Build order

Each phase has an entry gate, numbered steps, acceptance criteria and the gates from 11 §7 that
must be green at its end. A step is one reviewable change (one pull request) unless it says
otherwise. Do not start a phase before its entry gate is met. Do not reorder steps inside a
phase without writing down why.

```
Track W:  P1 ─ P2 ─ P3 ─ P4 ─ P4b ─ P5 ─ P6 ─────────────┐
Track N:  P0 ─ P1 ─────────── P7 ─────────── P8 ─ P9 ─ P10 ─ P11
                                              ▲
                                    needs P5 (model can hold a OneNote page)
```

Sizes are relative (S, M, L, XL), not time estimates.

Working rules for the implementing agent:

- Read 00, 01 and the file for the phase before touching code. Re-read the code the step names;
  line numbers in this plan drift.
- Every step ends with the listed gates green and a short note of what was verified and how.
  If a gate cannot run on the machine, say "not run", never "passed".
- If reality contradicts the plan (a spike fails, a file is not shaped as described), stop the
  step, write the finding into the relevant plan file, choose the fallback the plan names, and
  continue. If no fallback is named, decide: choose the option that keeps the binding rules
  in the README, loses no data and leaves Office behaviour unchanged; write the choice and
  the reason into the plan file and the step note, and continue. Nothing waits for an answer.
- Office behaviour must not change. Any diff in an Office test, fixture or journal is a bug in
  the step, not an expected update. The one intended exception is that the sync-policy `timing`
  setting starts to be honoured (Phase 1 step 9); with the default it changes nothing.
- The whiteboard has no compatibility duty (01 D21): do not write, test or keep anything whose
  only purpose is to open boards made before this work. Everything else keeps its data.
- Follow the repository's commit rules; no co-author trailers.

---

## Phase 0 · Spikes (N, size M)

**Goal:** replace every "Spike" and "Draft schema" fact in 02 with a measured one.

**Entry:** a Windows machine with Microsoft 365 OneNote desktop. Read
[spike-results.md](spike-results.md) first: run 1 already answered the read-side questions.

Steps:

1. Create the scratch notebook "Spectra Test" (local or on the account's OneDrive) with a
   section "Spikes". All writes in this phase happen there (11 §4).
2. Obtain Microsoft's `OneNoteApplication_2013.xsd` (it ships with the Office developer
   documentation download; the planning session could only get a third-party draft). Commit it
   under `fixtures/onenote/schema/` if its licence allows, otherwise reference where to get it
   and commit a checksum.
3. S-1: Rust proof (`bridge/bridge-core/examples/onenote_spike.rs`): vtable interface from the
   installed type library, the five calls, on an STA thread with a message filter.
4. S-2, S-12: lifecycle and odd states: closed, updating, modal dialog, signed out, read-only
   page write, password-protected section, sync-conflict page, future content. Table of
   HRESULTs → provider outcomes; update 02 §2 and 03 §4.3.
5. S-3: id and byte stability across restart, cache reset (`onenote /safeboot` cache clear on
   the scratch notebook only), and a second machine if available.
6. S-4, S-6: `one:Meta` on each element type; size limits; copy/paste; a second device; the web
   app. ISF extended property survival.
7. S-5 (write side), S-13: insert known strokes; `Position`/`Size` vs ISF coordinates; move a
   stroke by changing `Position` only; multi-stroke vs single-stroke drawings; pressure,
   highlighter, colour, width; behaviour under OneNote's lasso and eraser.
8. S-7: decoder draft against 30 real blobs with the WPF oracle; identify the two unknown
   packet properties; check OneNote accepts strokes without the seven extended properties.
9. S-8: the guard: reject on UI edit between read and write; while typing in the same outline;
   exact date conversion.
10. S-9: timings: edit → `lastModifiedTime` change; whether a page edit bumps its section's
    time; hierarchy read at notebook and section scope; 200 consecutive deletes; one update
    with 300 ink elements; export with 20 MB of images.
11. S-10: capture fixtures: ink inside outlines, drawn shapes, maths, tags, nested tables,
    printouts, inserted files, audio.
12. S-11: the binary-flag anomaly; `GetBinaryPageContent` on the affected images; callback id
    stability.
13. S-14: `UpdateHierarchy` for page order, `pageLevel`, and placing a new page; how soon
    `GetHierarchy` reflects it; what OneNote does to sub-pages when their parent is deleted,
    collapsed-and-moved, or dragged (confirms the positional family rule of 01 D2).
14. S-15: copy a read-only page into a writable section through COM; compare the copy.

**Acceptance:** every S-row in 01 has a result in `spike-results.md` with the evidence; 02 has
no line still marked "Spike" or "Draft schema" that a design decision rests on; each decision
in 01 that depended on a spike is either confirmed or switched to its named fallback, with the
affected plan files edited. Fixtures committed under `fixtures/onenote/`.

**If a spike fails, apply its fallback, record it in 01 and continue:** `one:Meta` does not survive at all (identity falls back to
anchors and signatures only: workable but weaker); `UpdatePageContent` cannot add or move ink
reliably (ink becomes read-only from Spectra in v1); the guard does not work (writes must
become "export, apply, verify, and reconcile if anything else changed", with a wider residual
risk, documented in 04 §7, and nothing shown as "Saved" until verified); `UpdateHierarchy` cannot set order or level (linked boards then
get sub-pages only by adding them in OneNote, and page add/reorder/indent are unavailable in
Spectra with a reason).

---

## Phase 1 · Foundations (both tracks, size M)

**Goal:** remove the things that make a fourth format a fork, fix what is already wrong, and
complete the sync-policy engine so OneNote can sit on it.

**Entry:** none (can run in parallel with Phase 0).

Steps:

1. Native format registry `shared/native-formats.ts` with the three Office entries only (03
   §1.1). Replace literal lists and regexes directory by directory using 00 §A as the checklist.
   Office suites after each directory. `nativeOutbox`'s `OFFICE_FORMATS` is one of them (15 §1).
2. Rust mirror generator and `check:native-formats`, wired into CI (03 §1.3). Delete the
   hand-written `native_format` / `media_type` helpers in `bridge-app/src/main.rs`.
3. Lens route table `lenses/lens-routes.ts`; replace the docx-vs-office ternaries (03 §1.4).
4. Format-neutral copy and schema versions in `convex/nativeReconciliation.ts` (13 §7).
5. `identityFieldsFor(typeKey)` in `shared/yjs-collections.mjs`; thread `typeKey` through
   callers. (The first-node race, 13 §1, disappears with the new model in Phase 2; do not patch
   the old board for it.)
6. Shared adapter field sets moved to `shared/*.mjs` and imported by both
   `structured-adapters.ts` and `scripts/collaboration-native-projection.mjs` (13 §3), with the
   cross-implementation equality test for the types that exist today.
7. Id-keyed path resolution in `artifact-live-preview.ts` and `performance.ts` for arrays whose
   elements carry ids; per-element performance patches for identity arrays (13 §5).
8. Re-audit the Bridge file write path and fix what the audit finds (13 §9).
9. Sync policy, for every provider (03 §8, 13 §12): enforce `timing` with `sendPending`;
   `effectiveAccess`; `nativeSideName`; structure kinds `create`, `reorder`, `level` in the
   shared decision functions (no provider implements them yet); the sync settings panel (10 §3)
   for folder and file mounts; the `format` scope with the Word, Excel and PowerPoint defaults
   and options, the one-time mount backfill and the per-app cards (01 D22, 10 §3); the count and
   reset of non-`continuous` timing rows (00 risk 17). Ships on its own and is useful for Office
   immediately.
10. Add the registry entry for `onenote` (with `syncable` driven by the server capability so
    nothing offers it yet), the Convex schema fields from 03 §2.3, `PROTOCOL_VERSION` 1.1 and
    the capability handshake (03 §6). All inert.

**Acceptance:** Office live checklist unchanged with default settings; `check:native-formats`
green and the literal allowlist is short and explained; a folder mount set to "When I choose"
holds a .docx edit until "Send now" (11 §8 item 30); every policy field shown in the panel is
enforced somewhere, proven by a test per field; every existing mount resolves to the same
effective policy before and after the backfill; a new folder link starts with structure "both
ways".

**Gates:** all of 11 §7 except OneNote, performance and AI.

---

## Phase 2 · Board model W2 (W, size L)

**Goal:** the W2 model and its Yjs shape exist and are proven. Nothing reads the old shape.

**Entry:** Phase 1 steps 5 to 7.

Steps:

1. `whiteboard/model.ts` W2 types, `normalizeBoardContent` (W2 only), helpers (06 §2, §8);
   pages with `level` (06 §2.8); `artifacts/schemas.ts` strict zod schema with the limits
   (06 §2.9).
2. `shared/fractional-order.ts`.
3. Rich content version 3: table, image and inkLine blocks; block attributes (06 §2.1). If the
   document editor has its own table representation, unify here.
4. `ink/pack.ts`, `ink/grouping.ts`.
5. `applyBoardDeltas` and the `BoardDelta` union, including page add, remove, move, rename,
   level, and "move page to another board" as remove + add with ids kept.
6. `WhiteboardWorkYjsAdapter` with `planBoardDeltas`; the whiteboard branch in
   `NativeArtifactYjsModel.replaceSnapshot`; per-node regions and region kinds (06 §4.3).
7. Gateway mirror for W2 and equality tests (06 §4.4); the version bump scoped so no other work
   type is affected (06 §7).
8. The count script (06 §7): record the counts in the step note. Then rewrite blueprints, showcase
   boards and fixtures in W2 by hand.
9. Every non-studio caller compiled against the W2 helpers: the list in 00 §E and §I
   (summaries, hollow checks, semantic chunks, embed placement, references, widgets, history,
   package, share, AI authoring). The old studio stops compiling here and is stubbed until
   Phase 3 lands; Phases 2 and 3 are developed on one branch and released together.
10. Confirm and write into 06 §5 which storage paths use content-addressed payloads for boards.

**Acceptance:** all 11 §1 model, Yjs and gateway tests; two clients adding the first node to an
empty board both keep their node; no reader of the old fields remains (06 §7).

---

## Phase 3 · Engine (W, size XL)

**Goal:** the new engine replaces `components/whiteboard-studio.tsx` with no capability lost.

**Entry:** Phase 2.

Steps:

1. `docs/onenote/board-features.md`: the full inventory of what the current studio can do
   (07 §11). A line is "dropped" only with a written reason (07 §11); otherwise it is kept.
2. Scene store, spatial index, camera, bands (07 §2, §3.1, §3.2).
3. Vector layer and hit testing; DOM islands rendering notes (07 §3.5, §3.6, §8).
4. Gestures: select, move, resize, rotate, connect, create, marquee; drafts; commit as deltas.
5. Text editing in notes through the shared editor with the single-instance rule; block
   commits (07 §5).
6. Panels (pages with indent and collapse, layers, sources), clipboard, undo/redo, keyboard,
   accessibility mirror (07 §6).
7. Workbar tabs General, Insert, Arrange, Shape, Note; commands and capabilities (07 §7).
8. Collaboration wiring: presence targets through the engine, object leases, camera in
   presence and follow (08 §1, §2, §4, §5 minus stroke acts).
9. Static renderer; adopt it in `board-view.tsx`, `page-thumbnail.tsx`, previews, `io.ts`
   exports, share shell (07 §9).
10. AI authoring's existing seven ops compiled to deltas (09 §1), existing evals at baseline;
    `spatialBeats` by id (08 §6.4).
11. Perf harness (11 §5) with the non-ink budgets.
12. Delete the old studio and its pointer code in the same change; rewrite the six studio test
    files against the new engine. Release Phases 2 and 3 together.

**Acceptance:** every line of `board-features.md` is "kept" or "improved", or "dropped" with
approval; pan/zoom/drag budgets met on the 5,000-node board; two people moving different nodes
never contend for a claim; zero React commits during a drag.

**Rollback:** redeploy the previous build. Boards made on the new engine in between do not open
on the old one; that is accepted (01 D21).

---

## Phase 4 · Ink (W, size L)

**Entry:** Phase 3 released.

Steps:

1. `stroke-outline.ts`, committed-ink tiles, LOD for ink (07 §3.3).
2. Live ink path with coalesced and predicted events, palm rejection, pen buttons (07 §3.4).
3. Pen and highlighter tools, presets, the Draw tab; ink palette tokens (10 §7).
4. Grouping on commit; `stroke.add`; undo grouping (06 §2.2, §4.3).
5. Eraser (stroke, partial), lasso, ink selection, the Ink tab; split/merge ink nodes.
6. Hold to straighten; convert to shape.
7. Live strokes over awareness; stroke acts; pen cursor modes; laser (08 §3, §5).
8. Ink in the static renderer, exports, thumbnails, share, history diffs.
9. Perf pass against the ink budgets, including a human check on a pen device.

**Acceptance:** 07 §10 ink rows; realtime ink tests (11 §2); a person with a pen says it feels
as direct as OneNote on the same machine (write the comparison down); exports include ink.

### Phase 4b · Sealing (W, size M)

Ink chunks as assets, gateway sealing authority, sealed erase, chunk fetch and cache, history
retention of chunks (06 §6, 08 §7). **Acceptance:** a 20,000-stroke board keeps its projection
under 600,000 characters and its budgets; restoring an old version with since-rewritten chunks
works.

---

## Phase 5 · Notes, tables, images, files, layers (W, size L)

**Entry:** Phase 4.

Steps:

1. Click-anywhere typing; note containers with auto height; block indent and tags (07 §4, §5).
2. Table block and table node; the Table tab; cell leases (08 §2).
3. Image nodes and image blocks (crop, alt, link, background flag); paste and drop.
4. File and opaque nodes with placeholders.
5. Layers: model rules (`canEditNode`), panel, locked native layer behaviour (06 §2.7).
6. Embeds on boards with the live-embed budget (07 §3.6); carry choreography target (08 §6.5).
7. Page backgrounds: colour, ruled, grid; "Notes page" and "Graph paper" blueprints (10 §6).
8. LOD for islands; virtualisation checks on a 5,000-node board.

**Acceptance:** a hand-built board reproducing a real OneNote page layout (typed notes, a
table, images, ink over a printout image) looks and behaves right; budgets hold; note entry
under 50 ms.

---

## Phase 6 · AI and choreography for the new board (W, size L)

**Entry:** Phase 5.

Steps:

1. Read tools: new outline, `read_node`, `view` with grid and budgets (09 §2).
2. Node ops v2, placement, `edit_note`, table ops, arrange/move/etc. (09 §3.1, §3.2, §3.6).
3. `draw` and its geometry; `annotate`; `handwrite` and the font (09 §3.3 to §3.5).
4. Performances: ink by reference, stroke beats, `hand/ink.ts`, erase beats, reveal mask
   (08 §6).
5. Capabilities-driven tool schema; permission rule for native content (09 §4).
6. Skill rewrite, bundle, teaching skill, prompt line, HARNESS.md (09 §5, §10).
7. Evals (09 §9); record the new baseline.
8. Semantic chunks, summaries, hollow checks (09 §8).

**Acceptance:** the eval table passes; a 400-stroke AI drawing performs within the byte cap and
looks hand-drawn; every viewer sees the same motion; undo removes an AI operation in one step.

Track W is complete here and has shipped value on every platform.

---

## Phase 7 · Bridge providers and OneNote discovery (N, size L)

**Entry:** Phase 0 accepted; Phase 1.

Steps:

1. `ResourceProvider` trait; move the file logic behind it; golden-journal test; conformance
   suite (04 §1). Ship this alone and run the Office live checklist.
2. COM module, STA thread, message filter, timeouts, reconnect (04 §2).
3. `OneNoteApi` trait, `ComOneNote`, `FakeOneNote` (04 §9).
4. Hierarchy model and parsing with the measured attribute sets (04 §3).
5. Grants and mount selection: `list_notebooks`, `list_pages`, `select_onenote` for a
   notebook, section group, section or page, with `include_read_only` and
   `set_onenote_read_only`, overlapping grants, `open_notebook_link`,
   `open_page`; Tauri picker tree (04 §4, §10).
6. Journal migration; poll loop with lazy discovery, adaptive interval, availability and
   read-only facts (04 §5).
7. Export: canonicalisation, callback-id blob fetch and cache, unavailable blobs, package
   bytes, determinism test (04 §6).
8. Server: discovery without hash, `exportRequests`, `requestExport`, recent-pages and
   background sweep policy, `availability`, `access` and `effectiveAccess` →
   `protectedOriginal` (03 §2, §3, §8.2); the OneNote format row and options, and
   `includeReadOnly` on the mount (01 D22). Discovery holds the cost budget of 15 §3, and the
   server gates OneNote on `device.appVersion` (15 §7).
9. Server: `convex/nativeGrouping.ts`: families, one board per family with a replica `part`
   per page, placement rules, overlapping mounts, and regrouping with `boards.movePages` and
   `mergedInto` (03 §2.5, §2.6). Built and tested entirely against recorded hierarchy
   snapshots; no lens needed yet (boards are empty shells until Phase 8). Two Bridges reporting
   the same notebook `rootKey` link as twins, with one writer per page (15 §6).
10. `harness` CLI example binary used by `fidelity:onenote` (11 §3).
11. "Keep OneNote running in the background" (01 D14, 04 §10), offered only if S-2 showed a
    windowless start that takes no focus.

**Acceptance:** mounting the large maths notebook shows its writable sections as folders and
every page family as one board with the right page count and indent within 10 s; its read-only
sections appear only with the option on (or after "Add them"), with the right read-only state; linking
a single page with sub-pages gives one board where the person put it; promoting, demoting and
dragging pages in the scratch notebook regroups boards as 03 §2.6 says, with ids kept; nothing is exported until asked; an export request
returns a package whose bytes are identical on repeat; OneNote is never started by polling;
closing OneNote, a modal dialog and a not-downloaded section each produce the right state; Mac
build compiles with the provider absent. Feature flag `onenote.read` off in production.

---

## Phase 8 · Lens: read, import, reconcile (N, size XL)

**Entry:** Phase 7; Phase 5 (and Phase 4 for ink).

Steps:

1. `package.ts`, `page-xml.ts` (tolerant parse, canonical serialise, XSD validation).
2. Projection schema and semantic digest (05 §2).
3. Outlines → notes; tables; images with the media route; files and opaque objects (05 §3).
4. ISF decoder with the oracle tests; ink objects → strokes → sticky grouping (05 §3.4, §6.1).
5. Anchor map and the id ladder; `spectra.page` attach rule (05 §5).
6. Fidelity map and capabilities, including the read-only profile and layers (05 §4).
7. Adapter `OnenoteProjection` ⇄ one `BoardPage`.
8. Route: `open`, `reconcile`, each scoped to a `part`; part-scoped
   `nativeReconciliation.commit`; conflict previews through the static renderer (03 §3, 05 §9,
   §11). Two pages of a board reconcile independently.
9. Client: `useArtifactNativeSync` through the route table; "Loading from OneNote…"; status
   copy (10 §2) with per-page state in the Pages panel and the board's aggregate; library
   folders, page counts, OneNote order and not-loaded cards (10 §4); "The page underneath
   changed" for notes over a read-only base (05 §4); the OneNote card in Settings and the
   read-only option in the picker and in the link's settings (10 §3).
10. Full read acceptance run over the two real notebooks (11 §4), counts only.
11. Turn on `onenote.read` for Pablo's account. **Read-only OneNote sync is usable from here:**
    every page family opens as a board, updates when OneNote changes, and can be annotated in Spectra
    (on writable pages the annotations simply are not sent yet; say so in the status).

**Acceptance:** every page of both notebooks opens with no exception and no dropped object;
side-by-side overlays of 20 varied pages match OneNote (ink within 1 px at 100 %, text blocks
in the same places); an edit in OneNote reaches an open board within 10 s; re-opening a page
never changes node ids; unit and seam (read half) gates green.

---

## Phase 9 · Lens: write and confirm (N, size XL)

**Entry:** Phase 8; S-4, S-5, S-8 results in hand.

Steps:

1. ISF encoder with oracle tests; placement strategy from S-5 (05 §6.2, §6.3).
2. Change-set builder: outline surgery, images, per-stroke ink, deletes, z order, Meta and the
   board manifest (05 §7, §5).
3. EQUIVALENT expansions: sticky, card, shape, connector, frame, embed → OneNote objects and
   back, including "dissolve" (05 §4, §9).
4. Preservation proof `changeset` intent; reference applier; `runOnenoteProductionSeam`
   (05 §7, §10).
5. Bridge `apply`: preconditions, guarded steps, delete runs, write journal, crash resume,
   readback, `SyncHierarchy` (04 §7).
6. Server: `writeMode`, `expectedDigest`, `completeWrite` with `actualRevision`,
   `expectedReadback`, the sweep (03 §4). The outbox gains `confirm`, and the write's
   `bridgeWriteBases` row is kept until confirm (15 §1, §2).
7. Lens `confirm` with benign-normalisation rules, each from a harness fixture (05 §8).
8. Receipts (change-set variant) and the receipt surface (03 §4.4, 10 §5).
9. `fidelity:onenote` full run; fix or add rules until green.
10. AI on linked pages: capability-driven ops, native-content permission (09 §4).
11. Supervised live write pass (11 §6 items 6 to 15) in the scratch notebook, then on one real
    writable page copied into the scratch notebook (11 §4). Then `onenote.write` on for
    Pablo's account.

**Acceptance:** the write half of the live checklist; untouched objects byte-identical after
every write in the harness; no state says "Saved" before confirm; killing the Bridge at each
step boundary never duplicates or loses an object; the guard-race test (edit in OneNote during
a write) loses nothing; an AI edit to a linked page with no tab open reaches OneNote and is
confirmed by the outbox before anything says "Saved to OneNote" (15 §1).

---

## Phase 10 · Structure (N, size M)

**Entry:** Phase 9; S-14 and S-15 results in hand.

Steps:

1. Provider `restructure`: rename, move a family, delete to the recycle bin, create a page
   (positioned, with level), reorder, level, create and rename a section (04 §8).
2. Server: `bridgeFsRequests` kinds `create`, `reorder`, `level`, decided by the structure
   policy; root swap when page 1 changes; the folder-becomes-section rule; "Only in Spectra"
   state and "Choose a section" (03 §2.5, §5, §8). A board made in Spectra in a linked section
   is found by `waitingForDisk` and becomes a page through a `create` request, not a second
   discovery (15 §5).
3. Studio and library: add, delete, reorder, indent pages on a linked board; new board in a
   section folder; delete confirmations; free placement (07 §6, 10 §4).
4. "Send to OneNote…" (a board with several pages becomes a page with sub-pages), "Copy to my
   section" (if S-15 passed), "Keep as a Spectra board" (10 §5).
5. Multi-device attach by `spectra.page`; two devices mounting the same notebook.
6. The OneNote parts of the sync settings panel: per notebook, per section folder, per board
   (10 §3).

**Acceptance:** live checklist items 16, 17 and 23 to 29; no duplicate boards when two devices
mount the same notebook; cross-notebook move refused with a clear reason.

---

## Phase 11 · Finish, verify, release (size M)

1. Everything in 10 not yet done: onboarding copy, Devices settings, help, landing, design docs.
2. Full live checklist (11 §6) on a clean Windows profile, then on Pablo's machine.
3. Performance, eval and Office regression runs recorded.
4. Bridge release 1.1 through the existing signing and update pipeline; release notes.
5. Staged rollout: `onenote.read` to everyone on Windows with a 1.1 Bridge; `onenote.write`
   to a small group first, watching the rate of `conflicted`, `failed` and "Saved, with
   changes" outcomes; then everyone.
6. Fold the durable parts of this folder into the permanent docs; archive the phase plan.

**Acceptance:** the programme's definition of done in the README, observed.

---

## Later (deliberately not in this programme)

- Character-level co-editing inside a paragraph on boards.
- Editing handwriting that sits inside an outline (`InkWord`).
- Automatic re-anchoring of "My notes" when the read-only base moves (the notice ships; the
  automatic move does not).
- Ink-to-text for page-level handwriting; "convert to text".
- A drawable ruler and protractor; ink replay.
- Importing `.one` files without OneNote.
- Password-protected sections (01 O-6).
- Any route to OneNote other than the Bridge on this computer (01 O-3).
- The follow-on ideas in [14-broader-proposals.md](14-broader-proposals.md) §C.
