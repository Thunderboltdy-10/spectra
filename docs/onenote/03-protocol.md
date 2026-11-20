# 03 · Protocol changes

The lens/Bridge system was built as a protocol so a fourth format is an addition, not a fork.
Four things in the protocol are still implicitly "a file in a folder". This file generalises
them. All changes are additive; Office behaviour must be byte-for-byte unchanged, and the Office
suites are the gate.

## 1. One native format registry

### 1.1 The registry

New file `shared/native-formats.ts`. It is the only place a native format is declared.

```ts
export type NativeFormatKey = "docx" | "xlsx" | "pptx" | "onenote";

export type NativeFormatDescriptor = {
  key: NativeFormatKey;
  family: "office-file" | "onenote-page";
  provider: "file" | "onenote";            // which Bridge provider yields it
  extensions: readonly string[];           // file provider only; onenote uses the virtual ".onepage"
  mediaType: string;                       // payload media type
  typeKey: "document" | "sheets" | "presentation" | "whiteboard";
  nativeSchemaVersion: number;             // was nativeSchemas in convex/nativeReconciliation.ts
  lensRoute: string;                       // "/api/spectra/lenses/docx" | ".../office" | ".../onenote"
  mediaRoute?: string;
  writeMode: "replace" | "changeset";
  ownerApp: { name: "Word" | "Excel" | "PowerPoint" | "OneNote"; busyCode: string }; // "office-locked" | "onenote-busy"
  syncable: boolean;                       // replaces OFFICE_FORMATS / isOfficeFormat
  exportable: boolean;                     // offered in "Download as"
  platforms: readonly ("windows" | "macos" | "linux")[]; // where the provider exists
};

export const NATIVE_FORMATS: Record<NativeFormatKey, NativeFormatDescriptor>;
export function nativeFormatForPath(path: string): NativeFormatDescriptor | null;
export function nativeFormatForType(typeKey: string): NativeFormatDescriptor | null;
export function isSyncableNativeFormat(value: string): value is NativeFormatKey;
```

Values for the new entry: `key: "onenote"`, `family: "onenote-page"`, `provider: "onenote"`,
`extensions: [".onepage"]` (virtual, never on disk), `mediaType:
"application/vnd.spectra.onenote-page+zip"`, `typeKey: "whiteboard"`, `lensRoute:
"/api/spectra/lenses/onenote"`, `writeMode: "changeset"`, `ownerApp: { name: "OneNote",
busyCode: "onenote-busy" }`, `platforms: ["windows"]`.

The file must be importable from Convex, Next and scripts (no Node or DOM imports), like the
other files in `shared/`.

### 1.2 Derivations

- `shared/native-office-contract.ts`: `NativeOfficeFormat` stays as the three Office keys (it is
  used in Office-only code); add `NativeFormat = NativeFormatKey`. `formatFamily` reads the
  registry.
- Convex validators: `nativeFormatValidator` built from `Object.keys(NATIVE_FORMATS)`.
- Every site in [00-impact.md](00-impact.md) §A replaces its literal list or regex with a
  registry call. Do this as one mechanical commit per directory, with the Office suites run
  after each.

### 1.3 Rust mirror and gate

- `scripts/generate-native-formats.mjs` writes `bridge/bridge-core/src/native_formats.rs` (a
  `const` table: key, provider, extensions, media type, write mode, busy code) from the registry.
- `npm run check:native-formats` regenerates in memory and fails if the checked-in Rust file
  differs, and greps the repo for the literals `"docx"`, `"xlsx"`, `"pptx"` outside an allowlist
  (registry, lens implementations, tests, fixtures). Add it to the same CI job as
  `check:architecture`.
- `bridge-app/src/main.rs` `native_format`, `carries_native_payload`, `media_type` are deleted
  in favour of the generated table.

### 1.4 Lens route table

New file `src/features/spectra/lenses/lens-routes.ts`:

```ts
export function lensRouteFor(format: string): { route: string; mediaRoute?: string } | null;
```

`artifact-native-sync.ts` (three ternaries) and `artifact-studio.tsx` (2821, 2842) call it.
The route contract (`action: "open" | "materialize" | "reconcile"`, result states
`deferred_native | unchanged | conflicted | cloud_saved | pending`) is unchanged; §4 adds one
action and one state.

## 2. Provider resources

Today a mount is a granted folder (or one file) and a resource is a path. A OneNote mount is a
notebook, a section group, a section, or one page with its sub-pages, and a resource is a page
with no path on disk. A board is bound to one or more such pages (01 D2, D19).

### 2.1 Vocabulary

| Term | File provider | OneNote provider |
| --- | --- | --- |
| Provider | `file` | `onenote` |
| Mount root | granted folder, or one selected file | a notebook, a section group, a section, or one page (its family, 01 D2) |
| `providerRootId` | absent (grant holds the path on the device) | OneNote hierarchy id of the notebook/section, device-local |
| `rootKey` | existing | stable hash of the notebook's identity: its `path` attribute (the SharePoint/OneDrive URL for cloud notebooks, measured; the folder path for local ones), hashed on the device |
| Resource id (`lr_…`) | existing derivation | derived from the page's durable identity: the `spectra.page` Meta value if present, otherwise `rootKey` + OneNote page id |
| Work binding | one file ↔ one work | one page ↔ one **board page**; a board has one replica per page (`part`, §2.5) |
| `relativePath` | real path | virtual: `Section group/Section/Page title.onepage`; duplicate titles in a section get ` (2)`, ` (3)` in page order |
| Change token | file size + mtime (internal to the watcher) | page `lastModifiedTime` |
| Revision | SHA-256 of file bytes | SHA-256 of the page package |
| Busy | Office lock file / open handle | OneNote modal UI, not-yet-synchronised, recording |
| Read-only | file attribute / `protectedOriginal` | section `readOnly="true"` → `access: "read-only"`; effective access also takes the policy into account (§8, 01 D16) |
| Deleted content | not reported | recycle-bin and deleted-pages nodes are never reported (01 O-7) |
| Payload timing | hashed at discovery | discovered without a hash; exported when the server asks (01 D17) |
| Availability | file exists or not | `ready`, `not-downloaded` (section or binary still in the cloud), `owner-app-closed` (01 D18) |

The virtual path is for placement in the library and for display. It is never an identity for
OneNote resources: a retitled page keeps its resource id and reports a `rename`.

### 2.2 Wire types (bridge-core `sync.rs` and Convex args)

Additive fields, all optional with file-provider defaults so a 1.0 Bridge keeps working:

- `registerMount`: `provider?: "file" | "onenote"` (default `file`), `providerRootKind?:
  "notebook" | "section-group" | "section" | "page"`, `providerRootLabel?` (name for display).
- `DiscoveredResource`: `provider?`, `changeToken?: string`, `title?: string`,
  `hierarchy?: { sectionPath: string[]; pageLevel: number; order: number }` (`order` is the
  page's index among the live pages of its section; with `pageLevel` it is all the server needs
  to compute families),
  `access?: "read-write" | "read-only"`, `availability?: "ready" | "not-downloaded"`.
  `content_hash` and `size` are already optional; a OneNote page is normally discovered with
  neither (01 D17).
- New server → Bridge pull: the sync response (where `needs_payload` is returned today) may list
  `exportRequests: [{ localResourceId, reason: "open" | "recent" | "index" | "verify", priority }]`.
  The Bridge exports those pages and reports them as ordinary upserts with hash and size. The
  file provider ignores the field.
- `ReportedChange`: same optional fields; `op` gains nothing new (`upsert | unavailable | locked
  | unlocked` cover it; `locked` means "owner app busy" generically).
- Regex guards on ids (`^lr_[a-f0-9]+$`, `^op_[a-f0-9]{32}$`) are unchanged.

### 2.3 Convex schema

- `bridgeMounts`: add `provider: v.optional(v.union(v.literal("file"), v.literal("onenote")))`,
  `providerRootKind: v.optional(...)`, `providerRootLabel: v.optional(v.string())`,
  `includeReadOnly: v.optional(v.boolean())` (OneNote only; 01 D16). No device
  path or OneNote id is stored in the cloud (same privacy rule as absolute paths).
- `workReplicas`: add `provider` (optional, default file), `changeToken: v.optional(v.string())`,
  `hierarchy: v.optional(v.object({ sectionPath: v.array(v.string()), pageLevel: v.number(),
  order: v.number() }))`, `part: v.optional(v.string())` (the board page id this replica is
  bound to; index `by_work_part`), `availability: v.optional(v.union(v.literal("ready"),
  v.literal("not-downloaded")))`, `exportRequestedAt: v.optional(v.number())`,
  `anchorMapRef: v.optional(v.string())` (payload ref for the lens's
  anchor map, see 05 §5), `expectedReadback: v.optional(v.object({ writeRequestId:
  v.id("bridgeWriteRequests"), digest: v.string(), at: v.number() }))`.
- `bridgeWriteRequests`: add `writeMode: v.optional(v.union(v.literal("replace"),
  v.literal("changeset")))`, `expectedDigest: v.optional(v.string())`,
  `readbackPayloadRef: v.optional(v.string())`, `actualRevision: v.optional(v.string())`.
- `bridgeFsRequests.kind`: add `create` (a page from a board page, a section from a folder),
  `reorder` and `level` (page position and indent inside a section). `StructureOperationKind`
  in `shared/sync-policy.ts` gains the same three (§8).
- `syncPolicies` and `syncPolicyChanges`: `scopeKind` gains `format`; `syncPolicies` gains
  `formatOptions: v.optional(...)`, valid only on format rows (§8.3, 01 D22).
- `spectraArtifacts` (works): `mergedInto: v.optional(v.id("spectraArtifacts"))` on a board
  retired by regrouping (§2.6), so links, embeds and shares resolve to where its pages went.

All new fields are optional; no backfill. Existing rows mean "file provider, replace mode".

Since this was written (15 §2), heavy data lives apart: a replica's projection base is a
`replicaProjectionBases` row (`convex/replicaProjectionBase.ts`), and the document a write was
asked against is a `bridgeWriteBases` row (`convex/bridgeWriteBase.ts`). Every field above is
small and stays where it is listed. A part's base is the `replicaProjectionBases` row of that
part's replica. Nothing heavy is added to `workReplicas` or `bridgeWriteRequests`.

### 2.4 `purgeNonOfficeResources` and the Office-only filter

`isOfficeFormat` becomes `isSyncableNativeFormat`. Audit every caller for a hidden assumption
that syncable means "has an extension on disk"; three do (`bridgeSync.ts:879`, `:938`, `:2094`).

### 2.5 Families, parts and placement

Server-side, in one module (`convex/nativeGrouping.ts`, pure function + mutation), used by
discovery and by every hierarchy report:

```ts
// pages of one section in OneNote order
groupFamilies(pages: { resourceId: string; pageLevel: number; order: number }[]):
  { root: string; members: string[] }[]
```

`family(root)` is defined in 01 D2. For a page mount the single root is the mounted page whatever
its level. The function is pure and has a property test: every page is in exactly one family,
order is preserved, and regrouping the output is a no-op.

Binding:

- One board per family. Its replicas are the family's pages, each with `part = <board page id>`.
  The board's page order is the members' `order`; `BoardPage.level` = `pageLevel` − root level + 1.
- The board page id is minted by the server when the page is first bound and is written into the
  OneNote page as `spectra.page` Meta on the first write (05 §5). Until a page has been written
  (always, for read-only pages) the binding lives only on the replica, keyed by resource id.
- Board title = root page title. Renaming either renames the other (a `rename` request for the
  root page).
- Overlapping mounts (a page linked on its own and later its whole section): the replica is one
  row, found by resource id; the wider mount adopts it, and the narrower mount is removed with a
  note in the mount list. The board keeps its place in the library.

Placement in the library:

- First discovery under a notebook, section-group or section mount places the board in the
  folder that mirrors its section. A page mount places it where the person chose.
- After that, the library position belongs to the person. Moving a linked board between two
  synced section folders is a `move` request (subject to policy, §8). Moving it to any other
  folder changes nothing in OneNote and keeps the link.
- A board created or dropped in a folder that mirrors a notebook or section group (not a
  section) cannot exist in OneNote. It stays a Spectra board with replica-less status "Not in
  OneNote" and the action "Choose a section".
- A new folder inside a notebook folder becomes a section when the first board is placed in it,
  and a section group when the first folder is placed in it. Until then it exists only in
  Spectra. OneNote cannot hold pages directly in a section group, so boards in a folder that
  became a section group follow the previous rule.

### 2.6 Regrouping

OneNote users promote, demote, drag and move pages. After a hierarchy report for a section is
stable (the same grouping in two consecutive reports at least 10 s apart), the server diffs
families against bindings and applies, in one transaction per section:

| Change in OneNote | Effect in Spectra |
| --- | --- |
| New sub-page under a bound root | New board page appended at its position; replica bound with a new part |
| Sub-page promoted to level 1 | That page and its followers leave the board and become a new board (title = the promoted page's title) |
| Root demoted | All its pages join the preceding root's board at their position; the emptied board is retired: `mergedInto` set, removed from the library, kept in history |
| Pages reordered inside a family | Board pages reordered |
| Page moved to another section | Its family there is recomputed; the board page moves with the same rules |
| Page deleted in OneNote | Board page removed (existing `unavailable` handling per part); a board whose last page is deleted follows the mount's structure policy for deletions |

A board page that moves between boards moves as a unit, through one server operation
(`boards.movePages`) that edits both rooms through the gateway as `remote_native` transactions:
its nodes, strokes, layers including "My notes", comments anchored to it, and its replica. Its
id never changes. History on each board records "Moved to <board>" / "Moved from <board>" with
a link. Shares and embeds that pointed at a retired board resolve through `mergedInto` to the
page's new board, opened at that page.

Regrouping never runs while a write to any page of the affected families is in flight; it waits
for the write to settle (bounded by the same 10-minute sweep as §4.2).

## 3. Reading: same contract, new bytes, pulled on demand

Payload upload and reconcile work exactly as for files, with the package as the payload. The
one difference is **when** a page is exported (01 D17): a notebook can hold 1,500 pages, so the
Bridge does not export at discovery.

1. Discovery: `discoverResourcesPage` with `title`, `changeToken`, `hierarchy`, `access`,
   `availability`, `nativeFormat: "onenote"`, no hash. The server groups the section's pages
   into families (§2.5) and creates, per family, one `resource` row with one replica per page,
   in the state an Office file has when it was discovered but never opened (no revision, not yet
   activated into a typed work). The library shows the board with the root's title, its page
   count and its place; its status reads "Not loaded yet", never "Synced".
2. The server sets `exportRequestedAt` when: someone opens the board in Spectra (client mutation
   `bridgeSync.requestExport`, which also wakes the Bridge through the existing nudge path; the
   board page being viewed is requested with priority `open`, the rest of the family with
   `recent`), the
   page is among the 50 most recently modified in the mount (so recent work is ready), a
   read-only → read-write or token change arrives for a page that already has a payload, or the
   background index sweep reaches it (bounded: newest first, at most 6 per minute per device,
   paused on battery, off entirely with a mount setting "Load pages only when I open them").
3. The Bridge receives `exportRequests`, exports, hashes, reports `upsert` with `hash`/`size`.
   Server answers `needsPayload`; the Bridge uploads through `beginPayloadUpload` /
   `commitPayloadUpload`. `MAX_NATIVE_PAYLOAD_BYTES` (100 MB) applies to the package.
4. For a page that already has a payload, a token change is exported by the Bridge without being
   asked (it is live content somebody cares about). For a page that never had one, a token change
   only updates `changeToken`.
5. The client's `useArtifactNativeSync` posts `{ action: "open", part }` to the lens route from
   the route table; the lens opens that page's package into that board page;
   `nativeReconciliation.commit` runs as today but scoped to the part: it writes one board page
   and that replica's `projectionBase*`, with `activation.typeKey: "whiteboard"` when the first
   part of a `resource` turns it into a typed work. `open`, `materialize`, `reconcile` and
   `confirm` all take `part`; for the Office formats it is absent and means the whole work.
   The CAS checks in `commit` compare the part's base, so two pages of one board reconcile
   independently and concurrently. Step 4's export of a loaded page ends in a server outbox
   `reconcile` (`convex/nativeOutbox.ts`, 15 §1), so a OneNote edit reaches Spectra with no tab
   open.

Opening a not-yet-loaded page from the library shows the board shell with "Loading from
OneNote…" and resolves in about a second when the Bridge is online; if the Bridge is offline or
OneNote is closed the shell says so and offers nothing it cannot do.

Read-only parts (effective access read-only, §8): the replica carries `protectedOriginal: true`.
`queueMaterializationInTransaction` already refuses writes to protected originals
(`NATIVE_PROMOTION_PROTECTED`); for OneNote the client never calls materialize for them, and the
board page keeps the person's additions on a Spectra-only layer (05 §4, 06 §2.7).

`convex/nativeReconciliation.ts` changes: `nativeSchemas` and `nativeType` come from the
registry; the `activation.typeKey` union gains `"whiteboard"`; checkpoint copy is format-neutral
("Your board before the OneNote page changed" through the copy module, not hard-coded).

## 4. Writing: change-set mode

### 4.1 Why the existing contract does not fit

For files: the lens produces the full target bytes, `targetRevision = sha256(bytes)`, the Bridge
writes and reads back the same hash. For OneNote the lens cannot produce the final bytes: OneNote
assigns object ids and timestamps and may normalise XML. So the result revision is only known
after the write.

### 4.2 The contract

| Step | Who | What |
| --- | --- | --- |
| 1 | Client → lens route `{ action: "materialize" }` | Lens builds a **change set package** (05 §7) from `projectionBase` → current projection. Returns `payload`, `contentHash = sha256(change set)`, `expectedDigest` (semantic digest of the intended result), `NativeSaveReceipt`. |
| 2 | `queueMaterializationInTransaction` | Stores the request with `writeMode: "changeset"`, `targetRevision = contentHash` (a placeholder that keeps existing dedupe and idempotency derivation working), `expectedDigest`. All current policy checks apply (`NATIVE_PROMOTION_PROTECTED`, `NATIVE_WRITES_DISABLED`, `MATERIALIZATION_BASE_STALE`). |
| 3 | Bridge `claimWrite` → `ClaimedWrite` | Adds `write_mode`. Bridge downloads the change set and checks its hash (unchanged code). |
| 4 | Bridge provider `apply` | Precondition: export the page now; its hash must equal `baseRevision` (else `conflicted`, same meaning as `ClaimPrecondition::Stale`). Apply under the last-modified guard (04 §7). |
| 5 | Bridge readback | Export the page again → `actualRevision`. Upload that package through the normal payload upload, bound to the replica as its pending payload. |
| 6 | `completeWrite` | `outcome: "verified"`, `actualRevision`, existing claim checks. Server sets replica `revision = actualRevision`, `state: "pending"`, `expectedReadback = { writeRequestId, digest: expectedDigest }`. The work's status reads "Saving to OneNote…", not "Saved". |
| 7 | Client → lens route `{ action: "confirm" }` (new) | Lens opens the readback package, computes its semantic digest. Equal to `expectedReadback.digest` → state `write_confirmed` (new): commit sets `projectionBase*` to the readback, updates the anchor map with the ids OneNote assigned, clears `expectedReadback`, replica `current`. No checkpoint, no new version, no Yjs update. |
| 8 | Digest differs | Treated as an external change on top of the write: the normal reconcile path runs with base = pre-write projection. The receipt records "OneNote changed what was saved" with the differing objects. Truthful by construction. |

Steps 1 and 7 do not need an open tab (15 §1). The server outbox runs `materialize` when the
board has been quiet, as it does for Word today. `completeWrite` queues an outbox `confirm`,
which runs within about 15 s with no client open; an open client may run it first, and the
base checks make the race harmless. Step 8's pre-write projection is the request's
`bridgeWriteBases` row, kept until confirm or the fall-through reconcile has used it (15 §2).
A server-side sweep after 10 minutes still downgrades a write whose confirm keeps failing to an
ordinary external change, so nothing stays "saving" forever (`sweepStaleBridgeWork`).

### 4.3 `completeWrite` outcomes for the OneNote provider

| Outcome | When | Replica |
| --- | --- | --- |
| `verified` | Applied and read back | `pending` + `expectedReadback` |
| `waiting` + `errorCode: "onenote-busy"` | Modal UI, not yet synchronised, recording, timeout, guard mismatch with no content change | retry on the same shared first-delay window the Office unlock path uses (`officeUnlockedAt` logic generalises to "owner app became free") |
| `conflicted` | Page hash ≠ `baseRevision` at step 4 | existing conflict path; a fresh export has already been reported |
| `failed` | Invalid XML, object insert failure, read-only, policy | error with code; change set kept for the receipt |

`errorCode` values new to the server: `onenote-busy`, `onenote-read-only`,
`onenote-section-locked`, `onenote-future-content`, `onenote-unavailable`,
`onenote-not-downloaded`, `onenote-closed`, `onenote-changeset-invalid`. Each gets one sentence
of copy (10 §2).

`verified` means "in OneNote on this computer". OneNote uploads to the cloud itself and COM does
not expose whether it has, so no state ever claims other devices have the change (01 D18).

### 4.4 `NativeSaveReceipt`

Add a variant discriminated by `mode: "changeset"` with: `format`, `baseRevision`,
`changeSetHash`, `expectedDigest`, counts (`added`, `replaced`, `deleted` by object kind),
`preservedObjectCount`, `fidelityDowngrades[]`. `validateWriteReceipt` accepts it when
`request.writeMode === "changeset"`. After confirm, the receipt gains `actualRevision` and
`confirmedDigest`.

### 4.5 Idempotency

`deriveSyncIdempotencyKey` is unchanged. The Bridge additionally journals, per write request,
which change-set steps have been applied (04 §7) so a crash between `UpdatePageContent` and
`completeWrite` does not insert objects twice.

## 5. Structure requests

`bridgeFsRequests` already models move, rename and delete with claims, and
`decideStructureOperation` (shared/sync-policy.ts) already decides whether each one propagates,
is ignored or needs approval. For the OneNote provider:

| Kind | Trigger in Spectra | OneNote operation |
| --- | --- | --- |
| `rename` | board renamed / board page renamed | `UpdatePageContent` with only the `one:Title` |
| `rename` | section folder renamed | `UpdateHierarchy` on the section |
| `move` | board moved between two synced section folders | `UpdateHierarchy` moving the whole family; cross-notebook moves are refused with an explanation |
| `delete` | board page deleted | `DeleteHierarchy(pageId, expectedLastModified, deletePermanently = false)` |
| `delete` | board deleted | the same for every page of the family, root last |
| `create` (new) | board page added to a linked board | `CreateNewPage(sectionId)`, then `reorder` + `level` to put it after the family's last page as a sub-page, then the first change set (which carries `spectra.page` Meta) |
| `create` (new) | board created in a synced section folder | the same with level 1, at the end of the section |
| `create` (new) | folder that became a section (§2.5) | `OpenHierarchy(name + ".one", parentId, cftSection)` |
| `reorder` (new) | board pages reordered | `UpdateHierarchy` with the section's page order |
| `level` (new) | board page indented / outdented in the Pages panel | `UpdateHierarchy` with `pageLevel` |

`reorder`, `level` and positioned `create` depend on spike S-14. If OneNote does not honour one
of them, that action is unavailable on linked boards with a reason, and the rest stand.

Rules the engine already has and that apply unchanged: a physical deletion from Spectra is always
`approval-required` first ("Delete this page in OneNote too? It goes to the OneNote recycle
bin."); `ask` records a durable decision before anything changes; a single-item mount ignores
moves and renames of the container.

Making page 2 the first page of a linked board makes it the root: `level` requests swap the
levels, and the board takes the new first page's title. Deleting the root page from Spectra
promotes the next page to root in the same request batch, so the board stays one board. (When the
root is deleted in OneNote, Spectra follows OneNote: §2.6.)

Native-to-Spectra direction: pages created, moved, renamed, deleted or regrouped in OneNote
arrive through hierarchy polling as `upsert` with new `hierarchy` and `relativePath` (and
`previousRelativePath`), or `unavailable`; §2.6 applies them subject to the structure policy.

## 6. Bridge protocol version

`PROTOCOL_VERSION` moves from `1.0` to `1.1`. `protocol_major` compatibility is unchanged, so
old and new Bridges and servers interoperate:

- A 1.0 Bridge never sends `provider`, so the server treats everything as file.
- A 1.1 Bridge talking to an old server (during rollout) must not register OneNote mounts: the
  health/handshake response gains `capabilities: string[]`; the Bridge enables the OneNote
  provider only when the server lists `provider:onenote`.
- `LocalBridgeStatus` gains `providers: [{ id, available, reason? }]` so the web app can show
  "OneNote is not installed on this computer" truthfully.

## 7. Lens interface

`src/features/spectra/lenses/types.ts` changes, additive:

```ts
export type LensMaterialization =
  | { mode: "replace"; payload: Uint8Array }
  | { mode: "changeset"; payload: Uint8Array; expectedDigest: string;
      summary: { added: number; replaced: number; deleted: number } };

export interface SpectraLens<P, D> {
  readonly format: string;
  readonly writeMode: "replace" | "changeset";
  open(payload, profile?): Promise<LensOpenResult<P>>;
  mutate(carry, delta, options?): Promise<Uint8Array>;            // replace-mode lenses
  diffExternal(payloadA, payloadB): Promise<LensExternalDiff>;
  materialize(input): Promise<Uint8Array | LensMaterialization>;  // Uint8Array = replace, kept for the three Office lenses
  confirm?(input: { readback: Uint8Array; expectedDigest: string; carry: LensPreservedCarry<P> }):
    Promise<{ confirmed: boolean; projection: P; differences: LensSemanticChange[] }>;
  capabilities(profile, fidelityMap): LensCapabilitySet;
}
```

`LensFidelityEntry` gains `objectId?: string` (a stable owner identity for movable records,
which the existing comment on `pathPattern` already asks for). `scopeMode` is untouched.

## 8. Sync policy: one engine for every provider

The engine exists (`shared/sync-policy.ts`, `convex/syncPolicy.ts`, `syncPolicies`,
`syncPolicyChanges`; scopes item → folder → workspace → mount → account, plus the new `format`
scope between mount and account, 01 D22). This plan uses it for
OneNote and completes it for all providers (01 D20). No new table.

### 8.1 What each field means per provider

| Field | Files today | OneNote |
| --- | --- | --- |
| `contentDirection` `bidirectional` | edits flow both ways | the same; the default for a OneNote link |
| `local-to-spectra` | file is the source; Spectra does not write it | "Follow OneNote": the page is a locked base layer, Spectra additions stay in "My notes" (01 D16) |
| `spectra-to-local` | Spectra is the source | Spectra is the source; a change made in OneNote raises the conflict flow instead of merging silently |
| `manual` | nothing flows until asked | the same |
| `discovery` `auto` / `ask` / `explicit` | new files appear / are offered / only chosen ones | new pages and sections appear / are offered in the mount's "New in OneNote" list / only what was picked (a page mount is `explicit` by construction) |
| `structure` | move, rename, delete mirroring | move, rename, delete, create, reorder, level (§5). Default for a OneNote link: `mirror-both` |
| `cloudContent` `full` / `metadata-only` | bytes in Spectra or only listed | `full` is required to open a page as a board; `metadata-only` lists titles and offers "Open in OneNote" |
| `timing` `continuous` / `on-save-open` / `manual` | **not enforced today** | enforced (8.3) |
| `protectedOriginal` | "Read, don't change" | set by the server for any part whose effective access is read-only |

Read-only sections are a link option, not a policy field: `bridgeMounts.includeReadOnly`, its
default taken from the OneNote app option (01 D22). With it off, the Bridge does not report
read-only sections at all (04 §3), so no policy has to hide them.

### 8.2 Effective access

One function, `effectiveAccess(replica, policy)`, in `shared/sync-policy.ts`, returns
`"read-write" | "read-only"` and the reason (`provider` | `policy` | `incomplete` | `future-content`).
It is the only thing the lens route, `queueMaterializationInTransaction`, the studio
(`canEditNode`, 06 §2.7) and the AI permission check consult. Reasons map to the status copy in
10 §2.

### 8.3 Changes to the engine (all providers)

1. `StructureOperationKind` adds `create`, `reorder`, `level`; `initialStructureRequestState`
   keeps deletion explicit and treats the three new kinds like move and rename.
2. `StructureDirection` values stay as stored. Add `nativeSideName(provider)` and use it in
   every sentence; no component may print "disk" for a OneNote mount (`check:copy` rule).
3. Enforce `timing`: `queueMaterializationInTransaction` and the structure enqueue call
   `policyAllowsTrigger(policy.timing, trigger)` (the function exists and has no caller today).
   When it returns false the replica stays `ahead`, nothing is queued, and
   `replicas.sendPending({ workId })` (trigger `manual`) queues everything that is waiting.
   `on-save-open` sends on an explicit save, when the board is closed, and when it is opened.
4. The `format` scope (01 D22): `SYNC_POLICY_SCOPE_PRECEDENCE` gains `format` between `mount`
   and `account`; the schema unions gain it; `computeEffectivePolicy` passes
   `format: replica.nativeFormat`; `FORMAT_POLICY_DEFAULTS` holds each app's built-in values and
   a format row is written from it the first time it is needed (actor "system"); `formatOptions`
   is validated per format; a one-time backfill writes a mount row with today's effective values
   for every existing mount without one, and a test proves every existing mount resolves exactly
   as before.
5. New links of every kind start with structure "both ways" (14 B1) through the app defaults;
   existing links keep theirs through the backfill. A new work made inside a synced folder then
   appears as a file, which is new behaviour for files and is covered by the provider
   conformance suite.
6. `syncPolicyChanges` already records who changed a policy; AI may read policies and app options
   and may not change them (add to 09 §4).

## 9. What stays exactly as it is

- Pairing, credentials, grants for files, journal ids, claim leases and generations.
- Payload upload/download, hash verification, size limits.
- `nativeReconciliation.commit` transaction shape and its CAS checks.
- The route actions `open` and `reconcile` and their states.
- Conflict records and the "Two versions" flow.
- Everything about docx, xlsx and pptx, except that their sync policy `timing` is now honoured
  (§8.3), which changes nothing for the default `continuous`.
