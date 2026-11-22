# Devices, redesigned as a hub

Devices has outgrown one column. It now carries computers, folders, single files, OneNote, Office files, the sync
log, what is still on its way, where new work is saved, write-back, new files, AI subscriptions and updates, all on
one scrolling page with paragraphs of explanation. This plan turns it into a hub of five sections with a navbar,
using the whole width of the screen, where pictures and motion say what is happening and words are kept for what a
picture cannot say.

This plan decides; it has no open questions. Where something depends on what the Bridge on a computer can do, the
fallback is written next to it.

## Who it is for, and the six questions it answers

The person using it does not know what a Bridge is and should never need to. They know three things: Spectra can
use files on their computer, they chose which, and changes go both ways. The hub answers six questions, in this
order of importance, and every part of it exists to answer one of them:

1. **Is it working?** One glance, from across the room.
2. **What is it doing right now?** Live, without reading anything.
3. **Does anything need me?** And one button that fixes each thing.
4. **What from my computer is in Spectra, and where did it go?** So it can be put in the right workspace.
5. **How do I add more?** Including what they just had open in Word.
6. **How do I make it behave differently?** Rarely needed: the defaults are right.

The page leads with 1–3. 4 and 5 are the everyday work. 6 sits in Settings.

## Words

The interface speaks of outcomes, not machinery. One vocabulary, used everywhere on the hub, in the Library and by
Spectra AI:

| Say | Never say |
|---|---|
| this computer, your laptop (its name) | device, node, client |
| Spectra for desktop (the app) | Bridge, helper, daemon, agent |
| syncing, up to date | mount, grant, scan, journal, discovery |
| sent to Spectra, saved to this computer | upload, download, write-back, materialize |
| needs you | error, conflict, failure code |
| not included | skipped, excluded, glob |

"Bridge" disappears from visible copy. It stays in the code and in the "How syncing works" explainer, where it is
named once.

States are a word and a glyph, always the same pair, so after a day people read only the glyph:

| Glyph | Word | Tone |
|---|---|---|
| check | Up to date | `--success` |
| syncing (turns while it works) | Syncing | `--accent-cyan` |
| clock | Waiting | `--text-tertiary`, with a short reason |
| pause | Paused | `--text-tertiary` |
| hand | Needs you | `--warning` |
| cloud with a line through it | Offline | `--text-tertiary` |

A reason is at most four words: *Waiting for internet*, *Open in Word*, *Laptop is off*, *OneNote is closed*,
*Retrying at 14:32*. The full sentence is one click away (a row expands), never shown by default.

## Navigation

The same pattern as School: `PageHeader` with the title, one live status sentence as its description and the
command bar; under it `PanelTabs` with five sections. The sections take the full width of the stage; the two-column
`devices-columns` grid and the side slip go.

```
Devices                                        [+ Add ▾]  [⟳ Sync now]  [⏸ Pause]  (?)
Everything's up to date. Last synced 2 minutes ago.
─────────────────────────────────────────────────────────────────────────────────────
 ⌂ Overview   ⟳ Activity •2   ▭ Files   ◧ Office   ⚙ Settings
─────────────────────────────────────────────────────────────────────────────────────
```

- **Overview** is where everyone lands. The other four are one level down and never needed to keep things working.
- **Activity** carries a live badge: its glyph turns while anything syncs, and a count shows when something needs you.
- **The header sentence** follows the state: *Everything's up to date. Last synced 2 minutes ago.* / *Syncing 12
  files.* / *2 things need you.* / *Paused. Nothing syncs until you resume.* / *Offline. Changes wait and go when
  you're back.* / *Use the files on your computer in Spectra.* (not set up).
- **Commands.** *Add* (menu: A folder, Files, A OneNote notebook, From recent Office files), *Sync now* (looks
  through every folder at once), *Pause syncing* / *Resume syncing*, and *How syncing works* (?), an overlay with a
  three-frame animated picture. The bar collapses as School's does.
- **Addresses.** `/devices?tab=activity|files|office|settings`, Overview by default. A tab is not remembered between
  visits: people land on Overview, so the page is the same every time. Deep links carry focus:
  `/devices?tab=files&folder=<grantId>`, `/devices?tab=activity&filter=needs-you`.
- **Phones and narrow stages.** `PanelTabs primaryCount={3}` keeps Overview, Activity and Files in the row and puts
  Office and Settings under More. Every section has a single-column form (below, per section).

## Overview

The computers, full screen, with what is happening drawn rather than written.

```
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│                                                                                          │
│  ▭ Pablo's PC  ●            ▫     ▫        ▫                                             │
│    This computer   ════════════════════════════╗                                        │
│                         ↑ 3   ↓ 1               ◆  Spectra      Syncing 12 files.       │
│  ▭ Laptop  ○                                   ╝                 [Review 2 things]       │
│    Off since 14:10  ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─                                         │
│                                                                                          │
├──────────────────────────────────────────────────────────────────────────────────────────┤
│ Needs you                                                                                │
│ ✋ Essay.docx was edited here and in Spectra.                       [Combine]  [Later]    │
│ ✋ 4 new files in History.                                         [Bring in] [Not now]  │
├──────────────────────────────────────────────┬───────────────────────────────────────────┤
│ Pablo's PC  ● Syncing          This computer │ Laptop  ○ Off since 14:10                 │
│  ▭ Biology       ◔ 12 of 40   Biology    ⋯   │  ▭ Maths            Maths            ⋯    │
│  ▭ History IA    ✓            History    ⋯   │  ▭ Notes            not in a workspace    │
│  ▭ School notes  ✓ 84 pages   Notes      ⋯   │                                           │
│  ▭ Essay.docx    ✓            English    ⋯   │  Change what syncs on Laptop itself.      │
│  [+ Add]                                     │                                           │
│  Windows, Spectra for desktop 0.6.2          │                                           │
├──────────────────────────────────────────────┴───────────────────────────────────────────┤
│ ⟳ Sending Chapter 3.docx to Spectra       ↑ 24  ↓ 3 today          See all activity  ⌄  │
├──────────────────────────────────────────────────────────────────────────────────────────┤
│ Opened lately, not in Spectra yet:  [W CV.docx +] [P Bio pres.pptx +] [X Lab data.xlsx +] │
│ 7 files aren't in a workspace yet.  [Sort them]                                          │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

1. **The bridge band** (the page's one bold thing). Each computer on the left, Spectra's prism on the right, a pipe
   between them. When something syncs, slips of paper in the folder's ink travel along the pipe in the direction it
   is going, and the prism turns once as each arrives, the same motif as the landing page's Bridge scene. The count
   on the pipe (↑ 3 ↓ 1) is what is still on its way. Idle, nothing moves. Paused, the pipe is dashed with a pause
   glyph on it. Offline, the pipe has a gap. A problem is an amber knot on the pipe; pressing it opens that item.
   Another computer that is off is dimmed with when it was last on. On the right: the status sentence and, only
   when something needs you, one button to it. Pressing a computer scrolls to its card; pressing the pipe opens
   Activity.
2. **Needs you.** Only when there is something. At most three cards, each one sentence and the button that fixes
   it; more opens Activity filtered to them. This is the only place on Overview with full sentences.
3. **Your computers.** The paper cards stay, full width: this computer spans two columns when the stage is wider
   than 1100px, others take one each (`repeat(auto-fill, minmax(360px, 1fr))`). A card is its name, light and state
   word, then its folders and files as compact folder tabs in their inks: name, state glyph (a ring that fills while
   syncing), and **where it is in Spectra** (a link into the Library). Each row's ⋯ menu: Open in Spectra, Move in
   Spectra, Sync now, Pause, Show on computer, Details, Stop syncing. The foot is one line of facts and one action
   (Check for update / Update / Try again / Download). Paragraphs that live on cards now ("The same folder as on…",
   "Nothing syncs from this computer yet…", lanes of what is on its way) move: twins become a Needs-you card, the
   lanes become the pipe counts and Activity, the empty state becomes the card's add tiles.
4. **Recent activity**, collapsed by default (open or closed is remembered per person). Closed, it is one line:
   the live thing with a turning glyph (*Sending Chapter 3.docx to Spectra*) or the last thing done (*Saved
   Notes.docx here, 2 minutes ago*), then today's counts as glyphs (↑ 24 ↓ 3, a hand with a count when anything
   needs you), then *See all activity*. Open, it adds the last five done items as single lines (glyph, name, time).
   Routine checks of a folder never show here.
5. **Suggestions**, only when there are any: up to six Office files opened lately on this computer that are not in
   Spectra, as chips with a +, and *Sort them* when synced folders and files sit outside any workspace (Spectra
   puts a folder in a class workspace when its name matches the class, and single files in General; everything
   else is outside). Each leads to Office or to Files › By workspace.

Narrow: the band turns vertical (computer above, prism below), cards stack, suggestions scroll sideways.

## Activity

A live queue, laid out as a conveyor that reads left to right, the same direction things travel on the bridge band.
An item moves physically from one column to the next as it progresses.

```
 [All computers ▾]   (Everything) (↑ To Spectra) (↓ To this computer) (✋ Needs you)   🔍
┌──────────────────────┬──────────────────────┬────────────────────────┬──────────────────────────┐
│ Needs you  2         │ Up next  5           │ Now                    │ Done                     │
│                      │                      │                        │ Today                    │
│ ✋ Essay.docx         │ ◷ Lab data.xlsx      │ ◔ Biology              │ ↑ Chapter 2.docx    2 m  │
│   Edited in both     │   Open in Excel      │   12 of 40  ▓▓▓░░░░    │ ↓ Notes.docx       10 m  │
│   [Combine]          │                      │                        │ ✓ Biology checked   1 h  │
│                      │ ◷ 3 files            │ ↑ Chapter 3.docx       │ ↑ School notes ×6   1 h  │
│ ✋ History            │   Laptop is off      │   Sending to Spectra   │                          │
│   4 new files        │                      │                        │ Yesterday                │
│   [Bring in]         │ ◷ School notes       │                        │ ↑ Essay.docx      18:02  │
│                      │   OneNote is closed  │                        │ ✋ Couldn't save   17:40  │
│                      │   [Open OneNote]     │                        │   CV.docx                │
│                      │ ◷ Maths              │                        │                          │
│                      │   Retrying at 14:32  │                        │   Show checks ☐          │
│                      │   [Try now]          │                        │                          │
└──────────────────────┴──────────────────────┴────────────────────────┴──────────────────────────┘
```

Columns are `1fr 1fr 1fr 1.4fr`; an empty column says so in four words (*Nothing needs you*, *Nothing waiting*,
*All quiet*). When this browser is offline, a band across the top: *You're offline. 6 changes are waiting and go
as soon as you're back.*

**What lands where.** Everything comes from data the page already has or that the Bridge adds (see Under the hood):

| Situation | Column | Reason chip | Button |
|---|---|---|---|
| Edited here and in Spectra since they last matched | Needs you | Edited in both | Combine (opens it in Spectra) |
| A save to the computer failed | Needs you | Couldn't save | Try again, Show on computer |
| A synced folder can't be found (moved, deleted, drive unplugged) | Needs you | Can't find it | Find it (pick it again), Stop syncing |
| New files found where new files wait for you | Needs you | New files | Bring in, Not now |
| Moved or renamed in Spectra, waiting to do the same on the computer | Needs you | Moved in Spectra | Do it here too, Keep as is |
| The same folder synced from two computers | Needs you | On two computers | Treat as one, They're different |
| Spectra for desktop too old to sync | Needs you | Update needed | Update |
| This browser can't reach Spectra for desktop | Needs you | Can't connect | Fix it (illustrated steps) |
| Edits on their way to a computer that is off | Up next | *Name* is off | — |
| This browser or the computer has no internet | Up next | Waiting for internet | — |
| A file Spectra changed is open in Word, Excel or PowerPoint | Up next | Open in Word | — (saves when it closes) |
| A OneNote notebook with changes while OneNote is closed | Up next | OneNote is closed | Open OneNote |
| A folder waiting to retry | Up next | Retrying at 14:32 | Try now |
| Paused, everything or one folder | Up next | Paused | Resume |
| Edits made while a computer was away, to be merged when it's back | Up next | Waiting for *name* | — |
| A backup due later | Up next | Backup at 18:00 | Back up now |
| An update downloaded, installing when idle | Up next | Update ready | Restart now |
| A folder being looked through or synced | Now | — | Cancel |
| A single file being sent or saved | Now | — | — |
| Work moving between this computer and online | Now | — | — |
| What happened | Done | — | — |

**Done** is the sync log, made brief: a glyph, the file or folder name in its ink, two words when the glyph needs
them (*Sent to Spectra*, *Saved here*, *Couldn't save*), and the time. Grouped by day. The same thing repeated is
one row with ×6. Routine folder checks that found nothing new are hidden behind *Show checks*, and the column head
says *Last checked 2 minutes ago* instead. Pressing a row expands it in place: the full sentence the log keeps,
the folder and the exact time, and its actions: Open in Spectra, Show on computer, Sync again.

**Other computers.** History is kept on each computer, not uploaded (privacy, and Convex budget). Choosing another
computer in the selector shows what Spectra knows from the cloud (Needs you and Up next for that computer, and its
last sync) and, in Done: *Its history is on Laptop. Open Spectra there to see it.*

Narrow: the columns become four stacked sections in the same order, each folded to its first three items.

## Files

Everything synced, to look through, sort into workspaces and manage. Three panes, full width.

```
 View: (By computer) (By workspace) (By kind)      Show: [Everything ▾]      🔍 Search synced files
┌─────────────────────────┬────────────────────────────────────────────────────┬──────────────────┐
│ Pablo's PC              │ Biology                                            │ Put it in        │
│  ▭ Biology        ◔     │ Documents › Biology on Pablo's PC                  │  ▢ Biology       │
│  ▭ History IA     ✓     │ In Spectra: Biology   [Open] [Move] [⟳] [⏸] [⋯]    │  ▢ History       │
│  ▭ Essay.docx     ✓     │ ────────────────────────────────────────────────── │  ▢ English       │
│  ▭ School notes   ✓     │ ☐  Name             In Spectra       State   When  │  ▢ General       │
│ Laptop  (off)           │ ☐  Lab 1.docx       Biology › Labs   ✓       2 h   │                  │
│  ▭ Maths                │ ☐  Lab 2.docx       Biology › Labs   ↑       now   │  Drag files or   │
│                         │ ☐  Results.xlsx     Biology          ◷ Open in Excel│  folders here.   │
│ [+ Add]                 │                                                    │                  │
│                         │ Not included (2)                              ⌄    │                  │
│                         │    Dissection.mp4    Over 100 MB     [Include]     │                  │
│                         │    Old.docx          Only online in OneDrive       │                  │
└─────────────────────────┴────────────────────────────────────────────────────┴──────────────────┘
  3 selected:  [Put in…]  [Sync now]  [Don't sync these]  [Show on computer]
```

- **Three views.** *By computer* is the folders as they are on disk. *By workspace* is the same things grouped by
  where they are in Spectra, with **Not in a workspace yet** first, as an inbox to sort. *By kind* groups documents,
  slides, spreadsheets, notebooks, PDFs and the rest. The view is remembered.
- **Sorting into workspaces** is the everyday job here, so it has a direct gesture: drag a file, a selection or a
  whole folder onto a workspace in the right rail; it lands there with a handover animation. *Put in…* (the existing
  `PlaceInMenu`) does the same from the keyboard. *Move* takes it out of its current place too. Nothing on the
  computer moves: the row says so the first time (*Only moves it in Spectra*).
- **Sync now** on a folder, a file or a selection: Spectra for desktop reads them again at once and sends what
  changed. **Pause** / **Resume** per folder. **Show on computer** opens the folder or file in Explorer or Finder.
- **Not included**, per folder, folded, with the reason in four words: *Over 100 MB*, *Only online in OneDrive*,
  *Kind not supported*, *You chose to skip*, *Open elsewhere*. *Include* where it can be (raises the size limit for
  that folder, or removes the skip). This answers "why isn't my file in Spectra?" without a support message.
- **Folder rules** (Details): where it is on the computer, whether new files come in by themselves (the account's
  rule unless set here), kinds and sizes to skip, and whether moving things in Spectra moves them on the computer.
- **Selection bar** appears when anything is ticked: Put in…, Sync now, Don't sync these, Show on computer.
- Other computers' folders show read-only actions; changing what syncs happens on that computer.

Narrow: one pane at a time (list → folder → back), the rail becomes the Put in… sheet.

## Office

What was opened lately in Word, PowerPoint, Excel and OneNote on this computer, one column each, each file one
press from being in Spectra.

```
 Opened lately on Pablo's PC                                   ☐ Only what's not in Spectra
┌─────────────────────┬─────────────────────┬─────────────────────┬─────────────────────┐
│ ▤ Word              │ ▤ PowerPoint        │ ▤ Excel             │ ▤ OneNote           │
│ Essay.docx       ✓  │ Bio pres.pptx   [+] │ Lab data.xlsx   [+] │ School notes     ✓  │
│ English  ● open now │ Desktop, 2 days     │ Downloads, today    │ 84 pages            │
│ CV.docx         [+] │ Physics.pptx     ✓  │ Budget.xlsx     [+] │ Personal        [+] │
│ Documents, 3 days   │ Physics             │ Documents, 1 week   │                     │
│ …                   │ …                   │ …                   │                     │
│ [Other Word files…] │ [Other slides…]     │ [Other sheets…]     │ [Other notebooks…]  │
└─────────────────────┴─────────────────────┴─────────────────────┴─────────────────────┘
```

- A row is the file's name, then where it is (on the computer, or its place in Spectra once it is in) and when it was
  opened. **In Spectra** is a check and the row opens it in Spectra. **Not in Spectra** is a + that opens a small
  *Add to Spectra* popover: where to put it (the last three places used, the workspaces, *General* as the default),
  then *Add*. The row turns into a syncing ring, then a check, and a slip flies to the chosen place.
- **Open now** (Office holds it open) shows a live dot: *Syncs when you save.*
- **Only online** (a OneDrive or SharePoint file with no copy on this computer) is greyed with *Only online*: Spectra
  for desktop can sync files on the computer only.
- **OneNote** lists notebooks (today's notebook picker, moved here), each with a check or a +. *Other notebooks…*
  opens the picker for notebooks not opened lately.
- *Other … files* opens the computer's own file picker filtered to that kind, so the column is also the way to add
  any Office file.
- The column heads use Spectra's own document, slides, sheet and notebook glyphs tinted blue, orange, green and
  violet from the desk inks. No Microsoft logos.
- File names stay on the computer: the page reads them from Spectra for desktop directly, and nothing reaches
  Spectra's servers until the person adds a file.

Narrow: the four columns become a row of app chips with one column shown at a time.

## Settings

Each setting is a plain question with a small picture (as *Where new work is saved* already has), the
recommended answer marked, and a sentence on what the choice means. Two columns on wide stages.

| Question | Choices (recommended first) | Today |
|---|---|---|
| Where is new work saved? | This computer, with a backup / Only this computer / Online, for every computer; backup frequency; Back up now | `WorkHomeChoice`, moved |
| Save Spectra's changes to the files on your computer? | Always / Ask first / Never | `NativeWritesChoice`, moved |
| Files added later to a synced folder | Come into Spectra by themselves / Wait for me; folders set differently are listed | `NewFilesChoice`, moved |
| When you move or rename something in Spectra | Leave the computer as it is / Do the same on the computer / Ask me | new UI on the `structure` policy |
| What to skip | Files over 100 MB (size picker); videos, archives, installers (ticks) | new UI on `excludeGlobs` |
| AI on this computer | Codex and Claude Code, each with its next step | `SubscriptionSetup`, moved |
| More options (folded) | When to sync: as soon as it changes / when saved or opened; Start with the computer | `timing`, autostart |
| This computer | Its name (rename), Spectra for desktop version, Check for update, Open the log file, Remove this computer | footer of the card, moved |
| Other computers | Each with when it was last on, and Remove | footer of their cards, moved |

Removing and turning write-back on keep their confirmation dialogs. Every change says what happened in the status
line under the tabs, as now.

## Not set up yet

A person with no Spectra for desktop must understand from Overview alone what they would get and how to get it.
The band becomes a bridge being built:

```
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│  ▭ This computer  ◌      ╌╌ ╌╌ ╌╌ ╌╌ ╌╌ ╌╌        ◆ Spectra                              │
│                                                                                          │
│  Use the files on this computer in Spectra.                                              │
│  Edit them here or in Word: both stay the same. Works offline.                           │
│                                                                                          │
│  1  Get Spectra for desktop        [Download for Windows]   For Intel Macs               │
│  2  Open it                        It sits near the clock.  (picture of the tray)        │
│  3  It connects by itself          ◌ Looking for it…                                     │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

- The steps are numbered because they are a sequence. Each one fills in when it is done, detected live: the page
  starts looking the moment Download is pressed, step 2 ticks when the app answers, step 3 is the pairing. Each tick
  lays a plank of the bridge; when it connects, the pipe closes and the first slip crosses (the first-sync moment).
- **Inside Spectra for desktop** there is nothing to download: one step, *Connect this computer*, which runs by
  itself.
- **Problems on the way** replace step 3 with the fix: the browser blocking it (an illustrated *Allow* prompt with
  the exact setting), the app being too old (*Update*), another app on its port (*Close it and try again*).
- **Removed or disconnected here**: *You removed this computer. Spectra for desktop is still running here.*
  [Connect again].
- **On a phone, tablet or Chromebook**: *Spectra for desktop runs on Windows and Mac.* with *Copy download link*,
  and the person's other computers below, which work as usual.
- **Other sections** show a faint preview of what they would hold, one sentence, and *Set up this computer*:
  Activity (*See what syncs, live*), Files (*Sort your computer's files into workspaces*), Office (*Bring in what you
  opened in Word with one press*). Settings works without it, since its choices apply to every computer.

## The Library stays connected

The hub manages; the Library is still where things are used and where they can be added from.

- **Add from your computer** in the Library's add menu opens the same *Add* sheet the hub uses (Office recents,
  Files, A folder, A OneNote notebook), with the destination preset to the workspace or folder it was opened from.
  Importing from a workspace never needs a visit to Devices.
- Items synced from a computer carry a small computer mark in the Library; their menu gains *Sync now*, *Show on
  computer* and *See in Devices* (to Files, focused on it).
- The Library's sync strip and every work's status control link to Activity, focused on that item.
- Every *In Spectra: …* in the hub is a link to that place in the Library.

## Motion

Motion here is information: it shows that something is moving, where to and when it is done. All of it goes
through the existing `life` hooks and WAAPI, transforms and opacity only, and under `prefers-reduced-motion` every
change is instant and the state words carry it.

1. **Slips on the bridge band.** A slip per item in flight, in its folder's ink, travels along the pipe's SVG path
   (`offset-path`) at a speed set by how much is queued (at most six visible at once; more shows as the count). The
   prism turns once per arrival. Uploads go right, saves to the computer go left.
2. **The conveyor.** When an item moves from Up next to Now to Done, its card travels across (FLIP), and its glyph
   morphs: the clock becomes the turning syncing glyph, which draws into a check as it lands at the top of Done.
3. **Turning glyphs.** The syncing glyph turns wherever something is syncing (Activity tab, folder rows, header) and
   stops in place when done, never resetting with a jump.
4. **Rings.** A folder's ink tab carries a ring that fills with its progress; the number beside it counts in
   tabular figures.
5. **Needs you resolved.** The card answers with a check, folds away and the count on the tab steps down.
6. **Sorting into workspaces.** A dragged or placed row hands over to the workspace (`useLifeHandover`), which
   pulses once as it lands.
7. **Setting up.** Planks lay one by one as each step is done; on connecting, the computer's card forms out of the
   band (`useLifeArrival`, as pairing does today).
8. **Opening and closing.** Recent activity, rows that expand and the Not included fold open with a height
   transition from where they were pressed.

Nothing moves on its own when nothing is happening: an idle hub is still.

## Visual direction

The hub keeps Spectra's desk: computers are sheets of paper with a light, folders sit on them as folders with
tabs in their own inks, headings in Newsreader, everything else in Figtree, figures tabular. No new palette.

- **Paper** `--card-paper` (#fcfbf8 / #1e1e1d) for the cards and the band's ground.
- **Inks** `--ink-blue` #236eb4, `--ink-green` #12825a, `--ink-orange` #b0560a, `--ink-violet` #6a4de8 for folders,
  slips and the Office columns.
- **States** `--success` #148f5d, `--accent-cyan` #2e8fd4 (moving), `--warning` #b67616 (needs you).
- **Prism** the Spectra mark in `--brand-primary` #6a4de8, lit in the hue of what passes through.

The one bold thing is the bridge band; everything else is quiet and disciplined around it. Checked against the
usual defaults, three first ideas were dropped: a row of stat tiles with big numbers for the counts (they live on the
pipe, where they mean something), identical rounded cards for the queue (rows on a conveyor, cards only for Needs
you), and all-caps labels over every section (sentence-case headings, and only where a section needs naming).
Facts are joined with commas, not middle dots.

## Under the hood

The redesign leans on what exists and adds only what the features need. Everything new in the Bridge is additive:
older Bridges keep working, the page reads capabilities from health and says *Update Spectra for desktop to see
this* where a feature needs a newer one.

**Spectra for desktop (Bridge)**, following the `bridge` skill (tests, clippy, simulated NSIS build, release):

1. **Live activity.** `/v1/status` gains `activity`: the items in flight and queued, each `{ id, grantId, path,
   direction, phase: queued | running, progress?, reason? }`, capped at 50. A new `GET /v1/events` (server-sent
   events, same session auth) sends a small `changed` signal whenever status changes, so the page re-reads at once
   instead of waiting for its 15–60 s probe. Fallback for older Bridges: while Devices is visible and something is
   busy, the page polls status every 2 s.
2. **A structured sync log.** `SyncLogEntry` gains optional `grantId`, `path`, `direction`, `count` and `reason`.
   The free-text `detail` stays for the expanded row and for older Bridges, whose rows fall back to it.
3. **Recent Office files.** `POST /v1/office/recent` returns `{ app: word | powerpoint | excel, name, place,
   openedAt, handle, local, synced? }`, newest first, 15 per app. On Windows it reads Office's own recent-file
   lists under `HKCU\Software\Microsoft\Office\16.0\<App>\User MRU`, falling back to the Windows Recent folder; on a
   Mac, Spotlight's last-used dates for Office documents. `handle` is opaque; the full path never leaves the
   computer. `synced` maps the file to its synced folder or file when it is one. Adding goes through the existing
   `sync-named` path, or `pickWithinFolders` when the file is inside a synced folder.
4. **Not included.** Each mount in status gains `notIncluded: [{ path, reason }]` (capped at 100), from what the
   folder pass already decides to skip.
5. **Sync now.** `POST /v1/sync/now` (every folder) and `{ grantId, paths? }` for one folder or chosen files. The
   existing retry stays for the Try again button.
6. **Rename this computer.** `POST /v1/device/rename`, reported to Spectra with the next health report.

**Convex**, inside the existing budget notes:

- `bridge.activity`: one query for the hub's cloud-side items (the backlog it reads today, pending new-file
  requests, structure requests awaiting approval, away hand-overs, twin folders), per computer. It replaces the
  separate backlog read on Devices.
- `bridge.renameDevice`, and the exclusion and structure rules through the existing `syncPolicy.override` at account
  and folder scope.
- Placement uses the Library's own place and move mutations, as `PlaceInMenu` does.

**The web app**:

- `devices-page.tsx` becomes the shell (header, tabs, notices, confirmations) with one component per section under
  `src/features/spectra/devices/sections/`. `devices-model.ts` stays the single pure model and grows a `queue`
  derivation (Needs you, Up next, Now, Done from status, activity, backlog, log, Office files, offline and pause), so
  the page, Spectra AI and tests read the same truth.
- A client store keys queue items by stable ids, so an item keeps its identity as it moves between columns (what the
  conveyor animation needs).
- Every new action is a command in the shared registry and reachable by Spectra AI through the `devices` tool:
  sync now, put in a workspace, list and add recent Office files, include or skip, rename, set the structure rule.
- `docs/product/DEVICES.md` is rewritten for the hub.

## Order of work

1. **The shell.** Header sentence, tabs with addresses, full width; Settings gathers today's choices. Nothing is
   lost on the way: every control on today's page has a home before the old layout goes.
2. **Overview.** The bridge band, Needs you, the computer cards slimmed, Recent activity folded, suggestions; the
   not-set-up journey.
3. **Activity.** The queue from data available today (status, backlog, log, Office files, offline, pause, new-file
   and structure requests), with the conveyor motion.
4. **Spectra for desktop.** Live activity and events, the structured log, recent Office files, not included, sync
   now, rename; then a release.
5. **Files and Office.** Views, drag to workspaces, selection, not included, folder rules; the four columns and the
   Add popover.
6. **The Library.** The shared Add sheet, computer marks and their menu items, links into Activity and Files.
7. **Proof.** Model tests for the queue (every row of the table above), component tests per section, `cargo test`
   and `cargo clippy` for the Bridge, then the hub driven on instance 8 with the real Bridge: setting up from
   nothing, a folder syncing live, a file edited in Word while Spectra edits it, going offline mid-sync, a computer
   turned off, adding from each Office column, sorting into a workspace by drag, narrow and reduced-motion passes.

## Where this goes beyond the brief

- The sync activity on Overview is not just folded: the live state moves onto the bridge band, so the folded line
  only has to carry the latest event and today's counts.
- The queue is a conveyor with a **Needs you** column first, so "what do I have to do" is never mixed with "what
  is it doing".
- Routine folder checks, most of today's log, are hidden by default and summarised as *Last checked*.
- **Not included** answers the commonest question about any sync ("why isn't my file there?") per folder.
- **By workspace** with **Not in a workspace yet** first turns the hub into the place where local files get sorted,
  and dragging onto a workspace makes that one gesture.
- Office recents also surface as suggestions on Overview and inside the Library's add menu, so the feature works
  where people already are.
- Twin folders, folders that went missing and moves waiting for approval become one-button cards instead of
  paragraphs.
- Renaming a computer, *Sync now* and *Show on computer* are added because people reach for them when something looks
  wrong, and having them makes the rest feel in control.
