# 01 · Approaches weighed and decisions

Each decision lists the options considered, the choice, and the reason. Decisions marked
**(gate)** depend on a Phase 0 spike and name their fallback.

## D1 · How Spectra reaches OneNote

| Option | Reads | Writes | Ink | Platforms | Verdict |
| --- | --- | --- | --- | --- | --- |
| **A. Desktop COM API through the Bridge** (`OneNote.Application`) | Full page XML with binary data, hierarchy, recognised handwriting | Per-object `UpdatePageContent` with expected-last-modified guard; create, delete, move | Read and write as ISF | Windows with Microsoft 365 OneNote desktop | **Chosen as the primary provider** |
| B. Microsoft Graph OneNote API | HTML per page; InkML only on the beta endpoint | HTML PATCH by element id | Read (beta); cannot PATCH ink; create-only ink part (beta) | Any, cloud to cloud | Deferred second provider (Phase 12, gated) |
| C. Parse `.one` / `.onetoc2` files | Possible with third-party parsers | None that OneNote will accept | Undocumented | Local notebooks only; M365 notebooks have no local files | Rejected |
| D. Office.js OneNote add-in | Page content of the open page | Outline HTML only | Read-only stroke ids | OneNote on the web mainly; runs only while the task pane is open | Rejected |
| E. File sync protocol (MS-FSSHTTP / MS-ONESTORE) | In theory everything | In theory everything | In theory | Any | Rejected: years of work, high corruption risk |
| F. UI automation or clipboard | Fragile | Fragile | No | Windows | Rejected |

Why A: it is the only interface that returns and accepts every page object, including ink, and
it has two properties the lens design wants. `UpdatePageContent` *replaces only the page-level
objects it is given and leaves the rest alone*, and it takes `dateExpectedLastModified`, a real
compare-and-swap that file writes do not have. It also fits the Bridge: a local device agent
already exists, is trusted, and is the place where "local truth" is read.

Why not B first: app-only authentication for the Graph OneNote API was retired on 31 March
2025, so it needs a delegated Microsoft sign-in per person and tenant consent in schools; ink
cannot be updated; absolute positioning passes through HTML. It is the only route for macOS,
but Pablo has ruled it out (O-3): OneNote sync goes through the Bridge and OneNote on this
computer only, like the Office formats.

Consequence accepted: OneNote sync needs Spectra Bridge on Windows in v1. The product says so
plainly wherever the option appears.

## D2 · What a OneNote page maps to

Decided by Pablo (round 2). Options weighed:

| Option | Notes |
| --- | --- |
| A. Every OneNote page is its own board; sub-pages shown indented in the library | Simple one-to-one, but a topic and its sub-pages (the normal shape of real notes) is scattered over many boards. Rejected by Pablo. |
| **B. A page and its sub-pages are one board. The page is board page 1, each sub-page is a further board page.** Section = folder, section group = folder, notebook = folder. | **Chosen.** Matches how the notes are used: one topic, one board. |
| C. One section = one board | Section-wide rooms and conflicts, boards with hundreds of pages. Rejected. |

Measured on the real notebooks (spike run 2): 1,022 page families in live sections; 522 are a
single page; median 1, 90th percentile 7, largest 18 pages. No section starts with a sub-page.

Rules:

- **Family.** `family(root)` = the root page plus every following page in the section whose
  `pageLevel` is greater than the root's, up to the next page whose level is less than or equal
  to it. In a section the roots are the level 1 pages (and any leading run of deeper pages, which
  forms a family headed by its first page). OneNote's hierarchy is positional, so this is exactly
  what OneNote shows as "a page with its sub-pages".
- **Board.** One family = one board. Board title = the root page's title (the two are the same
  field for a linked board). Each OneNote page is one board page; its title is the board page's
  name. Level 3 pages keep their indent: `BoardPage.level` (06 §2.1) is shown in the Pages panel.
- **Folders.** Notebook → folder. Section group → folder. Section → folder. Boards sit in the
  section folder in OneNote's order.
- **The sync unit stays the OneNote page**, not the family (D19). Change detection, loading,
  write guards and conflicts are per page; the board is where they are shown together.
- **Families change in OneNote** (a sub-page is promoted, a page is demoted, dragged or moved).
  Spectra follows OneNote: board pages move between boards, keeping their ids and anything
  Spectra-only on them (D19, 03 §2.6).
- **What can be linked:** a notebook, a section group, a section, or one page with its sub-pages
  (O-1). Sub-pages always travel with their parent; a sub-page cannot be linked on its own.
- **Read-only content is added only when chosen.** Linking a notebook or section group that
  contains read-only sections shows an option, off by default: "Also add read-only sections
  (25 sections, 1,203 pages)". Picking a read-only section or page directly adds it: choosing
  it is the opt-in. The choice can be changed later in the link's settings (D16, D22).
- **Placement in Spectra is free.** A linked board does not have to live inside a notebook and
  section folder. Linking one page puts the board wherever the person chooses. A board moved out
  of its section folder into an ordinary folder stays linked; the OneNote page does not move
  (10 §4).
- **Things OneNote cannot hold stay in Spectra, truthfully.** A board placed directly in a
  notebook folder (OneNote pages live only in sections) is a Spectra board with the status "Not in
  OneNote. Choose a section to add it." It is never silently dropped or silently moved.

## D3 · What "the native bytes" are

OneNote exposes no file. Options:

| Option | Verdict |
| --- | --- |
| **A. The Bridge exports a deterministic page package** (canonical page XML + content-addressed blobs, zipped with fixed metadata). Revision = SHA-256 of the package. | **Chosen.** Keeps R1 and every revision/hash contract unchanged. |
| B. Revision = OneNote `lastModifiedTime` | Not content-derived; breaks dedupe and the hash checks in payload upload. Used only as a cheap *change token* in front of A. |
| C. Bridge sends parsed JSON | The Bridge would interpret formats. Rejected ("the Bridge moves bytes and truth"). |

The package is specified in [05-lens.md](05-lens.md) §1. The Bridge canonicalises XML
(attribute order, whitespace, volatile attributes removed) but does not understand it.

## D4 · How writes reach OneNote

| Option | Verdict |
| --- | --- |
| A. Replace the page (delete all objects, re-insert) | Loses author marks, audio links, object ids, anything PRESERVED. Rejected. |
| **B. Change set**: only added, changed and deleted page objects, applied with the last-modified guard, then read back | **Chosen.** |

So write requests gain `writeMode: "replace" | "changeset"`. For a change set the target
revision cannot be known in advance (OneNote assigns ids and timestamps), so the Bridge reports
the revision it read back and uploads that package; the lens proves the readback's semantic
digest equals what it intended before the state says saved. Full flow in 03 §4 and 05 §8.

## D5 · Identity across round trips

| Carrier | Use |
| --- | --- |
| `one:Meta name="spectra.page"` on the page | Which board page this page is (the board it belongs to follows OneNote's hierarchy, D19). Survives OneNote's own sync, so a second device recognises the page instead of importing a duplicate. |
| `one:Meta name="spectra.node"` on each page object Spectra created | Node identity and kind. |
| `one:Meta name="spectra.board.N"` on the page | Compact manifest for EXTENSION data (connector bindings, shape semantics, frame membership, embed references). |
| Anchor map on the replica (object id → node id, plus a geometry/content signature) | Objects created in OneNote, which carry no Meta. Signature re-match when ids change. |
| Stroke-level anchors | OneNote stores **each pen stroke as its own `InkDrawing`** (spike run 1). So a stroke is a page object with its own object id: the anchor map holds stroke id ↔ object id, with a geometry hash as the fallback. Strokes Spectra writes also carry `spectra.node` Meta if S-4 passes for ink. |
| ISF extended properties (GUID-tagged) | Optional second carrier for stroke ids, if OneNote preserves them (S-6). |

**(gate S-4)** If Meta does not survive on ink or images, those kinds fall back to the page
manifest keyed by signature.

## D6 · Fidelity classes for a canvas format

The existing four classes are kept. The mapping is in [05-lens.md](05-lens.md) §4. Principle:

- NATIVE: both sides have the same thing (outline text, table, image, ink, title, page colour).
- EQUIVALENT: OneNote has a different native representation that looks the same. Spectra
  shapes and connectors become ink plus an outline, because OneNote's own shapes *are* ink.
  Embeds become a preview image with a link.
- PRESERVED: OneNote things Spectra shows but does not edit (inserted files, audio and video,
  printouts, meeting details, future objects). Never included in a change set, so never altered.
- EXTENSION: Spectra-only meaning carried in Meta.

## D7 · Ink format

| Option | Verdict |
| --- | --- |
| **A. ISF codec in TypeScript inside the lens** (full decoder, minimal valid encoder), proven against the WPF `StrokeCollection` oracle in the Windows harness | **Chosen (gate S-5/S-7).** Lens stays the only place that interprets formats; server-side route works without Windows. |
| B. Bridge transcodes ISF with WinRT `InkStrokeContainer` | Fallback if the TypeScript encoder misses its acceptance test by the end of Phase 9. The package then carries neutral stroke JSON beside the original ISF. |
| C. Ink as images | Loses editability. Rejected. |

Because writes are change sets, only strokes created or edited in Spectra are ever encoded.
Ink that arrived from OneNote and was not touched keeps its original bytes inside OneNote.

## D8 · Whiteboard collections and paths

Problem today: nodes are addressed by array index (`/content/nodes/12/x`) in regions, control
descriptors, choreography and AI performances; lists that change length travel whole inside a
performance; the stacking order is one big array rewritten on every add.

| Option | Verdict |
| --- | --- |
| A. Turn `nodes`, `edges` into objects keyed by id in stored content | Stable paths, but Convex values allow at most 1,024 fields per object and content passes through `v.any()` fields (`projectionBaseContent`). Rejected. |
| **B. Keep arrays in stored content; address elements of identity collections by id in paths** (`/content/nodes/<id>/x`), and give each node a fractional order key instead of a shared `zOrder` array | **Chosen.** Storage stays compatible; paths become stable; patches become per-element. |
| C. Leave as is and raise limits | Does not fix concurrent index shift or performance size. Rejected. |

Keyed segments are a small, general extension to the path helpers (06 §3). They are enabled for
the whiteboard first; other types can adopt them later without another protocol change.

## D9 · Rendering engine

| Option | Verdict |
| --- | --- |
| A. Keep React-rendered DOM for everything and optimise | Cannot hold frame rate with thousands of strokes; React reconciliation on pointer move is the current cost. Rejected. |
| B. Adopt a canvas library (tldraw, Excalidraw, Konva, Pixi) | Each brings its own document model, sync and UI that would have to be bent to Yjs regions, the lens projection, choreography targets (`data-spectra-target`), the workbar and the design language. Licence terms on the most capable option also restrict commercial use. Rejected. |
| **C. Own engine, hybrid rendering**: external scene store + spatial index; canvas layers for ink, connectors and simple shapes; DOM islands for rich text, tables and embeds, mounted only in view | **Chosen.** Keeps one rich-content renderer (EDITORS.md), keeps DOM targets for choreography, and puts the heavy paths on canvas. |

No new runtime dependency is required. Stroke outlines use a small in-repo implementation of a
variable-width stroke outline (07 §3.3).

## D10 · How edits reach Yjs

| Option | Verdict |
| --- | --- |
| A. Whole-model `applyProjection` on every change (today) | O(board) per edit. Rejected. |
| **B. A whiteboard delta plan**, modelled on `planSheetsCellProjection`: the engine emits typed deltas (node set/patch/remove, stroke add/remove, order change), applied directly to the Yjs collections; the full projection path stays for import, restore and migration | **Chosen.** |

Gestures commit once, on release. While a gesture is in flight, peers see it through presence
(drag acts, live stroke), not through document updates.

## D11 · Ink storage

| Option | Verdict |
| --- | --- |
| A. Strokes as arrays of numbers in JSON | 6 to 10 times larger; arrays replace wholesale in the adapter. Rejected. |
| B. One binary blob per ink group | Concurrent strokes in the same group overwrite each other. Rejected. |
| **C. One packed string per stroke, in an identity collection under the ink node; large or old groups sealed into content-addressed chunks** | **Chosen.** Adds commute; erases are deletes; size is bounded by sealing. |

## D12 · How AI draws

| Option | Verdict |
| --- | --- |
| A. AI emits raw point lists | Token-heavy, shaky, hard to verify. Rejected as the main path (kept as `polyline` for rare cases). |
| B. AI emits images | Not ink, not editable, does not round-trip. Rejected. |
| **C. Three typed operations**: `draw` (SVG path data and primitives), `annotate` (anchored marks: circle, underline, arrow, bracket, tick, cross, box, highlight on a target), `handwrite` (text set in a single-stroke font) | **Chosen.** Models write SVG paths well; anchored marks need no coordinates; handwriting makes AI notes look and sync like pen. |

Geometry is turned into strokes deterministically from a seed, so a performance replays the
same on every client.

## D13 · Choreography for ink

| Option | Verdict |
| --- | --- |
| A. Reuse `dragMove` beats | Wrong semantics, no reveal. Rejected. |
| **B. New `strokeStart / strokeMove / strokeRelease` acts and `strokeBeats`**; long ink reveals by reference to committed stroke ids instead of carrying geometry | **Chosen.** Stays under the 240 KB performance limit at any size. |

## D14 · OneNote app lifecycle

By default the Bridge does not start OneNote in order to poll. It may start OneNote in the background to
apply a queued write or to list notebooks during setup. **(gate S-2)** If background start
shows a window or takes focus, writes wait instead with "Open OneNote to finish saving".

**Keep OneNote running in the background** is an option in the OneNote settings (D22), off by
default (14 B3). When on, the Bridge starts OneNote without a window when the Bridge starts and
again if OneNote exits (at most once a minute), so changes made elsewhere (a teacher, another
device) reach Spectra without the person opening OneNote. It costs memory, which is why it is
not the default. It is offered only if S-2 shows a windowless start that takes no focus.

## D15 · Change detection

Polling `GetHierarchy(..., hsPages)` and comparing each page's `lastModifiedTime` (the change
token), then a stability window before export. COM events are documented as unusable from
managed code and are batched; they are not relied on. Intervals in 04 §5.

## D16 · Read-only pages

Measured (spike run 2), live sections only: 92 of 136 are read-only, holding 1,902 of 2,680
pages. 73 of them (1,745 pages) are in the notebooks' Content Library; 18 are top-level sections
(156 pages); 1 is elsewhere. The writable ones are the person's own section group (38 sections,
771 pages) and the Collaboration Space (6 sections). So this is not an anomaly: the Content
Library is where teachers hand material out, OneNote makes it read-only for everyone else, and
it is the largest and most valuable part of a school notebook. In OneNote the only way to write
on such a page is to copy it into your own section first.

| Option | Verdict |
| --- | --- |
| A. Do not sync read-only sections | Throws away most school content. Rejected. |
| B. Sync them and block all editing in Spectra | Safe but wastes the main use: annotating a teacher's page. Rejected. |
| **C. Sync one way. The OneNote content is a locked base layer; anything a person or AI adds in Spectra goes on a "My notes" layer that is never written to OneNote** | **Chosen.** Better than OneNote itself: annotate the handout in place, and it keeps updating underneath when the teacher changes it. |

Rules:

- **Not added by default.** Read-only sections come into Spectra only when the person chooses
  them (D2): the option on a notebook or section-group link, or picking them directly. A
  section that is not added is not discovered at all (no boards, no replicas); the link's
  settings say "Not added: 25 read-only sections" with "Add them". Removing them later works
  like "Stop syncing" for those sections: their boards stay as ordinary Spectra boards, "My
  notes" included.
- **Effective access** of a board page = the weaker of what OneNote allows (`access`) and what
  the sync policy asks for (D20). A page that the person chose to "follow only" behaves exactly
  like a page OneNote reports as read-only: one mechanism, two causes.
- The status control says "Read-only in OneNote. Your notes stay in Spectra." External changes
  still flow in; because the base layer is locked in Spectra, they can never conflict.
- When the page underneath changes, "My notes" stays where it was placed. If a note or stroke was
  attached to an object that moved or went away (05 §5), the page shows "The page underneath
  changed" once, with a before/after view. Nothing is repositioned silently.
- **"Copy to my section"** (OneNote's own workflow, done properly): creates a writable page in a
  section the person can write to, copies the content, and turns "My notes" into real OneNote
  content on the copy. The board then links to the copy; the original remains available as its
  own read-only board. Feasibility of a faithful copy through COM is spike S-15; if it fails
  the action is not offered and "My notes" stay in Spectra only (14 B4).
- A board can mix writable and read-only pages (a family that spans both cannot occur inside one
  section today, but a policy override can produce it). Access is per board page.

## D17 · Discover everything, export on demand

One notebook in spike run 1 has 1,571 pages. Options:

| Option | Verdict |
| --- | --- |
| A. Export every page at mount time | Hours of COM calls and gigabytes of uploads. Rejected. |
| **B. Discover all pages from the hierarchy (title, change token, place, read-only flag, no hash), export a page's package when the server asks for it** | **Chosen.** `DiscoveredResource.content_hash` is already optional and `claimPendingPayloadUpload` already lets the server pull. |

The server asks for a payload when the page is opened, when it is pinned or recent, and in a
slow background sweep for search (bounded: newest first, a few per minute, paused on battery).
Until then the page appears in the library as a real entry with a truthful "Not loaded yet"
state and opens in a second or two on first use (export measured at 0.05 to 1.2 s).

## D18 · Content that is still in the cloud

OneNote desktop holds a local cache of cloud notebooks and syncs it itself. COM sees only the
cache. Three cases, each with a truthful state and no guessing:

| Case | Signal | Behaviour |
| --- | --- | --- |
| Notebook exists in the cloud but is not open in desktop OneNote | absent from `GetHierarchy` | Not offered. The picker says "Open the notebook in OneNote first" with a button that runs `NavigateToUrl` when the person pastes or picks its link. Listing notebooks that are not open would need Microsoft Graph, which is out of scope (O-3). |
| Section not fully downloaded | `areAllPagesAvailable="false"`; `hrNotYetSynchronized` | Bridge calls `SyncHierarchy(sectionId)`, reports the section as "Still downloading in OneNote", retries with backoff. |
| Page structure present but a binary is not cached | object missing from inline-binary export; `GetBinaryPageContent` fails (S-11) | Package records the blob as unavailable; the node shows a placeholder "Not downloaded yet"; the page is re-exported when the token changes or on the next verify. Such a page is never written to (a change set could not preserve what it cannot read). |
| Edits made on another device (iPad, web, a teacher) | arrive through OneNote's own sync as `lastModifiedTime` changes | Ordinary external change, but only while desktop OneNote is running. The mount shows "Last checked while OneNote was open, <time>". |
| Spectra wrote, OneNote has not uploaded yet | OneNote sync status is not exposed by COM | After a confirmed write the Bridge calls `SyncHierarchy(pageId)`. The status says "Saved to OneNote on this computer"; it does not claim other devices have it. |
| OneNote's own sync conflict (it creates a conflict page/version) | S-12 | Treated as an external change; conflict pages are not imported as separate works. |

## D19 · One board, many OneNote pages

D2 makes a board span several OneNote pages. How the sync machinery sees that:

| Option | Verdict |
| --- | --- |
| A. The family is the sync unit: one replica, one package holding every page, one revision | A change to any page re-exports and re-hashes all of them; one write guard cannot cover several pages (`dateExpectedLastModified` is per page); promoting a sub-page changes the identity of the replica. Rejected. |
| **B. The OneNote page stays the sync unit. A board has one replica per OneNote page, each bound to one board page (a "part")** | **Chosen.** Everything already designed per page (change token, lazy loading, change sets, guards, readback, conflicts) is unchanged. The lens works on one board page at a time. |

Consequences:

- `workReplicas` gains `part` (the board page id). Office works have one local replica with no
  part; a OneNote board has one per page. Board state = the worst state among its parts; the
  Pages panel shows the state of each.
- Grouping is decided by the server from the hierarchy the Bridge reports (level and order per
  page), never by the Bridge, so there is one implementation and it is testable without OneNote.
- **Regrouping.** After each hierarchy report the server recomputes families and compares them to
  the bindings. Differences become moves of board pages between boards: promote → the page and
  its followers leave and form a new board; demote → the board's pages join the preceding board
  and the emptied board is retired with a forward pointer so links and embeds still resolve.
  A board page keeps its id through every move (the id is also written into the OneNote page,
  D5), so "My notes", comments and history entries travel with it. Regrouping waits until two
  consecutive reports agree (about 10 s), so dragging pages around in OneNote does not churn.
- Adding, deleting, renaming, reordering and indenting board pages in Spectra become page
  operations in OneNote (create at position, delete, rename, order, level). That moves "change
  page order and level from Spectra" from "Later" into Phase 10, behind spike S-14.
- A family is loaded page by page: the page being opened first, the rest in the background. A
  board page that is not loaded yet shows "Not loaded yet" and is not editable until it is.

## D20 · Sync direction is the existing policy engine, completed

Pablo: two-way by default, and it should be a setting, for every integration.

Spectra already has a policy engine that the plan had not used: `shared/sync-policy.ts`,
`convex/syncPolicy.ts`, table `syncPolicies`, scopes item → folder → workspace → mount →
account, with `contentDirection`, `discovery`, `structure`, `cloudContent`, `timing`,
`protectedOriginal`. The storage controls expose three choices and "Read, don't change".

| Option | Verdict |
| --- | --- |
| A. A OneNote-specific direction setting | A second system beside the first. Rejected. |
| **B. Put OneNote on the existing engine, and finish the engine where it is incomplete, for all providers** | **Chosen.** |

What is incomplete today (verified in code, details in 13 §12):

1. `timing` is stored and returned but nothing enforces it; `policyAllowsTrigger` has no caller.
2. Structure operations are `move | rename | delete`. There is no `create`, so "a work made in
   Spectra appears on the other side" is not a policy decision today; it is a per-work storage
   choice.
3. The vocabulary is disk-shaped (`spectra-to-disk`, `mirror-to-disk`, `local-to-spectra`).
4. Only presets are reachable from the interface; direction, structure and timing are not.

What the plan does:

- Stored values keep their literals (no data migration); code and copy speak of "the other
  side" through one mapping (`nativeSideName(provider)`: "this computer", "OneNote").
- `StructureOperationKind` gains `create`. Deletion stays an explicit decision in both
  directions, as the engine already insists.
- `timing` is enforced at the one place writes are queued (`queueMaterializationInTransaction`):
  `continuous` sends as now; `manual` keeps changes in Spectra, shows "3 changes not sent to
  OneNote" and a "Send now" action. This is the answer for notebooks other people read.
- Defaults are per app and are data (D22). OneNote starts with: content two-way, structure both
  ways, discovery automatic, timing continuous; a single linked page has discovery "only what I
  pick". Every **new** link of any kind starts with structure "both ways" (14 B1): a document
  made in Spectra inside a synced folder becomes a file there. Links that exist keep what they
  have (D22 backfill).
- The same four questions become real settings for every linked source (10 §3): which way
  changes flow, whether structure follows, whether new things appear on their own, and when
  changes are sent. Scopes already give "this notebook", "this section" (folder) and "this
  board" (item).
- Inbound-only (`local-to-spectra`) on a board uses the locked layer of D16. On an Office work,
  which has no layers, it keeps today's behaviour.

## D21 · No compatibility work for existing boards

Pablo: there are no boards to keep. So there is no W1 → W2 migration, no dual-read normaliser,
no forward-compatible reader, no room migration and no staged switch. The new model replaces the
old one in one change; stored content in the old shape is not opened. The only residue is a
one-line count of stored boards before the switch, recorded in the step note, so the switch
rests on a number and not an assumption. Feature parity with the current studio is still required (07
§11): that is about what the editor can do, not about old data.

## D22 · Settings per app, with defaults that are data

Pablo: every Office sync and import should have its preferred behaviour in settings, per app,
with good defaults and full control. Today one account-wide policy (or a code default) applies to
everything, so a Word file and a OneNote notebook cannot start differently.

| Option | Verdict |
| --- | --- |
| A. Keep one account-wide setting | Word files and school notebooks want different defaults. Rejected. |
| B. Defaults hard-coded per provider (`registerMount` branches) | Invisible and not changeable by the person. Rejected (the earlier plan for OneNote). |
| C. A separate settings table per app | A second system beside the policy engine. Rejected. |
| **D. A `format` scope in the existing engine: one row per app, plus a few app options on that row** | **Chosen.** One resolver, one audit table, one panel. |

Rules:

- Precedence becomes item → folder → workspace → mount → **format** → account. `scopeId` is the
  native format id from the registry (`docx`, `xlsx`, `pptx`, `onenote`); a work resolves with
  its replica's `nativeFormat`. A folder holding Word and Excel files resolves each file with its
  own app's settings unless the folder or the link itself has its own.
- Rows stay whole (the engine's existing behaviour). A format row is written from the app's
  built-in defaults (`FORMAT_POLICY_DEFAULTS` in `shared/sync-policy.ts`, beside
  `POLICY_PRESETS`) the first time it is needed: the app's settings are opened, or something of
  that app is linked or added. It is audited in `syncPolicyChanges` as actor "system". So the
  defaults are visible data, not a code branch.
- Existing links keep doing what they do. Before format rows take effect, a one-time backfill
  writes a mount-scope row with today's effective values for every existing mount that has none
  (audited; counts in the step note). New links inherit their app's settings and get a mount row
  only when the person changes something on that link.
- App options are import and link preferences that are not sync-policy fields. They live on the
  format row as `formatOptions`, valid only on format rows, validated per format:

| App | Option | Default |
| --- | --- | --- |
| OneNote | Also add read-only sections when linking a notebook or section group | Off (D16) |
| OneNote | Keep OneNote running in the background | Off (D14) |
| OneNote | Load pages only when I open them | Off |
| Word, Excel, PowerPoint | Where added files are kept (the existing three storage choices) | Today's default for that flow |
| Word, Excel, PowerPoint | "Read, don't change" for files I add | Off |
| Word, Excel, PowerPoint | New documents: as close to the app as possible, or with Spectra extras (`compatibilityProfile`) | Today's default |

- Policy defaults per app:

| Question | Word, Excel, PowerPoint | OneNote |
| --- | --- | --- |
| Which way do changes go? | today's value for a new link | Both ways |
| Do files, pages, folders and names follow? | Both ways (14 B1) | Both ways |
| What about new things on the other side? | today's value for a new link | Add them (a single page: only what I pick) |
| When are my changes sent? | As I work | As I work |

  "Today's value" means: read from code what a new link resolves to before this change and seed
  exactly that, so the only Office default that moves is structure, as decided.
- One card per app in Settings (10 §3): the four questions, the app's options, "Reset to
  defaults", and "3 links use their own settings" with "Use these for all". Pickers and the
  add-file sheet show a one-line summary of the defaults they will use with "Change".
- AI may read app settings and options and may not change them (03 §8.3).

---

## Decided with Pablo (round 2)

| # | Question | Decision |
| --- | --- | --- |
| O-1 | What can be linked | A notebook, a section group, a section, or a single page with its sub-pages. Placement in Spectra is free (D2). |
| O-2 | Pages and sub-pages | A page and its sub-pages are one board with several pages (D2, D19). No compatibility work for existing boards: there are none (D21). |
| O-3 | Graph provider (macOS, web) | Out. Bridge and OneNote on this computer only, like the Office formats. The provider trait stays general; no Graph phase is planned. |
| O-4 | Does what is made in Spectra appear in OneNote? | Yes by default: two-way for content and for structure. It is a setting, on the existing sync-policy engine, and the same setting applies to every native source (D20). |
| O-5 | AI handwriting | Hershey Simplex to start; the glyph table can be replaced later without changing the format. |
| O-6 | Password-protected sections | Skipped for now. Shown as "Locked in OneNote", never unlocked, never read. |
| O-7 | Deleted content | Never imported: recycle-bin sections and pages, deleted-pages sections and version history are ignored at discovery. Deletes from Spectra go to the OneNote recycle bin (`deletePermanently = false`). |
| O-8 | Shared and class notebooks | Other people's edits are ordinary external changes; author marks are PRESERVED. Read-only content is first-class (D16). |

## Decided with Pablo (round 3)

| # | Question | Decision |
| --- | --- | --- |
| B1 | Default structure for new links | "Both ways" for every new link of any kind; existing links keep theirs (D20, D22). |
| B2 | Regrouping | Boards follow OneNote automatically (03 §2.6). The manual "regroup" variant is not built. |
| B3 | OneNote in the background | An option, off by default (D14). |
| B4 | "Copy to my section" | Ships if S-15 shows a faithful copy (D16). |
| B5 | Sync settings panel | Ships for Office in Phase 1, before any OneNote code. |
| R-1 | Read-only content | Added only when chosen; the picker shows the option with counts (D2, D16). |
| R-2 | Settings per app | Each app has its own sync and import settings, sensible defaults, all changeable (D22). |

Nothing is left for the person to decide. Where reality departs from this plan and no fallback
is named, the implementing agent decides by the working rule in
[12-phases.md](12-phases.md) and records the choice and its reason.

## Spikes (Phase 0)

Run on Windows 11 with Microsoft 365 OneNote desktop. Record results in
[spike-results.md](spike-results.md). A first read-only run during planning already answered
parts of S-2, S-3, S-5, S-7 and S-9 and added S-11 and S-12; read it before starting.

Fixtures: captures from a **scratch notebook built for the purpose** go into `fixtures/onenote/`
and are committed. Captures from Pablo's real notebooks contain personal and school content: keep
them under `.spectra-local/onenote-private/` (ignored by git), never commit them, never paste
their text into logs, issues or prompts.

| # | Question | Decides |
| --- | --- | --- |
| S-1 | Call `GetHierarchy`, `GetPageContent(piBasic, xs2013)`, `GetBinaryPageContent`, `UpdatePageContent`, `DeletePageContent`, `CreateNewPage` from Rust (`windows` crate) using the vtable interface, not `IDispatch`. Confirm CLSID/IID from the installed type library. | 04 §2 |
| S-2 | Does COM activation start OneNote without a window? What happens when OneNote is closed, updating, showing a dialog, or signed out? Collect HRESULTs. | D14, 04 §2, §5 |
| S-3 | Are page ids and object ids stable across restart, across a cache reset, and across two machines on the same notebook? Is `GetPageContent` output byte-stable for an unchanged page? | D3, D5, 05 §1 |
| S-4 | Does `one:Meta` round-trip on Page, Outline, OE, Image, InkDrawing, InsertedFile? Size limits? Does it survive sync to a second machine and to OneNote on the web? Is it copied on copy/paste? | D5 |
| S-5 | Insert an `InkDrawing` built from known strokes. Exact mapping between ISF coordinates, `Position`, `Size`, `inkOriginX/Y`. Does OneNote keep, rescale or re-encode the ISF? Pressure, highlighter, colour, width. | D7, 05 §6 |
| S-6 | Do ISF extended properties (custom GUID) on strokes survive a OneNote round trip? | D5 |
| S-7 | Decode 30 real ISF blobs (pen, highlighter, pressure, shapes, lasso-moved, scaled) with the TypeScript decoder draft and compare to WPF `StrokeCollection`. | D7 |
| S-8 | Does the `dateExpectedLastModified` guard reject when the page changed in the UI between read and write? Granularity of `lastModifiedTime`. Behaviour while the user is typing in the same outline. | D4, 04 §7 |
| S-9 | Latency: time from an edit in OneNote to `lastModifiedTime` changing; cost of `GetHierarchy` on a 2,000-page notebook; cost of a full-page export with 20 MB of images. | 04 §5 |
| S-10 | How ink inside outlines (`InkWord`, `InkParagraph`), shapes (`ShapeInfo`), math, tags, and tables with nested content actually appear in XML. Capture fixtures. | 05 §3 |
| S-11 | Why do `piBinaryData` exports omit some images that `piBasic` lists? What does `GetBinaryPageContent` return for them? Does `SyncHierarchy` make them available? | D18, 04 §6 |
| S-12 | What do a read-only page, a OneNote sync-conflict page, a page with `hasFutureContent`, and a password-protected section look like in hierarchy and page XML? Which HRESULT does a write to a read-only page return? | D16, D18 |
| S-13 | Write a new multi-stroke drawing vs one `InkDrawing` per stroke: which does OneNote keep as written, and which behaves naturally under OneNote's lasso and eraser? | 05 §7 |
| S-14 | `UpdateHierarchy`: reorder pages inside a section, change `pageLevel`, and place a page created with `CreateNewPage` at a chosen position. Which of these does current OneNote honour, and how fast does the change show in `GetHierarchy`? | D19, 04 §9 |
| S-15 | Copy a read-only page into a writable section through COM (create a page, write the source content without object ids, binaries and ink included). How faithful is the copy? | D16 |
