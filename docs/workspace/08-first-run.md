# 08 · First run, help and names

## What the person sees

Spectra says hello over the whole window, on its own moving background, with its prism to turn. The prism goes to the foot of
the screen and draws the island there. They choose how it waits, watch it used, and try it. Then Setup goes to the pages it talks
about, beside them, lights what it means and asks one thing at a time, and each answer changes something real. Meanwhile what they
bring in is read, so the end is **Home** with their first works on it, not a chat.

After that, a **New for you** card shows what each new ability unlocked, once, and the **?** beside every page title
explains the page, does its common actions and shows them around it.

## Setup

What it says and asks is plain data in `onboarding/setup-script.ts`; `setup.tsx` runs it. It alternates between two looks:

- **The stage** (`setup-stage.tsx`, `setup-finish.tsx`): the whole window. The words stand on Spectra's own background and nothing is laid
  over it, not even for the first instant.
- **Beside the app**: the real page with the thread next to it (`setup-thread.tsx`, said by the same renderer as any reply). The page is never greyed out, and what is on it can be used. What
  they had open beside pages is put away until the end.

| Step | Where | Asked | What it changes |
| --- | --- | --- | --- |
| Hello | The stage | Let's go | |
| The island | The stage | Waits as the icon (to begin with), always open, or out of sight. After sending: stay, or open the thread beside | The island's own settings, seen on it as they are chosen |
| Brief | Home, showing what a morning looks like | 7, 8, 9, another time, or none | The brief and its time |
| Workspaces | Library | Which classes are theirs; without a school, which workspaces to make | The classes chosen, each a workspace |
| Works | Library, Works | Makes sense | |
| Another AI | Library, Works | ChatGPT, Claude, Gemini, another, or none | Brings over what it knows, then offers to open Spectra there |
| Desktop | Connections, Computers | Put Spectra for desktop on (Windows and Mac) | Joins the computer |
| Accounts | Connections | Google, Microsoft, Notion | Connects them, with the Connect sheet (03) |
| Add | Library, with the Add sheet open | Got it | Nothing: it is shown, not used |
| Where work is kept | Connections, Settings | On this computer with a daily backup (recommended), online, or only here | Where artifacts are kept |
| The end | The stage, then Home | | Waits for the classes, the memory, the first works and the first brief, and opens Home with them |

Rules:

- **No way out, and never stuck.** While it runs the app goes only where Setup goes: the rail, search and typed addresses wait
  (`hooks/navigation-hold.ts`, `setup-guard.tsx`), and pressing one says why. A step that fails says so, with Try again and Carry on.
  Offline, the storage answer is kept and sent once there is a connection (`setup-unsent.ts`). A page that won't open doesn't
  hold it up.
- **No real thread starts.** From the island's step on, what they send is answered by a made-up world on the real island
  (`practice-world.ts`, `practice-replies.ts`), in its card only, never as a page. Its threads count as read once the island has been shown, and nothing of it is kept.
- **Asked only what matters.** Theme, clock, calendar, mail and agents are not asked. They never type out their subjects or what they are
  in the middle of: classes, another AI's memory and their accounts say it.
- **Bringing things in can be skipped**, and skipping says in one line what that means.
- **Set it all up for me** is on to begin with, once for the classes and once for the memory: what comes in becomes workspaces and works by itself. Off, it
  waits as suggestions ([PROPOSALS.md](../product/PROPOSALS.md#when-something-new-comes-in)).
- **Yes, get it starts the download by itself.** The steps are on the page beside; the thread says only where it is.
- **Where work is kept is asked only once the desktop app is there.** Downloaded and not started yet, Setup waits for it at the end, with Ask
  me later; then it is asked the first time Spectra sees the app.
- **It carries on.** The step is saved with the account and the answers in this browser, so a reload or another device
  goes on at the same question. Back returns to the question before.
- **On a phone** the page keeps the upper part and the thread the lower. The island's choices and demonstration, the desktop app and Add are left out.

### The island, shown by using it

- Its entrance is once: the prism falls to its place and draws the island's edge round itself (`island-entrance.ts`), and it folds to its icon.
- Spectra's own cursor then uses it (`island-tour.ts`): asks something, shows its tab, starts a second without waiting for the first, looks into
  one by pointing, carries it on by pressing, and starts a new one that already knows. The reason is said: in other AIs one chat is
  the only one that knows you; here every conversation has all of it.
- While it is shown the island listens to the demonstration alone. **Skip the tour** leaves it, and then it is their turn.
- What a cursor can show is shared (`demo-hand.ts`): the Add sheet is shown the same way (`add-tour.ts`), with their own things when something of theirs can be ticked
  there and an example otherwise. It says what would happen, and adds nothing. As soon as they use the sheet it is theirs.

### What comes in while it goes on

- The classes start to sync when they are chosen. A pasted memory starts to be read when it is pasted.
- Once the tasks are in, Spectra looks through all of it once ([PROPOSALS.md](../product/PROPOSALS.md#when-something-new-comes-in)) and makes, or suggests, the first works.
- The first brief is written at the end, from all of it.
- The end waits for these and says which it is waiting for, under the prism the first screen has. ManageBac gets 20 seconds there, then the rest goes on without it. A kind of data the school's key doesn't allow holds nothing up. After 45 seconds it offers to open Home while the rest comes in.
- Folders and accounts can take longer. Nothing waits for them: they are looked through when they are in.

### Spectra for desktop's own part

Someone set up already who puts Spectra for desktop on has three questions left (`desktop-setup.tsx`): a folder to begin with, their
ChatGPT or Claude plan, and where their work is kept.

- It begins after signing in, once the computer has joined, in the app's window or in the browser, whichever sees it first. The app asks nothing
  when it is opened, before anyone has signed in.
- Only once per account, and never when Setup asked these already, when where work is kept was chosen before, or when folders of this computer sync already.
- It waits while they are in the middle of an artifact, a chat or code, and comes on the next page.
- New to Spectra and first opened in the app: the whole of Setup, there.

## The highlight

A line of Spectra's light runs once round the part of the screen that matters, holds, and fades
([MOTION.md](../design/MOTION.md#the-highlight)). Setup uses it at each step, the help panel's **Show me around** for each
section in turn, a setting opened by name for its row, and Spectra AI anywhere (`open_in_spectra` with `highlight`).

## Tips

Something new that appears only once it is opened or picked has a tip (`TIPS` in `app-map/guide.ts`): a tab beside the page,
the tray, the row at the top of a work, Continue. One short sentence, an arrow at the thing itself, Got it. One at a time, once
the page is still and nothing else is open. It shows once each time Spectra is opened, and comes back until it is closed or the
thing is used. Escape closes it like Got it.

## Set up from ChatGPT or Claude

The first time Spectra is used in ChatGPT or Claude, the assistant offers to set it up. After a yes it draws one card with the subjects, works,
dates and notes it knows about the student, all in, with **Add to Spectra** and **Not now**. When it shows, what is on it and how
often are in [PROPOSALS.md](../product/PROPOSALS.md#the-first-time-in-chatgpt-or-claude). Nothing in Setup waits for it.

## New for you

The first time the person gains an ability after setup, a **New for you** card shows it, like a new ability in a game: the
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

### The help panel

The **?** beside each page title (and the `?` key) opens the help panel in the side:

- What the page is for.
- **Show me around**, which lights each of its sections in turn.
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
| **The sync picture** | The source's glyph and the prism, with two arrows between them (Sync) or a sheet duplicating (Copy) | The Add sheet's footer, Sync settings, first-time questions, setup |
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

- Setup: the same. The Library step lists the classes they teach.

## Activation, counted

Aggregated counters in the telemetry store (06): setup finished, first add, first New, desktop paired, first island
message, Passport stamped, active on day 7 and day 28, and how many people reached each New for you card. No
third-party analytics. Shown in Superadmin, and per school in School admin, as numbers only (09).

## Edge cases

- **No school**: the Library step offers workspaces to make instead of classes, and can be passed by.
- **Setup left halfway**: it goes on at the same question the next time Spectra is opened, on any device.
- **A connection that fails during setup**: it says why in plain words (03), with Try again; setup carries on.
- **Spectra for desktop is there already**: the desktop step shows this computer and goes on.
- **Reloaded near the end**: what was looked through already isn't looked through again.
- **An older Spectra for desktop** still asks about an AI plan when it is first opened. It does no harm.
- **Screen readers and keyboard**: every step, card and diagram works with both (WCAG 2.2 AA).

## Decisions

| Decision | Rule | What would change it |
| --- | --- | --- |
| Setup alternates between its own stage and the pages it is about | It shows people round while it configures, and it is how Spectra is used from then on | People not finishing it |
| It can't be left; what brings things in can be skipped | People who leave halfway never see what Spectra is (Pablo) | People getting stuck in it |
| The island first, and longer than the rest | It is how Spectra is used from then on (Pablo) | People skipping the tour |
| A daily backup is recommended | Fast and safe (Pablo) | None expected |
| It ends on Home, with works made from what came in | Nobody starts by reading a chat, or by typing what Spectra can find out (Pablo) | The first works being thrown away often |
| No page intros, open button hints or Finish setup card | They were second and third systems for what the thread and the help panel do | None expected |
| New for you cards, once per ability; no locked tiles | Show what was gained; never force a connection | None expected |
| Mail isn't ticked in setup | Setup stays short (03) | None expected |
| Help lives in the App Map; `check:help` folds into `check:app-map` | Spectra describes itself once | None expected |
| The reverse passport is a paste-out block | Paste-first, like Passport itself | None expected |

## Done when

- Five people new to Spectra finish setup unaided in about five minutes each, in a usability test, and afterwards bring in
  a file and make something without help.
- Reloading at any step goes on at that step, and no failure leaves anyone without a way on.
- Every answer is the setting it names, seen in Settings or Connections afterwards.
- It ends on Home with works made from their own classes and memory, each of which can be taken away.
- Pairing Spectra for desktop shows its New for you card once.
- `check:copy` passes with "Bridge" and the other words banned.
- Passport writes show a draft first and can be undone in one press.
