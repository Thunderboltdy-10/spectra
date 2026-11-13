# 02 · OneNote reference

Facts the design depends on, with how each was verified. "Docs" means Microsoft Learn was read
during planning. "Sample" means a working open-source tool was read. "Draft schema" means a
third-party copy of the page schema, not Microsoft's file. "Spike" means it must be confirmed on
a running OneNote in Phase 0 before the dependent design is frozen.

## 1. Which OneNote

| App | COM API | Status |
| --- | --- | --- |
| OneNote on Windows (Microsoft 365 / Office desktop, `ONENOTE.EXE`) | Yes | The target. |
| OneNote for Windows 10 (UWP) | No | End of support 14 October 2025; read-only since. Not a target. |
| OneNote for Mac, iPad, Android, web | No local API | Only reachable through Graph, which is out of scope (01 O-3). |

Microsoft documents the COM API as "intended only for OneNote Win32 desktop client solutions"
(Docs). Notebooks stored in OneDrive have no local `.one` files, only a private cache, which is
why the Bridge's file watcher cannot see them.

### Where the content actually lives

Nearly every real notebook is a cloud notebook (OneDrive or SharePoint; on the planning machine
all eight are school SharePoint notebooks). The model to hold in mind:

```
cloud (SharePoint/OneDrive)  ⇄  OneNote desktop's local cache  ⇄  COM API  ⇄  Spectra Bridge
        OneNote's own sync            on this computer
```

- COM reads and writes **the local cache**. OneNote uploads and downloads on its own schedule.
  The Bridge never talks to the cloud copy.
- COM lists only notebooks that are **open in desktop OneNote** on this computer. A notebook
  the person uses only on an iPad or the web does not exist for COM until they open it on the
  desktop once.
- The cache can be partial: a section reports `areAllPagesAvailable="false"` until OneNote has
  downloaded it, and a call can fail with `hrNotYetSynchronized`. `SyncHierarchy(id)` asks
  OneNote to sync a node now.
- Edits from other devices appear to the Bridge as ordinary page changes, but only while desktop
  OneNote is running.
- Content Library sections are `readOnly="true"` for the student (92 of 136 live sections in run 2; 100 of 167
  sections on the planning machine).
- Graph would reach the cloud copy directly, but for school notebooks it needs the school
  tenant's admin consent, and it cannot write ink. See §5 and 01 D1.

How the plan handles each case: 01 D16 to D18.

## 2. COM Application interface (Docs)

ProgID `OneNote.Application`. Signatures as documented:

```
HRESULT GetHierarchy([in] BSTR bstrStartNodeID, [in] HierarchyScope hsScope,
                     [out] BSTR* pbstrHierarchyXmlOut, [in, defaultvalue(xs2013)] XMLSchema xsSchema);
HRESULT UpdateHierarchy([in] BSTR bstrChangesXmlIn, [in, defaultvalue(xsCurrent)] XMLSchema xsSchema);
HRESULT OpenHierarchy([in] BSTR bstrPath, [in] BSTR bstrRelativeToObjectID,
                      [out] BSTR* pbstrObjectID, [in, defaultvalue(cftNone)] CreateFileType cftIfNotExist);
HRESULT DeleteHierarchy([in] BSTR bstrObjectID, [in, defaultvalue(0)] DATE dateExpectedLastModified,
                        [in, defaultvalue(false)] VARIANT_BOOL deletePermanently);
HRESULT CreateNewPage([in] BSTR bstrSectionID, [out] BSTR* pbstrPageID,
                      [in, defaultvalue(npsDefault)] NewPageStyle npsNewPageStyle);
HRESULT GetHierarchyParent([in] BSTR bstrObjectID, [out] BSTR* pbstrParentID);
HRESULT GetPageContent([in] BSTR bstrPageID, [out] BSTR* pbstrPageXmlOut,
                       [in, defaultvalue(piBasic)] PageInfo pageInfoToExport,
                       [in, defaultvalue(xsCurrent)] XMLSchema xsSchema);
HRESULT UpdatePageContent([in] BSTR bstrPageChangesXmlIn, [in, defaultvalue(0)] DATE dateExpectedLastModified,
                          [in, defaultvalue(xsCurrent)] XMLSchema xsSchema, [in, defaultvalue(false)] VARIANT_BOOL force);
HRESULT GetBinaryPageContent([in] BSTR bstrPageID, [in] BSTR bstrCallBackID, [out] BSTR* pbstrBinaryObjectB64Out);
HRESULT DeletePageContent([in] BSTR bstrPageID, [in] BSTR bstrObjectID,
                          [in, defaultvalue(0)] DATE dateExpectedLastModified, [in] VARIANT_BOOL force);
HRESULT NavigateTo([in] BSTR bstrHierarchyObjectID, [in] BSTR bstrObjectID, [in] VARIANT_BOOL fNewWindow);
HRESULT GetHyperlinkToObject([in] BSTR bstrHierarchyID, [in] BSTR bstrPageContentObjectID, [out] BSTR* pbstrHyperlinkOut);
HRESULT GetWebHyperlinkToObject(...same shape...);
HRESULT FindMeta([in] BSTR bstrStartNodeID, [in] BSTR bstrSearchBSTRName, [out] BSTR* pbstrHierarchyXmlOut,
                 [in] VARIANT_BOOL fIncludeUnindexedPages, [in] XMLSchema xsSchema);
HRESULT SyncHierarchy([in] BSTR bstrHierarchyID);
HRESULT Publish([in] BSTR bstrHierarchyID, [in] BSTR bstrTargetFilePath,
                [in, defaultvalue(pfOneNote)] PublishFormat pfPublishFormat, [in] BSTR bstrCLSIDofExporter);
```

Behaviour that the design relies on (Docs):

- **Partial update.** `UpdatePageContent` "does not modify or remove page-level objects that you
  do not specify" and "entirely replaces page-level objects, such as outlines, whose IDs match
  those of the objects you pass". A changed outline must be sent whole. It can "add an outline
  to a page, change the content of an outline, add images, add ink, move content, or modify
  text in outlines".
- **Compare-and-swap.** `dateExpectedLastModified`: if non-zero, OneNote proceeds "only if the
  value matches the actual last-modified time". Failure is `hrLastModifiedDateDidNotMatch`.
- **`force`** on `UpdatePageContent`: update even if the page has unknown data from a future
  OneNote. The Bridge always passes `false`; a page with future content is read-only to Spectra.
- **Schema pinning.** Microsoft recommends naming a schema version (`xs2013`) instead of
  `xsCurrent`. The Bridge always passes `xs2013` (value 2).
- **Deletes.** `DeleteHierarchy(..., deletePermanently = false)` moves to the notebook recycle
  bin. `UpdateHierarchy` cannot delete.
- **Search by Meta.** `FindMeta` returns the hierarchy down to pages that carry a Meta name.
  It needs Windows Search; do not depend on it for correctness, only as an optimisation.
- **Events** (`OnNavigate`, `OnHierarchyChange`): "cannot currently be added in managed code";
  hierarchy changes are batched. Not relied on.

`PageInfo` values: `piBasic` 0, `piBinaryData` 1, `piSelection` 2, `piBinaryDataSelection` 3,
`piFileType` 4, `piBinaryDataFileType` 5, `piSelectionFileType` 6, `piAll` 7.

**Measured (spike run 1): the binary flags can drop objects.** On a page with seven images,
flags 0 and 4 returned all seven `Image` elements (with `CallbackID`), while flags 1, 5 and 7
returned a page with no images at all. So the Bridge reads structure with **`piBasic` (0)**,
which is complete, small and fast (8 to 45 ms), and fetches each binary with
`GetBinaryPageContent(pageId, callbackID)`, skipping blobs it already holds by callback id and
recording the ones OneNote cannot supply. Ink `one:Data` is present inline under `piBasic`
(measured), so ink needs no second call. S-11 pins down the cause.

`HierarchyScope`: `hsSelf` 0, `hsChildren` 1, `hsNotebooks` 2, `hsSections` 3, `hsPages` 4.

Error codes used by the provider (Docs):

| Name | HRESULT | Provider outcome |
| --- | --- | --- |
| `hrMalformedXML`, `hrInvalidXML` | 0x80042000, 0x80042001 | `failed` (lens bug); keep the change set for diagnosis |
| `hrPageDoesNotExist`, `hrSectionDoesNotExist`, `hrObjectDoesNotExist` | 0x80042005, 0x80042004, 0x80042014 | resource `unavailable` or anchor miss → re-export, reconcile |
| `hrInsertingImage`, `hrInsertingInk`, `hrInsertingOutlineText`, `hrInsertingFile` | 0x80042007, 0x80042008, 0x8004200d, 0x80042016 | `failed` with the object named; nothing else in the change set is applied twice (idempotency, 04 §7) |
| `hrSectionReadOnly`, `hrPageReadOnly` | 0x8004200b, 0x8004200c | replica marked read-only; no retries |
| `hrLastModifiedDateDidNotMatch` | 0x80042010 | `waiting` → re-export → reconcile |
| `hrSectionEncryptedAndLocked` | 0x8004201b | section skipped, "locked in OneNote" |
| `hrDisabledByPolicy` | 0x8004201c | provider unavailable, reason shown |
| `hrNotYetSynchronized` | 0x8004201d | `waiting`, retry with backoff |
| `hrLegacySection` | 0x8004201e | read-only |
| `hrFutureContentLoss` | 0x80042022 | read-only page ("made in a newer OneNote") |
| `hrTimeOut` | 0x80042023 | `waiting` |
| `hrRecordingInProgress` | 0x80042024 | `waiting` |
| `hrAppInModalUI` | 0x80042030 | `waiting`, "OneNote is showing a dialog" |
| `RPC_E_CALL_REJECTED`, `RPC_E_SERVERCALL_RETRYLATER`, `RPC_E_DISCONNECTED`, `CO_E_SERVER_EXEC_FAILURE` | standard COM | retry with backoff; reconnect; provider `unavailable` if persistent |

Sample (claude-note, C#/.NET 9): reads with `GetPageContent(pageId, piBinaryDataSelection,
xs2013)`, writes new `one:InkDrawing` elements with `UpdatePageContent(xml, DateTime.MinValue,
xs2013, false)`. It notes that OneNote's `IDispatch` has no usable type info for late binding,
so calls must go through the typed (vtable) interface. Spike S-1 confirms this from Rust.

## 3. Page XML (Draft schema; confirm with S-10 fixtures)

Namespace `http://schemas.microsoft.com/office/onenote/2013/onenote`, prefix `one`.

```
Page   [ID, name, dateTime, lastModifiedTime, pageLevel(1..3), isSubPage, lang, stationeryName,
        isIndexed, hasFutureContent, isCurrentlyViewed, selected, …]
  TagDef*  QuickStyleDef*  XPSFile*  Meta*  MediaPlaylist?  MeetingInfo?  PageSettings?  Title?
  ( Outline | Image | InkDrawing | InsertedFile | MediaFile | FutureObject )*

Title  [showDate, showTime, selected]            → OE+
Outline [objectID, lastModifiedTime, selected, author…]
        → Position? Size? Meta* Indents? OEChildren+
OEChildren [indent] → ( OE | HTMLBlock )+
OE     [objectID, lastModifiedTime, alignment, RTL, quickStyleIndex, spaceBefore/After/Between, collapsed, author…]
        → MediaIndex* Tag* OutlookTask? Meta* List?
          ( Image | Table | InkDrawing | InsertedFile | MediaFile | InkParagraph | FutureObject | (T? InkWord?)* )
          OEChildren* LinkedNote?
T      [lang, style, selected]                   → CDATA text with inline HTML (span style, a href, b/i/u, sub/sup, br)
List   → Bullet[bullet, fontSize, fontColor] | Number[numberSequence, numberFormat, restartNumberingAt, font, …, text]
Table  [objectID, lastModifiedTime, bordersVisible, hasHeaderRow] → Columns?(Column[index,width,isLocked]+) Row+
Row    [objectID, lastModifiedTime] → Cell*
Cell   [objectID, lastModifiedTime, shadingColor] → OEChildren+
Image  [objectID, lastModifiedTime, format(auto|png|emf|jpg), isPrintOut, backgroundImage, hyperlink, alt,
        xpsFileIndex, originalPageNumber]
        → Position? Size? Meta* MediaIndex* Tag* ( File | Data | CallbackID ) OCRData? Preview?
InkDrawing [objectID, lastModifiedTime, isUnclassified, inkOriginX, inkOriginY]
        → Position? Size? Meta* MediaIndex* Tag* ShapeInfo?(AnchorPoint[x,y]*, isLine) ( File | Data | CallbackID )
InkParagraph [x, y, width, height] → InkWord+
InkWord [recognizedText, x, y, width, height, style, inkOriginX, inkOriginY] → ( File | Data | CallbackID | Space | EndOfLine )
InsertedFile [objectID, pathSource, pathCache, preferredName] → Position? Size? Meta* ( Previews | Printout )?
MediaFile    → InsertedFile content + MediaReference?
FutureObject [objectID]
Meta   [name ≤ 256 chars, content ≤ 262,144 chars]
Tag    [index, completed, disabled, creationDate, completionDate]   TagDef [index, name, type, symbol, fontColor, highlightColor]
QuickStyleDef [index, name, font, fontSize, fontColor, highlightColor, bold, italic, …]
PageSettings [RTL, color] → PageSize?(Automatic | Orientation, Dimensions[width,height], Margins) RuleLines?[visible](Horizontal[color,spacing]?, Vertical|Margin)
Position [x, y, z?]     Size [width, height, isSetByUser?]
```

Points that matter:

- **Meta is allowed on** Page, OE, and every page object (Outline, Image, InkDrawing,
  InsertedFile, MediaFile, FutureObject). Not on Title, Table, Row, Cell, InkWord. (Draft
  schema; S-4.)
- **Object ids** are on Outline, OE, Table, Row, Cell, Image, InkDrawing, InsertedFile. Pages use
  `ID`. Ids look like `{GUID}{n}{Bn}` and are assigned by OneNote. New objects are sent without
  an id. Stability is S-3.
- **Units.** Position and Size are in points (72 per inch); the schema does not say so, the
  defaults (612 × 792) imply it. Spectra board units are CSS pixels: `px = pt × 96/72`.
- **Ink** is ISF, base64 in `one:Data`. Handwriting inside an outline appears as `InkWord`
  elements that carry `recognizedText`. Shapes drawn from the Draw tab are `InkDrawing` with
  `ShapeInfo`. Exact coordinate mapping is S-5.
- **Text** in `one:T` is CDATA containing a small HTML subset. Math appears as MathML inside a
  conditional comment in the CDATA. Capture real samples in S-10.
- **Selection attributes** (`selected`, `isCurrentlyViewed`) are volatile and stripped during
  canonicalisation. `piBasic` does not emit selection markup.
- **Measured (spike run 1):** each pen stroke is its own page-level `one:InkDrawing` with
  `objectID`, `lastModifiedTime`, `Position` (x, y, z), `Size` and `Data`. A handwritten page has
  hundreds of them. ISF coordinates are absolute page coordinates in HIMETRIC; `Position`/`Size`
  are the bounding box of the stroke's points in points, without pen width. Full detail in
  [spike-results.md](spike-results.md).

## 4. Ink Serialized Format (ISF)

- Microsoft published the specification under the Open Specification Promise. Reference
  implementations: `MS.Internal.Ink.InkSerializedFormat` in dotnet/wpf (MIT; may be ported with
  attribution), and libisf-qt (LGPL; read to understand, do not copy).
- Structure: a stream of tagged blocks with multi-byte-encoded sizes: GUID table, drawing
  attributes table, stroke descriptor table, metric table, transform table, then strokes. Each
  stroke holds packet arrays (X, Y, optional pressure and others) compressed with either
  bit-packing or adaptive Huffman over second-order deltas. Extended properties are GUID-tagged.
- Default coordinates are HIMETRIC (0.01 mm). WPF exposes them as device-independent pixels.
- Drawing attributes carry colour, width, height, pen tip (ellipse or rectangle), transparency,
  raster operation (highlighter = `MaskPen`), fit-to-curve, ignore-pressure.
- Oracle available on any Windows machine without OneNote: `System.Windows.Ink.StrokeCollection`
  (PresentationCore) loads and saves ISF from PowerShell, which the fidelity harness already
  uses for Office. WinRT `InkStrokeContainer.SaveAsync(stream, InkPersistenceFormat.Isf)` is the
  second oracle and the Bridge-side fallback encoder.

## 5. Microsoft Graph OneNote API (reference only; out of scope, 01 O-3)

- App-only authentication was retired 31 March 2025. Delegated tokens only. (Docs)
- Page content is HTML with absolute positioning (`data-absolute-enabled`), PATCH by element id.
- Ink: `GET …/pages/{id}/content?includeinkML=true` on the beta endpoint returns InkML in a
  multipart response; ink can be supplied when *creating* a page; PATCH with InkML was not
  supported when last documented. Re-verify if this is ever reconsidered.
- Limits are not published; throttling returns 429. Sections have a page-count limit.

## 6. Sources read during planning

- learn.microsoft.com/office/client-developer/onenote/application-interface-onenote
- learn.microsoft.com/office/client-developer/onenote/enumerations-onenote-developer-reference
- learn.microsoft.com/office/client-developer/onenote/error-codes-onenote
- learn.microsoft.com/office/client-developer/onenote/onenote-developer-reference
- github.com/ayapi/claude-note (reads and writes OneNote ink through COM with WPF ISF)
- github.com/idvorkin/onom (`OneNoteObjectModel/onenote.xsd`, draft page schema)
- learn.microsoft.com/graph/integrate-with-onenote and Message Center MC1011142 (app-only retirement)
- devblogs.microsoft.com/microsoft365dev/onenote-ink-beta-apis
- support.microsoft.com "What is happening to OneNote for Windows 10"
- github.com/blu-base/libisf-qt, en.wikipedia.org/wiki/Ink_Serialized_Format

The implementing agent should obtain Microsoft's own `0336.OneNoteApplication_2013.xsd` (it
ships with the OneNote developer download and is mirrored in several add-in repositories),
commit it under `fixtures/onenote/schema/`, and validate every generated change set against it
in tests.
