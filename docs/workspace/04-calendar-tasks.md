# 04 · Calendar and Tasks

## What the person sees

**Calendar** has two sub-pages: **Calendar** (day, week, month, and a timetable view when the school has periods) and
**Tasks** (everything to do, from every source). A sidebar lists the calendars and task lists as coloured **layers**,
grouped by account: Spectra's own, School, each Google or Outlook calendar, each calendar link.
Each layer can be shown or hidden, and carries a lock when Spectra may only read it. Nothing is copied between
calendars: an Outlook event stays in Outlook, a ManageBac deadline stays ManageBac's, and Spectra shows them side by
side. Tasks are things to do, not artifacts: they appear on the Library's shelves, on Home and here, never as rows in
the Library list, and done tasks disappear 30 days after they were done.

## The pages

### Calendar (`/calendar`)

- Views: day, week, month; **Timetable** when the school has periods (the week with rows for periods instead of hours,
  lessons and other items snapped to their period). Today's `/timetable` opens this view.
- **On a phone** it opens on today, with the week's days over it to press (a dot under each that holds something); the
  week becomes three days, and the layers rise as a sheet from their tab on the bar. A page narrower than 560 px on a
  computer shows three days from today in place of the week.
- Header actions: **New** (Event, Task) and Today.
- **Layers sidebar**, by account (the account's colour stripe and nickname):
  - Spectra (the person's own events, work blocks, reminders, dated tasks).
  - School: Lessons, Deadlines (ManageBac), and Calendar (links the school admin adds, 09), shown when the person has a
    school.
  - Each Google or Outlook calendar switched on, and each calendar link.
  - Each layer: colour dot, show or hide, lock when read-only, "⋯" (Colour, Only show this, Hide events also in
    another calendar, Open in Google Calendar or Outlook, Remove from Spectra).
  - **Add calendar** at the end: connect an account (the Connect sheet with Calendar ticked), switch on more calendars
    from a connected account, or paste a calendar link.
  - **New events go to**: the default calendar for new events, chosen from the writable layers. Spectra by default.
- An event opens in the side panel: title, time, layer chip, location, description (cleaned of scripts and tracking),
  attendees (read-only list with their answers), and actions from the Event menu (01): Edit, Change calendar,
  Duplicate, **Attach an artifact**, **Make notes** (a Document in the class or place it belongs to, linked to the
  event), Delete. Outside events show "Open in Google Calendar".

### Tasks (`/calendar/tasks`)

- Groups: Overdue, Today, This week, Later, No date; or by list or class (a switch in the header). Filters: source,
  class, list.
- Quick add at the top: typing "Bio essay Friday" makes a task due Friday in the default list (Spectra's own unless
  changed). The date is read in the browser.
- Each row: done circle, title, due, source glyph, class chip. Opening a row unfolds it in place. A task the person
  added is written right there: the title and notes are fields that save when left (a short mint sweep says it
  saved, and pressing elsewhere to close the row saves too), linked artifacts, "Show in Calendar", "Make a plan for
  this" (which becomes "Open the plan" once the plan is linked) and Delete. School tasks open their school record;
  outside tasks show "Open in its source". The Calendar card of the same task has the same fields.
- **Assignments** (11) are tasks with an artifact attached: the row shows the artifact's glyph and its hand-in state
  (Not started, Started, Handed in, Returned). Opening it opens the person's copy of the artifact with **Hand in** in
  its header.
- **Recently done** (the last 30 days) is collapsed at the bottom; nothing older exists.
- School tasks are read-only in their title, description and due date (the school decides those), and fully the
  person's in their own layer: done, notes, linked artifacts, planned work time.

### Where else items show

| Place | Shows |
| --- | --- |
| Home week strip | The next 7 days: events from every shown layer and tasks due |
| A place's overview in the Library | **Due soon** (tasks, assignments and events for that place in the next 7 days) and **Recently done** |
| A class's overview | To do, Your tasks, Past tasks, Results (as today, read from items) |
| Library list | Never |
| Counts and statistics of artifacts | Never; tasks have their own counts where they matter ("4 due this week") |
| Search | Tasks and events by title, with their layer |

## Layers and their truth

| Layer | Truth | In Spectra | Writable |
| --- | --- | --- | --- |
| Spectra | Spectra | Kept until deleted | Yes |
| School · Lessons | ManageBac (or the school's timetable) | Only the timetable (slots and periods) and the school-day list, re-read daily; dated lessons are worked out on the device (below) | No |
| School · Deadlines | ManageBac | Compact row kept while the person is in the school; details 30 days after due (below) | Only the person's own layer |
| Google Calendar, Outlook | The provider | A cache from 30 days back to 180 days ahead | Per calendar: the person's own calendars yes; shared read-only ones no |
| Google Tasks, Microsoft To Do | The provider | Undone tasks, and done ones for 30 days | Yes |
| Calendar link (.ics) | The link | The same window as other calendars, fetched every 6 hours while the person is active | No |
| School · Calendar | The links the school admin adds (09) | The same window, fetched once for the whole school every 6 hours while any member was active in the last 7 days | No |

Spectra never copies an event or task from one layer to another by itself. "Change calendar" moves an event to
another writable calendar on purpose: it is created in the new one and deleted from the old one, which says so before
doing it ("Move to your Outlook calendar? It will be removed from Google Calendar").

### Seeing Spectra's events elsewhere

Off by default. In the Spectra layer's "⋯":

- **Subscribe from another calendar** (recommended): a secret read-only calendar link to paste into Google Calendar,
  Outlook or a phone. It can be reset at any time, which breaks the old link.
- **Put Spectra's events in my Google Calendar** (or Outlook): Spectra creates a calendar named "Spectra" in that
  account and keeps Spectra's events in it both ways. Editing one there edits it in Spectra; deleting one there
  removes it in Spectra, with "Put it back" in the activity line for 30 days.

### Lessons and the Week 1 / Week 2 rhythm

ManageBac's timetable names a cycle day and a period ("Day 7, period 3"), not a date. Its school calendar names each
date that has school and that date's cycle day. Lessons are the two put together, so nobody enters days, holidays or
weeks:

- **ManageBac says which days have school.** `GET /v2p2/school/programs/{code}/academic-years/{id}/calendar` lists the
  dates of the year with their `rotation_day`. A date it leaves out (a weekend, a holiday, a day off added later) has no
  lessons. The cycle day is ManageBac's own, so whatever the school does after a break is followed.
- **Each programme has its calendar.** A class uses the one of its own programme. Programmes with the same days share
  one row; a class that names no programme uses the first.
- **Without it, every weekday counts**, from the first Monday of the school year: only until the first read, or where the
  school's API key isn't allowed to read the calendar.
- **Period times are the one thing entered by hand.** ManageBac's API gives a period's number but not when it starts
  (looked for in its v2, v2p2 and v2p3 documentation and in a real school's answers). School admin › ManageBac lists
  the periods the timetable uses, and the admin gives each a start and an end once (09). People see a quiet "Week 2"
  label in the Timetable view and on Home.
- **Not stored as rows.** Spectra keeps the timetable slots, the period times and the days with school (one small
  row per school per year, `schoolDays`). The browser works out the lessons for the range on screen with one shared
  expander, the same the server uses for reminders, the brief and the AI. Notes and artifacts attached to a lesson are
  kept by class, cycle day, period and date (`outsideItemLinks`).
- **Read again with the syncs**: a member's sync looks at the school's calendar when nobody's has for three hours, once
  for the whole school. A change is applied at once, for everyone in the school, without touching anyone's own notes; the
  same calendar again writes nothing. A calendar that can't be read never fails the member's sync.

Today's per-date lesson rows in `calendarItems` are removed once the expander ships (10).

### The same event in two calendars

An invitation accepted in two accounts, or school events that also arrive through a calendar link, appear twice.
Spectra matches them by their shared calendar identity (the iCalendar id both Google and Outlook expose), or by the
same title, start and end. Matches are stacked as one block with a small "2" mark that expands. A layer's "Hide
events also in another calendar" hides its copy. Nothing is ever deleted because it is a duplicate.

## Keeping outside calendars current

- **The window**: Spectra keeps outside events from 30 days back to 180 days ahead. Going further than that in the
  page fetches the range live from the browser, straight from Google or Microsoft with a short-lived token (03), and
  keeps it only in the browser.
- **Both ways**: a calendar that can be written to is changed from Spectra as if it were Spectra's own. A new event, a move,
  new words or a deletion goes to Google or Outlook first and then shows here as the provider has it.
  - Changed on both sides at once: fields that differ are joined; the same field changed twice keeps the calendar's own version, and
    the person is told.
  - A repeating event is changed as **this one** or **every one**. Moving a whole series to another day is left to the calendar itself.
  - An event with guests is only changed in its own calendar, since a change there writes to other people.
  - The AI asks before it removes an outside event, always.
- **Changes**: each switched-on calendar has a push channel (Google watch per calendar, one Graph subscription for all of an
  account's) in `providerChannels` (03). A ping marks the calendar changed; the worker fetches only what changed with the provider's incremental sync
  token (Google's sync token, Graph's delta link). When a token expires (Google answers 410), the window is fetched
  again in full.
- **Without pushes** (local development, a channel that lapsed): each calendar is looked at every 30 minutes, every 6 hours when
  its channel works, and whenever Spectra is opened if the last look was over 5 minutes ago. Sync now is on each layer.
- **What follows from a change**: suggestions are looked at again before the person usually comes, or at once when it is about
  the next 24 hours. An event taken off the calendar takes its suggestion along
  ([PROPOSALS.md](../product/PROPOSALS.md#when-something-new-comes-in)).
- **Repeating events**: Google gives series (the rule and its exceptions); Spectra keeps the series once and the
  browser expands it into occurrences for the range on screen, with one shared expander also used by the server (the
  AI, reminders, the brief) so both agree. Outlook's delta gives occurrences already expanded; Spectra keeps those as
  they come.
- **Big calendars** (a shared school calendar with thousands of events): at most 2,000 events per calendar are kept;
  beyond that the calendar is fetched live only, with a note on the layer.
- **Declined invitations** are hidden unless "Show declined" is on.

## Tasks are items

A task is a row, not an artifact. It has a title, notes (up to about 20,000 characters), a due date and optionally a
start, a status, its source and list, its class or place, and linked artifacts.

| Source | Where the row lives | Notes |
| --- | --- | --- |
| Spectra | `calendarItems` (kind task), as today | The person's own |
| School (ManageBac) | The school's record (`externalRecords`) plus one deadline row in `calendarItems`, with the person's own layer on it | Read-only fields from the school |
| An assignment (11) | `assignments`, one row per space, read by every member through membership; the person's state is in `handIns`, created when they first open it | Leaders create them |
| A task inside a Plan | The Plan artifact, shown through today's plan-task read model | A Plan stays an artifact |
| Google Tasks, To Do | `outsideItems` (below) | Two-way per list |

**Plans stay artifacts.** A Plan (a board or timeline of many tasks) is an artifact in the Library. Its tasks appear in
Tasks like any other. "Make a plan for this" on a task (`calendar:makePlanFor`) creates "Your plan for <task>", a
Plan artifact carrying the task's notes, links it first on the task and opens it in the Side; pressing it again opens
the same plan. A task's own title, notes and links change through `calendar:editPersonalItem`; the old adopt-as-task
path is gone, and adding a task or an event never makes an artifact.

**ManageBac stops creating an artifact per task.** Today every ManageBac task becomes a planner artifact and a Library
node, which floods the Library. From now on a ManageBac task is its school record plus one deadline row with the
person's layer. Nothing appears in the Library list.

## How long things stay

| What | Kept |
| --- | --- |
| A Spectra task, done | 30 days after it was done, then removed |
| A Spectra task, not done | Until the person deletes it. When tasks are more than 60 days late, the Tasks page offers "12 old tasks · Review" once a month |
| A School deadline | Its compact row (title, class, due, the person's status and links) while the person is in the school; its details (description, attachments list) dropped 30 days after the due date and fetched again from ManageBac when opened |
| Outside tasks | Undone ones while the list is switched on; done ones 30 days after they were done |
| Outside events | Inside the window; older rows removed by the daily sweeper |
| Spectra's events, work blocks, reminders | Until deleted |
| Reminder deliveries | 7 days (trace) |
| Links and notes the person attached to outside events and tasks | As long as the person keeps them, even when the cached event leaves the window |

The device's overview cache in the browser follows these windows (today it keeps 365 days and 600 rows).

## Where the data lives

| What | Where |
| --- | --- |
| Spectra's events, tasks, work blocks, reminders, School deadlines with the person's layer | `calendarItems`, as today, with its read models. Its school field becomes optional, so a person without a school (or whose membership ended) keeps a calendar |
| Calendars and task lists switched on | `calendarLayers` (new): account (or the school, for School · Calendar layers, whose `outsideItems` every member can read), connection, kind (calendar or task list), the provider's id, name, colour, writable, shown, the sync cursor, the last full fetch, state |
| Cached outside events and tasks | `outsideItems` (new): layer, provider id, shared calendar id, title, start, end, all day, time zone, location, a short description, status, due, done time, the series rule or the series it belongs to, the provider's version. No read models and no triggers: the page reads it by layer and date range and merges it with Spectra's items in the browser |
| What the person attaches to outside events and tasks | `outsideItemLinks` (new): keyed by the provider's identity, so it survives the cache being swept |
| Lessons and periods | Today's timetable records and period maps, plus `schoolDays` (new): per school, year and calendar, the days with school and their cycle day, copied from ManageBac. No per-date lesson rows |
| Assignments and hand-ins | `assignments` and `handIns` (11) |
| Pushes | `providerChannels` (03) |

## The AI and Calendar

The calendar tool reads every shown layer and Tasks, and creates, moves and completes events and tasks in a chosen
layer. Writing to an outside calendar follows the person's AI permissions (07). Anything that would send an invitation
to other people always shows an approval card that names them. Spectra's reminders cover Spectra and School items;
outside calendars keep their own reminders, so nothing is reminded twice.

Inside ChatGPT or Claude, the assistant can copy chosen events from another calendar connected there. A copy says which
app it came from and when. Copying the same event again updates it rather than adding a second one.

## Edge cases

- **Time zones.** Events keep their own time zone and are shown in the person's. All-day events never shift a day.
  Daylight-saving changes are handled by the expander.
- **Editing a repeating event.** "This event · This and following · All events" for Spectra's series; this one or every one
  for outside ones.
- **A calendar deleted at the provider.** Its layer goes, its cache is removed, an activity line says so. Artifacts the
  person attached or made as notes stay where they are in the Library; only the link to the event goes.
- **A calendar link that stops answering.** The layer shows No access; its cached events stay until the window
  passes them.
- **A school whose calendar in ManageBac is empty.** Every weekday counts until it is filled in there.
- **A disconnected account.** Its layers leave Spectra (03).
- **Several calendars named "Calendar".** The layer shows the account's nickname before the name.
- **A school without periods.** No Timetable view.

## Moving existing data over

- Single-task artifacts (one task, made per ManageBac task or by hand) become task rows, unless they hold Spectra-only
  data (comments, notes added in the artifact, attachments, shares, named versions, links from other artifacts).
- Untouched ManageBac projection artifacts and their Library nodes are deleted.
- Touched ones become "Your plan for <task>", a Plan artifact in the class, linked to the task.
- Per-date lesson rows are removed once the lesson expander is live; anything attached to one moves to
  `outsideItemLinks`.
- The migration runs per person, in batches, with a count before and after; it is undoable for 30 days from a saved
  list of what it changed.
- As shipped (Phase 5): two rounds in `taskMoves`, the school round and the **hand** round (`round: "hand"`). The hand
  round turns each untouched hand-made task work into its row again (notes from the work's description, links kept)
  and archives the work; a work with subtasks, attachments, a progress note, personal overlay, more than one task or
  planned time stays a work and opens from its row ("Open task"). Settings lists one "Put back" per round under Tasks.

## Decisions

| Decision | Rule | What would change it |
| --- | --- | --- |
| Outside calendars are layers; nothing is copied between calendars | One truth per thing | None expected |
| Outside events are cached in a window (30 days back, 180 ahead) in a lean table without read models | Cost; the Home strip, reminders and the AI need them | Calendar pages slower than 300 ms to show a week |
| Repeating series are expanded in the browser | Browser first | None expected |
| Spectra's events reach other calendars only when the person asks; the secret link is recommended | Never write to someone's outside calendar unasked | None expected |
| Tasks are items; ManageBac stops making an artifact per task | WORKSPACE decision 12 | None expected |
| Lessons are worked out on the device from the timetable and the school days, never stored per date | Lessons change; fetch when needed | Timetable views slower than 300 ms |
| School days, holidays and cycle days are copied from ManageBac, never set in Spectra | Pablo: one place to keep them, and it is already right there | A school that doesn't keep its calendar in ManageBac |
| Done tasks go after 30 days; undone ones are never removed by themselves | Pablo's brief; losing a task to do is worse than clutter | None expected |
| Duplicates are stacked, never deleted | No work is ever lost | None expected |

## Done when

- A Google account connected once shows its calendars as layers with no second connect.
- An Outlook calendar and a ManageBac deadline appear side by side, each in its colour, nothing copied.
- A ManageBac sync creates no Library nodes and no per-date lesson rows.
- A holiday in ManageBac's calendar shows no lessons, the week after it shows the cycle week ManageBac gives it, and a day
  off added there empties that day in Spectra after the next read.
- The Library list and artifact counts contain no tasks, events or emails.
- Done tasks older than 30 days are gone, and the sweeper's counter shows it.
