# 02 · The sync protocol

This file is the law for every source: computers (through Spectra for desktop), Google Drive, OneDrive and Notion.
Calendars, tasks and mail have their own truths, summarised here and detailed in 04 and 05. Every rule is written for
both directions: what happens when the person does something **in Spectra**, and what happens when it is done **at the
source** (in Explorer or Finder, in Drive, OneDrive or Notion, by the person or by someone else).

## What the person sees

Adding and syncing are one place: **Add** in the Library opens the Add sheet, and its footer has two answers, each one
press: **Copy** ("A separate copy in Spectra") or **Sync** ("Changes go both ways"). Sync is the main one wherever the
source allows it. The place is chosen already, so most people tick things and press Sync.

A **synced folder** behaves like OneDrive: it is one folder in two places. Add, rename, move or delete inside it on
either side and the other side does the same. Deletes go to a trash on both sides. A **single synced file** keeps its
content and name the same as the original, but moving it around the Library never moves the original, and removing it
from Spectra leaves the original where it is. A **copy** is Spectra's own and has no link.

It looks and behaves the same for every source: the same Add sheet, the same Copy and Sync, the same six states, the
same Sync settings and the same questions, whether the folder is on a computer, in Drive, in OneDrive or in Notion.
Where a source truly can't do something (Notion databases aren't synced; a file shared with the person as view-only
can't be edited), that one difference is said in plain words at the moment it matters, never as a different set of
controls.

When it works, the person sees nothing about syncing at all. Only two things ever interrupt them: something only they
can decide (both sides changed the same paragraph, 143 files vanished at once, the folder can't be found) waits in
**Needs you** while everything else keeps syncing; and the first time a choice with real consequences happens
(deleting a real file, moving something out of a synced folder), Spectra asks once, recommended answer first, and
remembers the answer for that folder.

## Sync and Copy

| | **Sync** | **Copy** |
| --- | --- | --- |
| Content | Both ways, merged by part. From the source only when the person may only read it | Copied once |
| Name | Both ways (one way when read-only) | Spectra's own |
| Place | Synced folder: mirrored both ways. Single file: the place in Spectra is Spectra's own; the original never moves | Spectra's own |
| Delete in Spectra | Synced folder: both trashes (asked the first time). Single file: only from Spectra, with "Also move it to Drive's trash" in the toast | Spectra's Trash |
| Offered | Whenever the source is a connected account or a computer | Always. The only way for browser uploads, Quizlet, Anki, CSV and email attachments |

A synced artifact the person may only read (a teacher's view-only file, a Notion page shared read-only) opens
read-only with **Make a copy to edit** and **Open in Google Docs / Word / Notion**. Its comments and notes in Spectra
are Spectra's own and never reach the source.

### Defaults by situation

| Situation | Default | Also offered |
| --- | --- | --- |
| A folder from a computer, OneDrive, Google Drive (when folders are available, 03) or a Notion page with its subpages | Sync, new files come in by themselves | Copy |
| Files picked one by one | Sync | Copy |
| Files the person may only read | Sync (one way) | Copy |
| PDFs and images | Sync (Spectra shows them; edits happen in their own apps) | Copy |
| Browser uploads, Quizlet, Anki, CSV, email attachments | Copy, without asking | none |
| A new artifact made inside a synced folder | Made at the source (formats below) and synced | none |

### Sync settings

Each synced folder or file has **Sync settings** (its menu, or Details). Add never shows them. Each choice shows its
current answer; the default is first.

1. **When to sync**: Automatically · Only when I press Sync now.
2. **New files in this folder** (folders only): Add them automatically · Show them under New first.
3. **When I delete something here** (synced folders only): Delete it in both places · Only remove it from Spectra ·
   Ask me each time.
4. **Where it's kept** (computers only): On this computer and in Spectra (works when the computer is off) · Only on
   this computer (other devices see it listed and open it while the computer is on).
5. **When I move things here** (synced folders only): Move them at the source too · Only move them in Spectra (they
   stay synced). The second lets the person bring a folder in tidy and then reorganise it freely in the Library: every
   file keeps syncing its content and name with its original, wherever it is in Spectra, and the source's own folders
   are left as they are. New files at the source still come into the folder.

Sync settings also show **Skipped files**, Sync now, Pause and Stop syncing. Defaults for new synced folders live in
Connections › Settings.

Built (Phase 3): one dialog for every source (`syncSettings.forNode` and `change`, by the folder's Library node), opened
from the folder's menu. A choice saves the moment it's pressed. Where a source decides an answer (Notion and Drive
don't sync deletes or moves back), the row shows that answer with why, never other controls. Sync now, Pause and Stop
syncing run on the computer that holds the folder, so other devices say where to find them; Notion offers "Check for
new pages" instead. A computer folder from before this plan shows one offer to sync folders and deletes too. The
first-time delete and move questions show as a card at the top of the Library (`syncSettings.questions`), and one
answer settles everything waiting in that folder.

### How Sync and Copy map onto the engine

The engine (`shared/sync-policy.ts`) keeps its four presets and fields. Each choice is stored as a full set of values
in `syncPolicies`, so changing a preset's defaults never changes a stored choice.

| On screen | Stored preset | Content direction | New things | Structure | When | Original protected | Content in Spectra |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Sync, synced folder | `both` | `bidirectional` | `auto` | `mirror-both` | `continuous` | no | `full` |
| Sync, kept only on this computer | `device` | as today | `auto` | `mirror-both` | `continuous` | no | `metadata-only` |
| Sync, single file | `both` | `bidirectional` | `explicit` | `independent` | `continuous` | no | `full` |
| Sync, read-only source, folder | `linked` | `local-to-spectra` | `auto` | `mirror-from-disk` | `continuous` | yes | `full` |
| Sync, read-only source, single file | `linked` | `local-to-spectra` | `explicit` | `independent` | `continuous` | yes | `full` |
| Copy, from a computer | `spectra` | `manual` | `explicit` | `independent` | n/a | no | `full`; the file on the computer is left as it is |
| Copy, anything else | no policy | | | | | | an ordinary artifact |

- Sync settings overwrite single fields: When → `timing` (`continuous`, `manual`); New files → `discovery` (`auto`,
  `ask`); Where it's kept → `cloudContent`; When I move things here → `structure` (`mirror-both`, `independent`);
  deleting → a delete decision in `syncStructureDecisions` (below). The
  engine's `on-save-open` timing stays valid for choices stored before this plan and isn't offered.
- The engine's direction names were written for computers. In this plan `disk` and `local` mean "the source",
  whatever it is; stored values are not renamed.
- Read-only is decided by the source's permission, not by the person: when the person gains edit rights, the link
  becomes `both` by itself; when they lose them, `linked`, with one activity line.
- `policyAllowsTrigger` is enforced on every path that starts a sync (computers and cloud): today it is defined and
  ignored.

## One protocol for every source

This is how it works inside. What must be the same is what the person sees (above); how each adapter does each
operation may differ, and should, where a source's own way is cheaper or more reliable.

Every source is an **adapter** behind one interface (`shared/sync-protocol.ts`, new), the way the Bridge protocol and
the format readers (`shared/native-formats.ts`) already work. The engine is the only code that decides anything; the
Library, Connections, the AI and the tests read one common shape and never ask which source a thing comes from.

**Operations every adapter implements:**

| Operation | Does |
| --- | --- |
| `list(folder, cursor?)` | Children with source id, name, kind, version and parent |
| `changes(cursor)` | What changed since the cursor (created, updated, renamed, moved, trashed, restored) and the new cursor |
| `version(id)` | The cheap version check: an eTag, a revision or a last-edited time |
| `read(id)` | Content and its version |
| `write(id, content, baseVersion)` | Writes only if the source is still at `baseVersion`; otherwise returns the newer version for a merge |
| `create(parent, name, kind, content)` | A new file, folder or page in the source's own format |
| `rename`, `move`, `trash`, `restore` | Structure changes, each returning the new version |
| `watch(resource)` | A push channel (03), when the source has pushes |

**Capabilities every adapter declares**, read by the engine and the UI. A missing capability hides its action; it
never shows an error.

| Capability | Computer | Google Drive | OneDrive | Notion |
| --- | --- | --- | --- | --- |
| Folders | Yes | When the folder experiment works, else Stage B (03) | Yes | Pages with subpages |
| Pushes changes | The desktop app watches | Push notifications (HTTPS) | Change notifications | Webhooks |
| Trash and restore | Recycle Bin or Bin, through the desktop app | Yes | Yes | Yes |
| Holds Office files, PDFs, images | Yes | Yes | Yes | No: they stay only in Spectra |
| Holds Spectra's own kinds | As Spectra files | As Spectra files | As Spectra files | As link pages |
| Writes only if unchanged | File hash check | Revision check | eTag | Last-edited time check |
| Moves | Yes | Yes | Yes | Where Notion's API allows a page's parent to change; otherwise a move stays in Spectra and says so once |
| Names are case-sensitive | No on Windows and macOS | Yes | No | Yes |

Older desktop versions report their capabilities as today; the web offers only what they support (the Bridge skill's
rule). A source that can't fit the interface gets a written exception in this file, never special code in a page.

## Before you add

Nobody has to know which order to sync things in. A folder can come from a computer first and from OneDrive later, or
the other way round; a folder can be added before or after the one around it. It always ends the same: one Library
folder for what two synced folders share, one work for each file, one side writing it. The Add sheet says what will
happen while things are ticked, above the footer, and says nothing when there is nothing to say
(`shared/add-plan.ts` has every sentence, `convex/addPlan.ts` works it out, only reading):

| What is ticked | What it says | What Sync does |
| --- | --- | --- |
| Already here and in step | It is already here, and what it came with | Leaves it; Sync rests when that is all of it, and Copy still makes a separate one |
| The folder a computer already syncs | The two become one folder | Joins that source (below) |
| Inside a folder that syncs another way | It is part of that folder and stays there | Uses the Library folder it already is |
| Around folders that are here | Which move inside it, and which stay where the person put them | Brings the rest in around them |

It never holds a button back: a slow or missing answer only means nothing is said, since the sync settles all of this
itself. OneDrive is asked where the ticked folders are and, by name, whether a computer's folder is inside them
(`mode: "plan"` in `microsoft/link`): at most 12 picks and 6 names. No model is used. A folder on a computer has no
name until its picker closes, so with OneDrive connected the sheet says that the same folder is recognised either way.

**Folders inside folders** (`convex/nestedSources.ts`). A source inside another carries `partOf`. It is found by place
keys: a OneDrive mount keeps the digests of every folder above it (`aboveKeys`), and each folder a walk makes keeps its
own (`syncedFolders.placeKey`, `driveKey`). A folder loose at the top of the Library moves to its place in the bigger
one; one the person put somewhere stays. `findSameFile` and `sameFileOnline` look through the whole family, and one
side writes each file: online, unless the person chose the computer.

**Where it goes** (`shared/placement.ts`, `convex/placement.ts`). Opened inside a folder, there. From the top of the
Library, each thing goes where it belongs: a folder or space its own words name, then the folders it comes from,
then the company it keeps (most of what is nearest in meaning shares a place). Several things can go to several
places. What nothing says goes to the place last chosen for that source, else the Library. The person's own choice
wins for all of them. One embedding per name, no model.

## Sources and routes

What a person syncs is a **source** (`sources`, `convex/sources.ts`): a OneDrive folder, a Drive folder, a Notion
page, a folder on a computer. How it travels is a **route**: a computer's Bridge (`bridgeMounts`) or an online
connection (`sourceMounts`). Each route row carries its `sourceId`. The Library is the same whichever route is used:
one source has one Library folder, and its sub-folders are shared by its routes.

**Which routes are one source.**
- A computer folder inside OneDrive and the same OneDrive folder reached through Microsoft share a `driveKey`:
  `sha256("spectra-drive-place:<drive>:<path below the drive root, lower-cased, joined by '/'>")`, where the drive is
  `onedrive-personal/<account number>` or `url/<work or school drive address>`. The Bridge computes it
  (`bridge-core/src/cloud_drive.rs` `drive_key`); the server computes it from Graph's `/me/drive` and
  `parentReference.path` (`oneDriveKeys`), and only for a folder in the person's own drive. Older Bridges send only
  the personal `placeKey` (`cloudKey`, the same digest without the drive), matched when neither side names its
  drive. Google Drive has no place key (its scope sees only picked files): its routes join by the files' bytes.
- OneDrive folders brought in through Microsoft before place keys have none. A new computer folder that matches
  nothing asks Microsoft where those folders are (connector job `place`, once a day per folder,
  `convex/sourcePlaces.ts`) and holds its files back for up to 90 seconds (`bridgeMounts.placingUntil`; discovery
  answers `placing`, which every Bridge retries). An answer at the same place moves the computer folder into that
  source and Library folder, and the empty folder made for it goes; otherwise it goes on as a folder of its own.
- Two computers with the same cloud folder are already one source through `bridgePlacement.ts` (twins).

**The same file is found, never brought in twice** (`findSameFile`, `sameFileOnline`).
- By its bytes: online imports send the file's SHA-256, kept in `nativeFingerprints` (a cache, the latest few per
  work); a computer's copy has the same hash as `workReplicas.contentHash`.
- By its name, only where a second route joined the source: a work of the same kind and name in the folder the file
  lands in.
- Inside the source, the file links to the existing work. Elsewhere in the Library, the Add sheet says "Already in
  Spectra as *Essay* in History" and offers Open, or Bring in anyway.
- A computer's discovery skips an Office file the source already has online (reason `filtered`, which older
  Bridges also treat as final).

**One route writes.** `sources.writer` says which route saves changes back when both are live; online by default
(Microsoft before the Bridge). When only one route is live, that one writes, so a computer removed or an account
signed out hands writing over by itself. The other route reads only: `computerMayWrite` refuses a local write for a
work linked online, `onlineMayWrite` holds a push for a work whose computer writes. The person can choose the writer
in Connections when both are live.

**Switching account, and back.**
- Adding the same folder from another account (`sourceMounts.begin` with `joinSourceId`) retires the other online
  route: its links are cut, its works stay where they are, the new account's walk links its files to them by bytes
  or name.
- A retired route is kept 180 days (`retiredAt`, `formerAccount`) with its folder map. "Switch back" reactivates it
  and walks the folder again; the current route retires.
- Disconnecting an account retires its routes the same way instead of deleting them. Signing in to the same account
  again (`saveConnectionFor`) picks them up and walks them, unless the source already has another live online route.

**Moving existing data over.** `internal.sources.backfill` gives every existing route a source, computer routes
first so an online route at the same place joins them, and asks Microsoft for the place of each OneDrive folder that
has none (a second apart). It runs in pages, is idempotent, and stops by itself.

## Who is the truth

| Thing | Truth | What Spectra holds |
| --- | --- | --- |
| A file in a synced folder | The source holds the file. On a clash about the same thing at the same moment, the source's name and place win; content merges | The artifact, its live content while in use, a backup snapshot, its Spectra-only data |
| A single synced file | Content and name: whichever changed last, merged by part. Place: the source's place is never Spectra's business | As above |
| A read-only synced file | The source, entirely | A snapshot, and Spectra-only comments and notes |
| A copy, a Spectra-only artifact | Spectra | Everything |
| An event | Its calendar (Google, Outlook, ManageBac or Spectra's own). Spectra never copies an event between calendars by itself (04) | A cache inside a window of dates |
| A task | Its list (Spectra, School, Google Tasks, To Do). School tasks are read-only, with the person's own layer on top (04) | The task row (Spectra) or a cache |
| An email | The mailbox. A draft or a scheduled email belongs to Spectra until it is sent (05) | Drafts and scheduled emails only |
| School classes, members, tasks, lessons | ManageBac | A cache and the person's own layer |

## No work is ever lost

1. **Edits wait for the source to confirm them.** An edit made in Spectra is saved in Spectra first (06). It is sent to
   the source with the version it was based on (`write` above). Only when the source answers with its new version is
   the artifact Synced. Until then the edit stays in Spectra whatever happens to the sync, the connection or the
   gateway.
2. **The device keeps unsent edits too.** The browser keeps every edit the server hasn't confirmed in IndexedDB, with
   persistent storage requested (`navigator.storage.persist()`); Spectra for desktop keeps them in its journal. After
   a crash, a lost connection or a server bug, the next open sends them again. Nothing leaves the device until the
   server confirms it saved it.
3. **A backup of everything synced.** Spectra keeps the last version it agreed with the source as a compressed
   snapshot in R2 (06), PDFs and images included. The same snapshot is the merge base, what opens first, what Trash
   restores and what stays when the original disappears. It counts toward the person's storage. When storage is full,
   new synced files come in listed only (name and place, opened from the source) and Settings › Storage says so;
   nothing is deleted.
4. **A delete at the source never takes the content.** When an original is deleted at the source, Spectra fetches its
   latest version if the snapshot is older (it is still readable in the source's trash), and the artifact goes to
   Spectra's Trash with it for 30 days. The person gets one notification: "'Essay' was deleted in Drive. It's in
   Spectra's Trash until 28 December · Restore". Someone who deletes an original thinking Spectra had its own copy
   loses nothing.
5. **Stop syncing and Disconnect keep full copies.** Before a link is cut, any artifact whose snapshot is older than the
   source's version is fetched once.
6. **Synced things look synced.** Every synced artifact shows its source glyph in lists, and its header and Details
   say "Synced with Google Drive · Biology", so nobody mistakes a synced file for a copy.
7. **A failing writer stops.** A write that fails three times stops and goes to Needs you with the edit kept. A writer
   never retries by overwriting the source.

## Inside a synced folder

The rules are the same for every source. "Its trash" is the computer's Recycle Bin (Windows) or Bin (macOS), Drive's
trash, OneDrive's recycle bin, or Notion's trash.

| Operation | Done in Spectra | Done at the source |
| --- | --- | --- |
| **Edit** | Written to the source (15 s after Spectra goes quiet for cloud sources; when the computer is on, for computers) | Comes into Spectra and merges by part with anything changed in Spectra meanwhile |
| **Edit on both sides at once** | Parts changed on one side merge. A part changed on both: the source's version stays in the file, Spectra keeps its own beside it, and the artifact shows **Edited in two places** (below) | Same |
| **Rename** a file or folder | Renamed at the source | Renamed in Spectra, unless the person renamed it in Spectra too: then the source's name wins and Spectra offers "Use 'Essay final' instead" for 7 days |
| **Move inside the synced folder** | Moved at the source | Moved in Spectra |
| **Move out** to a place in the Library outside this synced folder | First time per synced folder: "Move 'Essay' out of School?" · **Only move it in Spectra** (it stays synced with the file in School on Ana's laptop) · Move it on Ana's laptop too (it leaves School there, to its Recycle Bin) · Copy it instead. Remembered. A thing kept synced this way behaves as a single synced file from then on | Spectra's artifact goes to Spectra's Trash with "Moved out of School on Ana's laptop", and "Keep a copy in Spectra" in the toast. A thing already reorganised in Spectra stays where the person put it |
| **Move into another synced folder on the same source** | Moved there at the source; same artifact, same history | Moved there in Spectra; same artifact, same history |
| **Move into a synced folder on a different source** | "Move 'Essay' to Drive? · **Copy it to Drive** · Move it (it leaves School on Ana's laptop, to its Recycle Bin)" | Seen as a delete in one folder and a new file in the other, matched back to the same artifact when the content is the same |
| **Move in** from elsewhere in the Library | First time per synced folder: "Put it in School on Ana's laptop too? Spectra saves it there as a Word file" · **Put it there too** · Keep it only in Spectra. Remembered. Kept-only artifacts show "Only in Spectra" | A file appears: see **New** |
| **New** file or folder | Made at the source in its own format (table below) | Comes into Spectra by itself (or shows under New, per Sync settings) |
| **Duplicate** | The duplicate is new: made at the source as "Essay (copy)" | Seen as new |
| **Also show in** another place | Never touches the source | n/a |
| **Delete** a file or folder | First time per synced folder: "Delete it on Ana's laptop too? It goes to the Recycle Bin there and to Spectra's Trash here" · **Delete in both places** · Only remove it from Spectra · Ask me each time. Remembered. Then: both trashes, toast with Undo | Spectra's artifact goes to Spectra's Trash with its content and "Deleted on Ana's laptop". No question |
| **Restore** | From Spectra's Trash: restored on both sides (taken out of the source's trash, or written again from Spectra's snapshot if that trash was emptied) | Restored from the source's trash: Spectra matches it to the trashed artifact and restores that, not a new one |
| **Edit beats delete** | Any edit beats a delete: the side that deleted gets the thing back, with "Kept because it was edited in Spectra after it was deleted on Ana's laptop" | Same |
| **Many deletes or moves out at once** | Held by the mass-change guard (below) | Held by the mass-change guard |

Folders follow the same rules as files. A folder delete or move counts everything inside it for the guard.

### The synced folder itself

| Operation | Done in Spectra | Done at the source |
| --- | --- | --- |
| Rename | Renamed at the source | The Library name follows, unless the person renamed it in Spectra: then Spectra keeps its own name and shows the source's under it |
| Move within the Library | Never touches the source | n/a |
| Move inside another synced folder | Not allowed: "School is already synced with Ana's laptop". A Library folder has at most one source | n/a |
| Moved or renamed at the source | n/a | Spectra follows it (computers by the file system's own id; cloud sources by their id) |
| Deleted at the source, or can't be found (drive unplugged, folder moved away) | n/a | Never deletes anything in Spectra. Needs you: "Can't find School on Ana's laptop" · Find it · Stop syncing and keep everything · Remove from Spectra |
| Delete | Always asks: **Remove from Spectra, keep the folder on Ana's laptop** · Delete in both places (each to its trash). The source is never deleted by default | n/a |
| Stop syncing | Always asks: **Keep everything in Spectra** (each artifact becomes a copy, fetched first if needed) · Remove from Spectra too. The source is never touched | n/a |
| Pause | Changes on both sides wait; resuming syncs them with the rules above | n/a |
| Access lost (signed out, unshared, permissions changed) | n/a | No access, with the action that fixes it (Reconnect, Ask for access). After 30 days without access, its artifacts become copies from their snapshots, with one activity line and one notification |

### Making an existing Library folder a synced folder

**Sync this folder to** (a folder's menu) asks where: a new folder on a computer, in Drive, OneDrive or Notion (made
with the Library folder's name), or an existing one. With an existing one, things are matched by name and path: equal
content links the two; different content keeps both, the Spectra one renamed "name (Spectra 2)". Kinds the source
can't hold follow the first-time question for moving in.

### Formats at the source

| Kind | Computer and OneDrive | Google Drive | Notion |
| --- | --- | --- | --- |
| Document | .docx | Google Doc | Page |
| Sheet | .xlsx | Google Sheet | Link page |
| Presentation | .pptx | Google Slides | Link page |
| Flashcards, Quiz, Plan, Board, Code, Agent | Spectra file | Spectra file | Link page |
| File (PDF, image, anything else) | As it is | As it is | Stays only in Spectra |
| Email (a draft) | Never placed in synced folders; it lives in Mail | | |

- A **Spectra file** (`Name.spectra`) is a package holding the artifact's content, its assets, its id and its version.
  Opening it with Spectra for desktop, or through "Open with Spectra" in Drive (03), opens the artifact, or brings it in
  as a copy for someone who can't see the original. Spectra rewrites it once the artifact has been quiet for 60
  seconds, at most every 10 minutes while it is being edited. Deleting a Spectra file at the source is a delete, like
  any file.
- A **link page** in Notion is a page with the artifact's title, a short summary and "Open in Spectra". Deleting a link
  page in Notion never deletes the artifact: it stays in the folder marked "Only in Spectra".

### Names

- Names not allowed at the source are made safe on the way out and kept as they are in Spectra: Windows forbids
  `\ / : * ? " < > |`, trailing dots and spaces, and names such as CON or PRN; each forbidden character becomes a space,
  and the source's name shows under Spectra's name in Details.
- A collision gets "name (Spectra 2).ext" (the engine's `collisionSafeRelativePath`).
- Drive allows two files with the same name in one folder; Spectra shows both, and when they come down to a computer
  the second gets "(Spectra 2)".
- A rename that only changes capital letters is a rename, also on Windows and macOS.
- Paths longer than Windows' 260 characters are written with long-path support; where a drive refuses, the file is
  skipped with "Path too long".

## Single synced files and copies

| Operation | Single synced file | Read-only synced file | Copy |
| --- | --- | --- | --- |
| Edit in Spectra | Written to the original | Not possible: "Make a copy to edit" or "Open in Google Docs" | Spectra only |
| Edit at the source | Comes in and merges | Comes in | Nothing ("Copied from" chip) |
| Rename in Spectra | Renames the original | Not offered | Spectra only |
| Rename at the source | Renamed in Spectra (the source wins a same-moment clash) | Renamed in Spectra | Nothing |
| Move in the Library | Never moves the original | Never moves the original | Spectra only |
| Moved at the source | Nothing changes in Spectra; Details shows the new path | Same | Nothing |
| Delete in Spectra | Removed from Spectra only. Toast: "The Google Doc stays in Drive · Undo · Also move it to Drive's trash" | Removed from Spectra only | Spectra's Trash |
| Deleted at the source | Spectra's Trash, with its content and "Deleted in Drive" | Same | Nothing |
| Restore from Spectra's Trash | If the original was deleted: "Restore it in Drive too? · **Restore in Drive too** · Keep it only in Spectra". If Drive deleted it for good: kept as a copy | Same | Restored |
| Access lost | No access; after 30 days, a copy from its snapshot | Same | n/a |

**One link per artifact.** An artifact is synced with at most one original. **Send to** (a computer folder, Drive,
OneDrive, Notion) on an artifact that isn't synced makes the file there and syncs it (the footer offers "Just send a
copy"). On an artifact that is already synced it sends a copy and says so.

**The same original twice.** Adding something already in the Library shows where it is, with Open and Also show in;
it is never brought in twice. When the same file reaches Spectra by two routes (a OneDrive folder synced on a computer
and the same OneDrive through the Microsoft account), Spectra keeps one artifact and syncs it through the account,
which works while the computer is off; the computer leaves that file alone.

## First-time questions

Each is asked once per synced folder (or per computer, where stated), at the moment it first matters, with the
recommended answer first. Answers are changed in the folder's Sync settings, and defaults for new folders in
Connections › Settings.

| Moment | Question | Recommended | Stored as |
| --- | --- | --- | --- |
| First delete in Spectra inside a synced folder | Delete it at the source too? | Delete in both places | A delete decision for that folder |
| First move out of a synced folder | Move it out of the folder at the source too? | Only move it in Spectra (it stays synced) | A move-out decision for that folder |
| First move in, or first new artifact of a kind the source can't hold | Put it at the source too (as a Word file, a Spectra file, a link page)? | Put it there too | A move-in decision for that folder |
| First time Spectra writes to a file on a computer | Save Spectra's changes to files on this computer? Always · Ask first · Never | Always inside synced folders | Per computer, as today |
| A drive without a trash (network drives, some USB drives) | Asked every time: "This drive has no Recycle Bin; the file will be gone from it" | Only remove it from Spectra | Not stored |

`syncStructureDecisions` gains the operation it decides (delete, move out, move in). The engine's rule "a delete
towards the source always needs approval" becomes "a delete towards the source needs a recorded decision for its
folder, and always passes the mass-change guard". Deletes are never permanent: they go to a trash on the side that
receives them.

Changes made by the AI or an agent follow the same rules and the person's permissions (07): unless they chose otherwise, a delete or move out
asked of the AI always shows an approval card.

Changes made by other people (people editing together, 11, or a shared space that contains the person's synced
folder) are applied in Spectra, and their content edits reach the source. Their deletes and moves out never reach the
owner's source by themselves: they wait in the owner's Needs you ("Marta deleted 'Essay' in Biology. Delete it on your
laptop too?").

## Edited in two places

Content merges three ways, by part, against the snapshot both sides last agreed on (paragraphs and blocks for
documents and Notion pages, cells for sheets, slides and shapes for presentations, cards for flashcards). When both
sides changed the same part:

- The source keeps its version, so the file other people and apps see is whole.
- Spectra shows the part with both versions stacked, in place, and three buttons: **Use Spectra's version**, **Use the
  Word version** (the source's app name), **Keep both**. A quiet bar at the top says "Edited in two places · 2 parts ·
  Review" and steps through them.
- The artifact shows Needs you; the entry in Needs you opens it at the first part.
- Everything else keeps syncing.
- Not settled after 30 days: the source's version stays, Spectra's is kept in the version history, and the clash
  closes with an activity line.
- When parts can't be matched at all (a file rewritten from scratch on both sides): both are kept as two files at the
  source, the Spectra one named "name (Spectra 2)".

Today's clash note on cloud links (`cloudBindings.note`) is never shown; it becomes this view. Clashes from every
source are rows of `syncConflicts`, which gains the resolution of each part.

Built (Phase 3): each clashing part shows both versions side by side with the words that differ highlighted in that
side's colour, and its own three buttons; once chosen, the version that lost steps back. A pip per part fills with the
colour of what was kept, and the clash closes when the last part is chosen.

## The mass-change guard

A batch of deletes or moves out from one side, gathered over 2 minutes, is **held** when it has more than 20 items, or
when it has at least 5 items that are more than 10% of the synced folder. A folder counts with everything inside it.

- The rest of the folder keeps syncing; only the batch waits.
- Needs you, and the bell once: "Ana's laptop removed 143 files from School" · **Delete them in Spectra too** · Keep
  them in Spectra · Show me. "Keep them in Spectra" leaves them in the folder as "Only in Spectra"; "Show me" lists
  them, each with "Put it back on the laptop".
- A delete the person makes directly in the Library already shows the count in its confirmation ("Delete 143 files
  and folders? They go to the Recycle Bin on Ana's laptop too") and isn't held again. Deletes by the AI, an agent,
  another person or a catch-up after a long time offline are held.
- Files that suddenly become unreadable (rewritten into something Spectra can no longer open, as ransomware does) count
  like deletes: Spectra holds those changes and keeps its readable versions.
- A held batch never expires by itself.

## What comes in

- Documents, sheets and presentations (Office files, Google files, Notion pages), PDFs and images come in. **PDFs and
  images now come in by default** (today they are skipped) and open in Spectra's viewer (01).
- Video, audio, archives and installers are skipped by default.
- Anything over 100 MB is skipped and listed.
- Shortcuts, aliases, symbolic links and Drive shortcuts are not followed; they are listed as skipped.
- Notion databases are skipped ("Notion databases aren't synced"). Their pages can still be added one by one.
- Other files come in as File artifacts that open in their own app ("Show on this computer", "Open in Drive").
- **Skipped files** in Sync settings lists every skipped file with its reason and "Add it anyway" (except size). It is
  worked out when the panel opens, not stored.
- A synced folder holds at most 10,000 items. Above that, Spectra asks to pick subfolders.

## When changes travel

| Source | How a change is noticed | When it travels |
| --- | --- | --- |
| Computer | Spectra for desktop watches the folder | When the file has settled, as today; Spectra's changes are written as soon as the computer is on |
| Notion | Webhook (Notion gathers events for about a minute) | Gathered for 5 s (03), then pulled after 2 s of quiet; Spectra's edits pushed after 15 s of quiet |
| Google Drive | Drive push notifications (HTTPS only; staging and production) | Same timings |
| OneDrive | Graph change notifications, then delta | Same timings |
| Opening an artifact | A cheap version check when the last check was over 60 s ago | Pulls only when the version changed. Today opening runs a full sync, which is costly |
| Sync now | The person asks | At once; never slowed by budgets |

"When to sync: Only when I press Sync now" turns off all of these except Sync now.

**Structure travels at once; content travels when it is needed.** For cloud sources, a new, renamed, moved or deleted
item is applied in Spectra as soon as it is noticed, so the Library always shows the folder as it is. A content change
to an artifact someone has open is pulled with the timings above. A content change to an artifact nobody has open only
marks it "changed at the source" (the binding's existing `pull` flag, one write at most); it is pulled when the
artifact is next opened, read by the AI or search, exported, shared, or when Spectra has its own change to send, which
always merges against the newest version. Edits typed in Notion or Google Docs for an hour therefore cost Spectra a few
flag checks, not a sync per keystroke. Computers send content as it changes, because Spectra's copy is what lets other
devices open it while the computer is off.

## Budgets and breakers

Budgets only ever slow **automatic** work, and nothing stops until tomorrow: past a point syncs come further apart,
so someone can bring everything in on their first days and only a loop or weeks of heavy use is felt. Anything the person does themselves (opening, saving, Sync now, adding)
is never held by a budget. Past a budget, automatic work waits (the Waiting state, with when it carries on) and the
cost canary (06) is told. The superadmin can change every number for everyone, a school or a person (09).

| Layer | Default | Past it |
| --- | --- | --- |
| One link | 30 automatic syncs an hour, 240 a day | 2, then 5, then 15 minutes apart (`LINK_PACE`) |
| One person | 25,000 automatic syncs in seven days | The account's files take turns, 2, 10, then 60 seconds apart (`personGapMs`, `cloudConnections.paceAt`) |
| One Office file kept on a computer | 40 automatic sends a day | 5, 15, then 30 minutes apart (`OUTBOX_PACE`) |
| One computer | 2 GB of newer versions in a day **and** 15 GB in seven days; first copies don't count | Waiting; the person can send the rest at once |
| Tries by hand | 40 an hour for a cloud account, less for heavier ones (`MANUAL_SYNC_CAPS`), coming back one by one | "You can try again in …" |
| Provider spacing | Notion 340 ms between calls (about 3 a second), Google and Microsoft 25 ms. A 429 doubles the gap and answers ease it back (`src/lib/connectors/pace.ts`); a wait of up to 15 s is sat out, a longer one rests the job without counting as a failure | Calls queue |
| Retries | 30 s, 2 min, 10 min, 1 h, 6 h | Then Needs you (or No access for lost access) |
| Flap breaker | A link that changes back and forth more than 10 times in 10 minutes with nobody typing | Paused, with "This kept changing on both sides" and Resume |
| A failing save to a computer | 3 tries for a reason other than Office holding the file | Stopped, in Needs you with what the computer said, Try again and Open Connections; the edit stays in Spectra |

Built: every row above. Cloud links count their own and their person's syncs
(`cloudBindings`, `connectorDailySends`); Sync now, a restore, a delete's last read and a
cut's last copy never wait. The computer's bytes are counted in `bridgeDailyCalls.uploadBytes` (first copies in `newFileBytes`, stopped only at 200 GB a day); past both limits new uploads
wait and the computer card shows "Send the rest today", which is Sync now. Sync now is also Resume for a paused link.

## Idle content leaves the database

A synced artifact from Drive, OneDrive or Notion that is Synced and hasn't been opened for 30 days keeps only its row
(name, place, version, summary for search) and its R2 snapshot. Its live state (the collaboration state and
`artifactContent`) leaves Convex. Opening it reads the snapshot at once, then checks the source's version and pulls
only if it changed. Search still finds it by title and summary. Computer sources follow "Where it's kept". This
replaces the "release" rule of the first version of this plan: content now moves to cheap storage, never to nothing.

## Where the data lives

| What | Where |
| --- | --- |
| The choice and Sync settings, per scope (file › folder › space › synced folder › account) | `syncPolicies`, history in `syncPolicyChanges` |
| First-time answers | `syncStructureDecisions`, gaining the operation |
| Synced folders from computers | `bridgeMounts` (as today) |
| Synced folders from cloud accounts | `sourceMounts` (new): the account, the source's root id and path, the Library folder, the policy, state, counts, the cursor |
| Folders inside synced folders | Library folders (`orgNodes`). Cloud: plus `syncedFolders` (new), each Library folder's source id and path, so renames and moves are tracked by identity. Computers: on the folder's own row (`orgNodes.bridgeFolder`: the synced folder and the path), which gains the file system's id with the rename detection below |
| Each synced artifact | `workReplicas` for computers (as today), `cloudBindings` for cloud sources, gaining the synced folder, the parent's source id, the confirmed source version, and kinds for Office files, PDFs and images |
| Snapshots and merge bases | R2, one per synced artifact, replaced when a new version is agreed; referenced from the binding (06) |
| Unsent edits on the device | IndexedDB in the browser; the journal in Spectra for desktop |
| Clashes | `syncConflicts` |
| Seen but not added | Computers: `syncDiscoveryRequests` (stored, so the list shows while the computer is off). Cloud sources: asked live when the source view opens; only "dismissed" marks are stored |
| Needs you | `needsYou` (new): one row per open decision (clash, held batch, missing folder, reconnect, failed write, send failed), with its subject and actions; cleared when settled or when its cause goes away |
| What happened | `accountActivity`: one feed, kept 30 days, repeats within 10 minutes merged into one line |
| Receipts of writes | `syncOperations` (as today; compacted per 06) |
| Trash | Library nodes marked trashed, with their snapshot, purged after 30 days by the sweeper (06) |

The Library and Connections read synced folders through one query that returns computer and cloud folders in the same
shape, so no page knows which table a folder lives in.

## What has to change

### In Spectra for desktop (found while scouting)

- Reported changes mark files unavailable without checking the folder's policy. They must go through the policy and
  the rules above.
- Every folder inside a computer's synced folder now gets a Library folder, stamped with its path
  (`orgNodes.bridgeFolder`). The stamp still needs the file system's id, so a rename keeps the folder (next item).
- A folder rename arrives as "missing" plus "new". Renames and moves are detected by the file system's own id (NTFS
  file id, inode) and applied as renames and moves.
- Folder changes made in Spectra (new folder, rename, move, delete) never reach the disk. They must.
  Built (Phase 3): the computer reports its folders with their file system ids (`bridgeFolders`), so a folder renamed
  or moved on disk stays the same Library folder; Spectra's new folders, renames, moves and deletes go to the disk as
  folder operations with retries and a Needs you entry when they stop. Names the computer refuses are made safe on
  disk ("Plans." becomes "Plans") while Spectra keeps its own.
- Restoring from Spectra's Trash doesn't write the file again. It must: from the Recycle Bin when the file is there,
  otherwise from Spectra's snapshot.
- The server holds a batch of source deletes (`sourceDeletes`, for computers, Drive and Notion). The Bridge still
  needs its half: holding a batch it detects before it reports it, and a batch the server would send to the disk.
- A missing root shows only "unavailable". It becomes the "Can't find School" card.
- Deletes go to the computer's trash (Recycle Bin, Bin), never straight off the disk.
- The desktop adapter implements `shared/sync-protocol.ts` through the Bridge protocol; older versions that don't know
  the new messages keep today's behaviour.
- Updates install by themselves (built, Phase 3): a new version downloads in the background and installs quietly once
  no run, sync or window is open, then restarts into the tray. There is no dialog to answer; Update on the computer's
  card still installs at once.
- A file rewritten into something that no longer opens (built): the computer says "can't be opened any more, so
  Spectra kept the last version that opens", and the readable version stays.

### In the cloud connectors

- Notion, Drive and OneDrive become adapters of `shared/sync-protocol.ts`; their special cases move into capabilities.
- Folder trees become synced folders (`sourceMounts`, `syncedFolders`). Built: a Notion page with subpages comes in
  as a folder, a subpage with its own subpages as a folder holding itself and them, each page linked on its own, so
  anything can be renamed or moved in Spectra and keeps syncing. A subpage made in Notion later follows in the next
  time the Library is open (Notion's `page.created` marks the synced folder). A Drive folder pick is a synced folder
  that doesn't follow new files: `drive.file` can't see them (03, Stage B). OneDrive folders come with Phase 4.
- The Notion child-page experiment: the "yes" branch is built, on Notion's documented rule that sharing a page with
  an integration shares its subpages, later ones included. The weekly live run against the staging account checks
  it; if it fails, new subpages go under "New" with "Share with Spectra" instead.
- A page or folder deleted in Spectra stays deleted: a scan never makes it again, and deleting the whole synced
  folder stops it following.
- Pickers take many files and folders at once and keep folder structure.
- Opening runs the version check instead of a full sync.
- Writes are conditional on the base version, and the artifact is Synced only on the source's answer.
- Merge bases move from Convex file storage to R2 snapshots. Built (Phase 3): new bases go to R2 when it is set up;
  the blob mover carries existing ones across in its budget, and a base goes with its link.
- The clash note becomes "Edited in two places".
- Restoring takes the file out of the source's trash (Drive untrash, OneDrive restore, Notion `in_trash` off). Today
  Restore brings the artifact back in Spectra, and the link wakes when the source restores the file itself.
- A delete at the source fetches the latest version first when the snapshot is older (it is still readable in the
  source's trash). Today the artifact goes to Spectra's Trash with the last version Spectra pulled.
- `policyAllowsTrigger` is enforced (built).
- Disconnecting a connection keeps every artifact with the latest from the source and hides the connection at once;
  reconnecting meanwhile stops the disconnect (built).

## Testing the protocol

Every row of the tables above becomes a test case, run once per adapter (Windows, macOS, Drive, OneDrive, Notion) and
per direction, through the same test harness that drives the adapter interface. Computer rows run against real
temporary folders in CI and on the simulator fleet. Cloud rows run against recorded provider responses in CI and live,
weekly, against staging test accounts (03). Each case checks the end state on both sides and in both trashes, that
nothing was left unaccounted for, and, for the "No work is ever lost" rules, that an edit survives a killed gateway, a
failed write and a deleted original.

## Moving existing folders and links over

- Every existing synced folder and link keeps its stored choices. Nothing changes silently.
- Synced folders with no stored choice get one written with today's effective values (`both`, `independent`) before the
  new defaults ship.
- Each existing synced folder shows one line once: "Sync folders and deletes too?" · Turn on · Not now.
- PDFs and images stay skipped in existing folders, with a one-time offer: "Add PDFs and images too?".
- Snapshots for existing cloud links are written by a budgeted job from their current merge bases.

## Edge cases

- **A computer off for weeks.** Nothing expires. Spectra's changes wait; on return, both sides catch up with the rules
  above, and the catch-up batch passes the mass-change guard.
- **The same folder on two computers** (a OneDrive folder synced on a laptop and a desktop). One synced folder in the
  Library, "Also on Ana's desktop" in its Details. Spectra reads changes from either computer and writes through one at
  a time (the one most recently online), because OneDrive already copies between them.
- **Word has the file open.** Spectra waits for Word's lock to go and writes then; Word's `~$` lock files are never
  brought in.
- **A synced folder inside another.** Not allowed (one source per Library folder).
- **Someone else's artifact.** It can't be moved into a synced folder, only shown there with Also show in, which never
  reaches the source.
- **Content Spectra can't read** (a corrupt .docx). Kept as a File artifact with "Spectra can't read this file"; never
  written back.
- **A reorganised file whose original moves away at the source.** Inside the synced folder, Spectra only updates the
  path in Details. Moved out of the synced folder altogether (where Spectra can no longer see it), it counts as moved
  out at the source: Spectra's Trash with its content and "Keep a copy in Spectra"; a computer that still sees the file
  elsewhere matches it back by its file system id.
- **An artifact in Trash whose original changes.** The change is applied to the trashed artifact; restoring it brings
  the newest version.

## Decisions

| Decision | Rule | What would change it |
| --- | --- | --- |
| Two choices, Sync and Copy; read-only is a property of the source, not a third choice | Principle 3 | None expected |
| Sync settings live on the folder, never in Add | Principle 4 | None expected |
| Every source is an adapter of one protocol with declared capabilities | One behaviour everywhere | A source that can't fit, documented here |
| Synced folders mirror structure both ways by default (`mirror-both`) | OneDrive is what people understand | A false-delete rate above 1 in 1,000 synced folders a month |
| Moving something out of a synced folder keeps it synced by default; "Only move them in Spectra" in Sync settings keeps every move in Spectra (`independent` structure) while content and names still sync | Pablo's feedback: bring folders in tidy, then reorganise freely without losing sync; nothing at the source is touched by a reorganisation | Many people asking for moves out to leave the source by default |
| Deletes towards the source go to its trash, after one recorded answer per folder | Nothing lost; decide when it first matters | None expected |
| The source wins same-moment name and place clashes; content merges by part; whole-file clashes keep both | The file outside Spectra must stay whole | None expected |
| A synced artifact is Synced only when the source confirms the write; unsent edits are kept on the device | No work is ever lost | None expected |
| Every synced artifact has an R2 snapshot that is also its merge base; a delete at the source keeps the content in Spectra's Trash | No work is ever lost; R2 storage costs about $0.015 per GB a month | Storage per person above 06's budget |
| Idle content leaves Convex after 30 days unopened, keeping its row and snapshot | Cost (06) | Reopen times above 1 s |
| Budgets slow automatic work only | Principle 10 | None expected |
| PDFs and images come in by default and open in Spectra | A synced folder that hides half its files isn't a mirror | None expected |
| Notion databases are skipped | Most people use Notion for notes | Many people asking for them |
| Other people's deletes and moves never reach the owner's source without the owner | The owner's files are the owner's | None expected |
| One artifact per original, synced through the account when two routes reach it | No duplicates; works while the computer is off | None expected |

## Done when

- Every row of the operation tables passes its test for every adapter and both directions.
- No delete in either direction is permanent; every one has a trash entry with content on the receiving side.
- An edit survives a killed gateway, a server error on save, a failed write to the source and a deleted original, in
  tests.
- Every Needs you case in this file appears in the Needs you list with working buttons.
- No page or component imports a provider-specific sync module; they read the common shape.
- An existing synced folder behaves exactly as before until its owner turns on the new behaviour.
