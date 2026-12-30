# Shell and panels

## Regions

```text
┌──────┬───────────────────────────────────────┬──────────────────┐
│ ◆    │                                       │                  │
│ Rail │                 Stage                 │      Side        │
│      │                                       │  (one panel)     │
│      │               ◆  (island)             │                  │
└──────┴───────────────────────────────────────┴──────────────────┘
```

- **Rail:** navigation on the left. It collapses to icons.
- **Stage:** the page.
- **Side:** one panel on the right. It may hold several tabs, but it is never a stack of columns.
- **Island:** floats at the bottom centre of the stage, on every page. It is Spectra's only composer (see
  [ISLAND.md](ISLAND.md)).

**At most three columns are ever visible.** Page-internal columns count toward the three. When a page's own
navigation column would make a fourth, it folds into a breadcrumb with a popover.

## Two kinds of panel

| | Closable | Collapsible |
| --- | --- | --- |
| For | Transient work you opened: an artifact, a conversation, the threads view | Structural parts of a page: ManageBac details, Calendar plans, the artifact companion in fullscreen |
| Control | × in the header | A collapse chevron in the header |
| When hidden | Gone | Folds to a slim edge tab with its icon; one click restores it |
| Resizable | Yes | Yes |
| Maximise or fullscreen | No | No |
| Remembered | Its open tabs, per page | Its open or collapsed state and its width, per page |

**How it looks.** Both kinds look identical: the same PanelHeader, surface and resize handle. Only the control
differs. No panel has its own background colour, so the beige sidebar goes.

**When both want the Side.** A closable panel opening on a page with a collapsible side panel temporarily replaces
it. The collapsible panel tucks into its edge tab, and closing the closable panel brings it back.

## Fullscreen artifacts

- **Where an artifact can take the stage.** Only the pages that host artifacts as their main content: **Space**
  and **Library**.
- **Everywhere else, an artifact opens in the Side.**
  - Its "Open full" button moves to Space.
  - A shared-element transition carries the artifact from the panel to the stage.
- **The fullscreen layout:**
  - **Stage:** the artifact.
  - **Side:** the artifact's **companion**, a collapsible panel with these tabs:
    - Details;
    - Comments;
    - Activity;
    - Related: semantic links to other artifacts and threads;
    - Conversations: threads about this artifact.
  - The threads view or a conversation temporarily replaces the companion.

## Artifact in the Side: reaching its companion

An artifact in the Side cannot open its companion as another column, because that would make four. So:

- **The companion becomes an inner sheet** inside the Side panel.
  - It slides in from the panel's right edge, covering about 78% of the panel.
  - The artifact stays visible, dimmed, in the remaining strip.
  - Clicking the strip, the back control or Esc returns to the artifact.
- **Comments** anchored in the content show as small margin marks in this mode and open as popovers on their anchors.
- **The threads view** opens the same way.
- **One model throughout:** the companion is a column when there is room, and a sheet when its artifact is already
  in the Side.

## Width rules

The available width is measured, not the viewport.

| | Default | Minimum | Maximum |
| --- | --- | --- | --- |
| Side | 420 | 340 | 50% of stage plus side |
| Rail | 232 | 56 (icons) | — |

**Each page declares a stage minimum,** for example:

- Library: 560;
- Calendar: 640;
- Connections: 600.

**When space runs short, the shell gives way in this order:**

1. the rail collapses to icons;
2. the page's collapsible panels collapse to their edge tabs;
3. page-internal navigation folds into its popover;
4. the Side floats over the stage with elevation, instead of squeezing it.

Nothing ever wraps to a second row. AdaptiveBar handles the commands (see [LANGUAGE.md](LANGUAGE.md)).

**A narrow window on a computer** (half a screen, or Spectra beside a chat) is still the computer's Spectra: the rail
stays, as icons, and everything answers to a mouse.

- What a page shows depends on the width it has, not on the window: its styles ask their container, and a component
  that draws something else asks `useNarrowerThan(ref, px)`.
- A page's own column (the Library's side, the threads) lies over the page when both don't fit, only when asked for. A
  press outside it, Escape or choosing something in it puts it back.
- What is open beside a page covers it when there is no room for both. It keeps its row of tabs, which is how it is
  closed, and the island stands in the page's middle.
- Under 1024 px the island is always centred on the page, whatever the setting says: the screen's middle would lay it
  over the rail.
- Calendar under 560 px shows three days, from today, in place of the week.

## On a phone

The same pages at the same addresses, arranged for a hand. Never a second site, and never a page that only a phone has.

**What counts as a phone** is one query (`shell/phone-query.ts`): narrower than 480 px, or a touch screen narrower than
640 px, or one held sideways. The boot script marks the page with `html[data-spectra-phone]` before it is drawn; styles
use that or Tailwind's `phone:`, and components ask `usePhone()`. A tablet keeps the rail.

```text
┌───────────────────────┐
│ Title        + Add  … │
│                       │
│         page          │
│              ┌────────┤
│              │ Panel  │   what stands beside the page on a computer
├──────┬───────┴────────┤
│ Home │ Library ◆ Cal… │   the desk, with the open place as a tab of the page
└──────┴────────────────┘
```

- **The bar at the foot** (`phone-bar.tsx`) takes the rail's place. The desk shows under the page there, and on it stand
  the first three places of the person's own rail, Spectra's prism between them, and **More**, a sheet with the rest of
  the rail. The open place hangs from the page as a tab of its paper.
- **One thing at a time.** A work or a thread fills the screen, puts the bar away and carries a Back button; the phone's
  own Back does the same. Nothing opens beside anything.
- **Panels rise from the foot.** What a page has beside it on a computer (threads, folders, calendars, comments, a
  work's slides or files) is a folder tab on the bar (`PhonePanelTab`) or a button in the work, and opens as a
  `BottomSheet`. Pull it down, press the page over it or go Back to put it away.
- **Dialogs and large popovers are sheets too** (`data-dialog-sheet`, `<PopoverContent sheet>`). A small menu stays a
  menu, with rows a finger can hit.
- **The prism** is the island folded away. Pressed, the field opens where the bar was; in a thread it stays open as the
  reply bar.
- **Holding a finger** on something opens the menu a right click opens. A finger moving over a list scrolls it and never
  starts a drag; **Move to** in the menu does what dragging does.
- **Targets are at least 44 px**, or 40 px in a row of tools. Keyboard hints are left out, and what appears on hover is
  always there.
- **The on-screen keyboard** puts the bar away, and an editor's tools stand on top of it (`useKeyboardInset`).
- **Safe areas:** the page reaches under the notch and the home bar; what stands at an edge keeps clear of it itself.
- **Held sideways**, the bar is 44 px with names beside the icons.

## The threads view

The threads view is how the user finds any conversation.

**Opening it.**

- From the island (**All threads**, Ctrl Shift F) or the rail's Threads heading.
- It opens as a closable panel and temporarily replaces whatever the Side holds. Back restores it.
- In fullscreen it replaces the companion. When the artifact is in the Side, it opens as an inner sheet.

**What it contains.**

- A search field: "Find a conversation".
  - Search is semantic and hybrid across titles, summaries and messages (see
    [HARNESS.md](../ai/HARNESS.md#semantic-layer)).
- Below the field, **by work** (the default): what needs the person or is moving, then every work once with its
  earlier chats folded under it, then the threads that belong to no work. **By date** runs them all together. The
  choice sits in the search field and is the same one the rail uses.
- Each row shows the title, a one-line summary, the glyphs of related artifacts, and the time.

**Choosing a thread:**

1. The thread opens in the Side.
2. It joins the island's active threads.
3. The row sheds particles that stream into its new island tab (see [LIFE.md](LIFE.md)).

**The chat page.**

- The full chat page still exists. It shows the same thread component, on the stage.
- It has no composer of its own: the island rests there as a reply bar bound to the thread.

**Live everywhere.** Every page subscribes to one small Convex query, `spectraThreads.pulse`: when the account's
threads last changed and which runs are moving. It replaces polling the lists. A change (a thread started on another
device, a run finishing in another tab, a title arriving) becomes the `threads.changed` and `run.changed` events the
rail, the island and the threads view already refresh on, settled to one refresh per burst.

**First run.** Setup has the whole window first, on Spectra's own background, and then goes from page to page with the
person, beside the page on a computer and below it on a phone (`docs/workspace/08-first-run.md`). Until it is done the app goes
only where Setup goes, and `onboarding/setup-scene.ts` says what of the app is out. A "?" beside each
page's title opens its help panel. Nothing dims the screen: what matters is lit ([MOTION.md](MOTION.md#the-highlight)).

## The rail

- **Top:** the Spectra prism as the brand mark, beside a compact space or school switcher.
- **Navigation** (`docs/workspace/01-map.md`, "Rail destinations"; each appears when its phase ships):
  - Home;
  - Library;
  - Calendar (Calendar, Tasks);
  - Mail;
  - School;
  - Code, under School, while it is only for development (`CODE_AVAILABLE`);
  - Agents;
  - Connections (replaces Devices);
  - Profile (Passport, Your activity, Account);
  - School admin and Superadmin, for the people who have those roles.

  The person drags them into their own order. A page added later stands after the neighbour it has for everyone.
- **Work and threads** (`components/layout/rail-work.tsx`), under the destinations:
  - **Work:** every work in progress once, last worked on first. An edit in it or a message about it moves it up;
    opening it doesn't. Pressing it opens the work with its chat beside it.
  - **Main chat** hangs under its work, unfolded until the person folds it. It is Spectra itself and not one more
    thread: it stands under the prism on a soft tint, always by that name and never by a title. Pressing it opens the
    chat alone. A second line comes only while something happens: what it is doing, that it waits, or its new words.
  - A helper hangs under the main chat only while it is at it.
  - A work's chats are never among the threads, also when that work isn't shown.
  - **Threads:** the latest that belong to no work.
  - A menu sorts by work (the default) or by date, which runs both together.
  - Pinned artifacts are in the Library's Favorites and are not repeated here.
- **Schedules** (`schedules/schedules-rail.tsx`), at the foot over the account row: one line each, with a dot when there is
  something new. A press opens the result over the page. Nothing is there without a schedule, or when collapsed
  ([SCHEDULES.md](../product/SCHEDULES.md)).
- **Bottom: one 40 px account row**, a notifications bell, Settings and feedback.
  - The account row shows the avatar and name and opens a menu with Profile (also in the rail), Settings, Theme (a quick switch), Help
    and Sign out. Nothing else.
  - Notifications reach the person through the island; their history opens from the bell with an unread count.
- **Collapsed:** at 56 px, only the icons remain. Hovering shows the label as a tooltip. The prism stays at the top
  as the brand.

## Inside ChatGPT and Claude

The same shell, given another **place** ([`layout-profile.tsx`](../../src/features/spectra/shell/layout-profile.tsx)).
A component asks the profile what there is room for, never which assistant it is in.

- The rail starts collapsed and works as usual. There is no island and no window controls.
- It is often half as wide as a window: the rules for a narrow window apply, and under 480 px, or in the phone apps,
  the ones for a phone, with a fourth place in the bar where the prism would be.
- One background everywhere, the host's own. The active and hovered rail items wear the tone the stage would have.
- A button that would write in the island hands its words to the chat ([MCP.md](../MCP.md#the-same-rail-and-tabs)).

## Page anatomy

**The header line.**

- The page title sits on the left, in the display serif for top-level pages.
- The page's AdaptiveBar sits on the right.
- **Every title stands in the same spot.** The band above it is one token, `--page-title-top`
  (`spectra-tokens.css`): the Library's 44 px tab strip plus its header's 24 px. Pages without the tab strip take it
  through `PageBody` or the `page-title-lane` class, so moving between pages never moves the name.
- **Places keep their header's height.** A space or folder title is a size down (`level="place"`) but sits in the
  top title's line box, and the header keeps one greeting line's height even without one, so the bar under it never
  moves as the reader goes in and out.
- **The Library has no title at all**, in any of its places: the path in its bar is enough ([LIBRARY.md](LIBRARY.md)).
- Pages are left-aligned to the stage's 32 px gutter. Nothing centres a page's column.

**The bottom centre belongs to the island.**

- Pages never put fixed controls in the bottom 72 px of the central 480 px of the stage.
- Scrolling content adds about 88 px of bottom padding, so it can scroll clear of the island.
- The same rule applies on a fullscreen artifact.

**Empty, loading and problem states** come from the kit (see [MOTION.md](MOTION.md) for how they live).

## Per-page defaults

| Page | Stage | Side by default | Notes |
| --- | --- | --- | --- |
| Home | Hub | Nothing | |
| Code | A project's chat, or its home | Its own sidebar of projects on the left, collapsible; one panel at the right for the app, files, changes and terminal | See [12-code.md](../workspace/12-code.md). |
| Library | Cards or list | Its own sidebar on the left, collapsible | See [LIBRARY.md](LIBRARY.md). Spaces open inside it. The artifact can go fullscreen. |
| Space | A place in the Library | As the Library | `/workspace/<id>` redirects to `/library?workspaceId=<id>` |
| Calendar | Week or month; a day on a phone | **Plans**, collapsible | The grid opens on working hours (about 07:00), with a now line, quiet axes and type-coloured event markers |
| Calendar › Tasks | Every task from every source, assignments included | Details, collapsible | See `docs/workspace/04-calendar-tasks.md` |
| Mail | All inboxes, each account, Drafts, Scheduled, Sent; a list and a reader | The open email | See `docs/workspace/05-mail.md` |
| Settings | Sections | Nothing | The section list folds into a popover when the Side opens |
| Chat | The thread | Nothing | The same component as the Side thread. The island is its composer. |
| Connections | The map, Needs you, one page per computer and account, Activity, Settings | Details, collapsible | Replaces Devices; a computer's page keeps today's Devices content (see `docs/workspace/03-connections.md`) |

**Opening an artifact or conversation on any page** opens it in the Side, closable, temporarily replacing any
collapsible panel there.
