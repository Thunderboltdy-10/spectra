# 10 · Surfaces, copy and documentation

Everything a person sees outside the canvas. Copy rules apply throughout: never "artifact",
never a schema key or enum, sentence case, no em dashes, `npm run check:copy` passes.

## 1. Words

One vocabulary, used everywhere:

| Thing | Word |
| --- | --- |
| The work type | Board (existing word; keep "Whiteboard" only where the product already shows it as the type name, and do not introduce a third) |
| A board linked to OneNote | "OneNote page" in the library's kind column ("OneNote page · 6 pages" when it has sub-pages); the board's title is the top page's title |
| The pages inside it | Pages; a page under another is a "sub-page", as in OneNote |
| Sync direction, in settings | "Both ways", "Follow OneNote", "Send when I choose"; never the stored keys |
| OneNote notebook / section / section group | Notebook / Section / Section group; in the library they are folders and are called folders only in generic folder UI |
| Ink object | Ink |
| Note container | Note |
| Spectra-only layer on a read-only page | My notes |
| The Bridge provider | never named; say "OneNote on this computer" |

## 2. Status

`bridge/status.ts`, `bridge/humanize.ts`, `components/artifact-status-control.tsx`,
`organization/library-organizer.tsx`. Today these say "Waiting for Office" and take an
`application` argument defaulting to "Office". Make the application name come from the native
format registry (`ownerApp.name`, 03 §1) at every call site, then add the OneNote states:

| State | Label | Detail |
| --- | --- | --- |
| Synced | Up to date | "Matches OneNote on this computer." |
| Write queued, Bridge offline | Queued | "Saves to OneNote when this computer is back online." |
| Write applied, awaiting confirm | Saving… | "Saving to OneNote." |
| Confirmed | Saved | "Saved to OneNote on this computer. OneNote syncs it to your other devices." (shown once per session, then just "Saved to OneNote.") |
| `onenote-busy` | Waiting for OneNote | "OneNote is busy with this page. It saves here once OneNote is done." |
| `onenote-closed`, nothing queued | Up to date as of <time> | "OneNote is closed. Changes made elsewhere appear after you open it." |
| `onenote-closed`, write queued | Waiting for OneNote | "Open OneNote on this computer to finish saving." + action "Open OneNote" |
| Dialog blocking | Waiting for OneNote | "OneNote is showing a message. Answer it to continue." |
| `not-downloaded` (section) | Still downloading | "OneNote has not finished downloading this section." |
| `not-downloaded` (binary) | Partly loaded | "Some pictures are still downloading in OneNote. Editing turns on when they arrive." |
| Not loaded yet | Not loaded yet | "Open it to load it from OneNote." |
| Loading on open | Loading from OneNote… | |
| Read-only (OneNote says so) | Read-only in OneNote | "Your notes stay in Spectra." + action "Copy to my section" when possible |
| Read-only (chosen: follow only) | Follows OneNote | "Changes here stay in Spectra." + action "Sync both ways" |
| Changes held (`timing` manual) | 3 changes not sent | "Send to OneNote when you are ready." + action "Send now" |
| Not in OneNote (placed where OneNote cannot hold a page) | Only in Spectra | "OneNote pages live inside a section." + action "Choose a section" |
| Page moved to another board in OneNote | This page moved | "It is now part of <board>." + action "Open" |
| Base changed under "My notes" | The page underneath changed | action "See what changed" |
| `onenote-future-content` | Read-only here | "This page has content from a newer OneNote. Open it in OneNote to edit." |
| `onenote-section-locked` | Locked in OneNote | "This section is password protected. Unlock it in OneNote." |
| `onenote-unavailable` (not installed / wrong platform) | Not available on this computer | "OneNote sync needs OneNote for Windows." |
| Conflict | Edit conflict | existing: "Both copies changed. Nothing was overwritten." |
| Readback differed | Saved, with changes | "OneNote adjusted what was saved. See what changed." → receipt |
| `onenote-changeset-invalid`, other failures | Couldn't save to OneNote | `humanizeNativeError` wording: "Spectra saved your edit. The OneNote page on this computer could not be updated." |

A board's status is the most urgent state among its pages, named with the page when it is not
page 1 ("Waiting for OneNote · Cross product"); the Pages panel shows each page's own.

`humanizeNativeError` and the replica-state words stay the single source; no component builds
its own sentence. Add a unit test that every `errorCode` in 03 §4.3 has copy.

## 3. Bridge app and onboarding

- Tauri UI: 04 §10. Add-menu entry "From OneNote"; the picker (notebook, section group,
  section, or a page with its sub-pages); the option "Also add read-only sections (N sections,
  M pages)", off by default (01 D16); per-mount state.
- Web "Devices" / Bridge settings (`bridge/bridge-discovery-mount.tsx`, `mount-selection.ts`,
  `file-storage-controls.tsx`, `settings/ui/settings-application.tsx`): OneNote mounts appear
  beside folders with what was linked, counts ("1,571 pages, 212 loaded"), the read-only
  count, last checked time, and controls: "Read-only sections: Not added (25) · Add them" or
  "Added · Remove them", "Load pages only when I open them" (default from the OneNote
  settings),
  "Stop syncing" (removes the mount, keeps the boards in Spectra as ordinary boards with their
  content as last loaded; pages never loaded disappear from the library).
- **Sync settings** (new, for every linked source: folders, files, OneNote). One panel,
  reachable from the mount, from a synced folder and from a single work, showing the effective
  policy and where it comes from ("Set on this notebook", "From your OneNote settings"), with four plain questions backed by
  the existing policy engine (03 §8):

  | Question | Choices | Field |
  | --- | --- | --- |
  | Which way do changes go? | Both ways (default) · Follow OneNote · Spectra leads | `contentDirection` |
  | Do pages, folders and names follow? | Both ways (default for new links, 01 D22) · Only from OneNote · Only to OneNote · Keep them separate · Ask me | `structure` |
  | What about new things in OneNote? | Add them (default) · Ask me · Only what I pick | `discovery` |
  | When are my changes sent? | As I work (default) · When I close or save · When I choose | `timing` |

  The words "OneNote" come from `nativeSideName(provider)`; for a folder mount the same panel
  reads "this computer". Deleting on the other side always asks, whatever is chosen. The
  existing three storage choices and "Read, don't change" stay as the simple front; this panel
  is "More options" behind them, and choosing a combination that matches a preset shows the
  preset's name. Each change goes through `syncPolicy.override` / `patchItems` / `revert`
  (already audited in `syncPolicyChanges`).
- **Settings per app** (new, 01 D22). Settings → "Apps and sync"
  (`settings/ui/settings-application.tsx`): one card per app, Word, Excel, PowerPoint, OneNote,
  each with the app's icon and:
  - the four questions above, showing that app's defaults;
  - the app's own options (the table in 01 D22), in plain words;
  - "Reset to defaults";
  - when some links have their own settings, "3 links use their own settings" with "Use these for
    all" (reverts those mount rows through `syncPolicy.revert`, after one confirmation that names
    them).
  Before a change is saved, one line under the card says what it touches: "Applies to 4 links
  and to new ones. 1 link has its own settings." The OneNote card appears on Windows with a 1.1
  Bridge; elsewhere it reads "Needs Spectra Bridge on Windows". The link picker and the add-file
  sheet each show a one-line summary of the defaults they will use with "Change", so a new link
  never surprises.
- First-run explanation in the picker (three lines, no modal): what syncs, that it works
  through OneNote on this computer, that read-only sections are added only when chosen and stay
  read-only.
- `availability.ts` / `use-bridge.ts`: surface `providers[]` from `LocalBridgeStatus` (03 §6) so
  the web app can explain why the OneNote option is absent (Mac, OneNote not installed, old
  Bridge: "Update Spectra Bridge to sync OneNote").

## 4. Library

`docs/design/LIBRARY.md`, `organization/library-organizer.tsx`, `bridge/library-sync-strip.tsx`,
`bridge/resource-surface.tsx`, `components/work-card.tsx`.

- A linked notebook is a folder tree: notebook → section groups → sections → boards. A linked
  section group or section is its own folder, placed where the person chose, with no notebook
  folder forced above it. A single linked page is just a board, wherever the person put it.
- **A page and its sub-pages are one board** (01 D2). The card shows the top page's title, a
  page count when there is more than one ("6 pages"), and the first page's thumbnail. Sub-pages
  are not listed in the library; they are the board's pages.
- Boards in a section folder can be sorted in OneNote's order ("OneNote order", the default for
  these folders) as well as the usual orders. Implement it as a property of the listing ("this
  folder has a native order", from `hierarchy.order` of each board's top page), not as a OneNote
  special case.
- Cards: a board whose first page is loaded shows a thumbnail from the static renderer; otherwise
  the OneNote page glyph with the title and "Not loaded yet". No fake thumbnails.
- Section colour from OneNote tints the folder icon (existing folder colour mechanism if there
  is one; otherwise skip rather than invent).
- Badges: read-only lock (when every page is read-only; a mixed board shows none on the card),
  conflict, waiting, "changes not sent". Reuse the existing sync badge components.
- Search: loaded pages are fully searchable and a hit opens the board at that page; not-loaded
  pages are found by title only, and the result says "Open to load".
- Large notebooks: the tree and lists must be virtualised (verify the organizer already
  virtualises; the 1,571-page notebook, about 600 boards, is the test).
- Placement is free (03 §2.5). Moving a board between two synced section folders moves the pages
  in OneNote (subject to the structure setting). Moving it anywhere else keeps the link and
  moves nothing in OneNote; the card keeps its OneNote mark. A board put directly in a notebook
  or section-group folder shows "Only in Spectra" with "Choose a section".
- Renaming and deleting → structure requests (03 §5). Deleting a linked board asks: "Delete
  these 6 pages in OneNote too? They go to the OneNote recycle bin." with "Only remove from
  Spectra" as the other choice.
- Creating: "New board" inside a section folder creates the page in OneNote when structure
  flows that way (the default); the new-board sheet says so in one line and offers "Keep it only
  in Spectra".
- A board retired because its pages joined another board in OneNote (03 §2.6) leaves the library;
  opening an old link to it opens the board that now holds its pages, at that page, with a
  one-time note "These pages are now part of <board>".

## 5. Inside the studio

- Header: the OneNote mark beside the title for linked boards; the status control (§2); "Open
  in OneNote" (calls `open_page` through the local Bridge; hidden when the Bridge is not on
  this computer).
- Save receipt (`NativeSaveReceipt`, change-set variant): plain summary ("Added 2 notes and
  14 ink strokes. Changed 1 note. Shapes were saved as ink."), then the list of downgrades and
  anything OneNote adjusted. Reuse the Office receipt surface; add the change-set branch.
- Pages panel on a linked board: the OneNote page and its sub-pages (07 §6). "Add page" adds a
  sub-page in OneNote.
- Unlinking: "Keep as a Spectra board" detaches every page's replica; the OneNote pages are
  left as they are.
- Linking an existing board: "Send to OneNote…" picks a section in a granted notebook, creates
  one page per board page (page 1 as the top page, the others as its sub-pages), and lists what
  will be represented as ink or kept only in Spectra before the first write (from
  `lens.capabilities` and the fidelity table, 05 §4).

## 6. Import, export, share, history

| Surface | Change |
| --- | --- |
| Export (`whiteboard/io.ts`, export menu) | PNG, SVG, PDF through the static renderer, ink included. `.one` export is not offered (no writer). The registry's `exportable: false` for `onenote` keeps it out of "Download as" |
| Import | Images, SVG, existing board formats as today. Importing a `.one` file directly is not offered; OneNote content arrives through the Bridge. Say this in help copy |
| Spectra package (`lenses/spectra-package.ts`) | Whiteboard schema version bump; packages include referenced ink chunks; older whiteboard packages are refused (01 D21) |
| Public share (`pages/public-share-shell.tsx`) | Renders through `board-view` with the static renderer first paint; ink visible; embeds follow existing share rules; native read-only layers render like anything else. Verify a shared board never exposes notebook or section names beyond the board's own title |
| History (`components/history/readable-version.ts`) | Readable diffs for boards: "Added 14 ink strokes", "Edited note 'Dot product…'", "Moved 3 things", "OneNote changed this page" for native commits. Version thumbnails from the static renderer |
| Embeds (`artifact-embed*.tsx`, `shared/artifact-embed-placement.ts`) | A board embedded elsewhere uses the static face; ink draws. An embed **on** a board is 07 §3.6 |
| Work cards / previews (`artifacts/work-preview.ts`, `work-card.tsx`) | Static renderer thumbnails |
| Blueprints (`artifacts/blueprint-catalog.ts`, `artifact-blueprint-sheet.tsx`) | Existing board blueprints are rewritten in the new model; add "Notes page" (ruled) and "Graph paper" blueprints that set `settings.ruleLines` |
| Widgets (`widgets/widget-artifact.ts`), references (`references/registry.ts`, `use-add-reference.ts`), sources (`sources/work-source-contracts.ts`) | Compile against W2 helpers (`nodePlainText`, `boardPlainText`); references can point at a node id |
| Capabilities IR (`capabilities/studios.ts`) | Regenerate for the new tools; `check:capabilities` |
| Calendar, tasks, other apps | No change |

## 7. Motion, icons, tokens

- `docs/design/MOTION.md`: add the pen cursor, stroke reveal, ink fade on erase, camera follow
  ease, "changed elsewhere" for native updates. Respect reduced motion: reveals become a single
  fade, the camera jumps.
- `docs/design/ICONS.md`: pen, highlighter, eraser, lasso, table, layers, OneNote page glyph
  (a neutral page-with-tab drawing, not Microsoft's logo; the word "OneNote" carries the
  meaning), cursor glyphs for pen/highlighter/eraser.
- Ink palette tokens (06 §2.2) and page rule-line colours go through the token system so
  `check:design-tokens` passes; each ink token has light and dark values and a fixed RGB for
  export and for OneNote (05 §7).
- Dark theme: OneNote ink that is pure black is shown with the theme's ink-black token (near
  white on dark), as OneNote's own dark mode does; the stored colour is unchanged. Other
  explicit colours are shown as they are.

## 8. Documentation to update (same change as the code it describes)

| File | What |
| --- | --- |
| `docs/design/EDITORS.md` | Board engine architecture summary; table and image blocks in the shared rich-content model (version 3); one editor instance rule |
| `docs/design/LIBRARY.md` | Native order; boards with pages; not-loaded items; free placement of linked boards |
| `docs/design/SHELL.md` or the settings design doc | The sync settings panel (§3), shared by folders and OneNote |
| `docs/design/MOTION.md`, `ICONS.md`, `LANGUAGE.md` | §7, §1, §2 |
| `docs/ai/HARNESS.md` | 09 §10 |
| `docs/TESTING.md` | New sections: OneNote corpus and harness, board perf harness, live OneNote checklist (11) |
| `docs/README.md` | Link to this folder while the work is in progress; after release, fold the durable parts (protocol, provider, lens) into the architecture docs and archive the phase plan |
| `bridge/` README or equivalent | Provider trait, how to add a provider, conformance suite |
| Help / changelog / landing | "OneNote sync" described accurately: Windows, through OneNote on the computer, ink included, a page and its sub-pages as one board, read-only sections stay read-only. No claim of Mac or web OneNote support |

## 9. Settings and flags

- `convex` feature gating: OneNote mounts are enabled per account behind the existing
  rollout mechanism for Bridge features (find how `NATIVE_WRITES_DISABLED` is driven and use
  the same switchboard): `onenote.read`, `onenote.write`, separately, so read-only sync can ship
  first (12, Phase 8 → 9).
- Kill switch: disabling `onenote.write` server-side stops new materialisations immediately;
  queued change sets are cancelled with a truthful state ("Saving to OneNote is paused").
- The new board engine is not flagged: it replaces the old one in one change (01 D21).
