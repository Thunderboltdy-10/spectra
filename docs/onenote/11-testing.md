# 11 · Testing and verification

Nothing in this plan is done until it is proven the way the Office formats are: unit tests,
contract tests, a fidelity harness against the real application, performance budgets, and a
live checklist. This file says what to build and how to test against Pablo's own OneNote
safely.

## 1. Unit and property tests (vitest, every platform)

| Area | Tests |
| --- | --- |
| `whiteboard/model.ts` | `normalizeBoardContent` rejects anything that is not W2 and repairs the listed inconsistencies; page `level` clamping; `canEditNode`; `orderedNodes`; limits |
| `convex/nativeGrouping.ts` | `groupFamilies` property test (every page in exactly one family, order kept, idempotent); the regrouping table of 03 §2.6 row by row, including promote, demote, reorder, cross-section move, delete of a root; a board page keeps its id and its "My notes" through every move; retired boards resolve through `mergedInto` |
| `shared/sync-policy.ts` | `effectiveAccess` truth table; `policyAllowsTrigger` now has callers: manual timing queues nothing and `sendPending` queues everything; new structure kinds; deletion still needs approval in every mode; `nativeSideName` used by every sentence; `format` scope precedence (item, folder, workspace, mount, format, account); format rows seeded once from `FORMAT_POLICY_DEFAULTS`; `formatOptions` rejected on other scopes; the backfill leaves every existing mount's effective policy unchanged |
| `shared/fractional-order.ts` | ordering, concurrent inserts do not collide, 10,000 inserts at one spot stay bounded in length |
| `ink/pack.ts` | property: decode(encode(x)) = x; limits; malformed input rejected |
| `ink/grouping.ts` | hand-drawn rule; import rule deterministic; sticky membership (adding a stroke never regroups old ones) |
| `ink/smooth.ts`, `stroke-outline.ts`, `recognise.ts`, `erase.ts` | golden geometry fixtures; recognise has a labelled set with a false-positive ceiling |
| `applyBoardDeltas` vs Yjs plan | property: random delta sequences give equal projections through both |
| Id-keyed paths | `valueAtPath`, `pointer`, `performancePatches` on identity arrays; unknown token → `undefined`, no throw |
| Yjs | `identityFieldsFor("whiteboard")`; concurrent first-node insert keeps both (the 13 §1 bug); `rows`/`cells` not collections for sheets; atomic fields stay atomic |
| Gateway mirror | cross-implementation equality on the fixture set in 06 §4.4, both directions |
| Lens: `page-xml.ts` | parse → serialise is byte-identical on every fixture; unknown elements kept |
| Lens: outline, table, image, ink | fixture in → projection snapshot; projection → XML validates against the XSD |
| Lens: ISF decoder | every corpus stream matches the WPF oracle (§3) point for point |
| Lens: ISF encoder | oracle loads every encoded stream; same count, coordinates within 1 unit, same attributes |
| Lens: anchors | the four-step id ladder; duplicate `spectra.node`; object-id churn; stroke matching by geometry |
| Lens: change sets | untouched objects absent; verbatim OE subtrees byte-equal; preservation proof fails when it should |
| Lens: confirm | benign rules each tied to a fixture; a non-benign difference is reported |
| Lens: reconcile | per object, per block, per stroke cases in 05 §9; read-only pages never produce "ours" |
| Seam (`fidelity:seam`) | `runOnenoteProductionSeam` over the scripted mutation list with the reference applier |
| Protocol | registry ↔ Rust mirror (`check:native-formats`); every `errorCode` has copy; route table covers every format |
| AI authoring | each op: valid, invalid, capability-refused, locked-target-refused; determinism (same operation id → identical deltas); limits |
| Choreography | new acts parse; old parser ignores them; `hand/ink.ts` deterministic; ink-by-reference performances stay under 240,000 bytes for a 400-stroke drawing |
| Ported studio tests | the six existing `whiteboard-*` test files (content patch, import, async edit, clipboard, font weight, undo) rewritten against the engine with the same assertions |

Rust (`cargo test -p bridge-core`): provider conformance suite for both providers, hierarchy
parsing on captured XML (including read-only, recycle bin, not-downloaded), OLE date
conversion, canonicalisation determinism, package byte determinism, apply step journal and
crash-resume against `FakeOneNote`, change-set root validation, grant checks, journal
migration, golden-journal test for the file provider refactor (04 §1).

## 2. Realtime (`npm run test:realtime`)

- Two and three clients: concurrent drawing in the same area; draw while another erases;
  move a note while another types in it; first-node race; table row insert vs cell edit.
- Offline stroke merge on reconnect.
- Lease refusal mid-gesture leaves no partial change.
- Native update arriving mid-gesture (08 §8).
- Sealing by the gateway while a client draws into the same node (06 §6): no stroke lost, no
  duplicate.
- A whiteboard room stored in the old shape is refused cleanly (06 §7); other work types are
  unaffected by the version change.
- A page moves between two boards while a person is typing on it and another is following
  (08 §10): no text is lost, both rooms converge, presence reappears in the destination.
- Two pages of one board reconcile at the same time (03 §3): neither blocks nor clobbers the
  other.
- With no tab open, an AI edit to a linked page is sent, written, and confirmed by the server
  outbox; a OneNote edit is taken in the same way (15 §1).
- Repeat discovery of 2,834 unchanged pages reads under a fixed byte budget and writes nothing,
  measured with `observeDatabase` as `convex/replicas.test.ts` does (15 §3).
- Two Bridges with the same notebook: equal exports are one truth, never a conflict, and only
  the targeted device writes (15 §6).
- Awareness guard: oversize `liveStroke` rejected.
- Load: 10 clients, 4 drawing for 5 minutes (08 §9); record durable log growth and lag.

## 3. OneNote fidelity harness (Windows, needs OneNote)

`npm run fidelity:onenote` → `scripts/fidelity-harness/onenote.ts`, with helpers in PowerShell
beside the existing `office-com-readback.ps1`:

- `onenote-com.ps1`: create/delete the scratch notebook, create pages from XML, export, apply a
  change set through the **same Rust code** the Bridge uses (a small CLI:
  `bridge-core` example binary `onenote-harness export|apply|hierarchy`), so the harness tests
  the real provider and not a second implementation.
- `isf-oracle.ps1`: load and save ISF with WPF `StrokeCollection`, dump points and attributes
  as JSON. Needs only Windows, not OneNote, so it also runs in the Windows CI job.

What it does, in a scratch notebook it creates and deletes (`Spectra Harness <random>`):

1. Builds the corpus pages (typed notes with every supported mark, lists, tags, tables nested
   and plain, images, a printout, ink of each tool, a drawn shape, maths, an inserted file).
   Some need a human once: real pen ink, ink-to-shape, maths typed with OneNote's equation
   tool. Capture those by hand in Phase 0, export them, and commit the exports as fixtures.
2. For each page and each scripted mutation: export → lens open → mutate → materialise → apply
   through the provider → readback → confirm. Asserts confirm passes with no non-benign
   difference, untouched objects are byte-identical in the readback, and the result equals the
   reference applier's digest.
3. Round-trip stability: export an untouched page 20 times across a OneNote restart; bytes
   identical.
4. Timing: records the S-9 numbers on every run and fails on a 2× regression.
5. External edits: scripted through COM (insert an outline, delete a stroke, retitle) and
   checked through reconcile.

Fixtures from the scratch notebook go in `fixtures/onenote/` and **are committed** (unlike
`fixtures/office/`, which is generated and ignored; add the `.gitignore` exception explicitly).
They contain only synthetic content.

CI: the harness cannot run in hosted CI (no OneNote). It runs on a Windows machine with
OneNote before every release that touches `lenses/onenote`, `bridge-core/src/onenote`, or the
protocol, and its summary is attached to the release notes, as the live Office checks are
today. Everything in §1 runs in CI on every platform against fixtures and fakes.

## 4. Testing with Pablo's own notebooks

Pablo has eight school notebooks on the development machine, including a large handwritten
maths notebook and an English notebook. They are the best read-side test there is, and they
are real school work shared with teachers. Rules for any agent or person working on this:

**Reading (allowed, encouraged):**

- Mount the maths and English notebooks through the Bridge and exercise discovery, lazy
  export, lens open, rendering, search, AI reading and views.
- Never write a page's text, images or ink into the repository, a commit message, an issue, a
  log that leaves the machine, or a prompt to a model other than through the product's own AI
  features when Pablo is using them. Counts, timings, element names, hashes and error codes are
  fine.
- Local captures for debugging go under `.spectra-local/onenote-private/` (already ignored by
  git through `/.spectra-local/`). Delete them when the investigation ends.
- When a real page exposes a bug, reproduce it in the scratch notebook with synthetic content
  and commit that as the fixture.

**Writing (restricted):**

- All automated write tests run in a scratch notebook the harness creates on the same account
  ("Spectra Test"), never in a school notebook.
- Read-only sections (92 of 136 live ones) cannot be written anyway; verify the product refuses cleanly.
- Real content is written only as a copy, in the supervised live pass (§6), after the harness
  is green and confirm/readback is implemented: the agent picks the writable page of the maths
  notebook with the most varied content by counts (ink, outlines, images, tables), copies it into
  the scratch notebook (the S-15 routine, or OneNote's own "Copy page"), and runs the write
  checklist on the copy. Nothing is ever written into a school notebook by a test.
- Never call `DeleteHierarchy` on, or move, a school page or section in any test.
- Class Notebooks sync to teachers. Assume anything written to them is seen by other people.

**What these notebooks are expected to exercise** (from spike run 1): 1,571-page mounts and
lazy loading; 1,022 page families, half of them single pages, up to 18 pages in one (run 2);
read-only Content Library sections holding 1,745 pages; pages with 60 to 270 strokes; images
with OCR; the binary-export anomaly (S-11); two sections not fully downloaded; recycle-bin
content. A read-only acceptance run over **every** page of the two notebooks is part of Phase 8:
export → lens open → adapter → `boardProblems` → static render, with no exception and no object
dropped (count objects in XML vs nodes + preserved entries), and a timing histogram. It reports
counts only.

## 5. Performance harness

`npm run perf:whiteboard` → `scripts/perf/whiteboard.ts` (Playwright driving a production
build, Chromium; a second pass on WebKit and Firefox for the non-latency scenarios).

- Scenario boards are generated deterministically: 5,000 nodes / 20,000 strokes; a "OneNote
  page" (300 strokes, 3 notes, 5 images); a dense handwriting page (2,000 strokes).
- Input is synthesised pointer events at 120 Hz with pressure, replayed from recorded real
  strokes (commit two or three recordings made with a pen).
- Measures: frame times (rAF deltas and long-task observer), input-to-draw latency (timestamp
  of the event vs the frame that drew it), React commit count during gestures, Yjs update
  sizes, memory after the scenario.
- Budgets: 07 §10. The run fails on a budget miss. Record results per commit in a small JSON
  history so regressions are visible.
- Reference laptop: fix one machine class and write it down in `docs/TESTING.md` (a mid-range
  2022 Windows laptop with integrated graphics and a pen is the honest target; the
  development machine is fine if that is what it is). Pen latency must also be felt by a human
  on a real pen device before Phase 4 is called done; the harness cannot judge feel.

## 6. Live checklist (add to `docs/TESTING.md`, "Native Bridge and live checks")

Run on Windows with OneNote, a paired Bridge, and the production build, before release. Each
line is observed, not assumed.

Read:

1. Add a notebook; the library shows section groups and sections as folders, a page with its
   sub-pages as one board with a page count, read-only
   marks; a 1,500-page notebook lists in under 10 s and the Bridge stays responsive.
2. Open a not-loaded page: board appears in about a second with ink, typed notes and images
   in the right places compared side by side with OneNote (overlay screenshots; ink within
   1 px at 100 %).
3. Type in OneNote → appears in Spectra within 10 s without touching Spectra. Draw in OneNote →
   same. Delete and move in OneNote → same.
4. Close OneNote → status says so truthfully; reopen → catches up.
5. A page with images still downloading shows placeholders and becomes complete on its own.

Write (scratch notebook first, then the copy of a real page described in §4):

6. Type a note in Spectra → appears in OneNote as an ordinary outline, editable there.
7. Draw in Spectra → appears as ink; OneNote's lasso and eraser work on it stroke by stroke;
   pressure looks right.
8. Edit one paragraph of a long OneNote note in Spectra → only that paragraph changes in
   OneNote (author and time on the others unchanged; check with OneNote's "Show authors").
9. Erase half the strokes of a handwritten line in Spectra → the rest are untouched in OneNote.
10. Edit the same page in OneNote and Spectra at the same time, different objects → both
    survive. Same paragraph → "Two versions", nothing lost.
11. Draw in OneNote **while** Spectra is saving → nothing lost (the guard case, 04 §7).
12. Kill the Bridge mid-write → restart → no duplicate objects, state resolves.
13. OneNote showing a dialog → "Waiting for OneNote", then completes.
14. Read-only page: annotate in Spectra, confirm nothing is sent, annotations survive a
    teacher-side change (simulate by editing from another account if available, else from the
    web app on a writable copy).
15. Shapes, stickies, connectors, a frame, an embed on a linked page → appear in OneNote as
    described in the fidelity table; edit them in OneNote → sensible result in Spectra; the
    receipt lists the downgrades.
16. Rename, move, delete, create from the library → OneNote follows; and the reverse.
17. A second Windows device with the same notebook: both attach to the same boards (no
    duplicates), a write on one arrives on the other through OneNote's own sync without
    echoing back as a conflict.
18. iPad or web OneNote edit → reaches Spectra through desktop OneNote.
19. Office sync regression: the existing live Office checklist, unchanged, still passes.

Collaboration and AI:

20. Two people on a linked board, one drawing, one typing; both changes reach OneNote in one
    or two writes; no lag while a write is in flight.
21. AI: draw a labelled diagram, annotate handwritten work using a view, handwrite a worked
    step; each is performed visibly, lands in OneNote as ink, and can be undone in one step.
22. Follow the AI while it draws off-screen: the camera follows; without follow it does not
    move.

## 7. Gates

| Gate | Command / evidence |
| --- | --- |
| Types, lint, unit | existing CI jobs |
| Architecture, copy, tokens, capabilities, skills | `check:architecture`, `check:copy`, `check:design-tokens`, `check:capabilities`, `check:skills` |
| New: native formats | `check:native-formats` |
| Office unchanged | `test:office`, `fidelity:docx`, `fidelity:office`, `fidelity:seam`, golden journal |
| Realtime | `test:realtime` |
| Bridge | `cargo test`, Bridge desktop workflow on Windows and macOS |
| OneNote | `fidelity:onenote` summary (Windows + OneNote), live checklist |
| Performance | `perf:whiteboard` within budgets |
| AI | `eval:ai` board scenarios at or above the recorded baseline |

A phase is complete when its gates in 12 pass and its acceptance criteria are observed. A test
that cannot run (no OneNote on the machine) is reported as not run, never as passed.

## 8. Added in round 2

Live checklist additions (scratch notebook unless stated):

23. Link a single page that has sub-pages; it arrives as one board, placed where chosen, with
    every sub-page as a board page at the right indent.
24. Link a section, then the notebook that contains it: nothing is duplicated; the section's
    boards stay where they were.
25. In OneNote: add a sub-page, promote a sub-page, demote a top page, drag a page to another
    section, reorder. Each settles in Spectra within 30 s as the matching board change; notes on
    "My notes" travel with their page; an old link to a merged board opens the right page.
26. In Spectra: add, rename, reorder, indent and delete board pages on a linked board; OneNote
    matches (the ones S-14 allowed), and deleting asked first.
27. Set a section to "Follow OneNote": edits land on "My notes" and nothing is written. Set it
    back: "Send my notes to OneNote" is offered.
28. Set a board to "When I choose": edit, see "changes not sent", close and reopen, press "Send
    now", see it in OneNote.
29. Put a new board directly in the notebook folder: it says "Only in Spectra"; "Choose a
    section" creates the page.
30. Office regression for the policy work: a folder mount with default settings behaves exactly
    as before; with "When I choose" a .docx edit waits for "Send now".
31. On a real Content Library page (read-only, Pablo's notebook, no write possible): annotate on
    "My notes"; confirm in OneNote that the page is untouched.
32. Link a notebook that has read-only sections: the option is shown with counts and is off;
    nothing read-only arrives; the link's settings say "Not added"; "Add them" brings them in
    with the right read-only state; "Remove them" leaves their boards as ordinary boards with
    "My notes" kept.
33. Link a read-only section directly: it arrives without being asked.
34. Settings per app: set Word's "When are my changes sent?" to "When I choose". A new folder
    link holds a .docx edit until "Send now"; an existing link does not change; "Use these for
    all" makes it follow. Excel in the same folder keeps sending as you work.
35. "Keep OneNote running in the background" on: close OneNote, change the page from another
    device, and the change reaches Spectra without opening OneNote. Off: the status says "Last
    checked while OneNote was open".

Gate additions: `fidelity:onenote` includes a regrouping sequence set (hierarchy snapshots in,
board structure out); `test:office` and `fidelity:seam` must stay green after the policy changes
(Phase 1).
