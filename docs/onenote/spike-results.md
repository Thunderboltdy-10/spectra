# Spike results

Measured facts from a real machine. Each entry says what was run and what it showed. Anything
here overrides an assumption elsewhere in this folder; where it did, the other file has already
been corrected.

## Run 1 · planning session, 13 November 2026

Machine: Windows 11, Microsoft 365 OneNote desktop (`ONENOTE.EXE` under `Office16`), eight school
notebooks, all stored in SharePoint/OneDrive (no local `.one` notebooks). Everything below was
read-only: `GetHierarchy` and `GetPageContent` from PowerShell through the version 15 interop
assembly, plus WPF `StrokeCollection` to decode ink. Nothing was written to OneNote and no page
text was recorded.

### COM registration and start-up (S-1 partly, S-2 partly)

| Fact | Value |
| --- | --- |
| ProgID → CLSID | `OneNote.Application` → `{DC67E480-C3CB-49F8-8232-60B0C2056C8E}`, current version `OneNote.Application.15` |
| Type library | `{0EA692EE-BB50-4E3C-AEF0-356D91732725}` |
| Interop assemblies in the GAC | 12.0 and 15.0 |
| OneNote not running → COM activation | 424 ms, process started with **no window** (`MainWindowHandle = 0`) |
| `GetHierarchy("", hsPages, xs2013)` over 8 notebooks, 167 sections, 2,834 pages | 372 ms, 725,000 characters |

Still open for S-1: calling through the vtable from Rust. Still open for S-2: behaviour when
signed out, during an Office update, and with a modal dialog.

### Hierarchy shape

- Attributes seen. Notebook: `ID, name, nickname, path, color, lastModifiedTime, isUnread`.
  Section group: `ID, name, path, lastModifiedTime, isUnread, isRecycleBin`. Section: `ID, name,
  path, color, lastModifiedTime, isUnread, readOnly, isInRecycleBin, isDeletedPages,
  areAllPagesAvailable`. Page: `ID, name, dateTime, lastModifiedTime, pageLevel, isUnread,
  isInRecycleBin`.
- Notebook `path` is an `https://…sharepoint.com/…` URL for cloud notebooks. This is the stable
  identity to hash for `rootKey`.
- `lastModifiedTime` has **one-second** granularity (`…:34.000Z`).
- **100 of 167 sections are `readOnly="true"`** (run 2 breaks this down and corrects the reading). These are Class Notebook sections owned by
  teachers (content library and the like). Read-only is the common case, not an edge case.
- **2 sections have `areAllPagesAvailable="false"`**: OneNote has not downloaded all their pages
  from the cloud yet.
- 185 hierarchy nodes are in recycle bins and must be filtered.
- **Sub-pages are the norm:** page levels 1 / 2 / 3 = 1,120 / 1,380 / 334. Page hierarchy must be
  shown, not just preserved.
- Largest notebook: 1,571 live pages. Eager export of everything is not acceptable.

### Page content

Six most recently modified pages of the largest notebook:

| Page | piBasic | Binary export | Objects |
| --- | --- | --- | --- |
| 1 | 45 ms, 65 K chars | 301 ms | 66 `InkDrawing`, 1 outline |
| 2 | 30 ms, 207 K chars | 1,125 ms | 267 `InkDrawing`, 2 outlines |
| 3, 4 | 11 ms, 99 K chars | see below | 7 images with OCR, 1 outline |
| 6 | 19 ms, 60 K chars | 453 ms | 106 `InkDrawing`, 3 images with OCR, 1 outline |

- `GetPageContent` is **byte-stable** across two consecutive calls for every page tested.
- Outline attributes: `objectID, lastModifiedTime, author, authorInitials, lastModifiedBy,
  lastModifiedByInitials`. OE adds `creationTime, alignment, quickStyleIndex, style,
  authorResolutionID, lastModifiedByResolutionID`.
- Object id shape: `{GUID}{n}{Bn}`. Page id: `{GUID}{1}{long token}`.
- Image children: `Size, Data, OCRData` (images inside outlines have no `Position`).

### PageInfo flags do not behave as documented for binary content (new S-11)

On page 3 (seven images):

| Flag | Result |
| --- | --- |
| `piBasic` (0), `piFileType` (4) | 99 K chars: 7 `Image` elements with `CallbackID` and OCR data |
| `piBinaryData` (1), `piBinaryDataFileType` (5), `piAll` (7) | 2.5 K chars: **the images are absent entirely** |

So an export with inline binary data can silently omit objects (most likely images whose bytes
are not in the local cache, or printout images). **Consequence, already applied to 04 §6:** the
export always uses `piBasic` for the complete structure and fetches every binary by
`GetBinaryPageContent(pageId, callbackID)`, recording any blob that cannot be fetched as
*unavailable* instead of dropping the object. S-11 must determine why the objects vanish and
which HRESULT `GetBinaryPageContent` returns for them.

### Ink (S-5 read side, S-7 partly)

Decoded with WPF `StrokeCollection`:

- **Every pen stroke is its own `one:InkDrawing`.** 66 drawings = 66 strokes; each ISF blob holds
  exactly one stroke, about 430 bytes, about 74 points. Each has its own `Position z`.
- `InkDrawing` carries only `objectID, lastModifiedTime` and children `Position, Size, Data` (no
  `inkOriginX/Y`, no `ShapeInfo`, no author) on these pages.
- **ISF coordinates are absolute page coordinates.** WPF bounds in DIPs × 0.75, corrected by half
  the pen width, equal the XML `Position` in points to within 0.6 pt, on all six strokes checked.
  `Size` is the bounding box of the stroke's points without pen thickness.
- Stroke packets carry five properties: X, Y, NormalPressure, and two more (tilt/orientation or
  timing; identify in S-7). Pressure varies per point (0.07 to 0.6 observed).
- Drawing attributes seen: colour `#FF000000`, width = height = 1.89 DIP, ellipse tip,
  `FitToCurve = false`, `IgnorePressure = false`, not highlighter.
- Each stroke has 7 extended properties and the collection has 1. OneNote stores its own
  metadata there, which makes it more likely that a Spectra property would survive (S-6).
- One page of 66 strokes = 4,864 points = 28 KB of ISF. Packed at 2 to 3 bytes per point that is
  about 13 KB in a board. A dense page of 2,000 strokes is about 150,000 points, about 400 KB
  packed, which is why sealing (06 §6) exists.

Still open for S-5: the write side (what OneNote does with `Position`/`Size` that disagree with
the ISF's own coordinates, and whether it accepts a multi-stroke drawing).

### What this run changed in the plan

1. Ink objects map to **strokes**, not to ink groups. The lens groups strokes into ink nodes and
   keeps a stroke-level anchor map (05 §3.4, §5).
2. Export fetches binaries by callback id and reports unavailable blobs (04 §6).
3. Read-only pages are a first-class state: they sync one way, and a person's additions stay in
   Spectra as their own layer (01 D16).
4. Pages are discovered cheaply and exported on demand (01 D17, 04 §5).
5. Cloud availability (`areAllPagesAvailable`, not-yet-synchronised pages) is a truthful state,
   and the Bridge asks OneNote to sync before it gives up (01 D18, 04 §5).
6. Page hierarchy (sub-pages) matters: superseded by run 2, where a page and its sub-pages
   become one board (01 D2).

## Run 2 · read-only, during planning round 2

One `GetHierarchy("", hsPages, xs2013)` call; counts only, no names or content recorded. Script:
kept out of the repository (it is a 90-line PowerShell walk of the hierarchy XML; the harness
in 11 §3 supersedes it).

**Why so much is read-only.** Live sections (recycle bin excluded): 136, of which 92 read-only.

| Where | Read-only sections | Pages | Writable sections | Pages |
| --- | --- | --- | --- | --- |
| Content Library section groups | 73 | 1,745 | 0 | 0 |
| Top-level sections of a notebook | 18 | 156 | 0 | 0 |
| Collaboration Space | 0 | 0 | 6 | 7 |
| Other section groups (the person's own) | 1 | 1 | 38 | 771 |

So the read-only content is the teachers' Content Library, by OneNote's design, and it holds
more than twice as many pages as the writable part. Notebook elements carry no `readOnly`
attribute; the flag is per section. No section is `locked` or `encrypted`. Two sections are not
fully downloaded. The earlier figure "100 of 167" included 8 read-only recycle-bin sections and
23 other recycle-bin sections.

**Page families** (a top-level page plus the deeper pages that follow it), live sections:

| Measure | Value |
| --- | --- |
| Families | 1,022 |
| Single-page families | 522 |
| Median / 90th / 99th percentile size | 1 / 7 / 13 pages |
| Largest | 18 pages |
| Sections that begin with a sub-page | 0 |

**Changed in the plan:** a page and its sub-pages are one board with several pages; the sync
unit stays the page (01 D2, D19). Read-only handling is treated as a main feature, with "Copy to
my section" behind S-15 (01 D16). A board of 18 pages is well inside every budget.

## Run 3 · to be done by the implementing agent (Phase 0)

Use a **scratch notebook** created for the purpose for every write test. Pablo's real notebooks
(for example the maths and English ones) are for read-side testing and for the final supervised
write tests in 11 §6 only. Record each remaining spike here in the same format.
