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
`lastModifiedTime` as a **UTC** OLE date (run 3). After each step the next guard is re-read with
`GetHierarchy(pageId, hsSelf)`.

## 4. Capability gate, not a protocol version

03 §6 moves the protocol to 1.1 and gates on server capabilities. Implemented instead: the Bridge
reports what it can do (`providers: ["onenote"]` with availability and reason) in its health
report and mount registration; the web app offers OneNote only when the device reports it.
Nothing new is ever sent to a Bridge that did not report it, so older Bridges are unaffected.

## 5. Export on demand without new replica states

01 D17 holds: families are discovered without a payload and exported when needed. Discovery
reports a family with no hash, exactly as an Office file the server has not yet asked for. A
family is exported when it is **loaded** (exported before, so it is live content), when it is
among the 30 most recently modified families of the mount, or when someone opens it in Spectra
(`exportRequestedAt` on its replica, set by the client and delivered through the Bridge's work
signal).
