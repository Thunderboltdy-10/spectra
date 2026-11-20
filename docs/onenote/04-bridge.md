# 04 · Bridge: providers and the OneNote provider

The Bridge keeps its rule: it moves bytes and truth, it does not interpret formats. The OneNote
provider canonicalises XML and packages it; it never decides what an outline means.

## 1. Provider abstraction

Today `run_sync`, `process_write_request` and the fs-request path in `bridge-app/src/main.rs`
call `fs.rs`, `watcher.rs`, `locks.rs` and `SafeWriter` directly. Introduce a trait in
`bridge-core/src/provider.rs` and move the file logic behind it without changing behaviour.

```rust
pub trait ResourceProvider: Send + Sync {
    fn id(&self) -> ProviderId;                      // File | OneNote
    fn availability(&self) -> ProviderAvailability;  // Available | Unavailable { code, detail }

    /// Enumerate resources under a mount. Cheap: no payload export.
    fn scan(&self, mount: &MountHandle) -> anyhow::Result<Vec<ResourceFact>>;

    /// Current fact for one resource (change token, busy state, existence).
    fn inspect(&self, mount: &MountHandle, resource: &ResourceRef) -> anyhow::Result<ResourceState>;

    /// Produce the native bytes and their hash. Deterministic for unchanged content.
    fn export(&self, mount: &MountHandle, resource: &ResourceRef) -> anyhow::Result<ExportedPayload>;

    /// Apply a write and read it back.
    fn apply(&self, mount: &MountHandle, request: &ApplyRequest) -> anyhow::Result<ApplyOutcome>;

    /// Structure changes (rename, move, delete, create).
    fn restructure(&self, mount: &MountHandle, request: &StructureRequest) -> anyhow::Result<StructureOutcome>;

    /// Start change notification for a mount; pushes ResourceEvent into the shared queue.
    fn watch(&self, mount: &MountHandle, sink: EventSink) -> anyhow::Result<WatchGuard>;
}

pub struct ResourceFact {
    pub resource_id: String,          // lr_…
    pub relative_path: String,        // real or virtual
    pub native_format: &'static str,  // from native_formats.rs
    pub change_token: String,
    pub size_hint: Option<u64>,
    pub title: Option<String>,
    pub hierarchy: Option<HierarchyFact>,
}

pub enum ResourceState { Ready { change_token: String }, Busy { code: &'static str }, Missing, Unreadable { code: String } }

pub struct ApplyRequest {
    pub resource: ResourceRef,
    pub mode: WriteMode,              // Replace | ChangeSet
    pub base_revision: String,
    pub expected_hash: String,        // hash of `bytes` (payload integrity)
    pub bytes: Vec<u8>,
    pub idempotency_key: String,
}

pub enum ApplyOutcome {
    Verified { actual_revision: String, readback: Option<Vec<u8>> }, // readback present for ChangeSet
    Waiting { code: &'static str },
    Conflicted { observed_revision: Option<String> },
    Failed { code: String, message: String },
}
```

Mapping of existing code:

| Existing | Becomes |
| --- | --- |
| `scan_mount`, `scan_selection` | `FileProvider::scan` |
| `inspect_write_target` → `ClaimPrecondition::{Ready, Missing, Locked, Stale, Unreadable}` | `FileProvider::inspect` + the precondition check inside `apply`; the enum stays as the shared precondition vocabulary |
| `Platform::open_stable_reader` + hashing | `FileProvider::export` |
| `SafeWriter::write_with_readback` | `FileProvider::apply` (mode `Replace` only; `ChangeSet` returns `Failed("unsupported-mode")`) |
| `MountWatcher` + `StabilityTracker` | `FileProvider::watch` |
| fs requests (move/rename/delete with recycle) | `FileProvider::restructure` |

`run_sync` becomes provider-agnostic: for each mount, pick the provider by `mount.provider`,
`scan` → `register_mount` → discover in pages of 100 → `export` + upload when `needs_payload` →
missing-resource report → weekly full verify. The per-file hand-off on upload failure
(`hand_off_failed_upload`) and `unchanged_hash` shortcut stay and apply to both providers.

**Gate for this refactor:** `cargo test -p bridge-core`, the Bridge desktop workflow, and
`npm run test:office` plus the live Office checks in `docs/TESTING.md` pass with no change in
journal contents on a recorded scenario (add a golden-journal test: same inputs before and after
the refactor produce the same reported changes).

Add a **provider conformance suite** (`bridge-core/tests/provider_conformance.rs`) that any
provider must pass against a fake backend: deterministic export, busy → waiting, stale base →
conflicted, crash between apply and completion is idempotent, missing resource → unavailable.
The file provider runs it against a temp directory; the OneNote provider runs it against a
`FakeOneNote` (§9).

## 2. COM access from Rust

Module `bridge-core/src/onenote/com.rs`, compiled only on Windows
(`#[cfg(windows)]`); on other targets `OneNoteProvider::availability()` returns
`Unavailable { code: "onenote-platform" }` and nothing else is compiled.

- Use the `windows` crate. Declare the `IApplication` interface with `#[interface("…")]` from
  the IID found in the installed type library, and call through the vtable. Do not use
  `IDispatch::Invoke`: OneNote exposes no usable type info for late binding (confirmed by the
  sample in 02 §2; S-1 confirms from Rust). Resolve the CLSID with `CLSIDFromProgID("OneNote.Application")`.
- Methods must be declared in exact vtable order from the type library, including the ones the
  provider does not call. Generate the declaration once from the TLB with `windows-bindgen` or
  by reading `oleview` output; commit it with a comment naming the OneNote build it came from.
- All COM work runs on **one dedicated thread** owned by the provider (`CoInitializeEx` with
  `COINIT_APARTMENTTHREADED`), fed by a channel of commands with reply channels. OneNote is an
  out-of-process server; a single STA with a message filter (`IMessageFilter`) that retries
  `SERVERCALL_RETRYLATER` for up to 5 seconds avoids `RPC_E_CALL_REJECTED` storms.
- `DATE` parameters are OLE automation dates (days since 1899-12-30, as `f64`) in **local
  time as OneNote reports it**. Convert the `lastModifiedTime` attribute (ISO 8601, UTC `Z`) with
  care; S-8 fixes the exact conversion and granularity. Encapsulate in `ole_date.rs` with tests.
- BSTR inputs can be megabytes (base64 images). Build them with `BSTR::from_wide`; never log them.
- Every call has a wall-clock timeout enforced from the calling side (reply channel timeout →
  the COM thread is considered stuck → provider `Unavailable { code: "onenote-unresponsive" }`
  until the call returns). Defaults: hierarchy 10 s, export 60 s, update 60 s.
- Connection lifecycle: connect lazily; on `RPC_E_DISCONNECTED` / `RPC_S_SERVER_UNAVAILABLE`
  drop the interface pointer and reconnect on next use. Detect "OneNote is running" without
  activating it by checking for the process (`ONENOTE.EXE`) through the existing `Platform`
  process helpers; add `Platform::process_running(name)` if missing.

## 3. Hierarchy model

`onenote/hierarchy.rs` parses the hierarchy XML (quick-xml, already suitable; no DOM needed)
into:

```rust
pub struct Notebook { id, name, nickname, path, color, last_modified }
pub struct SectionGroup { id, name, is_recycle_bin, children }
pub struct Section { id, name, color, encrypted, locked, read_only, all_pages_available,
                     is_in_recycle_bin, is_deleted_pages, last_modified }
pub struct PageEntry { id, name, date_time, last_modified, page_level, order, is_in_recycle_bin }
```

Attribute names are as measured in [spike-results.md](spike-results.md). Parse tolerantly:
unknown attributes are ignored, missing ones take defaults (`readOnly` false,
`areAllPagesAvailable` true, `pageLevel` 1).

Rules:

- Skip section groups with `isRecycleBin="true"`, sections with `isInRecycleBin` or
  `isDeletedPages`, and pages with `isInRecycleBin="true"` (185 such nodes on the planning
  machine).
- `read_only` sections are reported only when the grant admits read-only content (01 D16,
  D22): off by default for a notebook or section-group grant, on by construction when the root
  itself is a read-only section or page. When reported, every page carries
  `access: "read-only"`. When not, they are skipped like recycle-bin content, and the mount
  carries the note `onenote-read-only-not-added` with section and page counts, so the link's
  settings can offer "Add them". They are the majority in school notebooks.
- `all_pages_available == false` → pages listed so far are reported; the mount carries the note
  `onenote-not-downloaded` for that section; the provider calls `SyncHierarchy(sectionId)` once
  per 5 minutes until it flips (01 D18).
- `page_level` and `order` (index among the section's live pages) go into `hierarchy`. The
  Bridge does **not** group pages into boards; the server does (03 §2.5), so grouping has one
  implementation and is tested without OneNote. The Bridge reports a section's pages together,
  in order, in one discovery page where the 500-entry cap allows, so the server never sees half
  a family.
- Skip sections with `encrypted="true"` and `locked="true"`; report them once as a mount note
  (`onenote-section-locked`), never prompt.
- `relative_path` is built from names sanitised with the same function the file provider uses
  for display (`computer_names.rs`), with `/` in names replaced by `∕` so the path stays a path.
- Duplicate titles within a section get ` (n)` in page order; an untitled page is
  "Untitled page" through the copy table the server sends, not hard-coded in Rust.

## 4. Mount selection

`LocalBridgeControl` gains:

- `list_notebooks() -> Vec<NotebookChoice { id, name, groups, sections }>` (starts OneNote in
  the background if needed, D14). Sections carry their top-level pages only on request
  (`list_pages(section_id)`), so the picker stays fast on large notebooks.
- `select_onenote(root_id, root_kind: Notebook | SectionGroup | Section | Page,
  include_read_only: bool)` → creates a grant with
  `GrantKind::OneNote { root_id, root_kind, root_key, label, include_read_only }` in
  `GrantRegistry`. `set_onenote_read_only(grant_id, include)` changes it later from the link's
  settings and triggers a rescan.
  `permits_path` for this grant kind checks that a page's parent chain reaches `root_id`; for a
  `Page` root it also admits the pages that follow the root at a deeper level (its family, 01
  D2), recomputed from the hierarchy at each check, never cached. Picking a sub-page in the
  picker selects its top-level parent and says so.
- Several OneNote grants may overlap (a page, then its section). The Bridge reports a page
  once, under the widest grant that contains and admits it (a notebook grant without read-only
  content does not admit a read-only section linked on its own); the server retires a narrower
  mount only when the wider one admits everything in it (03 §2.5).
- `open_page(resource_id)` → `NavigateTo(pageId, "", false)` (the "Open in OneNote" action).
- `reveal_file` for OneNote resources is the same as `open_page`.
- `open_notebook_link(url)` → `NavigateToUrl(url, false)` for a notebook that is not yet open in
  desktop OneNote (COM cannot list it until it is). The picker shows this as "Don't see your
  notebook? Open it in OneNote first", with a field for the notebook's link. The Bridge accepts
  only `https://` links to `*.sharepoint.com`, `onedrive.live.com`, `1drv.ms` and `onenote:`
  links; anything else is refused. After the call the picker re-lists.

Each `NotebookChoice` carries `location: "cloud" | "this-computer"` (from `path`), the page
count, how many sections and pages are read-only, and whether anything is still downloading, so
the picker can say "1,571 pages · 25 read-only sections (1,203 pages)" and offer the read-only
option before the person chooses.

Grants are per notebook, section group, section or page, never "all of OneNote", matching
folder grants.

`doubleSyncRisk` for a OneNote mount is always false (there is no second sync client to race).

## 5. Change detection

`onenote/poll.rs`, one loop per OneNote mount, registered beside the file watcher in
`bridge-app/src/polling.rs`.

```
every tick:
  if OneNote process not running: state = Dormant; sleep 5 s; continue   (never activates OneNote)
  xml = GetHierarchy(root_id, hsPages, xs2013)
  diff against journal (page id → change token, title, parent, level, order, access, loaded?)
    new page            → queue Upsert(discovery: no hash)
    token changed       → loaded page:   stability.observe(page, token)
                          unloaded page: queue Upsert(discovery: new token)   (no export)
    title/parent/level/order/access changed → queue Upsert with previous_relative_path
    page gone / in bin  → queue Unavailable
  for loaded pages whose token has been unchanged for STABLE_FOR and are due:
    export → hash → if hash != journal hash: queue Upsert(hash, size)
  for server export requests (03 §3), highest priority first, one per tick:
    export → hash → queue Upsert(hash, size); mark loaded
```

A page is **loaded** once it has been exported at the server's request (journal column
`loaded INTEGER`). Only loaded pages are re-exported on change; the other thousand-odd cost one
row in a hierarchy diff. Export requests with reason `open` jump the queue and are served
immediately, not on the next tick; because a person asked, they may start OneNote in the
background if it is closed. Requests with any other reason never start OneNote.

- Tick interval: 2 s while any OneNote window is foreground or a Spectra write was applied in
  the last 60 s; 5 s otherwise; 15 s when the device is on battery saver; values confirmed by S-9.
  Measured cost of one whole-machine hierarchy read (2,834 pages): 372 ms, 725 KB of XML. So
  scope every call to the mount's root, and adapt: the interval is never less than 10 × the last
  call's duration. For mounts over 500 pages, alternate a cheap `hsSections` read (section
  `lastModifiedTime` values; confirm in S-9 that a page edit bumps its section) with page-level
  reads of only the sections that changed.
- If the journal shows the last successful poll was more than an hour ago when OneNote appears
  (OneNote was closed, edits may have arrived from other devices), run one full page-level diff
  first.
- The mount reports `ownerAppSeenAt` (last time OneNote was running during a poll) so the web
  app can say "Last checked while OneNote was open, 3 hours ago" (01 D18).
- `STABLE_FOR` = 3 s without a token change, reusing `StabilityTracker`. OneNote writes
  continuously while someone types, so this is the "finished saving" signal.
- A page that is `isCurrentlyViewed` and whose token keeps changing is reported `locked`
  (meaning "being edited in OneNote") after 10 s so the web app can say "Waiting for OneNote…"
  instead of showing stale content silently; `unlocked` follows when it settles.
- Hash unchanged after export (id or timestamp churn only) → update the journal token, report
  nothing.
- Weekly full verify (`FULL_VERIFY_EVERY_MS`) re-exports every **loaded** page and compares
  hashes, as for files, spread over the hour so OneNote is never saturated.
- `lastModifiedTime` has one-second granularity (measured), so two edits inside one second can
  share a token. The stability window plus hash comparison covers reads. For writes see §7.
- The poll never holds the COM thread for more than one call at a time, so writes interleave.

Journal (`journal.rs`) migration: add `provider TEXT NOT NULL DEFAULT 'file'`,
`change_token TEXT`, `provider_object_id TEXT` (the device-local page id), `loaded INTEGER NOT
NULL DEFAULT 1` (file resources are always loaded), `access TEXT`, with an index on
`(mount_id, provider_object_id)`.

## 6. Export: building the page package

`onenote/package.rs`. Input: page id. Output: bytes + SHA-256.

1. `GetPageContent(pageId, piBasic, xs2013)`. **Not** a binary flag: on a real page the binary
   flags returned the page without its images (spike run 1, S-11). `piBasic` returns the
   complete structure, ink data inline, and a `one:CallbackID` for each other binary.
2. Canonicalise (streaming, no interpretation):
   - Remove attributes `selected`, `isCurrentlyViewed`, `isUnread` wherever they appear.
   - Inline `one:Data` (ink: `InkDrawing`, `InkWord`): base64-decode, SHA-256, store as
     `blobs/<sha256>`, replace the element content with `<spectra:Blob sha256="…" size="…"/>` in
     the namespace `urn:spectra:onenote-package:1`.
   - `one:CallbackID` (images, printouts, inserted-file previews): look the callback id up in the
     Bridge's blob cache (`callbackID → sha256`, on disk, bounded LRU; callback ids name immutable
     binary content, confirm in S-11). On a miss call `GetBinaryPageContent(pageId, callbackID)`,
     decode, hash, store, cache. Replace the `CallbackID` element with `<spectra:Blob sha256
     size callback="…"/>`.
   - A binary OneNote cannot supply (not downloaded from the cloud yet, or any failure) becomes
     `<spectra:Blob unavailable="true" callback="…" code="…"/>`. The object stays in the XML with
     everything else it has (size, OCR text, alt text). The manifest gets `"complete": false`,
     the resource is reported with `availability: "not-downloaded"`, the provider calls
     `SyncHierarchy(pageId)` and re-exports on the next token change or after 60 s, 5 min, 30 min.
   - Sort attributes by qualified name; normalise line endings to `\n`; keep element order and
     all text exactly (CDATA preserved as CDATA).
3. `GetHierarchyParent` chain → `sectionPath`.
4. Write a ZIP with entries in this fixed order, all with timestamp 1980-01-01 and no extra
   fields: `manifest.json`, `page.xml`, then `blobs/*` sorted by name. `page.xml` and
   `manifest.json` deflated at a fixed level; blobs stored (most are already compressed).
5. Hash the ZIP bytes. That is the revision.

`manifest.json`:

```json
{
  "package": "spectra.onenote-page", "version": 1,
  "schema": "xs2013",
  "complete": true,
  "access": "read-write",
  "page": { "title": "…", "pageLevel": 1, "sectionPath": ["Group", "Section"] },
  "blobs": [{ "sha256": "…", "size": 12345, "kind": "image|ink|xps|thumbnail", "format": "png" }]
}
```

Ink blobs are small and numerous (one stroke each, about 430 bytes; 66 to 267 per page
measured). Storing each as its own ZIP entry costs about 100 bytes of overhead per stroke, which
is acceptable up to a few thousand strokes; above 2,000 ink blobs pack them into one entry
`ink.bin` (length-prefixed, in document order) and reference them by index
(`<spectra:Blob pack="ink" index="17" sha256="…"/>`). Decide the threshold once in Phase 7 and
keep it fixed, since it affects the bytes and therefore the revision.

Measured export cost: structure 8 to 45 ms; with binaries 0.3 to 1.2 s for image-heavy pages on
first export, near the structure cost afterwards thanks to the blob cache.

Nothing that changes without a content change may enter the manifest: no export time, no Bridge
version, no device-local ids outside `page.xml`. (Object ids inside `page.xml` are kept; if S-3
shows they churn, they move to a side entry `anchors.json` that is excluded from the lens's
semantic digest but still part of the bytes.)

Determinism test: exporting an untouched page twice, across a OneNote restart, yields identical
bytes. This is a Phase 7 acceptance criterion and a live check.

Size guard: if the package would exceed `MAX_NATIVE_PAYLOAD_BYTES`, report the resource with
`reason: "too-large"` exactly as oversized files are handled today.

## 7. Apply: change-set writes

`onenote/apply.rs`. Input: the change-set package from the lens (05 §7):

```
changeset.json   { version, baseRevision, expectedDigest,
                   steps: [ { id, kind: "update", xmlEntry: "steps/0001.xml" },
                            { id, kind: "delete", objectId: "{…}{…}{B0}" }, … ] }
steps/NNNN.xml   a <one:Page ID="$PAGE"> document containing only the objects of that step
blobs/<sha256>   binaries referenced by <spectra:Blob/> placeholders
```

Algorithm:

1. Resolve the page id from the journal. `inspect` → busy? → `Waiting("onenote-busy")`.
   OneNote not running → start it in the background (measured: 424 ms, no window) because a
   person asked for this write; if it cannot start → `Waiting("onenote-closed")`.
   Refuse before touching OneNote when: the page's section is read-only
   (`Failed("onenote-read-only")`; the server should never have queued it), or the last export
   was incomplete (`Failed("onenote-not-downloaded")`: a change set must not be built on a page
   the Bridge could not fully read).
2. Export the page; hash ≠ `base_revision` → report the fresh export as an external change and
   return `Conflicted`.
3. Read `lastModifiedTime` → `T0`.
4. For each step in order, skipping steps the write journal marks done for this
   `idempotency_key`:
   - `update`: substitute `$PAGE` with the real page id, inline blobs back into `one:Data` as
     base64, call `UpdatePageContent(xml, expected, xs2013, false)`.
   - `delete`: `DeletePageContent(pageId, objectId, expected, false)`.
   - `expected` is `T0` for the first step. After each successful step, read the page's new
     `lastModifiedTime` from a `GetHierarchy(pageId, hsSelf)` call and use it for the next step.
   - Mark the step done in the write journal (SQLite, fsync) before moving on.
5. On `hrLastModifiedDateDidNotMatch`:
   - first step → nothing was applied → export, report, `Conflicted`.
   - later step → the page changed between steps. Re-export, report as external change, return
     `Verified` with the readback: the lens's confirm step will see the digest differ and run the
     normal reconcile, which re-issues whatever did not land. Never loop inside the Bridge.
6. Readback: export → `actual_revision`, bytes. Return `Verified { actual_revision, readback }`.
7. `SyncHierarchy(pageId)` so OneNote uploads the change to the cloud promptly (best effort,
   result ignored).
8. The caller uploads the readback package, then `complete_write_with_claim`.

The lens keeps change sets to as few steps as possible: normally **one** `update` step with all
added and changed objects, followed by deletes. Multiple update steps are used only when the
XML would exceed a size S-9 shows to be safe for one call.

Deletes are one COM call each, and every erased pen stroke is its own object (spike run 1), so
erasing a paragraph of handwriting can mean a hundred deletes. To keep that fast and still
guarded: the first delete of a run carries the real guard; the following deletes in the same run
pass the time read back after the previous one, read with `GetHierarchy(pageId, hsSelf)` (a few
milliseconds). S-9 measures a 200-delete run; the target is under 5 s. If it is slower, S-13
tests the alternative (rewrite the surviving strokes as one multi-stroke drawing and delete
fewer objects).

Guard granularity: the timestamp resolves to one second, so the guard cannot see an edit that
lands in the same second as the Bridge's own read. This is the residual risk of the design. It
is bounded by: (a) the hash precondition taken immediately before the first step; (b) OneNote
replacing only the objects in the change set, so an unseen edit to *another* object survives;
(c) the readback digest, which exposes an unseen edit to the *same* object as a difference, at
which point reconcile runs and nothing is reported as saved that is not. What can still be lost
is a OneNote edit to the same object in the same second as a Spectra write to it; the person
sees Spectra's version and OneNote's page history keeps theirs.

Idempotency across crashes: the write journal row is keyed by `idempotency_key` and stores the
step cursor and the page's `lastModifiedTime` after each step. On restart, if the page's current
time equals the stored one, resume at the cursor; if not, treat as "changed between steps" (5).

Never pass `force = true`. Never delete permanently. Never write to a page whose export shows
`hasFutureContent="true"`.

## 8. Structure requests

`OneNoteProvider::restructure`:

| Kind | Calls | Notes |
| --- | --- | --- |
| `rename` | `UpdatePageContent` with `<one:Page ID><one:Title><one:OE><one:T><![CDATA[…]]></one:T></one:OE></one:Title></one:Page>`, guarded | Title rich formatting is flattened only if the title is changed from Spectra |
| `move` | `UpdateHierarchy` with the family's page elements placed under the target section, in order, levels kept | Refuse cross-notebook. A family moves as a unit or not at all |
| `delete` | `DeleteHierarchy(pageId, T, false)` | Recycle bin |
| `create` (page) | `CreateNewPage(sectionId, npsBlankPageWithTitle)`; record the new page id in the journal under the supplied resource id; then position and level as below; the first change set follows as a normal write with `base_revision` = the export of the blank page | The Bridge reports the blank page's export first so `base_revision` exists server-side |
| `reorder` | `GetHierarchy(sectionId, hsPages)`, rewrite the order of the `one:Page` children, `UpdateHierarchy` | Precondition: the section's page list still matches the one the request was computed from (ids in order); otherwise `conflicted`, and the server recomputes from the fresh report |
| `level` | the same call with `pageLevel` changed | Same precondition |
| `create` / `rename` (section) | `OpenHierarchy(name + ".one", parentId, cftSection)`, `UpdateHierarchy` | |

`reorder`, `level` and positioned `create` are gated by spike S-14. Requests for one section are
applied strictly in order, one at a time, and each is followed by a hierarchy report for that
section so the server's view (and its regrouping, 03 §2.6) never runs ahead of OneNote.

## 9. Testing seam

`trait OneNoteApi` with the calls the provider uses; `ComOneNote` is the real one,
`FakeOneNote` is an in-memory implementation (pages as XML strings, last-modified clock,
injectable errors and delays). All provider logic above the COM thread is tested against the
fake on every platform, including the Mac CI job. The real COM path is exercised by the Windows
fidelity harness (11 §3) and the live checklist.

## 10. Local UI (Tauri)

- Mount list: OneNote mounts show what was linked (notebook, section group, section or page),
  its page count, the direction in plain words ("Both ways", "Follows OneNote"), and state
  ("Up to date", "Waiting for OneNote…", "OneNote is closed", "OneNote is not installed",
  "Still downloading in OneNote").
- "Add" menu: "A folder", "A file", "From OneNote". The picker is a tree: notebooks, section
  groups, sections and (on expanding a section) its top-level pages with their sub-page count.
  Any one of them can be chosen. Password-protected sections are disabled and labelled,
  read-only sections marked "Read-only", page counts, and the "Open it in OneNote first" helper
  (§4). When the chosen notebook or section group contains read-only sections, a checkbox under
  the tree: "Also add read-only sections (25 sections, 1,203 pages)", unchecked unless the
  OneNote settings say otherwise, with one line: "You can't change these in OneNote. In Spectra
  you can add your own notes on top." Choosing a read-only section or page directly needs no
  checkbox. A line above the button summarises the defaults the link will use ("Both ways · as
  you work") with "Change", which opens the OneNote settings (01 D22). One line under the list explains the model in plain words: "Spectra syncs with OneNote
  on this computer. OneNote keeps your other devices up to date."
- "Keep OneNote running in the background" (01 D14, D22) is applied here: the Bridge starts
  OneNote without a window at Bridge start and if it exits, at most once a minute, and stops
  when the option is turned off. The tray says "Keeping OneNote ready". Without it, the status
  says "Last checked while OneNote was open".
- macOS build: the OneNote option is absent, not disabled.
- Tray status aggregates provider states; a OneNote dialog blocking writes surfaces as "OneNote
  is showing a dialog".
- The OneNote provider writes to the rolling sync log the Bridge already keeps (`SyncLogEntry`:
  `scan`, `toSpectra`, `fromSpectra`, `conflict`, `error`, with repeat counts; 15 §7), so its
  states reach the tray and the Devices page without new UI.
- A computer disconnected on purpose (`disconnected_here`) never starts OneNote, even with
  "Keep OneNote running in the background" on.

## 11. Security and privacy

- Device-local OneNote ids and notebook paths stay on the device, like absolute paths today.
  The cloud sees labels, virtual paths and hashes.
- The provider only touches pages under a granted notebook/section; `permits_path` equivalent is
  checked before every export and apply, using a freshly read parent chain, not a cached one.
- The change-set XML is validated in the Bridge for one thing only: its root is `one:Page`, its
  `ID` is the `$PAGE` placeholder, and it contains no `one:Section`, `one:Notebook` or other
  hierarchy elements. This stops a compromised cloud from using a page write to restructure a
  notebook. Size-limit each step.
- Blobs are written only as base64 into XML handed to OneNote; nothing from a change set is
  written to disk outside the Bridge's own cache directory.
- COM activation uses the user's own OneNote; no elevation; no new credentials.

## 12. Build and release

- `Cargo.toml`: `windows` features `Win32_System_Com`, `Win32_System_Ole`,
  `Win32_System_Variant`, `Win32_Foundation` under `[target.'cfg(windows)'.dependencies]`.
- `bridge-desktop.yml`: Windows job runs provider unit tests against the fake and builds the COM
  module; Mac job proves the crate compiles with the provider absent and that
  `availability()` reports `onenote-platform`.
- `bridge-release.yml`: no signing changes. Release notes mention the new permission surface
  (the Bridge talks to OneNote).
- Auto-update compatibility: the first provider Bridge is **0.2.0** (15 §7). A 0.2.0 Bridge
  with a 0.1.x journal runs the journal migration on first start; downgrade is not supported
  and the updater already prevents it. The server detects OneNote support from
  `device.appVersion`, as `bridgeMakesFolders` does for subfolders, and never sends a 0.1.x
  Bridge an `exportRequests` field or a `changeset` write.
- Every Bridge step follows the `bridge` skill: `cargo test` in `bridge/`, the local Windows
  simulation of `bridge-release.yml`, and no `bridge-v*` tag unless Pablo asks.
