# The Spectra island

The island is where the user talks to Spectra, on every page. It replaces:

- the live dock;
- the floating run cards;
- the floating approval panels;
- the chat page's composer;
- every other composer.

It is one living object at the bottom centre of the screen. At rest it is just the prism. It shows only what matters
right now, and reveals more when the user reaches for it. The prism is made of the dot field (see [LIFE.md](LIFE.md)),
so every change of state is the same matter rearranging itself.

## Placement

- **Position.**
  - The island sits at the bottom centre of the stage, 16 px above the bottom edge.
  - It is centred on the stage, not the window, so it glides when the rail or Side changes width.
- **On Home** it is in the same place, always open. Only Home with every section off, the greeting alone, brings it up
  under the greeting ([HOME.md](../product/HOME.md)).
- **Present everywhere.** It is on every signed-in page, including Chat, Settings and a fullscreen artifact.
- **No reserved band.**
  - It floats over content and never pushes anything.
  - Scrolling pages add bottom padding, so their last line can scroll clear of it.
- **Opening upward.** Everything it opens grows upward from it:
  - the rail of thread tabs;
  - the composer as it gains lines;
  - questions;
  - the thread view.
- **Out of the way.**
  - While the user types in an editor, or drags anything within 120 px of it, the island fades to a faint prism and
    lets pointer events through.
  - It returns when the pointer comes back.

- **On a phone** it rests as the prism, in the middle of the bar at the foot, or at the end of an editor's tools. Pressed,
  the field opens where the bar was. In a thread the field stays open as the reply bar. A sheet hides it while it is up
  (see [SHELL.md](SHELL.md#on-a-phone)).

### The wake setting

Settings → Spectra → "The dock at rest" offers:

- **Always show the dock** (default): the dock rests at the bottom centre (see "The dock").
- **Show it from the edge:**
  - Nothing is shown at rest.
  - Moving the pointer into a 28 px band along the bottom centre (about 360 px wide) wakes the island, which forms
    straight into the dock.
  - Ctrl/Cmd + J also wakes it.
  - A "needs you" event still wakes it on its own.

## States

| State | What the user sees |
| --- | --- |
| **Rest** | The prism alone, about 30 px. It is still until the pointer comes near; then it leans toward it, and on hover it spins round once. |
| **Working** | The prism turns in 3D, and the spectrum flows round its edges. Faint spectral particles shed from it and drift into the field. When more than one thread is working, a small count sits beside it. |
| **Finished** | The prism spins once with momentum and settles. A short ripple runs through the field. The finished card rises from the thread's tab (see Sending). After it folds away, the prism keeps the full spectrum on its edges until the thread has been seen. |
| **Needs you** | The question card (below) comes up over the island at once. A warm orange light leans out of the prism. |
| **Hover** | The rail stands up on the bar's top edge (below) |
| **Composing** | The dock opens into the composer, with the rail standing on it |
| **Thread in focus** | On the chat page, or while a thread is open in the Side, the island rests as a slim reply bar bound to that thread ("Reply to *Photosynthesis deck*"), because writing is the main action there. The prism sits at its left end. |
| **Faded** | The user is typing in an editor or dragging nearby: a faint prism that lets pointer events through |
| **Hidden** | Ctrl/Cmd + . or focus mode. Only a "needs you" event breaks through: particles rise from the bottom edge into a small pulse that opens the question when clicked. |

## The rail

The threads stand on the island's top edge as folder tabs, in the bar's own paper:

```text
                  in play                ┆           put away
   ╭ + ╮╭ ◐ Chemistry quiz ╮╭ ● Essay plan ╮ ┆ ╭ ✓ Notes ╮╭ ✓ Timetable ╮╭ ✓ ╮
 ( ◭ Ask Spectra anything                                        attach  speak )
```

- **At rest** the tabs are tucked behind the bar. Only the threads in play show, as a lip a few pixels high in the
  colour of their state: violet while working, amber when they need the user, red when stopped, green when finished
  and not yet seen. Nothing else marks them, so a glance at the bar says what is going on.
- **Reaching for the island** (the pointer on it, or the keyboard in it) raises the tabs one after the other from the
  left. They go back down a moment after the hand leaves, unless a card is pinned, a menu is open or a tab is being
  dragged.
- **The tab in hand** is the same paper as the bar and joined to it, like the front sheet of a folder; the others are
  a sheet behind, with the bar's edge running under them. From the dock, the tab in hand is the one whose card is
  open; in the composer, the thread the composer writes into.
- **Width.** The rail stands on the straight part of the bar's top edge and never overhangs it. It shows the threads
  in play and as many put-away threads as keep their titles readable; the rest slide along under the hand. *New thread* stands
  before them. Everything else is in the menu, *Mark all as read* too, in words, while something is unread.

### In play and put away

Threads in play, left of the divider, need attention or are still moving:

- working;
- waiting for the user;
- finished but not yet seen.

The newest sits nearest the divider. When a finished thread has been seen (its card or the thread was opened), it
is put away the next time the rail goes down. It never moves while the user is looking at it.

Put-away threads stay right of the divider until the user dismisses them. Older ones are in Threads.

### Arranging tabs

The user arranges tabs:

- **Order.** Dragging a tab reorders it within its side. The order is kept.
- **Between sides.** Dragging a tab across the divider moves it to the other side, and it stays there:
  - a put-away thread dragged left stays in play, pinned, until it is moved or dismissed;
  - a thread in play dragged right is put away.
- **Dismissing.** Flicking a put-away tab to the right sends it to history with inertia. The keyboard equivalent is
  Delete, and the tab's context menu has it too.
- **During a drag:**
  - the tab lifts off the rail as a whole folder tab;
  - the other tabs part to make room;
  - crossing the divider makes it ripple.

### Tabs

- A tab is its title, as much of it as fits. Its state is its colour, on the lip and faintly in the paper: violet
  working, amber waiting for the person, red stopped, green finished and not seen, none once read. No icon.
- It has no buttons. Actions live in its menu and in its chat.
- The maximum width is about 190 px, and the title truncates.

## Pressing and pointing

**A tab is a work or a thread.** A work has one tab, for its [one chat](../product/WORK.md#one-chat); a thread that
belongs to no work has its own. Helpers never have one: a work's tab says "working" while they are at it, and that is
all the island shows of them.

- **Pressing a tab** opens its chat beside the page, and what is written in the bar goes there. There is no second
  step. A setting keeps it over the island instead.
- **Pointing at a tab** raises its card with the last reply, and the field goes on in that thread. The diagonal arrow
  in the tab and the card opens the thread full screen.
- **The field's line** follows the thread it writes into, open on the page or not: while it works, the step or the
  heading of its thinking ("Checking the latest draft…"); at rest, "Continue in Biology IA".
- **Moving through them:** Ctrl Tab, or Ctrl with the left and right arrows, opens the next one from any page.
- Tabs never change places while the pointer is among them.
- **Room.** With more than four tabs the bar widens (900 px at most, less on a narrow page), so six stand across it
  with readable names. The rest slide along.
- **Watch** is the one button for following a task: pressed in its thread, the page goes where Spectra goes until the
  task ends or the person does anything themselves (`docs/workspace/07-ai.md`).
- A tab's menu: Open its chat, Open the work, Show it over the island, Take off the island. A work's chat can't be
  deleted from there: it lasts as long as the work.

## The composer

The island's composer is Spectra's only composer.

### Opening

- Clicking the dock's field (or Ctrl/Cmd + J) opens it, and the bar widens from the centre to about 600 px.
- The rail stands on it. Its tabs say where the words go: the tab in hand is the thread being replied to. Clicking
  another tab turns the composer to that thread (on the chat page, the page changes to it); the first tab, "New
  thread", starts a new one. A thread in focus that has no tab stands in hand on its own.

### Writing

- Enter sends.
- Shift + Enter adds a new line.
- The field grows upward, line by line, up to about 8 lines, then scrolls.
- Pasting long text keeps it as text. It is not turned into an attachment.

### Attachments

The user attaches files in any of these ways:

- the attach button;
- drag and drop anywhere on the island;
- pasting files or images.

Attachments appear as small chips above the text and can be removed. Images show thumbnails.

### References

Typing @ opens a semantic picker of the user's artifacts, threads and events. A picked item becomes an inline chip.
This is the only way the user points Spectra at something explicitly. There are no automatic context chips:
Spectra finds what the user means itself (see [HARNESS.md](../ai/HARNESS.md#context)).

### The menu

The icon at the left end of the field opens one menu (`island-menu.tsx`). It holds everything about the island itself, so
the rail is left to the threads:

| Row | Beside it | Opens |
| --- | --- | --- |
| **Agent** | the one chosen, or Auto | Auto first, then the user's own, then Spectra's, a search, and a link to make one |
| **Model** | who answers, and how hard it thinks | The model menu, below |
| *a line* | | |
| *What the page adds* | the choice now | In a code project: **Project**, **Branch**, **Works in** and **Permissions** |
| *a line* | | |
| **Threads** | Ctrl Shift F | The switcher with every thread |
| **When I'm not using it** | the choice now | How the island rests |

**The field looks the same on every page.** A page with choices of its own puts them in this menu (`menu-rows.tsx`,
`IslandMenuRow`), never in a row under the words. In a code project on a phone the field is the thread's reply bar, as in any chat.

**The model menu** (`ai/model-panel.tsx`) is as narrow as the menu it opens from and about 250 px high. The chat's header opens the same one.

- **On its rail** are the makers' marks (ChatGPT, Claude, Spectra AI), a bar beside the one that answers, and a gear at the foot.
- **The search** has the keyboard as it opens, except on a phone, and looks through all makers at once (`model-search.ts`): by name, version ("opus 5.5",
  older versions too), maker ("anthropic", "openai"), what it is good for ("cheap", "strongest") and thinking ("sonnet high" chooses both). A
  slip of one letter is forgiven when nothing else fits. A model of a plan that isn't connected answers with "Connect Claude".
- **The models** of the maker looked at. One that is used up says until when.
- **Thinking** is one row: Low, Medium and High, and in code Extra high too, where the longer wait is worth it. A higher level that was asked for in
  words or chosen before stays in sight until another is picked; it is never changed silently.
- **What is left of the plan** is two short bars, for now and for this week (`plan-left.tsx`), amber under 15%; pointing at one says when it is full
  again. When the chosen family has a week of its own that is fuller, that one shows. An API key says that it is billed separately.
- **The gear** (`model-setup.tsx`) turns the same place to "This chat" (or "This work"): its **Helpers** and **Simple helpers**; and "Every new
  chat": main model, helpers, simple helpers and who goes on at a limit. The second part is Settings, Models, kept in the same place. Each row opens its
  list where it stands, so nothing opens over the menu.

- In **Threads**, resting on a row shows its last exchanges on a sheet beside the list, for works too, also one where
  nothing was said yet. The sheet stands on the right, narrower when it must (340 px at least), else on the left; with room
  on neither side (a phone) it stays away (`previewSeat` in `thread-preview.tsx`).
- A panel opens in the same place as the menu; Esc or the arrow at its top goes back one step, then closes it.
- The thinking level is remembered for each model (`ai.thinkingFor`). In a thread, the model is that thread's own.
- The icon is the prism for **Auto**, where Spectra picks the right agent for each request, and the agent's own mark otherwise.
- **Signing in** to Codex or Claude happens in the Model panel, where their models will be (`provider-setup.tsx`).
- **A tip**, once, the third time someone sends from the island and never during Setup: "Press the icon to change the
  agent or model."
- **How long it lasts.** An agent the user chose stays for that thread until they switch back to Auto.
- **Colour.** Each agent has a hue, and the composer's edge takes the hue of the agent the focused thread is with.
  The ordinary edge is Spectra's and is never an agent's. When an agent hands the thread to another mid-reply, the edge
  changes with it.
- **By page.** On `/profile` a new thread starts with Memory, until another agent is picked.
- **Passport.** A passport sent from the profile starts a Memory thread in the background: nothing opens, and its tab
  works on the rail.

### Sending

- The words travel into the dock, which takes the run in; its light shows working.
- Nothing opens at send. The thread arrives as a tab and the field says the step it is on ("Reading *Physics
  progress*…"); focused, it says "Ask something else". A reply to a thread still working joins its run instead of
  starting another.
- When a chat finishes while the person is elsewhere, a small card (320 px, `reply-peek.tsx`) rises out of its tab. That is a
  work's one chat, a code project's chat or a thread of its own, never a helper:
  - its name, and one or two sentences of what came of it, in the answer's own words (`gist`: past an opener like "Done!", past a
    heading or a list to the words that sum it up; no other model call);
  - the works it made or changed, two at most and "+2", each a press that opens it at the change, and **Undo**;
  - others that finish while it is up stand under it, a line each.
  Pressing it opens the chat. It comes as a question does ([How a card comes and goes](#how-a-card-comes-and-goes)). It never takes focus and has no close button. It
  goes back into its tab by itself ([Cards that leave by themselves](#cards-that-leave-by-themselves)); Esc sends it there too. It does not rise while a menu or dialog of the page is open or when the thread is already on screen, and it
  waits until a finished work has been sealed ([WORK.md](../product/WORK.md#finishing-a-work)).
- The setting "Open the thread when I send" (`ai.openConversationAfterSend`, off by default) opens it at send
  instead, beside the page when it was chosen in Setup.
- **Under a schedule's result** the island stands at the foot of the sheet, always open. What is sent there starts a thread that
  begins with that result, and the sheet gives way to it ([SCHEDULES.md](../product/SCHEDULES.md)).

### One at a time

One thing stands over the island at a time (`islandFront` in `island-model.ts`). What the person opened comes first: the menu, Threads, a thread's
pinned card. Then a question. Then what only came by: a card shown by pointing at a tab, and "It's finished".

- What isn't in front waits out of sight and whole: a half-made answer is still there after. Its time doesn't run while it waits.
- A pinned card gives way to the question its own thread asks. Pointing at a tab never takes a question away.
- The tabs go down while the island's own menu is up, which stands where they do.
- A card stands over its tab wherever the tab has gone since (`over-tab.ts`). A question stands in the middle.
- Up to 1100 px wide the question about cookies waits too.

### How a card comes and goes

A question, an OK and "Finished" are brought up by the island itself, and the light on its border does it (`card-light.ts`). Cards the person
opens (the menu, Threads, a thread's card) grow out of what was pressed instead.

- **It comes** in about 0.8 s. Two violet lights run in along the island's top border, one from each end, meet under the card, go up into its foot
  and round it anticlockwise, and that draws its border. The words are there as soon as the light reaches the card. Then the border takes its
  own colour and nothing of the light stays. Folded, the island sends it from round its icon.
- **It is answered**: the card folds down to the question and the answer, its border lights once, the tick is set, and after 1.2 s it goes.
- **It goes**, answered, put aside or left alone: it sinks a little and fades, in 170 ms. The next one waits for that.
- With reduced motion it is simply there, and simply gone.

### Cards that leave by themselves

The card of a finished chat and a question each stay 15 seconds, then go to where they wait (`card-life.ts`). Settings >
Appearance > The island has a choice for each: 5 seconds to a minute, "Until I put it away", or "Never" (it doesn't come up at all).

- **The count stands still** while the pointer is on the island, the keyboard is in the card, words or a choice are in it, or
  the window is hidden. Let go of, it stays at least 3 seconds more.
- **Where it waits lights once** as it goes: its tab; the side of the rail its tab is past; Spectra's icon while the island is folded.
- **A question that left is not answered**, neither yes nor no: the run goes on waiting. Its tab counts it, a red dot at the side of the
  rail says that one waits past it, and Spectra's icon wears a "?". Pressing the tab brings the card back.
  Pressing the icon opens the field, with the tab over it: a question from another chat never keeps anyone from writing.
  Only a question with no tab on the rail comes back from the icon itself.
  "Never" keeps the card down, never the mark; an island that hides leaves its icon up while a question waits.
- A screen reader is told that the question waits on its tab.

### Cancelling

Esc, or moving away with an empty field, cancels. Unsent text is kept as a draft per thread.

## The first time

Setup brings the island out once the person knows what a work is, and shows it by using it on one ([08](../workspace/08-first-run.md#the-island-shown-by-using-it)): the prism lands
in the middle, the island opens out of it as it does when it is pointed at, it folds to its icon, and the person picks how it waits and whether a thread opens beside the page, each seen on the island as it is chosen.
Until Setup ends its answers are practice, and a thread stays in the card over the page. The island isn't asked where to stand: it is in the middle.

## Questions and approvals

When a run calls `ask_user` or needs permission (see [HARNESS.md](../ai/HARNESS.md#permissions)), the question card
comes up at once ([How a card comes and goes](#how-a-card-comes-and-goes)). The prism radiates yellow and its
status dot turns yellow. Neither the composer nor the tabs open.

**The card.**

- **The question** is written in plain words: "Delete *Old notes* permanently?" or "Which class is this quiz for?"
- **Answers.** One form (`questions/question-form.tsx`), the same in the island, in a thread and in ChatGPT and Claude.
  - The question has the control that is quickest to answer: one or several options as rows, a dropdown, yes or no, a
    search for artifacts, a place, a day and time (with what the calendar already holds), an amount, an order,
    versions side by side, or pointing at a part of what is open.
  - Under a pick that isn't sent at once is a box for a note to go with it.
  - A short form has up to four questions under each other and is sent once.
  - The card is wider only for versions side by side. While the user points at a part, the island steps aside.
  - **Every choice is a row**, never a loose button, whatever is asked: allowing, choosing, deleting, sending. The last row
    is for words of their own ("Or write your own answer", "Or say what to do instead") and opens to write in when pressed.
  - **A yes or no is answered by its press.** An OK has Allow, whatever else the question brings ("Allow in this
    thread", "Don't ask again", with what it covers under it) and Don't allow; what goes to other people has Send and Don't send (`questions/approval.ts`). Anything else picked can take a note and is sent.
  - A press within 450 ms of the card coming up is not taken: it was meant for the page.
  - Where rows don't fit (a suggestion's card, an invitation in a list, the bar over an artifact), yes and no are one shape in
    two parts (`questions/answer-pair.tsx`). A dialog's Cancel and Save stay as they are.
- **"Open thread"** is a quiet text link.
- **Several pending questions** stack, showing "1 of 3", and the card steps through them.
- **Typing in the reply field** answers a question or declines an approval, with the text as what to do instead. The
  run resumes where it stopped.
- **Answering** sends the card back: it parts into dots that pour into the prism, which breathes, turns, and shows
  the working dot again.

**Afterwards.** In the thread the question folds to one line, "Which class is this for? › Economics HL". **Change**
opens it again while the reply it went into is the last word. The new answer goes in as a message, so nothing already
done is quietly rewritten.

## Arriving threads

When a thread is opened from the threads view or started elsewhere (for example "Ask about this" on an artifact):

1. The rail stands up.
2. The thread's tab is there, and the band crosses it once (with no tab yet, the dock).

## Keyboard and access

| Keys | Action |
| --- | --- |
| Ctrl/Cmd + J | Open the composer (bound to the thread in focus, if any) |
| Ctrl/Cmd + . | Hide or show the island |
| ← / → | Move between tabs when the island has focus |
| Alt + ← / → | Move the focused tab, across the divider as well |
| Enter | Open the focused tab's thread view |
| Delete | Dismiss the focused done tab |

- Finished threads and new questions are announced politely to screen readers.
- With reduced motion:
  - morphs and travels are replaced by cross-fades;
  - size changes are instant;
  - the prism stays still and changes only its light.

## Motion

Every transition is a morph of one continuous container (`shape-morph.ts`):

- **The container.** The island's paper is measured in the shape that was there and the one that comes, and a
  frame stretches from one to the other in about 300 ms, overshooting a little and settling. The dock and the
  composer share it, and a thread card grows out of its tab and folds back into it. The rail rides the shape's
  top edge as it changes.
- **The content** of the old shape fades at once; the new shape's fades in over the frame once it is nearly
  there (110 ms in), so the island reads as one thing that extends rather than one thing redrawn.
- **No dots.** The island's waiting and working are the skeleton's (LIFE.md): the working mark in the dock and
  on tabs, skeleton lines in a thread card while the answer is still coming.
- **The status dot** by the prism's top right corner keeps the state visible after each short moment (see
  [LIFE.md](LIFE.md#status-dot)).
- **Interruption.** Every transition can be interrupted from its current state, and nothing snaps.

[LIFE.md](LIFE.md) defines the field, its verbs and choreographies, and the prism. [MOTION.md](MOTION.md) holds the timings.

## Implementation

The island lives in `src/features/spectra/island/`.

- **One island, lent engines.** `IslandHost` (mounted by the app shell) renders `<Island />` with a general run
  engine. A page that owns a run engine lends it with `useProvideIslandEngine` (`engine.ts`), and the latest lender
  wins:
  - the chat page lends its engine bound to the open thread, and the island rests as its reply bar;
  - the Space and Library shell lends its engine with the continued thread as focus, resting as the reply bar
    while that thread is open in its panel;
  - the Agents page lends its engine, so an open agent is what Spectra is asked about;
  - elsewhere, the thread open in the route's Side (the `side.thread` bus query) is the focus.
- **No page has its own composer.** `CommandBar` remains only on the landing page.
- **Sending** follows "Sending" above; how long its card and a question stay is in `card-life.ts`.
- **Tabs** come from one shared store (`run-tabs.ts`); `island-model.ts` arranges them and ranks the one status.
  Which threads the user has seen is kept per browser (`seen.ts`).
- **Questions** (`questions.ts`) are one or more parts (`shared/questions.ts`). They merge the live harness question with saved runs waiting on the user
  (the open thread's own first; while it asks, other threads' stay on their tabs, `sortQuestions`), and each
  answers through the right path (harness answer, card action, choice continuation or a new turn).
- **The rail** (`island-rail.tsx`) draws the tabs and measures the shape it stands on (`useRailSeat`).
- **Arranging.** `arrange.ts` keeps the user's order per side and the threads moved across the divider (a choice
  belongs to the run it was made on; a put-away thread still comes forward when it needs the user).
  `use-tab-drag.ts` lifts a dragged tab into a ghost, moves its empty slot through the row (FLIP, so the others
  part), ripples the divider on crossing and throws a flicked put-away tab into history. Alt + ←/→ and the tab's context
  menu do the same from the keyboard and the pointer's other button.
- **Arriving.** `island.arrive` (emitted by the threads view) raises the rail and marks the thread's tab as
  arriving; with no tab yet, the dock.
- **Notices** (`notice.tsx`) rise above the dock: finished or stopped threads (named by the work the run made, when
  it made one), and every new
  notification (`island.notify`, from the account's notifications; opening one emits `notifications.choose`).
- **The app's words** ("Saved", "Could not move it") are notices too: `toast` from `@/components/ui/toast` hands them to the
  island, in the colour of what happened, with one action (Undo, Retry) and a duration (`Infinity` stays until dismissed). Pages
  without the island fall back to a plain toast.
- **Placement.** The island spans the stage between `--spectra-rail-width` and `--spectra-side-width` (published
  by the route's Side as it resizes) and glides when either changes.
- **Safe area.** The island's resting row registers as the composer band, so pages keep their last lines clear of
  it through `--spectra-composer-safe-area`.

## Cost

The island is on every page, so at rest it must cost nothing: no animation runs once it has settled.

- **The light** drifts for about nine seconds after it comes up, changes level or the field is taken, then holds where
  it is. While Spectra works, only the tide moves, fifteen times a second on one shared beat. Under a page it is a plain
  layer, never a blend mode, which would make a weak GPU read the whole page back on every frame.
- **The light that draws a card** is a few lines in one SVG, there for about a second and never at rest.
- **Movement** is `transform` and `opacity` only: the lap's lights, the rail following the bar, tabs changing places.
- **An answer's words** never redraw the island. It reads the engine through `useQuietIslandEngine`; what shows the words
  (the thread card, the thread beside the page) reads them with `useIslandExchange`.
- **The rail's seat** (its height and room) is written straight onto the band, so a bar changing width draws nothing in
  React.
