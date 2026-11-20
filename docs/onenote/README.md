# OneNote sync and the new whiteboard: implementation plan

Status: plan only. No product code has been changed. Branch `onenote-bridge`, kept level with
`main`. The Bridge moved on after this plan was written (0.1.0 then, 0.1.3 on 20 November
2026): [15-bridge-since-plan.md](15-bridge-since-plan.md) brings the plan up to date and wins
where another file disagrees with it. Read it before 03, 04, 05 and 12.

This folder is the complete brief for adding OneNote as the fourth native format (after Word,
PowerPoint and Excel), and for rebuilding the whiteboard so it can carry what a OneNote page
carries: typed notes, ink, images, tables, files and embeds, edited by people and by AI at the
same time, without lag.

It is written for an implementing agent that has the repository open. Every step names the
files it touches and the proof that it is finished.

## Reading order

| # | File | What it settles |
| --- | --- | --- |
| 00 | [00-impact.md](00-impact.md) | Every surface this change touches. Read first; it is the checklist nothing may be skipped from. |
| 01 | [01-decisions.md](01-decisions.md) | Approaches weighed, the one chosen, and why. Pablo's decisions. |
| 02 | [02-onenote-reference.md](02-onenote-reference.md) | Verified OneNote facts: COM API, page XML, ink format, Graph. What is still unverified. |
| 03 | [03-protocol.md](03-protocol.md) | Native format registry, provider resources, change-set writes, Convex changes. |
| 04 | [04-bridge.md](04-bridge.md) | Bridge provider abstraction and the OneNote provider (Rust, COM). |
| 05 | [05-lens.md](05-lens.md) | The OneNote lens: package, projection, fidelity map, merge, change sets, readback. |
| 06 | [06-whiteboard-model.md](06-whiteboard-model.md) | New board content model, pages, Yjs shape, gateway mirror, budgets. No migration. |
| 07 | [07-whiteboard-engine.md](07-whiteboard-engine.md) | Rendering and interaction engine, ink pipeline, studio and workbar. |
| 08 | [08-collaboration-choreography.md](08-collaboration-choreography.md) | Presence, leases, live strokes, draw acts, AI performances. |
| 09 | [09-ai.md](09-ai.md) | Authoring format, drawing, handwriting, annotation, readback, skill, evals. |
| 10 | [10-surfaces.md](10-surfaces.md) | Capabilities, commands, exports, history, sharing, copy, design docs. |
| 11 | [11-testing.md](11-testing.md) | Tests, the OneNote fidelity harness, performance budgets, live verification. |
| 12 | [12-phases.md](12-phases.md) | The step-by-step build order with acceptance criteria per step. |
| 13 | [13-existing-fixes.md](13-existing-fixes.md) | Defects and weak points found in the current code, with fixes folded into the phases. |
| 14 | [14-broader-proposals.md](14-broader-proposals.md) | What this work changes beyond OneNote, the round-3 decisions, and follow-on ideas. |
| 15 | [15-bridge-since-plan.md](15-bridge-since-plan.md) | What the Bridge and sync path gained since the plan was written (server outbox, light rows, compact scans, smallest Yjs edits, new works to disk, twins, Bridge 0.1.3), and where each changes this plan. |
| – | [spike-results.md](spike-results.md) | What was measured on Pablo's machine and OneNote (read-only), and what it changed. Phase 0 appends to it. |

## The shape of the solution in one page

1. **OneNote has no file to sync.** Notebooks in the Microsoft 365 desktop app live in OneDrive
   and a private cache. The only complete, writable interface is the desktop app's COM API on
   Windows. So the Bridge gains a *provider* concept: the existing file provider is one, the
   OneNote provider is the second. The provider exports each page as a deterministic **page
   package** (bytes), so the existing rule "revision is the SHA-256 of the native bytes" still
   holds and everything above the Bridge keeps working as a protocol.
2. **A OneNote page and its sub-pages are one board.** The page is board page 1, each
   sub-page is a further page of the same board. Notebooks, section groups and sections are
   folders. A notebook, a section group, a section or a single page can be linked, and a linked
   board can live anywhere in the library. Underneath, each OneNote page is still synced on its
   own. Pages are discovered at once (about 0.4 s for 2,834 pages) but their content is loaded
   on demand, so a 1,500-page notebook does not flood the account.
3. **The content is in the cloud; the Bridge talks to OneNote's local copy.** The notebooks are
   SharePoint and OneDrive notebooks. The Bridge reads and writes the copy that OneNote for
   Windows keeps on this computer, and OneNote syncs it. Only notebooks open in desktop OneNote
   are visible. Content OneNote has not downloaded yet is shown as such and never written over.
4. **Read-only pages are first-class.** The teachers' Content Library is read-only by
   OneNote's design and holds 1,745 of the 2,680 live pages measured. Its content is a locked
   base layer; a "My notes" layer on top stays in Spectra and is never sent to OneNote.
   Choosing "Follow OneNote" for something writable uses the same mechanism. Read-only
   sections come in only when chosen: the link picker offers them as an option, off by default.
5. **Direction is a setting, on the engine Spectra already has.** Two-way by default for
   content and for structure. The existing sync-policy engine is completed (its timing setting
   was never enforced) and gets one settings panel for folders, files and OneNote alike. Word,
   Excel, PowerPoint and OneNote each have their own settings card with sensible defaults, all
   of them changeable.
6. **Writes are change sets, not whole-file replacements.** `UpdatePageContent` replaces only
   the page objects it is given and takes an expected-last-modified time. The lens emits a
   change set; the Bridge applies it under that guard, reads the page back, and reports the
   revision it actually produced. Untouched content is never re-encoded, which is a stronger
   preservation guarantee than the Office formats have.
7. **The whiteboard is rebuilt around a scene engine,** replacing the current one outright: there
   are no boards to carry over, so there is no migration. Board state lives in an external store
   with a spatial index. Ink renders on canvas; typed content stays DOM. Pointer moves never
   normalise or re-emit the whole board. Edits reach Yjs as small deltas keyed by node id.
8. **Ink is first-class.** People draw with pen, highlighter and eraser. AI draws with paths,
   anchored annotations and single-stroke handwriting, and can look at a rendered view of the
   board. Ink round-trips to OneNote as real ink, one OneNote object per stroke, as OneNote
   itself stores it.
9. **AI, collaboration and choreography use the same typed operations** as people (R6). New
   `stroke` interaction acts let everyone watch a stroke being drawn, by a person or by AI.
10. **Only through Spectra Bridge and OneNote on this computer,** like the Office formats.
    macOS and Bridge-less accounts get an honest "needs Spectra Bridge on Windows" state.

## Rules that bind every step

These come from the existing canon and are not relaxed for this work.

- Native bytes are sync truth (R1). For OneNote the native bytes are the page package.
- State shown to people is true (R2, D26). Never report "Saved to OneNote" before readback proves it.
- AI uses the same operations, authorisation, history and receipts as people (R6).
- Reads are bounded (D42, R10). Ink never enters a model prompt as raw points.
- Rows read on every Bridge pass stay small: bases, write bodies and fidelity detail live in
  side rows or payload refs (15 §2, §3).
- Nothing waits for an open tab. Every write, confirm and reconcile can also run from the server
  outbox (15 §1).
- Bridge steps follow the `bridge` skill: `cargo test`, the local Windows release simulation,
  messages older Bridges still understand, and no `bridge-v*` tag unless Pablo asks.
- Copy never prints schema keys and never uses the word "artifact". See `docs/design/LANGUAGE.md`.
- `docs/design/*` and `docs/ai/HARNESS.md` are binding; this plan updates them where it changes behaviour.
- Gates stay green at the end of every step: `check:architecture`, `check:copy`,
  `check:design-tokens`, `check:capabilities`, `check:skills`, plus the new
  `check:native-formats` (Phase 1).
- Follow the repository's commit rules. Do not add co-author trailers.
- Real notebooks are tested read-only. Writes go to a scratch notebook only; nothing from a
  personal notebook is committed, logged or pasted into a report
  ([11-testing.md](11-testing.md) §4).
- Do not start a phase whose entry gate in [12-phases.md](12-phases.md) is not met.
- Nothing in this plan waits for an answer. Where a step needs a choice the plan does not
  make, the implementing agent decides by the working rule in [12-phases.md](12-phases.md) and
  records the choice and its reason.

## Two tracks

The work splits into two tracks that only meet at Phase 8.

- **Track W (whiteboard):** Phases 1 to 6. Sync settings, model, engine, ink, notes, AI,
  choreography. Ships value on its own, on every platform, before any OneNote code exists.
- **Track N (native):** Phases 0, 1, 7 to 10. Spikes, protocol, Bridge provider, lens, writes,
  structure.

The read side has already been measured against Pablo's own OneNote
([spike-results.md](spike-results.md)): activation, hierarchy, export speed, ink layout, and an
export-flag anomaly that drops images. The write side has not been run at all, on purpose: no
write call was made against a real notebook. Phase 0 runs the write spikes in a scratch
notebook and must finish before Track N design is frozen; the list, with what each one can
change, is in [01-decisions.md](01-decisions.md).

## Definition of done for the whole programme

- A OneNote page edited in OneNote appears in Spectra within 10 seconds of the edit settling
  (while OneNote is running, or always with "Keep OneNote running in the background" on;
  otherwise Spectra never starts OneNote just to check), with typed notes, ink,
  images and tables editable in place.
- A read-only page opens with everything visible, takes notes and ink on "My notes", and never
  produces a write to OneNote.
- A page with sub-pages is one board; promoting, demoting, adding or moving pages in OneNote
  rearranges boards in Spectra without losing anything, and the same actions in Spectra
  rearrange OneNote.
- Every sync setting shown is enforced, for Office files as well as OneNote. Each app's
  settings card shows the defaults a new link will use, and changing it never changes a link
  that has its own settings.
- Read-only content arrives only when chosen, and can be added or removed later without
  losing "My notes".
- A whiteboard edit in Spectra (by a person or AI) appears in OneNote on this computer within
  10 seconds, as native OneNote objects, with every untouched object byte-identical, and the
  status says "Saved to OneNote" only after the page was read back.
- Simultaneous edits to different objects merge without a prompt. Edits to the same object
  produce the existing "Two versions" flow with a visual preview.
- A board with 5,000 nodes and 20,000 strokes pans, zooms and draws at the display's refresh
  rate on the reference laptop defined in [11-testing.md](11-testing.md).
- AI can type, draw, annotate, handwrite, insert tables, images and embeds, and every one of
  those is watched live by collaborators.
- The fidelity harness passes on the OneNote corpus, every page of Pablo's maths and English
  notebooks imports without loss in the read acceptance run, and the live checklist in
  [11-testing.md](11-testing.md) is signed off.
