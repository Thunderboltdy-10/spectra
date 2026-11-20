# 13 · Defects and weak points in the current code

Found while reading the Bridge, lens, collaboration and whiteboard code for this plan. Each has
a fix and the phase that carries it. Items marked **bug** are wrong today regardless of
OneNote; the rest are design debt that this work would otherwise trip over. Verify each against
the current code before fixing: the plan was written from a reading, not from failing tests,
so the first step for every bug is a test that fails.

## 1. First-node race on boards (bug) · Phases 1 and 2

`shared/yjs-collections.mjs` has one global `IDENTITY_FIELDS` set, and it does not contain
`nodes` or `edges`. An empty board's `nodes` is therefore not an identity collection until
something creates it. Two people who each add the first node to an empty board at the same
moment each create the container; one wins and the other person's node is lost.

Fix: `identityFieldsFor(typeKey)` (global set plus per-type additions), with `nodes` and
`edges` for whiteboards from the start, so the collection exists in the empty document and
concurrent inserts merge. Per-type scoping is required because the W2 additions (`rows`,
`cells`, `columns`, `strokes`, `blocks`) must not change how sheets or documents are stored.

The current board is being replaced (01 D21), so do not patch it: Phase 1 adds the per-type
function, and the W2 adapter in Phase 2 declares its collections from the start.

Test (Phase 2): two Y.Docs from the same empty board state, each inserts a node, exchange updates,
both nodes present. Check the other types for the same class of problem while there (any
array of id-carrying records that starts empty and is not in the set).

## 2. A native format is declared in about 25 places · Phase 1 steps 1 to 3

Extension lists, `isOfficeFormat`, media types, schema versions, `typeKey` mapping, lens route
choice and owner-application names are repeated across `shared/`, `convex/`, the lens routes,
the client sync hook, the studio and the Rust Bridge (`native_format`, `carries_native_payload`,
`media_type` in `bridge-app/src/main.rs`). 00 §A lists them. Adding a format means finding all
of them, and missing one fails silently (a file that syncs but never opens, or opens through
the wrong route).

Fix: the registry, the generated Rust mirror and `check:native-formats` (03 §1). The check
includes a literal scan so a new hard-coded list cannot come back.

## 3. The gateway re-implements the Yjs adapter by hand · Phase 1 step 6

`scripts/collaboration-native-projection.mjs` mirrors `work/models/yjs/structured-adapters.ts`
in plain JavaScript, including its own copies of `ATOMIC_STRING_FIELDS`, `TEXT_STRING_FIELDS`
and `TEXT_ARRAY_FIELDS`. If the two drift, the gateway and the clients disagree about how a
projection maps to the document, which shows up as content flicker or lost fields after a
native reconcile or recovery, and is very hard to trace.

Fix: move the field sets and the collection helpers into `shared/*.mjs` (as
`yjs-collections.mjs` already is) and import them on both sides. Add the cross-implementation
equality test (06 §4.4) for every work type, not only boards.

## 4. Every board edit rewrites and claims the whole board · Phases 2 and 3

The board uses `new StructuredWorkYjsAdapter("whiteboard", normalizeWhiteboardContent)`. An
edit submits the whole content; the adapter diffs the whole model (`applyProjection`); the
change claims the single `artifact:structure` region. Consequences today: two people editing
different nodes contend for one claim; cost grows with board size; the studio calls
`normalizeWhiteboardContent` on every change.

Fix: the delta plan and per-node regions (06 §4.3), modelled on what sheets already does with
`planSheetsCellProjection`. Worth checking whether presentations have the same shape of
problem for slide objects (the policy registry treats both as `OBJECT_LEASE` types); if so,
the board's delta planner is the pattern to reuse there later.

## 5. Paths by array index; performances send whole lists · Phase 1 step 7

Presence targets, regions, control descriptors, live-preview paths and performance patches
address board nodes as `/content/nodes/12/…`. An insert or delete by someone else shifts the
indices under a cursor or under a performance that is playing: the hand points at the wrong
node, or a patch lands on the wrong one. `performancePatches` also sends any list whose length
changed as a whole, so adding one node to a large board puts the entire `nodes` array into the
performance, twice (before and after), against a 240,000-byte cap.

Fix: id tokens for identity arrays and per-element patches (06 §3, 08 §6.1). The rule is
general; enable it for boards first, then for any other type whose lists carry ids
(presentation objects are the obvious next one).

## 6. Board model looseness · Phase 2

- Node `content` is `unknown` and `style` is `Record<string, unknown>`; every reader guesses
  (`whiteboardNodeText` probes for `text`, `header`, `body`). Typed union in W2.
- `zOrder` (an array) and `zIndex` (per node) both describe stacking and can disagree; a shared
  array is also a hot spot for concurrent reorder. One fractional `order` key per node.
- `viewport` is stored in shared content. If panning writes it, every pan is a document update
  seen by everyone; if it does not, the field is dead. Either way it moves to local state and
  presence (06 §2.6). Verify which is the case and note it.
- The `drawing` node type exists in the schema and is filtered out by readers
  (`whiteboardProblems` skips it) but nothing creates or renders one. Replaced by `ink`.
- Minimum node size of 20 makes thin shapes and small text impossible; relaxed in W2.

## 7. Office-shaped assumptions in format-neutral code · Phase 1 steps 3 and 4

- `convex/nativeReconciliation.ts` hard-codes `nativeSchemas`, the `nativeType` mapping, an
  `activation.typeKey` union without `whiteboard`, and checkpoint wording about files.
- `artifact-native-sync.ts` and `artifact-studio.tsx` choose the lens route with docx-vs-office
  ternaries.
- `bridge/status.ts`, `humanize.ts`, `artifact-status-control.tsx` and `library-organizer.tsx`
  say "Office" literally or default an `application` argument to it.
- `completeWrite`'s `errorCode` defaults to `"office-locked"`.
- `purgeNonOfficeResources` / `isOfficeFormat` equate "syncable" with "has an Office
  extension".

Fix: registry lookups (03 §1), and the owner-application name passed from the registry at every
copy site (10 §2). After this, the only places that know a specific format are its lens, its
registry entry and its tests.

## 8. The lens interface has no place for partial writes or readback · Phases 1 and 9

`SpectraLens.materialize` returns the full target bytes and the protocol assumes the Bridge
will read back exactly those bytes. That is right for files and impossible for any application
that owns its storage (OneNote now; the same would apply to, say, a database-backed app
later). The `LensMaterialization` union, `confirm` and `write_confirmed` (03 §4, §7) make
"apply, read back, compare meaning" a first-class protocol path instead of a OneNote special
case. Also: `LensFidelityEntry` addresses things by `pathPattern` only, and its own comment
asks for a stable owner identity for movable records; `objectId` supplies it.

## 9. Bridge file write path: re-audit · Phase 1 step 9

`SafeWriter::write_with_readback` (`bridge-core/src/fs.rs`) serialises writers with a per-target
lock, hashes the target before writing, journals intent, and verifies after. Things to
re-examine while the provider trait is introduced, because they touch the same code:

- **Check-then-replace window.** The pre-write hash and the replace are two steps. Another
  program (Word finishing a save, a sync client) can change the file between them; the lock
  only excludes other Spectra writers. Confirm what closes this window today (lock-file
  detection, an exclusive handle, replace-if-unchanged). If nothing does, open the target with
  a handle that denies writers for the duration of check + replace on Windows, and compare
  identity (file id + size + mtime) immediately before the rename on macOS. OneNote has a real
  guard (`dateExpectedLastModified`); files should not be weaker than that where the platform
  allows it.
- **Journal `Verified` replay.** The code already re-reads the target before reusing a verified
  record; keep that behaviour through the refactor and cover it in the conformance suite.
- **Upload failure hand-off and the unchanged-hash shortcut** (`hand_off_failed_upload`,
  `unchanged_hash`): present in the current code; make them provider-neutral rather than
  file-only when `run_sync` is generalised (04 §1).
- **Weekly full verify** re-hashes everything in one pass; spread it so a large mount does not
  stall interactive work (04 §5 does this for OneNote; apply the same pacing to files).

Write the findings into this section when done.

## 10. Smaller things noticed

| Where | What | Fix |
| --- | --- | --- |
| `structured-adapters.ts` fallback regex (keys ending `Text`, `Notes`, `Description`, `Prompt`, `Content` become Y.Text) | A new field such as `recognizedText` silently becomes collaborative text | Declare atomic fields explicitly for every new field; add a test listing every string field in the W2 schema with its intended kind |
| `whiteboard-studio.tsx` | 4,247 lines in one component, no seams for testing gestures | Replaced (07) |
| `board-view.tsx`, `page-thumbnail.tsx`, exports | Each renders boards its own way | One static renderer (07 §9) |
| Control descriptor labels | "Card N" style ordinals | Labels from content (08 §5) |
| `fixtures/office/` is generated and ignored | Fine for Office; OneNote fixtures cannot be generated without OneNote | Commit `fixtures/onenote/` with an explicit ignore exception (11 §3) |
| AI board skill | Diagram-only; "never give coordinates" is right for diagrams and wrong as the only mode | Two-mode skill (09 §5) |
| Interaction protocol | No version signal for peers that do not understand id tokens or new acts | Minor version in presence; unknown kinds already fall back to `idle`, verify and test (08 §5) |

## 11. Not defects, but decisions worth revisiting once this lands

- Presentations could adopt bands, the static renderer and the delta planner; the board engine
  is deliberately not board-specific below `studio/`.
- A provider for another application-owned store becomes a registry entry, a provider and a
  lens, with no protocol change. Keep it that way: when a later format needs something new,
  add it to 03 as a general capability first.

## 12. The sync-policy engine is half-connected · Phase 1 step 9

`shared/sync-policy.ts` and `convex/syncPolicy.ts` define a complete policy (direction,
structure, discovery, cloud content, timing, protected original) with scopes from the account
down to one work and an audit table. Found while designing the OneNote direction setting:

| Gap | Evidence | Fix |
| --- | --- | --- |
| `timing` is never enforced | `policyAllowsTrigger` is exported and has no caller in `convex/`, `src/` or `bridge/`; the only reader of `policy.timing` copies it into a query result (`replicas.ts:209`) | Call it where writes and structure requests are queued; add `replicas.sendPending` (03 §8.3) |
| No `create` among structure operations | `StructureOperationKind = "move" \| "rename" \| "delete"` | Add `create`, `reorder`, `level`; deletion stays explicit |
| Names assume a disk | `spectra-to-disk`, `mirror-to-disk`, `local-to-spectra` | Keep stored values; one `nativeSideName(provider)` for sentences; `check:copy` rule |
| Only presets are reachable | `sync-toggles.ts` maps three choices and one toggle onto four presets; direction, structure, discovery and timing cannot be chosen | The four-question panel (10 §3) behind "More options" |
| "Can this be edited" is answered in several places | `protectedOriginal` checks in `replicaMaterialization.ts`, studio checks, AI permission checks | One `effectiveAccess` (03 §8.2) |
| No settings per app | one account-wide row (or the code default) applies to every format, so Word files and OneNote notebooks cannot start differently | `format` scope with per-app defaults and options, one-time mount backfill (01 D22) |
| Presets silently reset fields | choosing a storage preset writes all of its values, so a custom structure or timing is lost when the storage choice changes | `transitionStorageStrategy` keeps fields the preset does not define an opinion on; test it |

Verify the last row before fixing it: read `replicas.transitionStorageStrategy` and confirm what
it writes.

## 13. One work, one native thing · Phases 7 and 8

`workReplicas` assumes a local replica is the whole work. `enqueueStructureRequest` picks "the"
local replica of a work with `take(20).find(...)`; `nativeReconciliation.commit` replaces the
work's content. Both need a `part` to support a board made of several OneNote pages (03 §2.5).
Audit every `by_work_kind` read of local replicas for the assumption "at most one per device"
and make each either part-aware or explicitly "whole-work only" (Office). Code added since this
plan was written makes the same assumption and joins the audit: `nativeOutbox` (one row per
work), `replicaProjectionBases` and `bridgeWriteBases` (one base per replica or request),
`waitingForDisk` (any local replica on the device means "on disk"), and `twinMounts` (15).
