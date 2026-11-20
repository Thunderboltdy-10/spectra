# 00 · Impact analysis

Everything this change touches, grouped by area. Each row names the place, what changes, and
the phase in [12-phases.md](12-phases.md) that does it. Treat this as the completeness
checklist: when a phase ends, tick its rows; before release, every row is ticked or has a
written reason.

Legend: **N** new, **C** changed, **V** verify only.

## A. Native format identity (found in about 25 places today)

The set of native formats is written out by hand in each of these. All of them move to one
registry in Phase 1 ([03-protocol.md](03-protocol.md) §1) before OneNote is added, so OneNote
is added once.

| Place | Today | Change | Phase |
| --- | --- | --- | --- |
| `shared/native-office-contract.ts` (`NativeOfficeFormat`, `formatFamily`) | docx/xlsx/pptx | C: derive from registry; add `onenote` | 1 |
| `convex/nativeOfficeValidators.ts:10` | literal union | C | 1 |
| `convex/schema.ts:4973` | literal union | C | 1 |
| `convex/nativeReconciliation.ts:11-17` (`nativeSchemas`, `nativeType`) | `{document:2, sheets:4, presentation:1}` + regex | C: registry lookup; `whiteboard` added; `activation.typeKey` widened; `commit` scoped to a `part` | 1, 8 |
| `convex/bridgeSync.ts:582` (`OFFICE_FORMATS`), `:879`, `:938`, `:2094` | Office-only sync filter | C: registry `syncable` flag | 1 |
| `convex/replicas.ts:825`, `:1925` | format checks | C | 1 |
| `convex/artifactRestore.ts:97` | format map | C | 1 |
| `convex/artifactImports.ts:463` | format map | C | 1 |
| `convex/spectraArtifactWrites.ts:99` | format map | C | 1 |
| `src/app/api/spectra/imports/office/route.ts:21` | extension list | C | 1 |
| `src/features/spectra/integrations/managebac/resource-import.ts:43,132` | extension list | C | 1 |
| `src/features/spectra/ai/native-ai-promotion.ts:19` (`linkedOfficeKind`) | 3 kinds | C: add whiteboard | 1, 9 |
| `src/features/spectra/lenses/native-restore-preparation.ts:20-22` | 3 formats | C | 1, 9 |
| `src/features/spectra/lenses/native-payload-server.ts` (`nativeMediaTypes`) | 3 media types | C | 1 |
| `src/features/spectra/lenses/projection-contracts.ts:637,711` (`nativeEditorIntentSchema`) | 3 formats | C: add onenote intent | 1, 9 |
| `src/features/spectra/lenses/preservation-proof.ts:18` | 3 formats | C: add change-set proof mode | 1, 9 |
| `src/features/spectra/bridge/resource-surface.tsx:33` | 3 formats | C | 1, 11 |
| `src/features/spectra/components/artifact-studio.tsx:2821,2842` | docx-vs-office ternary | C: lens route registry | 1 |
| `src/features/spectra/components/artifact-native-sync.ts` (3 ternaries) | docx-vs-office endpoint | C: lens route registry | 1 |
| `src/features/spectra/organization/library-import.ts:211` | extension list | C | 1 |
| `src/features/spectra/artifacts/presentation.ts:51` | format check | C | 1 |
| `src/features/spectra/capabilities/office-exports.ts` | 3 exports | C: registry driven | 1, 11 |
| `bridge/bridge-app/src/main.rs:1511-1541` (`native_format`, `carries_native_payload`, `media_type`) | extension match | C: generated mirror | 1, 7 |
| `scripts/fidelity-harness/*.ps1` (`ValidateSet`) | 3 formats | C | 8 |

## B. Bridge (Rust)

| Place | Change | Phase |
| --- | --- | --- |
| `bridge-core/src/lib.rs` (`PROTOCOL_VERSION`) | C: `1.1` (minor, additive) | 7 |
| `bridge-core/src/provider.rs` | N: `ResourceProvider` trait (scan, inspect, export, apply, restructure, watch) + conformance suite | 7 |
| `bridge-core/src/fs.rs`, `watcher.rs`, `locks.rs` | C: wrapped as `FileProvider`, behaviour unchanged | 7 |
| `bridge-core/src/onenote/` (`com.rs`, `ole_date.rs`, `hierarchy.rs`, `computer_names.rs`, `package.rs`, `apply.rs`, `poll.rs`, `errors.rs`) | N: OneNote provider, Windows only; on-demand export with a per-callback binary cache; `SyncHierarchy` after writes | 7, 9, 10 |
| `bridge-core/tests/provider_conformance.rs` | N: suite every provider passes | 7 |
| `bridge-core/src/fs.rs` (`SafeWriter`), journal replay, hand-off paths | C: re-audit of the file write path (13 §9) | 1 |
| `bridge-core/src/native_formats.rs` | N: generated mirror of the registry | 1 |
| `bridge-core/src/sync.rs` (`DiscoveredResource`, `ReportedChange`, `ClaimedWrite`, `ClaimedFsRequest`) | C: `provider`, `changeToken`, `hierarchy`, `access`, `availability`, `exportRequests` pull, `writeMode`, readback upload, structure kinds | 7, 9, 10 |
| `bridge-core/src/journal.rs` | C: provider, change token, provider object id, `loaded`, `access` columns; migration | 7 |
| `bridge-core/src/platform.rs` | C: `onenote_available()`, COM apartment helpers behind the trait | 7 |
| `bridge-core/src/protocol.rs`, `server.rs` (`LocalBridgeControl`) | C: `list_notebooks`, `list_pages`, `select_onenote` (notebook, section group, section, page), `open_notebook_link`, `open_page`; `LocalMountStatus.provider`; `providers[]` in status | 7 |
| `bridge-app/src/main.rs` (`run_sync`, `process_write_request`, fs requests) | C: dispatch through provider | 7, 9, 10 |
| `bridge-app/src/polling.rs` | C: OneNote poll loop registered beside the file watcher | 7 |
| Tauri UI (tray, mount list, picker) | C: "From OneNote" tree picker; direction shown per mount | 7, 11 |
| `Cargo.toml` | C: `windows` crate features for COM | 7 |
| `.github/workflows/bridge-desktop.yml`, `bridge-release.yml` | C: Windows job builds provider; Mac job proves it compiles out | 7 |

## C. Convex

| Place | Change | Phase |
| --- | --- | --- |
| `convex/schema.ts` `bridgeMounts` | C: `provider`, `providerRootKind`, `providerRootLabel`, `includeReadOnly` (no device-local id in the cloud) | 7 |
| `convex/schema.ts` `workReplicas` | C: `provider`, `changeToken`, `hierarchy`, `availability`, `exportRequestedAt`, `anchorMapRef`, `expectedReadback`, `part` (board page id, index `by_work_part`); read-only pages use `protectedOriginal`; audit every "one local replica per work" assumption (13 §13) | 7, 8, 9 |
| `convex/schema.ts` `bridgeWriteRequests` | C: `writeMode`, `expectedDigest`, `readbackPayloadRef` | 9 |
| `convex/schema.ts` `bridgeFsRequests` | C: `kind` adds `create`, `reorder`, `level`; provider-aware paths | 10 |
| `convex/schema.ts` works table | C: `mergedInto` for boards retired by regrouping | 7 |
| `convex/nativeGrouping.ts`, `boards.movePages` | N: page families, parts, placement, regrouping | 7 |
| `shared/sync-policy.ts`, `convex/syncPolicy.ts`, `convex/bridgeStructure.ts`, `convex/replicaMaterialization.ts`, `convex/replicas.ts` (`transitionStorageStrategy`, new `sendPending`) | C: `timing` enforced; `effectiveAccess`; `nativeSideName`; structure kinds `create`, `reorder`, `level`; the `format` scope with per-app defaults and options, and the one-time mount backfill (01 D22) | 1, 7, 10 |
| Feature switches (same mechanism that drives `NATIVE_WRITES_DISABLED`) | N: `onenote.read`, `onenote.write`, with a server-side kill switch (10 §9) | 8, 9 |
| `convex/bridgeSync.ts` `registerMount`, `discoverResourcesPage`, `reportChanges`, `claimWrite`, `completeWrite`, fs request functions, `purgeNonOfficeResources`, `sweepStaleBridgeWork` | C: provider-aware; discovery without hash; `requestExport` and export policy (recent, on open, background sweep); `onenote-*` codes; readback handling | 7, 9, 10 |
| `convex/replicaMaterialization.ts` (`queueMaterializationInTransaction`) | C: change-set mode; receipt validation variant | 9 |
| `convex/nativeReconciliation.ts` `commit` | C: whiteboard activation; write-confirmation path | 8, 9 |
| `convex/replicas.ts` (`activateLens` and friends) | C: whiteboard lens activation | 8 |
| `convex/nativeOutbox.ts` | C: `OFFICE_FORMATS` from the registry; `onenote` joins; new `confirm` action (15 §1) | 1, 9 |
| `convex/replicaProjectionBase.ts`, `convex/bridgeWriteBase.ts`, `shared/fidelity-map-storage.ts` | C: part bases as `replicaProjectionBases` rows; write base kept until confirm; anchor data never in the stored fidelity map (15 §2) | 8, 9 |
| `convex/bridgeSync.ts` `waitingForDisk`, `twinMounts`; `src/features/spectra/bridge/new-works-to-disk.tsx`; `src/app/api/spectra/native/route.ts` | C: a board made in a linked section becomes a page through a `create` request; same-notebook twins with one writer per page (15 §5, §6) | 7, 10 |
| `convex/artifactRestore.ts`, `artifactImports.ts`, `spectraArtifactWrites.ts` | C: whiteboard as a native-linked type | 8, 9 |
| `convex/spectraShared.ts` (summary, hollow checks) | C: new node kinds, ink counts | 2 |
| `convex/deviceWorks.ts:26` | V: whiteboard stays a device work type; yrs store handles new shape | 2 |
| `convex/artifactAssets.ts:116` | C: ink chunk and page-image asset kinds | 4, 8 |
| `convex/collaborationDurablePayload.ts` | V/C: out-of-line content for ink-heavy updates | 2, 4 |
| Stored-board count script (06 §7) | N: counts only, optional delete; **no** migration (01 D21) | 2 |

## D. Lens layer

| Place | Change | Phase |
| --- | --- | --- |
| `src/features/spectra/lenses/types.ts` | C: `SpectraLens.materialize` may return a change set; `LensFidelityEntry.objectId` | 8, 9 |
| `src/features/spectra/lenses/onenote/` (`lens.ts`, `package.ts`, `page-xml.ts`, `outline.ts`, `table.ts`, `ink.ts`, `ink-grouping.ts`, `isf/`, `shapes.ts`, `manifest.ts`, `anchors.ts`, `fidelity.ts`, `merge.ts`, `changeset.ts`, `readback.ts`, `onenote-adapter.ts`) | N | 8, 9 |
| `src/features/spectra/lenses/projection-contracts.ts` | C: `onenoteProjectionSchema`, operations, intent | 8 |
| `src/features/spectra/lenses/seam-contract.ts` | C: `runOnenoteProductionSeam`, `semanticDigest` for the new projection | 8, 9 |
| `src/features/spectra/lenses/three-way-merge.ts` | V: reused per object | 8 |
| `src/features/spectra/lenses/preservation-proof.ts` | C: "objects not in the change set are untouched" proof | 9 |
| `src/features/spectra/lenses/native-reconciliation.ts`, `native-live-promotion.ts`, `native-materialization-options.ts`, `native-restore-preparation.ts`, `native-payload-server.ts` | C: format-registry driven | 1, 8, 9 |
| `src/features/spectra/lenses/equation-interchange.ts` | C: OneNote MathML in and out | 8 |
| `src/app/api/spectra/lenses/onenote/route.ts` (+ `media/route.ts`) | N | 8 |
| `src/features/spectra/lenses/lens-routes.ts` | N: one route table used by client and server | 1 |

## E. Whiteboard model and storage

| Place | Change | Phase |
| --- | --- | --- |
| `src/features/spectra/whiteboard/model.ts` | C: rewritten (see 06): W2 nodes, packed strokes, fractional order, pages with `level`, layers with `origin: "native"`, `canEditNode`; W2 only | 2, 5 |
| `src/features/spectra/artifacts/schemas.ts:1238+` (`whiteboardContentSchema`) | C: new schema, schema version bump | 2 |
| `src/features/spectra/artifacts/registry.ts:884-930` (regions), `:988`, `:1012`, `:1025`, `:1215` | C: regions keyed by node id; ink regions; exports list adds OneNote | 2, 11 |
| `shared/yjs-collections.mjs` (`IDENTITY_FIELDS`) | C: `identityFieldsFor(typeKey)`; whiteboard gets `nodes`, `edges` (bug fix, 13 §1), then `strokes`, `styles`, `sealed`, `blocks`, `rows`, `cells`, `columns` | 1, 2 |
| `src/features/spectra/work/models/yjs/structured-adapters.ts` | C: `WhiteboardWorkYjsAdapter` with a delta plan | 2 |
| `src/features/spectra/work/models/yjs/native-artifact-model.ts` | C: whiteboard takes the delta path instead of `artifact:structure` | 2 |
| `src/features/spectra/work/models/yjs/contracts.ts` | C: `WORK_YJS_SCHEMA_VERSION` 3 (no new transaction kind; strokes are `local_human` / `ai_semantic_edit`) | 2 |
| `scripts/collaboration-native-projection.mjs` (+ test) | C: mirror the new adapter exactly | 2 |
| `scripts/collaboration-durable-capacity.mjs`, `shared/collaboration-change-group-capacity.ts` | C: ink budgets | 2, 4 |
| `bridge-core/src/works.rs` (local yrs store) | V: opaque to the shape; add a round-trip test | 2 |
| `shared/artifact-embed-placement.ts:97` | C: embed node lookup by id, new node shape | 2 |
| `shared/semantic-chunks.ts:243` (`whiteboardUnits`) | C: outlines, tables, recognised ink text | 2, 4 |

## F. Whiteboard engine and studio

| Place | Change | Phase |
| --- | --- | --- |
| `src/features/spectra/whiteboard/engine/`, `whiteboard/studio/` | N: scene store, spatial index, camera, bands, ink tiles, DOM islands, tools, static renderer; studio shell and panels (07 §1) | 3, 4, 5 |
| `docs/onenote/board-features.md` | N: inventory of what the current studio can do, ticked before it is deleted | 3 |
| `src/features/spectra/components/whiteboard-studio.tsx` (4,247 lines) | C: split into shell + engine host + panels; old pointer code deleted | 3 |
| `src/features/spectra/whiteboard/board-view.tsx`, `page-thumbnail.tsx` | C: read-only render through the engine's static renderer | 3 |
| `src/features/spectra/whiteboard/io.ts` | C: SVG/PNG/PDF export include ink; import maps to new nodes | 3, 4 |
| `src/features/spectra/styles/spectra-whiteboard.css` | C | 3, 5 |
| `src/features/spectra/rich-content/`, `spectra-rich-content.tsx` | C: note containers use the shared model; inline ink and tags | 5 |
| `src/features/spectra/components/workbar-plans.ts:318` | C: new tabs (General, Insert, Draw, Arrange, Shape, Note, Table, Ink) and collapse plans | 3, 4, 5 |
| `src/features/spectra/capabilities/studios.ts:154-182` | C: new capabilities (pen, highlighter, eraser, lasso, hold-to-straighten, convert to shape, tables, layers, …) | 3, 4, 5 |
| `src/features/spectra/commands/registry.ts:21,30,110`, `commands/ai-reach.ts` | C: commands for every new capability | 4, 5 |
| `src/features/spectra/components/history/readable-version.ts` | C: readable diffs for ink and notes | 5 |
| `src/features/spectra/pages/public-share-shell.tsx` | C: shared boards render ink | 3 |
| Landing scenes that show a whiteboard | C: refreshed to the new look | 11 |

## G. Collaboration and choreography

| Place | Change | Phase |
| --- | --- | --- |
| `src/features/spectra/collaboration/interaction-model.ts` | C: `strokeStart/Move/Release` (tool pen, highlighter, eraser), `rotate*`, `connect` acts; pen cursor modes | 4, 6 |
| `src/features/spectra/collaboration/control-descriptors.ts:468-536` | C: id-keyed node paths; ink, table, note-paragraph descriptors; labels | 2, 5 |
| `src/features/spectra/collaboration/artifact-live-preview.ts` (`valueAtPath`, `pointer`, `setPointer` twin in `performance.ts`) | C: keyed segments for identity collections | 1 |
| `src/features/spectra/collaboration/performance.ts` (`diffPaths`, `performancePatches`) | C: per-element patches for identity collections; ink reveal | 1, 6 |
| `src/features/spectra/collaboration/interaction-choreography.ts` (`spatialBeats`, regex on `/content/nodes/(\d+)/…`) | C: id-keyed regex; `strokeBeats`; table and note beats | 2, 6 |
| `src/features/spectra/collaboration/hand/` | N: `hand/ink.ts` (stroke pacing) | 6 |
| `src/features/spectra/collaboration/region-controller.ts` | C: per-node and per-ink-group regions for the board | 2 |
| `src/features/spectra/realtime/policies/collaboration-policy-registry.ts:125,218` | C: whiteboard policy for ink (append-mostly, no lease for own strokes) | 4 |
| `src/features/spectra/work/registry/registry.ts:30,134,155,220-283` | C: whiteboard entry updated | 2 |
| Awareness payload | N: `liveStroke` (bounded), laser, camera for follow; gateway size guard and load test (08 §3, §9) | 4, 6 |
| `AiPerformance`, `AiStreamBeat`, `CarryBeat` | C: `ink` / `erase` by reference, `stroke` beat, id-keyed carry target (08 §5) | 6 |

## H. AI

| Place | Change | Phase |
| --- | --- | --- |
| `src/features/spectra/ai/harness/authoring/whiteboard.ts` | C: rewritten vocabulary (see 09) | 6 |
| `src/features/spectra/ai/harness/authoring/formats.ts` (`AUTHORING_FORMATS.whiteboard`) | C | 6 |
| `src/features/spectra/ai/harness/authoring/index.ts` (120, 157, 209, 279, 301, 385) | C: dispatch for new ops and read modes (`read_node`, outline v2, rendered `view` with a lettered grid) | 6 |
| `src/features/spectra/ai/harness/authoring/board/` (`placement.ts`, `draw.ts`, `annotate.ts`, `handwrite.ts`, `stroke-font.ts`, `view.ts`) | N | 6 |
| `src/features/spectra/ai/whiteboard-content-patch.ts`, `document-content-patch.ts` | C: legacy patch path maps to new model or is retired | 6 |
| `src/features/spectra/ai/skills/whiteboard/SKILL.md` (+ `bundle.generated.ts`) | C: rewritten | 6 |
| `src/features/spectra/ai/native-ai-promotion.ts` | C: whiteboard linked to OneNote | 9 |
| `src/features/spectra/ai/harness/permissions.ts`, `docs/ai/HARNESS.md` permissions table | C: linked OneNote pages take the class Office-linked works take; removing or rewriting content that came from OneNote asks first (09 §4) | 9 |
| `src/features/spectra/ai/harness/evals/scenarios.ts` | C: drawing, annotation, handwriting, table, linked-page scenarios | 6, 9 |
| `src/features/spectra/run/harness/embed-command.ts`, `reference-command.ts` | C: embed into a board by id-keyed placement | 6 |
| `docs/ai/HARNESS.md` authoring formats and tools table | C | 6 |

## I. Product surfaces, copy and docs

| Place | Change | Phase |
| --- | --- | --- |
| `docs/design/EDITORS.md` | C: whiteboard workbar, status words for OneNote, ink rules | 5, 11 |
| `docs/design/MOTION.md` | C: stroke reveal, eraser dissolve, pen cursor | 6 |
| `docs/design/LANGUAGE.md` | C: OneNote vocabulary ("page", "notebook", "section", "ink") | 11 |
| `docs/design/ICONS.md` | C: pen, highlighter, eraser, lasso, table, layers, a neutral OneNote page glyph | 4, 5 |
| `docs/design/LIBRARY.md`, `organization/library-organizer.tsx`, `components/work-card.tsx` | C: notebooks, section groups and sections as folders; a page with its sub-pages as one board with a page count; OneNote order; free placement of linked boards; not-loaded cards; virtualised | 8, 10 |
| Sync settings panel (`bridge/file-storage-controls.tsx`, `bridge/sync-toggles.ts`, settings) | C: four questions behind "More options", for folders, files and OneNote; one settings card per app (`settings/ui/settings-application.tsx`) with its defaults and options (10 §3, 01 D22) | 1, 10 |
| `docs/TESTING.md` | C: OneNote corpus, harness, live checks | 8 |
| Status control (`bridge/status.ts`, `humanize.ts`, `artifact-status-control.tsx`) | C: application name from the registry; every OneNote state in 10 §2 (waiting, closed, not loaded, still downloading, read-only, saved on this computer) | 1, 8, 9 |
| Bridge onboarding and settings (`src/features/spectra/bridge/`, `devices/`, `settings/`, `onboarding/`) | C: OneNote notebook picker, platform note | 7, 11 |
| Library import (`organization/library-import.ts`), "Open in" menus | C | 10 |
| `src/features/spectra/copy/` | C: all new strings, through `check:copy` | every |
| Landing and launch docs (`docs/landing`, `docs/launch`) | C: OneNote announced when live verification passes | 11 |

## J. Tests and tooling

| Place | Change | Phase |
| --- | --- | --- |
| `package.json` scripts | N: `check:native-formats`, `fidelity:onenote`, `perf:whiteboard` | 1, 3, 8 |
| `scripts/fidelity-harness/onenote.ts`, `onenote-com.ps1`, `isf-oracle.ps1`; `scripts/perf/whiteboard.ts`; `bridge-core` example `onenote-harness` | N | 3, 7, 8 |
| `fixtures/onenote/` (synthetic page packages, ISF samples, sequences; nothing from a personal notebook) | N | 0, 8 |
| `.spectra-local/onenote-private/` (git-ignored captures from Pablo's notebooks, counts only in reports) | N | 0, 8 |
| Existing whiteboard tests (`whiteboard-studio-undo`, `-async-edit`, `-clipboard`, `-font-weight`, `whiteboard-import-latest`, `whiteboard-content-patch.test.ts`, `authoring/__tests__/whiteboard.test.ts`) | C: rewritten against the new model and engine | 2, 3, 6 |
| `native-yjs-models.test.ts`, `collaboration-native-projection.test.mjs` | C | 2 |
| `artifact-live-preview.test.ts`, `ai-region-path.test.ts`, `interaction-model.test.ts` | C | 1, 2, 6 |
| `workbar-plans.test.ts`, `capability-conformance.test.ts`, `command-parity.test.ts`, `work-kernel-conformance.test.ts` | C | 4, 5 |
| Bridge Rust tests (`bridge-core` unit, provider conformance suite) | N/C | 7, 9 |
| `test:office`, `fidelity:docx`, `fidelity:office`, `fidelity:seam`, `test:realtime`, `eval:ai` | V: must stay green after Phase 1 and Phase 7 refactors | 1, 7 |

## Risks ranked

| # | Risk | Consequence | Mitigation |
| --- | --- | --- | --- |
| 1 | Ink written through COM is rejected, rescaled or re-encoded unpredictably | No ink write-back | Spike S-5 before design freeze; WPF oracle in the harness; Bridge-side WinRT encoder as fallback |
| 2 | OneNote object ids are not stable across restarts or machines | Anchors lost, false "changed" | Identity carried in `one:Meta`; anchor re-match by signature; change token from `lastModifiedTime` so id churn does not trigger exports (S-3) |
| 3 | `one:Meta` is dropped on some object kinds or by sync | Extension data lost | Spike S-4; page-level manifest as the fallback carrier |
| 4 | COM calls block or fail while OneNote shows a dialog or syncs | Stalled writes | `hrAppInModalUI`, `hrNotYetSynchronized`, `RPC_E_CALL_REJECTED` map to a truthful waiting state with backoff |
| 5 | Refactoring the Bridge into providers regresses Office sync | Launched feature breaks | Phase 7 is refactor-first with the Office suites as the gate before any OneNote code lands |
| 6 | The board rebuild loses a capability the current studio has | A launched feature gets worse | Feature inventory ticked line by line before the old studio is deleted (07 §11). Old board data is deliberately not carried over (01 D21) |
| 7 | Ink volume exceeds Yjs/projection limits (760 KB update, 900 K projection, 240 KB performance) | Rooms fail to save | Packed strokes, per-stroke entries, sealing into content-addressed chunks, reveal-by-reference performances (06 §6) |
| 8 | Mac users expect parity | Support load | Honest capability state: OneNote sync needs the Bridge on Windows (01 O-3) |
| 9 | Real notebooks are large (1,500+ pages) and mostly sub-pages | Slow mounts, huge uploads, flat unusable lists | Discover cheaply, export on demand (01 D17); a page and its sub-pages are one board (01 D2) |
| 10 | Most school content is read-only (the Content Library: 1,745 of 2,680 live pages) | The feature looks broken for its main users | Read-only pages are first-class: locked base layer + "My notes" (01 D16) |
| 11 | Content is in the cloud, not yet in OneNote's cache; binary export flags drop images | Missing objects, writes that destroy what was not read | `piBasic` + per-binary fetch, unavailable blobs kept as placeholders, incomplete pages never written (01 D18, 04 §6, S-11) |
| 12 | Each pen stroke is its own OneNote object | Thousands of nodes, slow erases, unstable grouping | Lens groups strokes with sticky membership; per-stroke change sets; delete-run timing measured in S-9 (05 §3.4) |
| 13 | The write guard resolves to one second | A same-second OneNote edit to the same object can be overwritten | Hash precondition, object-scoped writes, readback digest; residual documented (04 §7) |
| 14 | Tests run against real school notebooks | Private or teacher-visible content altered or leaked | Read-only use of real notebooks, writes only in a scratch notebook, no personal fixtures in git (11 §4) |
| 15 | Pages are regrouped in OneNote while people work on them in Spectra | Lost edits, broken links, boards that disagree with OneNote | Stable-for-10-s rule, ids kept, leases drained, retired boards redirect (03 §2.6, 08 §10) |
| 16 | `UpdateHierarchy` does not honour order or level | Pages cannot be added or arranged from Spectra | Spike S-14 first; those actions are unavailable with a reason, everything else stands |
| 17 | Enforcing `timing` changes Office behaviour for someone who has a non-default value stored | A file stops updating | Every preset stores `continuous` and no interface ever offered another value, so any other value came from a direct call: count them, record the count in the step note, and reset them to `continuous` through `syncPolicy.override` (actor "system", audited). From then on, a person who chooses another timing sees "changes not sent" with "Send now" |
| 18 | Read-only sections are off by default | Someone links a school notebook and thinks most of it is missing | The picker shows the option with counts; the link's settings say "Not added: 25 read-only sections" with "Add them" (01 D16) |
| 19 | The one-time mount backfill for per-app settings writes a wrong value | An existing link changes behaviour | The backfill writes the exact resolved values; a test compares every mount's effective policy before and after (01 D22) |
