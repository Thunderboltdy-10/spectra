# 08 · First run, help and names

## What the person sees

The first day is a few short screens, each with one choice, and every one can be skipped: **Welcome**, **The AI you
use**, **Classes** (when there is a school), **Your accounts**, **Your Library**, **Spectra for desktop**,
**Try Spectra**, then Home. Nothing
is taught as a lesson. Instead, a few key buttons the person hasn't used yet show their hint open, one at a time,
until they are first used. What isn't done on day one waits on Home in a short **Finish setup** card. Each time the
person gains something new (installing Spectra for desktop, connecting Google), a **New for you** card shows what it
unlocked, once. After that, every page introduces itself the first time it is opened (a small picture, two lines,
"Show me"), and a **?** beside every page title explains the page and does its common actions. Nothing is ever
required: no account has to be connected and nothing nags.

## Setup

| Screen | What it shows | The one choice |
| --- | --- | --- |
| **1. Welcome** | The prism splitting light, and "Your files, calendar, mail and an AI that knows them, in one place" | Start |
| **2. The AI you use** | ChatGPT, Claude or another. Picking one shows every way it and Spectra work together (below) | Do any of them, or Skip |
| **3. Classes** (school only) | The classes ManageBac lists for the person, ticked (the classes they teach, for teachers) | Untick any to hide it; they become the Library's Classes |
| **4. Your accounts** | Tiles for Google, Microsoft, Notion and Upload, each with what it brings as chips (files, calendar, mail, tasks) | Connect one, or Skip |
| **5. Your Library** | Folder, workspace and work side by side, each as its real card with one line on what it is for (`onboarding/kinds.tsx`) | Next |
| **6. Spectra for desktop** | What it adds: folders on this computer, Word, Excel and PowerPoint files, and your own AI subscriptions. The download for this system, then "Waiting for Spectra for desktop…" until it pairs | Download, or Later |
| **7. Try Spectra** | The island with one suggested first message made from what was added ("What's due this week?" with a school, "What's in my Biology folder?" with files, "What do I have tomorrow?" with a calendar), and where the island sits and how to open it, as two small pictures | Send it, or Skip |
| **8. Done** | Home, with the Finish setup card and any New for you cards | |

### Screen 2: The AI you use

One page holds the three ways (`onboarding/ai-you-use.tsx`), easiest first. They never compete: the first is for when
the person is in ChatGPT or Claude, the third for when they are in Spectra. Each is a row that opens in place and says
when it is done.

1. **Open Spectra in ChatGPT (or Claude).** Works right away, nothing to install: the address already copied, their
   page opened, and the few presses left there. Left out where Spectra isn't offered to them.
2. **Bring over what it knows about you.** One message to copy there, its answer pasted back. The same flow as in the
   Passport, for the AI already picked. This is the only row for another AI (Gemini, Copilot).
3. **Use your plan in Spectra.** Spectra's own chats run on the plan they already pay for. It needs Spectra for
   desktop, so pressing it makes that the next screen, and the rest of Setup follows. Left out on a Chromebook, iPad
   or phone.

### Screen 4: Your accounts

- Tiles for Google, Microsoft and Notion, each with what it brings as chips (files, calendar, mail, tasks), and
  **Upload**, which works on every device. Pressing a tile runs the Connect sheet (03) inside setup, with Files,
  Calendar and Tasks ticked and Mail not.
- Connecting is an offer, never a step. Skipping every tile is normal, and the screen says so ("You can connect these
  any time in Connections").
- Nothing is taught here. New and Add are learned where they live, from their open hints (below).

### Screen 6: Spectra for desktop

- On Windows and macOS: the download for the system, and the screen waits for the pairing without blocking ("Later"
  is always there). When it pairs, the screen shows the computer's card and, if Claude Code or Codex is found on the
  computer, offers **Use your own AI subscription** ("Spectra can use your Claude or ChatGPT plan on this computer") ·
  Use it · Not now. AI subscriptions come here, after the desktop app, because they run through it.
- Where new artifacts are kept is asked when the computer first pairs, with "On this computer, with a copy in Spectra"
  recommended (WORKSPACE decision 33).
- On a Chromebook, iPad or phone the screen is skipped: "Spectra for desktop is for Windows and Mac. Everything else
  works here."
- If the person chooses Later, the step stays on the Finish setup card until a computer is paired. It can be
  collapsed, not removed, because local folders, Office files and own AI subscriptions depend on it.

### Moved out of setup

Each to the moment it matters: embedding and island tips (the first time the person does the thing), ManageBac sync
choices (sensible defaults, in Connections › School), Mail (asked when Mail is first opened).
Every screen has **Finish later**; the card holds the rest. Setup never blocks the app.

## Hints on key buttons

A few buttons matter more than the rest. Until the person has used one, its tooltip stands open beside it, as a small
hint in plain words with "Got it". Using the button, or Got it, closes it for good.

| Button | Hint |
| --- | --- |
| **New** (Library) | "Make a document, flashcards, a quiz and more" |
| **Add** (Library) | "Bring in files you already have" |
| **Sync** and **Copy** (the Add sheet's footer, the first time it opens) | "Sync: changes go both ways" · "Copy: a separate copy in Spectra" |
| **Search** (Ctrl+K) | "Find anything, or ask Spectra" |
| **The island** | "Ask Spectra anything about your work" |
| **Share** (an artifact's header) | "Send a copy or edit together" |
| **Hand in** (an assignment) | "Hand it in when you're done" |

Rules, so it never feels busy:

- **One at a time.** At most one hint is open on screen. When a page has several, the first in the table above goes
  first; the next waits for another visit.
- **After the page settles.** A hint opens only once the page's intro (below) is dismissed or absent, nothing else is
  open (menus, dialogs, the Side's sheets), and the page has been still for 1.5 seconds.
- **It comes back.** A hint returns on each visit to its page until its button is used or Got it is pressed.
- **Short list.** At most eight buttons in the whole app have a hint. A button gets one only when people miss it in a
  test or in the activation counters. Hints are declared in the App Map with the button (`hint` on its command, 07),
  and `check:app-map` fails above eight.
- **Tips.** Something new that appears only once it is opened or picked has a tip instead (`TIPS` in
  `app-map/guide.ts`): a tab beside the page, the tray, the row at the top of a work, Continue. One short sentence, an
  arrow at the thing itself, Got it. A tip comes before a button's hint, shows once each time Spectra is opened, and
  comes back until it is closed or the thing is used.
- Keyboard and screen readers: the hint is the button's description while it is open; Escape closes it like Got it.

## Set up from ChatGPT or Claude

The first time Spectra is used in ChatGPT or Claude, the assistant offers to set it up. After a yes it draws one card with the subjects, works,
dates and notes it knows about the student, all in, with **Add to Spectra** and **Not now**. When it shows, what is on it and how
often are in [PROPOSALS.md](../product/PROPOSALS.md#the-first-time-in-chatgpt-or-claude). Nothing in Setup waits for it.

## Finish setup

A card on Home with a progress ring and only the items that apply:

| Item | Done when | Opens |
| --- | --- | --- |
| Add your first files | Anything was added, in sync or as a copy | The Add sheet |
| Make something | The first artifact is made | The Library's New |
| Install Spectra for desktop | A computer is paired (Windows and macOS only). Stays until done | The download |
| Try the island | The first message from the island | The island, with a suggestion |
| Bring your memory | The Passport is stamped | Profile › Passport |

Each item opens its place and plays "Show me" there. The card goes when every item is done, or when the person hides
it (the desktop item then stays as a single quiet line until a computer is paired). A school's later arrival (an
invitation after signing up) adds a card "Your school joined Spectra: choose your classes".

## New for you

The first time the person gains an ability, a **New for you** card shows it, like a new ability in a game: the
ability's glyph drawing itself in (360 ms), one line on what it unlocked, and one or two **Show me** chips. It appears
on Home and, smaller, at the top of the page where the ability lives. Each card is shown once; dismissed, it never
returns.

| Gained | The card says | Show me |
| --- | --- | --- |
| Spectra for desktop paired | "Folders on this computer, Word, Excel and PowerPoint files, and your own AI subscriptions" | Sync a folder · Use your own AI |
| Google connected | "Drive files, Google Calendar, Google Tasks, and sending from Gmail" | Add from Drive · See your calendar |
| Microsoft connected | "OneDrive, Outlook mail and calendar, and To Do" | Open Mail · Add from OneDrive |
| Notion connected | "Your Notion pages, synced both ways" | Add Notion pages |
| A school joined | "Your classes, lessons and ManageBac tasks" | See your timetable |
| First thing shared with them | "Things people send you are in Shared with me" | Open it |
| Leader of a workspace for the first time | "You can create assignments and send things to everyone in it" | Create an assignment |

Abilities not gained yet are never shown as locked tiles or nags. Where a page would need one (Mail with no account,
a computer folder with no desktop app), the page's empty state says what would bring it, once, with one button.

## Every page explains itself

### The intro

The first time a person opens a page, an intro strip sits at its top: the page's picture, at most two lines, one to
three **Show me** chips, and Got it. Show me makes Spectra's cursor do that action on the page while the person watches
(07's performer). Dismissed, it never returns for that page. Pages and their intros come from the App Map, so a new
page has an intro the day it ships.

The Library's intro and help panel also show the difference between a folder, a workspace and a work (`kinds` on the
intro), with the same pictures as Setup.

The ten-step tour and the seven first-time tips are removed. Intros replace the tour; tips about doing a thing become
just-in-time hints declared in the App Map.

### The help panel

The **?** beside each page title (and the `?` key) opens the help panel in the side:

- What the page is for.
- Its sections, each with its common actions as Show me buttons.
- Questions and answers, each with Show me.
- What's new here (changes from the last 14 days).
- Keyboard shortcuts for the page.
- **Ask Spectra about this page**, which opens the island with the page attached.

The help content lives in the App Map; `check:app-map` keeps it true. FOUNDATION's separate help registry and
`check:help` are folded into it.

## Diagrams that recur

Built once in the kit, readable in light and dark, still under reduced motion, each with a text equivalent for screen
readers:

| Diagram | Shows | Used in |
| --- | --- | --- |
| **The sync picture** | The source's glyph and the prism, with two arrows between them (Sync) or a sheet duplicating (Copy) | The Add sheet's footer, Sync settings, first-time questions, setup, the Library and Connections intros |
| **The connection map** | The prism and its connections with their lines | Connections (full size), the Library's Connected section header |
| **Where it went** | The path of a new or moved thing ("Biology › Labs"), and its row lighting up on Show | Every "added" and "moved" toast |
| **Both trashes** | A file going to the trash on each side | The first-time delete question (02) |

## Passport, finished

- **A draft before writing.** Before Passport saves memory, it shows what it will save, topic by topic. The person
  removes or edits lines, then saves everything at once, with one receipt ("Saved 14 notes · Undo"). Undo removes the
  whole write and puts back any notes it replaced.
- **Copy for another AI** (the reverse passport): in Profile › Passport, a block of the person's memory and profile,
  in the same three depths, ready to paste into another AI, with Copy and "Download as text".

## Names

- One name for the app: **Spectra for desktop**. What it does is **syncing**. "Bridge" stays in code and logs.
- On-screen words are plain and literal: they say what a thing is or does, never a metaphor (WORKSPACE's Words).
- `check:copy` bans every word in WORKSPACE's never-on-screen list in user-facing strings, including the desktop app's
  own windows and tray. "Item" is flagged in user-facing strings, with an allowlist where it is plain English rather
  than a name for tasks or emails. The strings found while scouting that say "Bridge" are fixed in Phase 0 (10).
- `SPECTRA_COPY` (`copy/user-facing.ts`) holds the nouns and is used by the kit; today it is imported nowhere. Page
  titles come from the App Map.

## Leaders

Teachers lead their ManageBac classes; anyone the school admin makes a leader (a student running a club) leads that
group (11). Being a leader changes only what they can do in that workspace, nothing else.

- Setup: the same screens. Classes lists the classes they teach. Try Spectra suggests a leader's first message, such
  as "Make a quiz for 10B from this PDF".
- Their Finish setup card adds: Send something to a class, **Create an assignment**, **See what members see** (a
  class overview previewed as a member).
- A teacher who understands Spectra brings thirty students, so leaders' intros say what members see on the same page.

## Activation, counted

Aggregated counters in the telemetry store (06): setup finished, first add, first New, desktop paired, first island
message, Passport stamped, active on day 7 and day 28, and how many people reached each New for you card. No
third-party analytics. Shown in Superadmin, and per school in School admin, as numbers only (09).

## Edge cases

- **No school**: no Classes screen, no School connection.
- **Setup left halfway**: the card holds the rest; nothing is asked twice.
- **A connection that fails during setup**: the tile shows why in plain words (03), with Try again; setup carries on.
- **Spectra for desktop installed before setup**: screen 6 sees it paired and shows only the AI subscription offer.
- **Screen readers and keyboard**: every screen, intro, card and diagram works with both (WCAG 2.2 AA).

## Decisions

| Decision | Rule | What would change it |
| --- | --- | --- |
| Seven setup screens; everything else just in time | Decide when it first matters; setup under two minutes | Day-28 activity at least 10 points higher for people who did Passport in setup, in a test |
| Nothing is taught as a lesson; key buttons show an open hint until first used, one at a time, at most eight | Pablo's friends couldn't find how to bring things in, and lessons are forgotten | Hints being missed in a test (then the button's design changes, not more hints) |
| The desktop step stays on the card until a computer is paired | Several abilities depend on it | None expected |
| AI subscriptions are offered after the desktop app pairs | They run through it | None expected |
| New for you cards, once per ability; no locked tiles | Show what was gained; never force a connection | None expected |
| Mail isn't ticked in setup | Setup stays short (03) | None expected |
| Intros replace the tour | Every page explains itself | None expected |
| Help lives in the App Map; `check:help` folds into `check:app-map` | Spectra describes itself once | None expected |
| The reverse passport is a paste-out block | Paste-first, like Passport itself | None expected |

## Done when

- Five people new to Spectra finish setup in under two minutes each, unaided, in a usability test, and afterwards
  bring in a file and make something without help, guided only by the open hints.
- Never more than one hint is open at once, and a used button's hint never returns.
- Every page in the rail shows its intro once and has a working ? panel with Show me.
- Pairing Spectra for desktop shows its New for you card once, and the Finish setup item disappears.
- `check:copy` passes with "Bridge" and the other words banned.
- Passport writes show a draft first and can be undone in one press.
