# 15 · What the Bridge gained since this plan was written

This plan was written against Bridge 0.1.0 and the sync code of mid-November 2026 (commit
`bfcfdf4d`). By `main` of 20 November 2026 the Bridge is at **0.1.3** and the sync path around it
changed in ways that make parts of 03, 04, 05 and 12 either easier or wrong as written. This file
lists each change, what it replaces in the plan, and the rule the implementing agent follows.
The other files point here where they are affected; where a file and this one disagree, this
one wins.

Re-read the code named here before each step; line numbers drift.

## 1. No tab needed: the server outbox

**What exists.** `convex/nativeOutbox.ts`, table `nativeOutbox`: one row per work, overwritten
rather than appended. A change sets a flag and bumps `generation`; after `OUTBOX_IDLE_MS`
(15 s) of quiet the server asks the app, signed and as the owner, to run the same
`materialize` or `reconcile` an open studio would (`postSigned` from
`convex/executionScheduler.ts`). Taking in the native file comes first ("Word first"), sends
retry with backoff (30 s up to 6 h), a lost wake-up is swept, and terminal errors drop the row so
the studio takes over when opened. It is limited to `OFFICE_FORMATS = {docx, xlsx, pptx}`.

**What it replaces.**

- 03 §4.2 steps 1 and 7 say "Client → lens route". Both now also run from the outbox. The
  outbox gains a third action, `confirm`, queued by `completeWrite` when it sets
  `expectedReadback`. The client still runs `confirm` itself when the board is open; the
  base-revision checks make the two harmless to race, as they already are for `materialize`.
- 03 §4.2 "If no client is open at step 7 the replica stays `pending`…" no longer holds: the
  outbox confirms within about 15 s with no tab open. The 10-minute downgrade in
  `sweepStaleBridgeWork` stays as the last resort for a confirm that keeps failing.
- 03 §3 step 4 (a token change on a loaded page is exported without being asked) ends in an
  outbox `reconcile`, so a OneNote edit reaches Spectra with no tab open. The README's
  "within 10 seconds of the edit settling" target now holds with Spectra closed.
- `OFFICE_FORMATS` becomes a registry lookup (Phase 1 step 1, 13 §2) and `onenote` joins it in
  Phase 9, gated by `onenote.write`.

**Rule.** Every OneNote path that today says "the client posts" must also be reachable from the
outbox. A path only a tab can run is a bug: the person's AI edits happen with no tab open.

## 2. Light rows: bases and write bodies live apart

**What exists.**

- `replicaProjectionBases` (`convex/replicaProjectionBase.ts`): a replica's projection base
  (`projectionBaseContent`, `projectionBaseTextIndex`, `projectionBaseFidelityMap`) lives in its
  own row, read only where a base is needed (`readProjectionBase` reads both the new row and
  the old inline fields). `workReplicas` keeps only the small fields.
- `bridgeWriteBases` (`convex/bridgeWriteBase.ts`): the document a write was asked against
  lives beside the request, is read once at acknowledgement, and is freed when the write
  finishes. Write requests are read in batches by every claim, scan and conflict check, so
  they stay small. Old rows were moved by a one-time migration; an hourly sweep frees bases of
  finished writes.
- Stored fidelity maps keep only rows that restrict editing (`shared/fidelity-map-storage.ts`,
  `storedFidelityMap`, budget `STORED_FIDELITY_BUDGET_BYTES` = 80 KB). A region no entry names
  is editable.

**What it replaces.**

- 03 §2.3 adds `anchorMapRef`, `expectedReadback`, `part`, `changeToken`, `hierarchy`,
  `availability` and `exportRequestedAt` to `workReplicas`. They stay small and stay on the
  replica. Nothing heavy is added to `workReplicas` or `bridgeWriteRequests`. A part's base is a
  `replicaProjectionBases` row keyed by that part's replica, written only through
  `replicaProjectionBase.ts`.
- 03 §2.3 adds `writeMode`, `expectedDigest`, `readbackPayloadRef` and `actualRevision` to
  `bridgeWriteRequests`: all small, keep them there. The pre-write projection that 03 §4.2
  step 8 reconciles against is the request's `bridgeWriteBases` row. Keep that row until
  `confirm` or the fall-through reconcile has used it, not just until `completeWrite`, and
  extend the hourly sweep's "finished" test to match.
- 05 §4 builds "one entry per object". That is still the lens's in-memory map, but only
  restricting rows are stored. Anything the lens needs per object across writes (OneNote
  object ids, anchors) belongs in the anchor map behind `anchorMapRef`, never in the stored
  fidelity map. A read-only page's restriction is one region row, not one row per object.

**Rule.** A field read on every Bridge pass is a few hundred bytes at most. Anything larger goes
in a side row or a payload ref.

## 3. Scans and discovery read compact rows

**What exists.** Bridge scans no longer read document bodies or whole fidelity maps
(`598d611c`). Access checks on the Bridge path read the compact authority row. Discovery is
cheaper (`bridgeDiscoveryDigests`), rescans are throttled, and Convex I/O for School and Bridge
sync was cut (`922dc706`, `76f88ae6`). ManageBac keeps a small `externalRecordHeads` row per
record, so an unchanged settled record is skipped without reading it.

**What it replaces.** 03 §3 discovery of a 1,500-page notebook must hold the same budget. Each
discovered page touches at most its replica row, never a work body. A hierarchy report that
changes nothing writes nothing: compare against a per-mount digest, as
`bridgeDiscoveryDigests` does for files. Add to 11-testing a cost test in the style of the
existing `observeDatabase` measurements (`convex/replicas.test.ts`): a repeat discovery of
2,834 unchanged pages reads under a fixed byte budget and writes zero documents.

## 4. Projections land as the smallest Yjs edit

**What exists.** `src/features/spectra/work/models/yjs/document-fragment-sync.ts`: a projection is
applied by aligning children by type and block id and updating kept nodes in place
(attributes and text deltas). An unchanged projection writes nothing, and an edited
paragraph keeps its identity and collaborators' cursors. Three-way and Office merges treat
`undefined` and `null` as absent (`shared/canonical-json.ts`).

**What it replaces.** 05 §9 and 08 say `nativeReconciliation.commit` "applies a OneNote change as
a Yjs update". For boards that update must follow the same rule, keyed by node id (06): a
OneNote edit to one outline changes one node, and cursors and leases on other nodes survive.
It fits the W2 board model's id-keyed Yjs shape directly; no whole-board `applyProjection`.

## 5. New works go to disk, and Spectra documents become Word-backed

**What exists.**

- The "New files sync both ways" setting is `syncPolicies` at account scope with
  `discovery: "auto"` and `structure: "mirror-both"`.
- `bridgeSync.waitingForDisk` lists works made in Spectra inside a synced folder that this
  device has no copy of. `src/features/spectra/bridge/new-works-to-disk.tsx` asks
  `/api/spectra/native` for each one after a minute of quiet, and the usual write follows.
- Bridge 0.1.2 creates the subfolders a new file goes into; older Bridges only write into
  folders that already exist (`bridgeMakesFolders(appVersion)`).
- From this release a document made in Spectra goes as a `.docx`. Its export becomes the
  retained original, and `replicas.activateLens` with `adoptsSpectraDocument` makes the
  document Word-backed. The live room starts again from the Word projection.

**What it replaces.** 14 B1 ("a document made in Spectra inside a synced folder becomes a file
there") is done for files. For OneNote, the same discovery decides that a board made in Spectra
inside a OneNote-linked section is waiting, but the action differs. Instead of
`createLocalReplica` writing a file, the server queues a structure `create` (03 §5, 04 §8) for
the section, followed by the first change set. Phase 10 builds this on `waitingForDisk`; it does
not add a second discovery. The Bridge-version gate follows the `bridgeMakesFolders` pattern:
`bridgeSupportsOneNote(appVersion)`.

## 6. Two computers, one folder; computers that are away

**What exists.**

- `bridgeMounts.linkedToMountId` and `twinMounts` (`convex/bridgeSync.ts`): "Same folder as on
  <computer>" links two Bridges' copies of one synced folder (two OneDrive clients) and merges
  their duplicate works; unlinking separates them again.
- `convex/deviceWorks.ts`: a work kept on a computer that is away opens from its backups. Edits
  go back as a hand-over that the computer merges (Yjs) when it is next on.

**What it replaces.**

- A OneNote notebook open on two Windows computers is the same notebook. Both Bridges report
  the same `rootKey` (03 §2.1, the hashed notebook path), so the server offers the same link
  automatically. A linked pair has one writer per page: the device whose replica a write
  request targets. The other device's export of the same page is treated as a second
  observation of the same truth (equal hash → nothing to do), never as a conflicting external
  edit. Add this to Phase 7 step 9 and its acceptance criteria.
- OneNote pages are never device-only works: their content is in OneNote's cloud copy and in
  Spectra. The hand-over path does not apply. A board whose Bridge is away is edited in Spectra
  as usual. The outbox (§1) sends when a Bridge that can reach that notebook comes back.

## 7. The Bridge app itself

**What exists** (Bridge 0.1.2 and 0.1.3):

- A rolling local sync log: `SyncLogEntry` with kinds `scan`, `toSpectra`, `fromSpectra`,
  `conflict` and `error`, with repeat counts.
- "Check for updates" restarts into the new version, and `update_note` says when an update
  failed or waits.
- `disconnected_here`: a computer disconnected on purpose waits for a person instead of
  rejoining. `bridge:disconnectSelf` forgets this computer.
- A closed picker window no longer exits the app.

**What it replaces.**

- 04 §10: the OneNote provider writes to the same sync log, with OneNote's states ("OneNote is
  closed", "Still downloading in OneNote", "OneNote is showing a dialog") as `error` or `scan`
  lines in plain words, so the tray and the Devices page show them without new UI.
- 04 §10 "Keep OneNote running in the background" respects `disconnected_here`: a disconnected
  computer never starts OneNote.
- 04 §12: versions. The plan's "1.1 Bridge with a 1.0-era journal" is the **0.2.0** Bridge
  (the first with providers) running on a 0.1.x journal. The server detects support from
  `device.appVersion`, as `bridgeMakesFolders` does. Keep every message backward compatible:
  a 0.1.x Bridge never receives an `exportRequests` field or a `changeset` write.
- The `bridge` skill applies to every Bridge step: `cargo test` in `bridge/`, the local Windows
  simulation of `bridge-release.yml`, and no `bridge-v*` tag unless Pablo asks for one.

## 8. Where each plan file changes

| File | Section | Change |
| --- | --- | --- |
| 00-impact | rows for `workReplicas`, `bridgeWriteRequests`, `bridgeSync.ts` | add `nativeOutbox.ts`, `replicaProjectionBase.ts`, `bridgeWriteBase.ts`, `shared/fidelity-map-storage.ts`, `waitingForDisk` and `new-works-to-disk.tsx`, `twinMounts` (§1–§6) |
| 03-protocol | §2.3, §3, §4.2 | heavy fields apart; outbox `reconcile` and `confirm`; write base row kept until confirm (§1, §2) |
| 04-bridge | §1, §10, §12 | sync log, `disconnected_here`, version 0.2.0 and the version gate (§7) |
| 05-lens | §4, §9 | stored map keeps restricting rows only; smallest Yjs edit by node id (§2, §4) |
| 11-testing | §1 | discovery cost test; outbox confirm with no tab open; twin-mount writer test (§1, §3, §6) |
| 12-phases | Phases 7, 9, 10 | steps added below |
| 13-existing-fixes | §13 | audit list grows: `nativeOutbox`, `bridgeWriteBases`, `replicaProjectionBases`, `waitingForDisk`, `twinMounts` assume one native thing per work (§2, §5, §6) |
| 14-broader-proposals | B1 | done for files; OneNote path through `waitingForDisk` (§5) |

Steps added to 12-phases:

- **Phase 1, step 1:** `nativeOutbox`'s `OFFICE_FORMATS` comes from the format registry.
- **Phase 7, step 8:** the discovery cost test (§3), and the version gate (§7).
- **Phase 7, step 9:** `rootKey` twins link automatically, with one writer per page (§6).
- **Phase 9, step 6:** the outbox `confirm` action, and the write base kept until confirm
  (§1, §2).
- **Phase 9 acceptance:** an AI edit to a linked page with no tab open reaches OneNote and is
  confirmed. The status reads "Saved to OneNote" only after the outbox confirm.
- **Phase 10, step 2:** a board made in Spectra in a linked section becomes a OneNote page
  through `waitingForDisk` and a `create` request (§5).
