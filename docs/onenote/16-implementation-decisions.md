# 16 · Implementation decisions

Where the implementation departs from files 01–15, and why. Each entry overrides the file it
names. Measurements behind them are in [spike-results.md](spike-results.md) run 3.

## 1. A family is one resource

03 §2.5 binds a board to one replica per page (`part`). Implemented instead: **a page family is
one resource, one replica and one native payload**. The family package (04 §6, extended) holds
every page of the family; the board's pages are the family's pages.

Why:

- Every server mechanism built since the plan (server outbox, `replicaProjectionBases`,
  `bridgeWriteBases`, `waitingForDisk`, twins, discovery digests) assumes one native thing per
  work. Parts would have touched each of them. A family package touches none of them.
- Families are small: median 1 page, 99th percentile 13, largest 18 (run 2). One package per
  family costs little more than one per page.
- The Bridge caches page exports and binaries, so re-exporting a family after one page changed
  reads only that page from OneNote.
- A change set can span pages, and adding, removing and re-ordering pages inside a family are
  change-set steps, so one write keeps a board and its pages consistent.

Consequences:

- Resource id = `lr_` + hash of (`rootKey`, root page id). `relativePath` =
  `Section group/Section/Root title.onepage`. The change token is a hash of each member's id,
  `lastModifiedTime`, level and title, read from the hierarchy without opening any page.
- Promoting or demoting a root in OneNote changes which family pages belong to. The old
  resource reports `unavailable`, the new or grown family reports `upsert`. The board that
  loses its root keeps its Spectra content and becomes an unlinked board. Moving board pages
  between boards (03 §2.6 `boards.movePages`) is not built.
- `part` is not added anywhere. `open`, `materialize`, `reconcile` act on the whole family.

## 2. Package and change-set formats

Family package (`bridge-core/src/onenote/package.rs`), a ZIP written by hand so the bytes depend
on the content only (fixed 1980-01-01 time, no extra fields, fixed entry order):

```
manifest.json   { package: "spectra.onenote-family", version: 1, schema, complete, access,
                  title, pages: [{ entry, level, title }], blobs: [{ sha256, size, kind, format }] }
pages/001.xml   canonical page XML (attributes sorted, volatile attributes removed)
blobs/<sha256>  ink, images and files, deduplicated across pages
```

- Binary content is `<spectra:Blob sha256 size/>` inside the element that held it. Callback ids
  never enter the package (they are device facts and may change).
- A binary OneNote does not have on this computer is `<spectra:Blob unavailable="true"
  code="not-downloaded"/>` and `complete` is false. **Writes are still allowed** on an
  incomplete family (run 3: cloud images are never local until viewed). A change set never
  carries an object it did not change, and the Bridge refuses a step that references bytes the
  change set does not include.
- Ink is not packed into `ink.bin`: every stroke is its own blob. Fixed for version 1.

Change set (`apply.rs`):

```
changeset.json  { package: "spectra.onenote-changeset", version: 1, baseRevision, expectedDigest,
                  steps: [
                    { id, kind: "update", page, entry: "steps/0001.xml" },
                    { id, kind: "delete", page, objectId },
                    { id, kind: "create-page", key, after, level },
                    { id, kind: "delete-page", page } ] }
```

`page` is the page's index in the base package, or the `key` of a page created earlier in the
same change set. The base revision is checked before the first step, so indexes are exactly the
pages the lens saw. Steps run in order and each completed step is journaled with its result, so a
retried write never repeats one.

## 3. The guard is UTC

`UpdatePageContent` / `DeletePageContent` compare the expected time with the page's
`lastModifiedTime` as a **UTC** OLE date (run 3). Read the guard from `GetPageContent` with
`piBasic`. A live scratch-page check found that `GetHierarchy(pageId, hsSelf)` can report an
older time and cause OneNote to reject the write even when the page has settled.

## 4. Capability gate, not a protocol version

03 §6 moves the protocol to 1.1 and gates on server capabilities. Implemented instead: the Bridge
reports what it can do (`providers: ["onenote"]` with availability and reason) in its health
report and mount registration; the web app offers OneNote only when the device reports it.
Nothing new is ever sent to a Bridge that did not report it, so older Bridges are unaffected.

## 5. Export on demand without new replica states

01 D17 holds: families are discovered without a payload and exported when needed. Discovery
reports a family with no hash, exactly as an Office file the server has not yet asked for. A
family is exported when someone opens it in Spectra (`exportRequestedAt` on its replica, set by
the client and delivered through the Bridge's work signal), and again when it changes within 20
minutes of a visit; an open board asks every two minutes. Otherwise its content stays on the
computer, whatever the account's storage choice. The server holds older Bridges, which export
the 30 most recent families, to the same rule (`contentWantedAt` in `bridgeSync.ts`).

## 6. Removed lines are deleted by name

An outline update keeps each surviving paragraph's `objectID` and leaves out the removed ones.
Whether `UpdatePageContent` drops a paragraph it is not sent has not been settled on a real page,
so the change set does not depend on it: every removed paragraph also gets its own `delete` step
(outermost only, since its children go with it). The Bridge treats a delete of something already
gone as done, so the step is harmless when OneNote did drop it.

## 7. Choosing notebooks on the Devices page

The Devices page asks this computer's Bridge for the notebooks open in OneNote
(`/v1/onenote/notebooks`) and starts syncing one with `/v1/onenote/select`; a shared notebook
opens from its OneDrive or SharePoint link (`/v1/onenote/open-link`, checked on both sides).
Notebook ids stay between the page and the Bridge over localhost; the cloud sees only the grant.
The offer appears only when the Bridge's status reports `onenote.available`, and a Bridge that
predates these routes answers 404, which reads as "Update Spectra for desktop". A OneNote mount
whose OneNote is closed reads as offline ("OneNote is closed"), not as a problem, and a notebook
is never offered as a place to put new files.

## 8. Labs to check the surfaces without an account

Two development-only pages (`src/app/dev/*`, not served in production, and let through the proxy
only outside production) show the OneNote surfaces with nothing behind them:

- `/dev/board`: a two-page notebook board, one page writable and one shared read-only page with a
  "My notes" layer, to draw, highlight, erase and undo in ink, in light and dark.
- `/dev/notebooks`: the Devices notebook picker against a pretend Bridge (`OnenoteNotebooks`
  takes a `bridge`), with OneNote open, closed, empty, slow or outdated.

Ink written by Spectra AI draws itself in the order it was written: each stroke starts from rest
and settles as the pen lifts (280 ms, ease-in-out), and the next starts 110 ms later, capped at
the 24th stroke so a long drawing still finishes in under three seconds.
