# 01 · The map: pages, navigation and the shared pieces

## What the person sees

Seven places in the rail, each owning one kind of thing: **Home** (today), **Library** (artifacts), **Calendar**
(events and tasks), **Mail** (emails), **Agents**, **Connections** (computers and accounts) and **Profile** (you).
Settings and notifications sit at the foot of the rail. Every page has the same header: its title, its sub-pages as
tabs, a "?" that explains the page, and at most two actions. Every object (an artifact, a folder, a task, an event, an
email, a connection) has one menu, the same wherever it appears. **New** makes something and **Add** brings in what
already exists; Add always says where things will go before they go. Moving into a sub-page or a folder never feels
like leaving: the header stays, the path shows where you came from, and going back returns you to the exact place you
left, scrolled to the same spot.

## The shell

- **Rail** (left, 232 px, 56 px collapsed, reorderable as today): destinations, then recent threads and pinned
  artifacts as today, then the foot: account row (avatar and name), notifications bell, Settings, feedback.
- **Page header**: title, sub-page tabs, "?" help, up to two primary actions. Sub-pages are path segments
  (`/calendar/tasks`, `/connections/<connection>`), so each has an address the AI and the App Map can name. Today's
  `?tab=` and `?section=` addresses redirect.
- **Main** and **Side**: two panes, each with its own row of tabs (below, "Panes and tabs"). Main holds the page and
  whatever is opened full size; Side (the right panel, as today) holds opened artifacts, threads, item details and the
  help panel.
- **Island** (as today): the composer and threads.
- **Ctrl+K**: one box to find, open and do anything (below).
- **Account menu** (from the account row): Profile, Settings, Theme, Help, Sign out. Nothing else; the other entries it
  has today move to their homes (table below). This is what `docs/design/SHELL.md` already asks for.
- **Notifications** open from the bell, not from the account menu.
- **On a phone** a bar at the foot takes the rail's place, one thing fills the screen at a time, and what stands in the
  Side rises as a sheet. Same pages, same addresses (`docs/design/SHELL.md`, "On a phone").

## Panes and tabs

Two panes, and a row of tabs only where it earns its place (changed after Phase 4 from Pablo's review):

- **Main** is the page. The rail opens its page in place; Ctrl+click and a middle click are the browser's own (a new
  browser tab). Only the **Library** and a **space** have a row along the top: their open works, as tabs, with a
  "+" for a new one. Every other page keeps the whole height for itself.
- **Side** (the right panel) holds one artifact or any number of threads. Its row of tabs shows **only while a thread
  is in front**, and lists only threads. An artifact beside keeps its own header (its place, expand, synced state,
  menu, close) and is never held as a tab; a page beside (an account) has a header of its own too. Closing the
  artifact brings back the thread it covered; closing the last thread closes the panel.
- The thread panel keeps its own header and actions (Watch while Spectra works, Open as page, Close); its tab already
  names it, so the title in that header is hidden while the row shows.
- **Drag onto the Side.** A thread card on the island, an artifact chip in a thread and a Library row all drag onto
  the Side and open there; with no Side open, the right edge offers "Open beside" while something is dragged. Thread
  tabs drag within the Side's row to reorder. Ctrl+Shift+click on a thread or artifact link opens it beside.
- **The tab shows what it holds**: the thread's glyph and name and a dot while the AI is working in it.
- **Each side has one button, in one place.** The Library's sidebar has its at the start of the top row. What is open
  beside has its in the page's top right corner, on every page, whether it is showing or put away.
- **Keys**: with the Side in focus, Ctrl+W closes its thread and Ctrl+Tab and Ctrl+Shift+Tab move between its threads.
  Ctrl+Alt+→ moves what Main shows beside; Ctrl+Alt+← opens what the Side shows full size.
- **Kept per device**: the Side's threads and their order come back after a reload (device storage).
- Narrow screens: one pane; the Side opens over the page (329).

How it is built (`src/features/spectra/panes/`):

- `pane-model.ts` is pure: following an address, opening, closing, moving and cycling tabs, and reading kept tabs.
  Main still follows the address underneath (no row shows it), so moving a thread or an artifact between the panes
  works the same on every page. Main keeps 12 entries, Side 6; past that the oldest goes. One store
  (`pane-store.ts`, `spectra.panes.v1`, cleared on sign-out) serves the Library row, the Side host and every drag.
- The Library's and a space's own open works render in the shell's tab slot, the only thing in the top row.
- Side is one per device, not per page: the same threads come back on every page that has a Side. Home, the Library
  and Agents keep their own side panels for now. One artifact at a time beside, any number of threads (each kept
  mounted, so switching keeps scroll and draft). Pages that can sit beside: an account (`side:account:<id>`, from
  Connections' "Open beside"); "Open full size" in its header moves it to Main.
- The top row sits outside `#main-content`, so "Skip to content" passes it.
- Focus comes back to where it was only when it was reached by keyboard (`scroll-memory.tsx`); a click's focus is not
  restored, so no stray focus ring shows on return.

## Moving around without getting lost

- **Sub-pages and folders open inside the page.** The rail, the page title and the tabs stay still; only the content
  changes, sliding in from the right when going deeper and from the left when going back (View Transitions, MOTION.md).
  A path under the title ("Library › Biology › Labs") shows every level and each part opens that level.
- **Back returns to where you were.** Each history entry remembers, in `sessionStorage` under the entry's key: the
  scroll position of every scrolling area (marked `data-scroll-key` by the kit), open folders and expanded sections,
  the selection, filters and sort, and the tab. Back and forward restore them before the first paint, so nothing
  jumps to the top. The row you opened lights up briefly when you come back to it.
- **Opening a folder** in the Library keeps the list's scroll position for its parent; going back puts the opened
  folder's row where it was.
- **Switching rail pages** keeps each page's last state for the session, so Library › Biology is still open after a
  visit to Calendar.
- The kit's `<Page>` and `<ScrollArea>` do this; pages don't write their own restore code.

## Rail destinations

| Today | After | Why |
| --- | --- | --- |
| Home | Home | Unchanged |
| Library | Library | Gains Connected and Classes |
| Calendar | Calendar (Calendar, Tasks) | Gains outside calendars and every task |
| School | (removed) | Its classes are Library spaces, its tasks are tasks, its ManageBac choices are in Connections › School |
| (none) | Mail | Emails are a kind of thing of their own |
| Agents | Agents | Unchanged |
| Devices | Connections | Computers and accounts together |
| Profile | Profile (Passport, Your activity, Account) | Loses its Connections tab |
| School admin, Superadmin | Same, for admins | Rebuilt around statistics and management (09) |

Without a mail account, Mail opens on a short empty state with one action: connect an account.

## The pages

### Home
Today's greeting and brief, the week strip with tasks and events from every calendar, and "Pick up where you left off". One quiet line when something needs the person ("Notion needs
you"), linking to where it is settled. Home never manages anything; every card opens the place that does.

### Library
Where artifacts live and are organised. Detailed below.

### Calendar
Sub-pages **Calendar** (day, week, month; a timetable view of the week when the school has periods) and **Tasks**
(everything to do, from every source, assignments included). The sidebar lists every calendar by account with its
colour and an "Add calendar" row. Detailed in 04.

### Mail
Sidebar: All inboxes, each account, Drafts, Scheduled, Sent. A list, a reader, and writing as an Email artifact.
Detailed in 05.

### Agents
Unchanged by this plan, except that agents can use connections through the same permissions as Spectra (07).

### Connections
Replaces Devices. Sub-pages: **Overview** (the map, Needs you, Add a connection), one page per **connection** (each
computer, each account, School), **Activity** and **Settings** (defaults for new synced folders, where new artifacts
are kept, skipped file types). Detailed in 03. A computer's page holds today's Devices content (its folders, Office
files, settings, updates and logs), so nothing Devices does is lost.

### Profile
Sub-pages **Passport** (who you are, the passport and memory notes, as today's General tab), **Your activity**
([ACTIVITY.md](../product/ACTIVITY.md)) and **Account** (sign-in, email, sign out, delete account, through Clerk). A one-line "Your
connections" row links to Connections.

### Settings
Sections: Spectra AI (model, runtimes and subscriptions, permissions, AI use this month), Writing, Your day, Appearance
(theme, motion, island, workbars), Notifications, Storage (what Spectra keeps and what frees space). "Where artifacts
are kept" leaves Settings for Connections › Settings; a pointer row remains.

### School admin and Superadmin
Statistics, costs, limits, people, groups and messages. Detailed in 09.

## One home per thing

Rule: **a setting lives on the page whose content it changes; anything about an account lives in Connections.** Other
places may show the same setting, reading and writing the same value, never a copy.

| Thing | Home | Also reachable from |
| --- | --- | --- |
| Theme, motion | Settings › Appearance | Account menu toggle (theme) |
| Island position and wake | Settings › Appearance | The island's own menu |
| Passport and memory notes | Profile › Passport | Settings › Storage (export, clear) |
| Your statistics | Profile › Your activity | none |
| Sign-in, email, sign out, delete account | Profile › Account | Account menu (Sign out) |
| Google, Microsoft, Notion accounts | Connections › that account | Calendar's "Add calendar", Mail's "Add account", the Library's Connected "+", Add's "Connect another", setup: all open the same Connect sheet |
| A computer, its folders and Office files | Connections › that computer | A synced folder's menu in the Library |
| Where new artifacts are kept | Connections › Settings | Asked once when Spectra for desktop is first connected |
| Defaults for new synced folders | Connections › Settings | none |
| One synced folder's choices | Its **Sync settings** | none |
| Skipped file types (default) | Connections › Settings | A synced folder's Sync settings (override) |
| Saving Spectra's changes to files on a computer | Connections › that computer | Asked the first time it happens (02) |
| ManageBac choices | Connections › School | none |
| Class shelves | Library › Classes | Setup |
| Members and leaders of a shared space | That space's Share | School admin › Groups (for school groups) |
| Models and plans | Settings › Spectra AI | The model menu, on the island and in a chat's header (07) |
| What an AI may do | Settings › Permissions | Approval cards, a project's composer, Setup, Ctrl+K |
| AI use this month | Settings › Spectra AI | The island, when close to the limit |
| Which calendars show, their colours | Calendar's sidebar | Connections › that account (switch only) |
| Mail signature, default sending account | Mail's settings | none |
| Morning brief | Settings › Your day | none |
| Notifications | Settings › Notifications | The bell |
| Keyboard shortcuts | Help panel | `?` key |
| Storage used and what frees it | Settings › Storage | A computer's share on its Connections page |
| Limits (AI, storage, automation budgets) | Superadmin › Limits (09) | School admin sees its school's, read only |

## Shared pieces

These are built once in the component kit and used everywhere.

### New and Add
Two buttons, wherever things can be made or brought in.

- **New** makes: the artifact types (Document, Flashcards, Quiz, Plan, Presentation, Sheet, Code, Board, Agent), New
  folder, New space. In the Library it opens the composer at once (name, kind, where it goes); Folder and
  Space are kinds there too, named in the same field; no menu first. On Calendar it makes Event, Task and (for leaders)
  Assignment; on Mail, Email.
- **Add** brings in. It opens the **Add sheet**:
  - Left: sources. "From this device" (upload, also drag and drop anywhere), each computer, each account with files,
    "Flashcards from Quizlet or Anki", and "Connect another" at the bottom.
  - **Search comes first, and covers everything at once**: with no source chosen, typing finds files and folders on this
    computer, OneNote's notebooks, sections and pages, and the connected accounts. The computer is searched by the
    names Spectra for desktop indexes (`bridge-core/src/computer_index.rs`), once the person has said yes there, and
    leaves out what a connected account already covers (`cloud_drive.rs`).
  - Right: a browser for the chosen source with folders, multi-select, search, and "Recent" first. Folders show how
    many files they hold. Things already in the Library show where they are ("In Biology") and can't be added twice.
  - Above the footer, only when there is something to say: what adding this will do (02, "Before you add").
  - Footer: what is ticked and where it goes, "3 files, 1 folder → Biology ▾", with the place chosen already, and two
    buttons, **Copy** or **Sync** (Sync is the main one). Each is one press, with one quiet line under it: "A separate
    copy in Spectra" and "Changes go both ways".
  - Where only a copy is possible (uploads from a browser, Quizlet, Anki, CSV, email attachments), the footer has one
    button, **Add**, and no question.
  - Where the source only lets the person read (a teacher's view-only file), Sync brings changes in and the artifact
    opens read-only with "Make a copy to edit".
  - Nothing else is asked. How a synced folder behaves later is in its Sync settings (02).

### The placement footer
One component for every "where does this go" moment: the Add sheet, Save attachment (Mail), Save to Library,
Duplicate, Move to, Send to. It shows the full path, starts on the place things belong (02) or the last one chosen for
the source, and opens the same place
picker as Move to.

### Object menus
One menu per object type, defined in the App Map (07), shown on right-click, on the row's "⋯", and on long press.
Items are hidden when they don't apply, never disabled without a reason.

| Object | Menu |
| --- | --- |
| Artifact | Open · Open in Word / Google Docs / Notion (when synced) · Show where it is (from search, Home, Mail) · Share · Rename · Move to · Also show in · Duplicate · Send to (a computer folder, Drive, OneDrive, Notion) · Email it · Download as · AI changes · Sync now, Pause, Stop syncing (when synced) · Keep on this computer / Keep in Spectra (when Spectra for desktop is connected) · About this artifact · Delete |
| Folder or space | Open · New · Add · Rename · Move to · Colour and icon · Share (space) · Sync this folder to (02) · Delete |
| Synced folder | Open · Add · Sync now · Pause · Sync settings · Show on this computer / Open in Drive / OneDrive / Notion · Skipped files · Stop syncing · Delete |
| Task | Open · Mark done · Change date · Make a plan · Move to list · Open in its source · Delete |
| Assignment (leader) | Open · Handed in · Change due date · Duplicate to another class · Delete |
| Event | Open · Edit · Change calendar · Duplicate · Attach an artifact · Make notes · Delete |
| Email (received) | Reply · Reply all · Forward · Archive · Make a task · Add to calendar · Save to Library · Ask Spectra · Mark unread · Delete |
| Email artifact (draft) | Open · Send now · Schedule · Duplicate · Delete |
| Connection | Open · Sync now · Pause · Reconnect · Nickname · Colour · Disconnect |
| Thread | Open · Rename · Pin · Move to space · Delete |

Every card that stands for an object has its menu, wherever the card is: Home's "Pick up where you left off"
included. A chat on the island's bar has its menu above the open thread card, never under it, and the thread card
itself carries Delete chat, so deleting doesn't depend on finding a right-click. Deleting a chat takes all of its
tabs off the bar, and a work sent to the Trash anywhere leaves every list it shows in at once.

**Choosing several.** List and Cards choose the way a file explorer does: Ctrl (Cmd) adds or drops one, Shift
takes the range in the order shown, Ctrl+A and "Select all" in the view menu take everything in view, a plain click
opens and lets the choice go. With two or more chosen, a bar floats above the island with Move, Move to Trash, More
(the menu for all of them), Select all and Clear. Every action, from the bar, the menu or a drag, applies to all
of them.

### States: six words, shown only when needed
Anything synced (an artifact, a synced folder, a calendar, a mailbox, a connection) is in one of six states. Synced
shows nothing; the others show a small glyph on the row, the word on hover and in Details, and a sentence only when
the person needs to act.

| State | Glyph | When | Shown |
| --- | --- | --- | --- |
| Synced | none | Both sides match | Nothing |
| Syncing | turning arrows, with a count | Work is moving now, for more than 2 seconds | On the row; quick syncs show nothing |
| Waiting | clock | Something outside the person's control: the computer is off, an automation budget | Hover says why and when it carries on |
| Needs you | filled dot | Only the person can decide: a clash, a mass change, a missing folder, reconnecting | Row, Needs you list, bell |
| Paused | two bars | The person paused it | Row |
| No access | broken link | The other side refused or is gone: signed out, unshared, deleted | Row, with the one action that fixes it |

Today's words map onto these: Devices' Connected is Synced, Offline is Waiting ("Ana's laptop is off"), Edited in
both and Can't find it are Needs you. Connector states: `settled` is Synced, `waiting` and `sending` are Syncing (or
Waiting when held by a budget), `parked` is Needs you for clashes and No access for `CONNECTION_REVOKED`,
`REMOTE_GONE` and `REMOTE_FORBIDDEN`.

Beside the state, a small muted **source glyph** shows where a synced artifact comes from: a computer, Google Drive,
OneDrive, Notion, School. A copy and a Spectra-only artifact have none.

### Toasts, Needs you and activity
- A toast always names where something went and offers **Show** (and **Undo** when it can be undone).
- **Needs you** is one list across Spectra, shown on Connections › Overview (at most three, then "See all"), behind the
  bell, and as one line on Home. Each entry has the buttons that settle it.
- **Activity** is one feed of what syncing did (03), on Connections and in each artifact's Details.

### Empty states
An empty page shows what it will look like, with a small drawing and the one action that fills it ("Connect Outlook
to see your mail here"). Never a paragraph.

### Viewing PDFs and images
A PDF or image in the Library opens in a viewer in the Side or full page, never as a download. PDFs: pages with
thumbnails, zoom, text search and selection, rendered in the browser (PDF.js in a worker, loaded on first use).
Images: zoom, pan and rotate. A PDF is read straight from where its bytes are kept, never by way of the server, and its
pages are drawn one at a time, the one being read first. While its panel is resized the drawing stretches, and is drawn
again once at the size it comes to rest at. The AI reads them as it reads attachments (07).

## The Library in detail

### Sidebar
How it works is in [LIBRARY.md](../design/LIBRARY.md), "The side".

**Connected** lists each computer and each account that has files switched on, each with its glyph, and a state only
when it isn't Synced. A "+" at the end opens the Connect sheet.

**Shared with me** lists what people shared with the person, newest first, with who shared it and from which class
or group (11).

### A connected source's view
Opening, say, "Notion · School notes" shows:
1. A header with the account and "Manage in Connections".
2. **Synced folders** from this source and where each sits in the Library.
3. **In your Library**: every artifact from this source, grouped by the place it is in.
4. **New**: things Spectra has seen at the source but not added (newly shared Notion pages, Office files found on a
   computer). Each has Add; "Add all" uses the placement footer.
5. **Browse**, which opens the Add sheet on this source.

### Cards and list
- Both show the same sections in the same order ([LIBRARY.md](../design/LIBRARY.md)). Emails and events are never rows
  in the Library, and tasks show only when asked for.
- A class keeps To do, Your tasks, Past tasks and Results, read from items (04), and **Shared in this class** (11).
- **Widths are remembered.** How wide a work and a thread sit beside a page is kept across pages and reloads. While
  an edge is pulled only the panel moves; the page beside it is told the new width once, when it is let go.
- **Counts** ("12 artifacts") count artifacts only. Tasks have their own counts where they matter ("4 due this
  week").

### What a synced folder looks like
A folder drawing with two small arrows, the source glyph, and a state only when it isn't Synced. Its first scan shows
progress on the row, filling the folder drawing as files arrive ("Adding 34 of 120"), as the Devices page does today.
Artifacts inside that the source can't hold in its own format carry "Only in Spectra" (02).

### Where things land
The placement footer always shows the destination before anything moves, and these rules choose the default:

1. In a Library place: that place.
2. From any other page: the last place used for that source, or General the first time.
3. Inside a synced folder: where the source has it.
4. A new synced folder whose name matches a class: inside that class (as today).
5. Made from a conversation: the conversation's space, else General.
6. Saved from Mail: the last place used for Save to Library, else General.

"Your Library" is the top of the Library, for artifacts too: something put there stays there. Only something given
no place at all (made from a conversation with no space) lands in General. A file picked on its own through Bridge lands at the top and the Add sheet moves it where it
was sent; one Spectra already had stays where it is and also shows there.

### What opens by itself
- Making something opens it.
- Adding one thing while in the Library opens it beside the Library, and the Library moves to where it went with its
  row lit for two seconds.
- Adding several, or adding from another page, opens nothing; the toast says "Added 12 to History · Show".
- A synced folder's first scan never opens anything.

### Loading the Library
- **The device keeps the Library's index**: every artifact and place the person has, as names, kinds, places, source
  glyphs, states and update times, in IndexedDB, per person. Opening Spectra shows it at once from there.
- **Then only changes travel**: one query returns rows changed since the index's last update time (an `updatedAt`
  index), paged. The full index is fetched only the first time, or when the server says the index's format changed.
- **What is shown loads first**: the place on screen is read before the rest of the index fills in the background.
- **Never the whole document for a list**: lists read summaries; content loads when something is opened.
- **What was opened stays on the device** (`data/kept-bodies.ts`): opening it again shows it at once and asks the server
  only whether it changed since (`spectraArtifacts:getUnlessSame`), so an unchanged artifact is never sent again. What a
  page's upper sections said last is kept too (`data/use-last-answer.ts`), so nothing drops in above the list late.
- The index is cleared on sign-out.

### Moving
Drag and drop, Move to and Also show in (a second appearance) work as today. Moving into, out of or between synced
folders follows the sync protocol (02), which says when a move also moves the original.

Filing a synced folder's sub-folders and files elsewhere leaves no empty shell: once the last thing moves out of a
synced folder's top, the Library stops listing it. It still syncs, Connections still shows it and its link still
opens it, and it is back as soon as something lands at its top (a new file at the source, or something moved or
restored into it). A folder emptied into the Trash stays. Anything moved keeps where it comes from: an opened folder
and an artifact's details say the source, the account or computer it syncs through, and where it is at the source,
with Show in Connections (`sources.forNode` / `forWork`).

### Trash
Everything deleted goes to Trash for 30 days, with the date it will go, and with its content (02). Restoring an
artifact from a synced folder restores it at the source too.

## Ctrl+K: find, open and do

One box, opened by Ctrl+K anywhere, for:

- **Pages and sub-pages**, from the App Map, by name or by the words people use ("bin" finds Trash).
- **Settings**, each opened at its place ("dark mode", "signature").
- **Commands** the person can run here ("New document", "Sync now", "Move to…", which then asks where).
- **Things**: artifacts, folders, spaces, threads, tasks, events, emails (searched live in the provider, labelled
  by account), people to share with.
- **Not in your Library yet**: files and pages found in connected accounts, each with Add.

Kinds, days, spaces and works said in what is typed ("physics slides last week") are understood the way the Library's own search
understands them ([LIBRARY.md](../design/LIBRARY.md)). Works are found by name too.

Results show their source glyph and place. Arrow keys move, Enter opens or runs, Tab fills the selected result in so
a command can take its next part ("Move to › Biology"). Search over loaded rows runs in the browser, on the Library
index above, in a worker; providers are asked only for emails and "Not in your Library yet". **When nothing matches,
Enter sends what was typed to the island as a request to Spectra**, with the current page attached; the box says so
in its last row ("Ask Spectra: …").

## Old addresses

| Old | New |
| --- | --- |
| `/devices`, `/devices?tab=…` | `/connections`, the computer's page or its matching sub-page |
| `/profile?tab=connections` | `/connections` |
| `/profile?tab=analytics`, `/analytics` | `/profile/activity` |
| `/memory` | `/profile` |
| `/school`, `/school?section=classes` | Library › Classes |
| `/school?section=tasks` | `/calendar/tasks` |
| `/school?section=sync` | `/connections/school` |
| `/managebac` | School admin's ManageBac page for admins, `/connections/school` for others |
| `/timetable` | `/calendar` in the timetable view |
| `/chat`, `/artifacts`, `/workspace/<id>` | As today |

## Narrow screens and touch
The rail becomes a bottom bar of five (Home, Library, Calendar, Mail, More). The Library sidebar becomes a "Where"
menu at the top. The Add sheet is full screen: sources first, then the browser. The Connections map stacks vertically.
Long press opens object menus.

## Who sees what
- **No school**: no Classes, no School connection, no lessons in Calendar.
- **Everyone in a school** sees the same pages and can do the same things. Leading a class or group is per space
  (11): leaders also see "New assignment" and "Handed in" in that space.
- **School admin**: also School admin. **Superadmin**: also Superadmin.
- **No computer**: Connections shows "This computer" as an invitation; the Library has no computer under Connected.

## Decisions

| Decision | Rule | What would change it |
| --- | --- | --- |
| Sub-pages are path segments | The App Map and the AI name pages by address | None expected |
| Back restores scroll, open folders, selection and filters per history entry | Moving around must never lose the person's place | None expected |
| Account menu holds only Profile, Settings, Theme, Help, Sign out | SHELL.md; one home per thing | None expected |
| Synced shows no glyph, and syncs under 2 seconds show nothing | Principle 4: sync you don't notice | None expected |
| Add ends with Copy or Sync, with the place chosen already | Principle 3 | None expected |
| "Connected" is the sidebar word for sources; "place" stays the word for folders and spaces | The code and LIBRARY.md already use place | Testing showing people miss the section |
| One menu per object type, defined in the App Map | Every action on a thing is on that thing | None expected |
| The Library index is cached on the device and refreshed by changes only | Principle 6; bandwidth | None expected |
| Ctrl+K falls back to asking Spectra | One box for everything | None expected |

## Done when
- Every page in the rail has a manifest in the App Map, a header with "?", and sub-pages as addresses.
- Every row of the "One home per thing" table is true in the product; `check:app-map` reports no setting with two
  homes.
- New and Add replace today's long New menu; the Add sheet adds many files and folders from every source with
  structure kept, and asks only Copy or Sync, with the place chosen already.
- Back from a folder, a sub-page or another rail page returns to the same scroll position and open state, in a
  Playwright test for each rail page.
- A second visit to the Library shows its index before any network answer, and the reconnect query reads only changed
  rows (read budget test).
- Ctrl+K reaches every page, sub-page and setting in the App Map, and sends unmatched text to the island.
- Every old address in the table redirects.
