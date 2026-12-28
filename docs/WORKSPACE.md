# Spectra as a workspace: the plan

Revised 28 November 2026. This plan replaces `docs/FOUNDATION.md` as the plan of record. FOUNDATION stays as
history. Where the two disagree, this plan wins. The detail lives in `docs/workspace/`. The diagrams in
`docs/WORKSPACE.html` were drawn before this revision; where a diagram and a file disagree, the file wins.

## How to read it

| File | What it settles |
| --- | --- |
| [01-map.md](workspace/01-map.md) | Pages, navigation, going back, where every thing and setting lives, the shared pieces (New, Add, menus, states), the Library, search |
| [02-sync.md](workspace/02-sync.md) | The sync protocol: Sync and Copy, what happens to every edit, rename, move and delete on either side, and how no work is ever lost |
| [03-connections.md](workspace/03-connections.md) | The Connections page, accounts and what each brings, each provider, the change pipeline, development and staging |
| [04-calendar-tasks.md](workspace/04-calendar-tasks.md) | Calendar and Tasks: outside calendars, tasks as items, the timetable and its weeks, how long things stay |
| [05-mail.md](workspace/05-mail.md) | Mail: accounts, the Email artifact, scheduled sends, reading without storing, AI in Mail |
| [06-data.md](workspace/06-data.md) | Where each part runs and why (by price), how long data stays, what it costs, how cost is measured, limits |
| [07-ai.md](workspace/07-ai.md) | The App Map, the AI, choreography in pages and inside artifacts, reading PDFs and images, runtime switching |
| [08-first-run.md](workspace/08-first-run.md) | Setup, open hints on key buttons, the desktop app step, things that unlock when first gained, help, names |
| [09-admin.md](workspace/09-admin.md) | School admin and Superadmin: statistics at every level, costs, limits, messages, school setup |
| [10-sequence.md](workspace/10-sequence.md) | Phases, rules for every phase, acceptance checks, the fix list |
| [11-sharing.md](workspace/11-sharing.md) | Sharing a copy or editing together, class and group spaces, leaders, assignments and handing in |

Pablo: read this file, then the "What the person sees" part at the top of each file. Agents: read this file and
**every** file in `docs/workspace/` before starting any phase, because most topics touch each other, and the design
documents in `docs/design/` before any UI work. Every decision is written as the decision, the rule that decided it
and what would change it. Nothing here waits on anyone.

## What changes for a person, in one week

Ana is a student at a school that uses Spectra and ManageBac. She has a laptop at home and a Chromebook at school.

1. **Day one.** Setup is short. Her classes are already there, because ManageBac is the one connection Spectra makes
   by itself. She connects her Google account. Setup asks her to install Spectra for desktop; she skips it for now,
   so it stays on her setup card. In the Library, the **Add** button has its hint open ("Bring in files you already
   have"), because she hasn't used it yet. She presses Add, ticks her Biology folder in Drive and presses **Sync**,
   and the hint is gone for good.
2. **Her files.** The Biology folder appears in the Library with its subfolders. She doesn't see any sync states,
   because there is nothing to tell her. When she edits a document in Spectra, it changes in Drive too.
3. **Her calendar.** The first time she opens Calendar, a small card says "Your Google calendar shows here · Show
   me". Her ManageBac lessons show as Week 1 and Week 2, and the holiday week has no lessons.
4. **Her laptop.** She installs Spectra for desktop. A card shows what it unlocked: syncing folders on her laptop,
   Word files, and using her own Claude or ChatGPT subscription. She syncs her "School" folder. When she deletes a
   file there in Spectra, it goes to the laptop's Recycle Bin, and the first time Spectra asks whether she wants that.
5. **Mail.** She connects Outlook, writes an email to her teacher and schedules it for 8:00. Spectra sends it then.
6. **Class.** Her teacher sends the class a quiz as an assignment. It shows in her Tasks with a due date. She does the
   quiz and presses **Hand in**. Her teacher sees her answers only after she hands it in.
7. **Spectra itself.** She presses Ctrl+K, types "trash" and goes straight there. When she types something Spectra
   has no page for, Enter asks the AI instead. When the AI does something, it does it on the page she is looking at.

## Principles

1. **One space.** Everything a person makes, brings in or connects shows up in one Library, one Calendar, one Mail
   and one search. Other pages show parts of the same things, never a second copy.
2. **Connect once, use everywhere.** One connection to an account brings everything Spectra uses from it (files,
   calendar, mail, tasks). Each page can switch on what it needs with the same steps.
3. **Sync or copy, nothing else.** Adding something asks one question: sync it, or make a copy. A synced folder is one
   folder in two places. A copy is Spectra's own.
4. **Sync you don't notice, the same everywhere.** When syncing works, nothing on screen talks about it. States
   appear only when something is wrong or waiting, and a choice is asked only when only the person can make it. It
   looks and behaves the same for a computer, Drive, OneDrive and Notion: the same buttons, words, states and
   questions. Where a source truly can't do something, that one difference is said plainly when it matters. Inside,
   each source may work differently.
5. **No work is ever lost.** Edits are kept until the source confirms them. Deletes go to a trash on the side that
   receives them. Spectra always keeps a backup copy of what it syncs, so a bug or a deleted original never takes work
   with it.
6. **Fetch when needed.** Content whose truth lives elsewhere (a Google Doc, an email, a ManageBac task) is fetched
   when someone needs it, not every time it changes. Names and lists are cached on the device.
7. **Plain words.** Every word on screen says what happens, in everyday language. No made-up names, no metaphors.
8. **Decide when it first matters.** Defaults are good enough to never ask. A choice with consequences (deleting a real
   file, sending to many people) is asked once, the first time it happens, with the recommended answer first.
9. **Spectra describes itself once.** One App Map lists every page, section, action and object. The AI, choreography,
   help, intros and tests all read it.
10. **Every automatic loop has a budget, a breaker and a counter.** Budgets slow automatic work. They never stop
    something the person asked for.
11. **Everything is measured, cheaply.** Cost and use are known per person, per school and in total, as raw amounts
    and in money, from the providers' own numbers. Measuring must not cost much itself.
12. **Each part runs where it is cheapest.** Every piece of work is placed by how that service charges.
13. **No rules for people.** Spectra doesn't limit what people may do, whoever they are. Admins manage people and see
    numbers, never content. Limits exist only for cost.
14. **Complete without the desktop app; better with it.** Chromebooks and iPads are normal. Every core path works in a
    browser; Spectra for desktop adds folders on a computer, Office files, speed and own AI subscriptions.
15. **Reuse what works.** Pages and pieces that already work (the artifact preview cards, Home, most of Devices) are
    kept, not redesigned. Everything new is built from the same shared components, and a redesign keeps the elements
    that already exist.

## Decisions at a glance

| # | Decision | Rule that decided it | What would change it |
| --- | --- | --- | --- |
| 1 | Devices becomes **Connections** (computers and accounts on one page); `/devices` redirects | Principle 2; Pablo's friends couldn't find how syncing works | A usability test where people look for computers elsewhere |
| 2 | Profile keeps Passport and memory, Your activity and Account; its Connections tab moves to Connections | One home per thing (01) | None expected |
| 3 | The School page goes: classes are spaces in the Library, tasks are in Calendar › Tasks, ManageBac choices are in Connections › School | A page exists only for a kind of thing | A school feature with its own kind of thing (for example grades) |
| 4 | Rail: Home, Library, Calendar, Mail, Agents, Connections, Profile (plus School admin and Superadmin for admins) | Same length as today; each page owns a kind of thing | Mail used by under 10% of active people after a term: Mail moves under Home |
| 5 | **New** makes things; **Add** brings in. Add ends with one question, **Sync** or **Copy** | Principle 3 | None expected |
| 6 | Sync is the default wherever the source allows it. Read-only sources sync one way. Per-folder choices live in **Sync settings**, never in Add | Principles 3 and 4 | People opening Sync settings for more than 20% of folders: promote the most used choice |
| 7 | Inside a synced folder everything mirrors both ways, like OneDrive; deletes go to both trashes, asked the first time | What people already understand | None expected |
| 8 | A single synced file keeps its content and name in sync; moving it in the Library never moves the original; deleting it in Spectra only removes it from Spectra | Protect the original others see | None expected |
| 9 | Mass-change guard: more than 20 items, or at least 5 items that are more than 10% of a synced folder, pauses and asks | No work is ever lost | Real false alarms above 1 in 50 |
| 10 | **Spectra never drops the last copy**: edits stay until the source confirms them, unsent edits are also kept on the device, a delete at the source puts the content in Spectra's Trash, and idle content moves from the database to cheap storage, never to nothing | Principle 5 | None expected |
| 11 | **Sync is the same for the person everywhere**: every source (computers, Google Drive, OneDrive, Notion) shows the same buttons, words, states and questions. Inside, each is an adapter with the same operations and a declared list of what it can do; how an adapter does each operation may differ | Principle 4; the same way the Bridge protocol and the format readers work | A source that can't fit, which gets a written exception in 02 |
| 12 | Tasks, events and emails are **items**: own tables, never in Library lists or counts | Cost; Pablo's brief | None expected |
| 13 | Email drafts are artifacts of a new kind that live in Mail; sent ones are removed after 30 days | Write an email like any artifact | None expected |
| 14 | The Mail page fetches received mail directly from Google or Microsoft with a short-lived access token. Spectra keeps only the words of received email (headers and plain text, a year; 05 "Kept email") so the AI, the morning brief and Your week can use it; switching it off deletes the copies | Changed 2026-12-10: an assistant that can't read your email can't help with it | Database size per person passing what the plan allows: bodies move to R2 |
| 15 | Microsoft (Outlook mail and calendar, OneDrive, To Do) ships before Gmail reading and Drive folders | Microsoft needs no paid security assessment | Pablo paying for Google's assessment earlier |
| 16 | Google Stage A: picked files, calendar, tasks, sending Gmail. Stage B (Gmail reading, whole Drive): when 1,000 people connect Google accounts | Google's yearly assessment for those permissions | The folder-pick experiment working moves Drive folders to Stage A |
| 17 | Notion: pages and page trees, synced like folders. Databases are skipped | Most people use Notion for notes | Many people asking for databases |
| 18 | Quizlet: paste a set (AI splits it), Anki files, CSV. No scraping | Quizlet has no public API | Quizlet publishing one |
| 19 | One **App Map** drives the AI's knowledge of the app, choreography, intros, help, Ctrl+K and a `check:app-map` gate | Principle 9 | None expected |
| 20 | Kit components carry choreography targets; one performer plays any command on any page; the AI's writing inside artifacts is revealed at a steady pace, never all at once | Pablo's brief | None expected |
| 21 | Runtime per thread; switching passes a full handoff; approvals belong to Spectra | Switching must keep context | None expected |
| 22 | Every table has a data class and retention in one registry, swept by one budgeted job | Cost grows with what is never deleted | None expected |
| 23 | Hot fields leave `spectraArtifacts`; the gateway saves every 10 s while editing | The largest write amplification measured | None expected |
| 24 | Each part runs where its pricing is cheapest: app rows in Convex (US), bytes in R2, provider pings, the Notion proxy and telemetry in Cloudflare Workers, editing rooms on Fly, the app on Vercel | Principle 12; prices in 06 | A price change that flips a row in 06's table |
| 25 | Browser first: sorting, filtering, search over loaded rows and recurring events run in the browser, in a worker thread when large; the Library's names and places are cached on the device | Server work is billed per call | Weak devices getting slower: the work moves back to the server for them |
| 26 | Local development has no tunnel; staging has a fixed HTTPS address for provider pushes; a free quick tunnel is started when a test needs real pushes on a local machine | Pablo's brief | None expected |
| 27 | Cost is measured, not estimated, and kept as raw amounts beside dollars: AI tokens by kind priced with cached Artificial Analysis prices (OpenRouter's reported cost as a check), Convex from its own execution records, both per person; own AI subscriptions tracked apart; dashboards read Cloudflare, not Convex | Principle 11 | None expected |
| 28 | Hard limits only where money is real: AI each month (in dollars) and storage. Everything else is an automation budget that slows automatic work and never blocks the person. Every limit is set for everyone, a school or a person, with an optional end date | Pablo's brief: one big email must not be blocked | None expected |
| 29 | No school policies on what people may do. Roles: member, school admin, superadmin. Leading a class or group is per space | Principle 13 | None expected |
| 30 | Admins see numbers, never titles or content. Every chart splits one level down (everyone › schools › people) with one checkbox, and every admin action targets everyone, a school or a person | Pablo's brief | None expected |
| 31 | Sharing sends a copy by default, or lets people edit together, where the owner's artifact is the truth. Assignments attach an artifact to a task; leaders see work only when it is handed in | Pablo's brief; never watching | None expected |
| 32 | Setup brings the island out and shows it being used, then goes to the pages it is about, sets each thing up there, and ends on Home with the first works made from what came in. It can't be left; what brings things in can be skipped, saying what that means. Abilities introduce themselves the first time they are gained. Nothing is taught as a lesson | Pablo's friends got lost after onboarding | Usability test results (08) |
| 33 | Storage default stays as FOUNDATION decided: things Spectra makes are kept on the computer with a backup when Spectra for desktop is installed, online otherwise | Decided in the feedback run | Away states blocking more than 2% of opens |
| 34 | Each phase ends with one commit; nothing is pushed, and nothing is ever deployed to the production Convex deployment during this plan | Pablo's brief | Pablo asking for a release |
| 35 | **Reuse what works.** What already works stays as it is: the artifact preview cards, the Home page, most of the Devices page. New and changed pages are built from the same components, imported from one place, and keep existing elements even in a redesign | Pablo's brief | None expected |
| 36 | **Two panes, two tab rows**: Main and Side each have tabs; anything drags between them and from the island. A thread in Main is the full-size thread view, reached without a reload | Pablo's brief: no detached full-screen pages | People losing tabs they opened (measured by reopen-closed-tab use) |
| 37 | Replies draw inline: SVG that renders while it streams for pictures, HTML widgets only for things to play with, and pills, cards and steps to lay out ideas | Pablo's brief; a picture beside the words explains faster | None expected |
| 38 | Every warning comes with the button or two that fix it; fixes that need no permission run by themselves | Pablo's rule: a problem a button can't fix is a wrong implementation | None expected |

## Words

On screen, Spectra uses these words and no others for these ideas. `check:copy` enforces the banned list.

| On screen | Meaning | Internal names |
| --- | --- | --- |
| **Artifact** | Anything made or brought into the Library that counts: document, flashcards, quiz, plan, presentation, sheet, code, board, agent, file | work, `spectraArtifacts` |
| **Folder**, **Space**, **Class** | Places in the Library. A space is a subject, a project or an area of life; a class is a space from ManageBac | `orgNodes` kinds `folder`, `workspace`; `isClass`; `spectraWorkspaces`. The stored names, `workspaceId` and the public function names are from before the rename and stay |
| **Work** | Something to finish, with its artifacts and [one chat](product/WORK.md#one-chat) | `workUnits` |
| **Workspace** | All of Spectra: a person's spaces and works together. Never one space | |
| **Overview**, **List** | The two ways to see a place in the Library: with what is due and recent, or folders and artifacts only | view `shelf`, `list` |
| **New** | Make something | |
| **Add** | Bring in something that already exists | |
| **Sync** | Keep it the same in Spectra and at the source | presets `both`, `device`, and `linked` for read-only sources (02) |
| **Copy** | A separate copy in Spectra, not linked | import, preset `spectra` |
| **Synced folder** | A Library folder that is the same folder as one on a computer, in Drive, in OneDrive or a Notion page with its subpages | mount (`bridgeMounts`, `sourceMounts`) |
| **Sync settings** | The choices for one synced folder or file | sync policy |
| **Skipped files** | Files a synced folder doesn't bring in, with why | exclusions |
| **Connected** | The Library sidebar section listing each computer and account files come from | sources |
| **Connection** | A computer or an account linked to Spectra | `bridgeDevices`, `cloudConnections` |
| **Spectra for desktop** | The app on a computer | the Bridge (code and logs only) |
| **Synced**, **Syncing**, **Waiting**, **Needs you**, **Paused**, **No access** | The six states of anything synced | binding and replica states, mapped in 01 |
| **Task**, **Event**, **Email** | Items. They don't count as artifacts | items |
| **Assignment**, **Hand in**, **Handed in**, **Return** | A task with an artifact to complete, and its steps | `assignments`, `handIns` (11) |
| **Leader**, **Member** | Roles inside a shared space | space roles (11) |
| **Send a copy**, **Edit together** | The two ways to share | share modes (11) |
| **Trash** | Deleted things, kept 30 days | soft delete |
| **Needs you** | Things only the person can decide | `needsYou` |
| **AI use** | How much of this month's AI the person has used, as a share of their allowance | AI cost in micro-dollars (06) |
| **AI changes** | What the AI wrote or changed in an artifact | run receipts |

Never on screen: Bridge, mount, binding, policy, webhook, token, scope (say "permission"), any id, "work" as a noun
for artifacts, "materialize", "evict", "item" as a noun for tasks or emails, and the retired names "Keep in step" (and
"in step" in any sentence), "Follow the original", "Bring in a copy", "Get Spectra ready", "Connect your stuff", "Meet
Spectra", "Can't reach", "How it syncs", "Shelf", "Coming up", "Done lately", "Here now" and "Take Spectra with you".
Names for admins and superadmins follow the same rule.

## What carries over from FOUNDATION

| FOUNDATION | Now |
| --- | --- |
| Principles (complete without the Bridge, budgets, every action on the thing, speed on weak machines) | Principles 10 and 14, and 01, 06 |
| Passport (paste-first, three depths, review, receipt, undo, the way out) | Built except the draft before writing and "Copy for another AI": 08 |
| Notion two ways | Built; generalised into the sync protocol (02) and Connections (03) |
| Fast on a slow computer | Done: no page-wide ghost observer, and the shell's frame draws before identity (`docs/testing/baseline-2026-11-29.md`) |
| Data classes, read rules, bytes to R2, keep Convex, self-hosting as escape hatch, limits people can see | Kept and given numbers in 06; limits rewritten (decision 28) |
| Durable Objects for rooms | Not used for rooms: Fly is cheaper for long editing sessions (06). Durable Objects gather provider pings (03) |
| Budgets at three layers, fleet view, cost canary, release policy, rings, staging, signed installers, backup by default, relay, honest away states, simulator fleet | Kept: 02, 03, 06, 10 |
| Familiarisation: short setup, setup card, page intros, "?" help, help registry and `check:help`, right-click menus, one name, activation counters | Kept and changed: 08. The help registry is the App Map (07) |
| Places for each computer, Notion, ManageBac and Spectra in the Library sidebar | Now "Connected" and "Classes": 01 |
| Spectra as a connector in the student's own AI; model costs; devices schools have; accessibility | Kept: 06, 07, 10 |
| The AI-use record | Now the person's own **AI changes** list (01), which they can attach to a hand-in (11) |
| Student privacy rules, school policies, safeguarding | Removed (principle 13). Privacy and security get their own plan later |
| Outlook parked | Unparked: 03, 04, 05 |
| Sequence and "noticed along the way" | Replaced by 10 |

## Settled by experiment, not by waiting

Four facts couldn't be confirmed from documentation. Each has a short test at the start of its phase and a rule for
each outcome.

| Unknown | Test | If yes | If no |
| --- | --- | --- | --- |
| Does picking a folder in Google's picker give access to its files, and to files added later? | Pick a folder with the `drive.file` permission, list it, add a file in Drive, list again | Drive folders ship in Stage A as synced folders | Picking a folder adds the files inside it once, as synced files in a plain folder; whole folders wait for Stage B |
| Does sharing a Notion page give access to subpages created later? | Share a parent, create a child, read it | New subpages come into the synced folder by themselves | New subpages appear under "New" with "Share with Spectra", which reopens Notion's page chooser |
| Can Outlook hold a scheduled email itself? | Send with a deferred time through Graph and close Spectra | Outlook schedules are handed to Outlook | Spectra's scheduler sends, as for Gmail |
| Does a school's Microsoft 365 block students from connecting? | Connect a student account in a test school tenant | "Allow Spectra in Microsoft" becomes a school setup step (09) | Students connect themselves; the step stays optional |

## Changing this plan

Change the file that owns the topic, then the decisions table above if a decision changed. A change that contradicts
another file changes both in the same edit. Agents who find the code disagreeing with this plan fix the code to match
the plan, or, if the plan is wrong, change the plan and say why in the phase's commit.

Pablo's bullet points sent while an agent is working are feedback he has run into, not new orders. They come from
production, so the working tree may already fix or redesign some of them: the agent checks the current code first. The
agent weighs each one against what this plan builds or redesigns. A point the plan already settles or replaces needs nothing. A point
that fits goes into the phase that owns its topic, written into that file as a decision, and adapts the plan where it
brings a better idea. A point that fits nowhere is fixed in the current phase if it is small, or added to the fix list
in 10-sequence.md. The agent then carries on from where it was.

The task list on Pablo's screen shows the current phase step by step, and every later phase as one line ("Phases
4–10"). When a phase is committed, the next one opens into its steps and the line shrinks ("Phases 5–10").

When Pablo says "handoff", the agent stops and updates `HANDOFF.md` in the repo root (gitignored, Pablo's own file)
so another agent can carry on: the status, what is done and what comes next. Its rules on how to work stay as they
are unless Pablo changed them. Outside a handoff, the agent leaves that file alone.
