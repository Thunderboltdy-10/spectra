# 10 · Sequence: phases, order, checks and the fix list

## What Pablo sees

Phase 0 changes almost nothing visible. It fixes what scouting found broken, makes Spectra cheaper to run, and starts
measuring what everything costs per person. After that, each phase ships one visible change behind a flag, ring by
ring:

1. Spectra knows and can show every page; the AI writes inside artifacts at a steady pace.
2. The Library: New and Add, in sync or as a copy, pages you can come back to exactly, PDFs that open, Ctrl+K.
3. Syncing that behaves like OneDrive, the same for every source, and never loses work.
4. Connections, with Microsoft.
5. Calendar with every calendar, and a timetable that knows the holidays.
6. Mail.
7. Sharing and assignments.
8. A short first run, New for you cards, and help on every page.
9. Admin: costs, limits and statistics, split down to each school and person.

Runtime switching runs beside them. The order follows one rule: a phase depends only on earlier phases. Within that
rule, what Pablo's friends found confusing comes first: finding their files, and understanding syncing. The order
can change where that rule allows; what matters is that each phase is finished properly and tested before the next
builds on it.

## Rules for every phase

1. **Read everything first.** At the start of every phase (and after a context compaction), read WORKSPACE.md, every
   file in `docs/workspace/` and every file in `docs/design/`, then the code the phase touches.
2. **Experiments first.** A phase starts with its experiments (WORKSPACE, "Settled by experiment"). The result picks
   one of the branches already written; nobody waits.
3. **Flags and rings.** Each phase ships behind its flag, through four rings in order:
   1. Pablo's accounts.
   2. Friends (today's testers).
   3. One school.
   4. Everyone.

   A ring moves on when the phase's acceptance checks pass there and a week goes by with no rise in Needs you rows,
   failed syncs or the cost canary (06).
4. **Migrations** run per person, in batches, with counts before and after. Each is undoable for 30 days from a saved
   list of what it changed (04's rule, used by every phase).
5. **Older desktop versions keep working.** The web asks which version a computer runs and offers only what it
   supports (the Bridge skill). Desktop changes run the Bridge skill's local release simulation before merging.
6. **Every new table** gets a data class and a retention entry (`check:retention`, 06) and a read-budget test.
7. **Every new page, section, command or setting** gets its App Map manifest (`check:app-map`, 07), from Phase 1 on.
8. **Tests.** Every phase needs unit tests, the contract tests its files name, and Playwright for its pages. Manual
   browser checks use playwright-cli with the saved signed-in state. Desktop flows are checked on local instance 8
   with the real desktop app and no mocks.
   - **Test accounts on instance 8**: the superadmin account stays a student member of its school, so member views are
     tested as a real student sees them. **Andrew Freeman** is made a teacher there, leading a ManageBac class, for
     leader views and assignments. Nobody types passwords: the saved state signs in.
   - **Provider pushes**: local tests use the signed test events; when a real push is needed, start a free Cloudflare
     quick tunnel (03) for the test and stop it after.
9. **Never deploy to production Convex.** Nothing in this plan runs `convex deploy` against production or changes the
   production deployment's data or settings. Work happens on the local instance and on staging. Production releases
   are Pablo's.
10. **One commit per phase.** A phase is committed once, at its end, after its checks pass, with a message that says
    what the phase did. No commits in between. Nothing is pushed.
11. **Clean up before the commit.** Each phase ends with a pass that deletes what it replaced: superseded components,
    dead flags, old code paths, unused exports and styles, outdated comments and docs. Nothing new is layered on an
    old layer it should have replaced.
12. **Frontend work** loads the frontend-design skill and follows `docs/design/`. The Devices page is the reference
    for detail (glyphs, motion, cards). Pages a phase doesn't change are not redesigned.
    - **Reuse what works** (WORKSPACE principle 15). The artifact preview cards, the Home page and most of the
      Devices page stay as they are. A phase looks for an existing component before writing one, imports shared
      pieces from one place instead of copying them, and keeps existing elements when it reshapes a page (Devices
      becoming Connections keeps its cards, lights, drawing and folder glyphs).
13. **Done** means the phase's acceptance checks below and every "Done when" in the files it names.
14. **Plan changes** follow WORKSPACE's "Changing this plan".

## Phase 0 · Repair, cost hygiene and measurement

Files: 06, 09 ("The registry and the fixes"), plus the fix list below.

### Fixes found while scouting

| Where | Today | Fix | Phase |
| --- | --- | --- | --- |
| Choreography targets | `data-node-id` and `data-calendar-item-id` are looked for but never set | Set them on Library rows and calendar items now; Phase 1 replaces all five attributes | 0 |
| `FOLLOW_ROUTES` and `appSurfaceForNavigation` | 10 routes against 6 surfaces | One list, the 10 routes; Phase 1 generates it from the map | 0 |
| School usage totals | Unmeasured meters show "0 B" | Return nothing for an unmeasured meter (09) | 0 |
| School admin › Agents | "Times used · This month" sums all time | The last 30 days (09) | 0 |
| Superadmin limit editor | Offers limits nothing enforces | Only storage and AI; the full Limits tab comes in Phase 9 | 0 |
| On-screen "Bridge" | `artifact-studio.tsx` ("Bridge could not reach this file."), `whiteboard-studio.tsx` (picture title), `bridge-install-steps.tsx`, `runtime-settings.tsx` (subscriptions description), `first-tips.tsx`, the landing page's ending scene | "Spectra for desktop", or what it does ("syncing") | 0 |
| `docs/ai/HARNESS.md` | Disagrees with the code (07's table) | 07's decisions, including the stall detector, which is built here | 0 |
| `docs/ai/HARNESS.md` (FOUNDATION's list) | Says the environment carries subjects and language (production fills neither), that undo doesn't reach memory notes (it does), and that memory uses embeddings (run memory doesn't) | Corrected to the code | 0 |
| `docs/connectors/README.md` | Says Google access tokens live only in the server's memory | They are sealed into the connection's envelope with the refresh token, which saves a refresh per server call. The document is corrected | 0 |
| Runs started by a schedule | Read the account's runtime (`readRunPreferences`), so they try a computer that may be off before falling back | Start on Spectra's model (07) | 0 |
| `calendarItems.schoolId` | Required | Optional (04); a widening change, safe on its own | 0 |
| `policyAllowsTrigger` | Defined, never enforced | Enforced. First, links whose stored timing differs from what runs today get today's effective timing written as their choice (02's rule: nothing changes silently) | 0 |
| `beginPayloadUpload` (`convex/bridgeSync.ts`) | Bytes from computers don't count toward storage and skip the ceiling | Meter them and check the ceiling, as uploads do | 0 |
| AI cost | The harness records tokens but not their price or kind per model; allowances are in tokens | Tokens by kind, priced from cached Artificial Analysis prices (`modelPrices`), OpenRouter's `usage.cost` as a check; own subscriptions apart; `aiUsageMonth`; the allowance in dollars (06) | 0 |
| `docs/design/LIFE.md` | Documents `useLifeSurface`, `useWritingFront` and a 300 ms ghost threshold that don't exist | Corrected to the code | 0 |
| `docs/devices/PLAN.md` | Describes a `GET /v1/events` stream that doesn't exist | Corrected | 0 |
| Dependencies | `@react-three/fiber` and `@react-three/drei` are imported by nothing | Removed. `three` stays: code artifacts serve it | 0 |
| Double subscriptions | `identity.session` in `account-gate.tsx` and `account-storage-boundary.tsx`; `managebac.onboardingStatus` in `school-login-sync.tsx`, `school-setup-mount.tsx` and `setup.tsx` | One subscription each, shared | 0 |
| `SPECTRA_AGENT_HUB_URL` | Also used as the gateway's origin in `collaborationPolicyPush.ts` | A `SPECTRA_GATEWAY_URL` setting, falling back to the old one | 0 |
| Motion | `appearance.motionLevel: "none"` has no control | Settings › Appearance offers it | 0 |
| AI writing in artifacts | Text appears a block at a time and can vanish in a flash; the presence pill sits at the artifact's top-left when it has no placement (`interaction-layer.tsx`, the `?? 0` fallback) | 07's "Writing inside artifacts" | 1 |
| Account menu | About 15 entries. The header comment of `account-menu.tsx` says Profile holds them all too. Theme, island wake, storage choice, runtime and account actions each live in two or three places | Profile, Settings, Theme, Help, Sign out; one home each (01) | 2 |
| Top-level placement | A `"root"` exception places artifacts at the bare root | Always General (01) | 2 |
| Back and sub-pages | Going back loses scroll position and open state | 01's "Moving around without getting lost" | 2 |
| Timetable | Cycle days count every weekday, so holidays shift Week 1 and Week 2; lessons are stored per date 56 days ahead | 04's "Lessons and the Week 1 / Week 2 rhythm" | 5 |
| Audit reports | `docs/spectra-launch-audit/reports/` mention deleted files | Left alone: reports are dated history | none |

### Cost hygiene (06)

- **The artifact row.** It keeps only fields that rarely change. Live content goes to `artifactContent` at
  checkpoints, at most every 30 seconds, and last-edited time and word count go to `artifactLiveState`. Summaries and
  revision facts update only at checkpoints.
- **The gateway flush**: at most every 10 seconds while editing, 2 seconds after typing stops, and at once when a room
  closes. One shared socket per tab.
- **Opening a synced artifact** runs a version check first and pulls only when something changed.
- **One write per gathered batch**: pings and reports that would change nothing are skipped.
- **The retention registry** with `check:retention`, and one nightly budgeted sweeper. Its first version does run
  compaction, version thinning, the 30-day Trash purge, the retirement of legacy claims and `memory.maintain`.
- **The eight finished migration crons** are removed.
- **The staging stack** (03): a separate Convex deployment, a Vercel deployment and a Worker at fixed HTTPS addresses.
  Phase 4 needs it for provider pushes.
- **FOUNDATION's two speed items**: profile the ghost observer and the shell-before-identity order on a release build,
  on a slow computer, and fix what the profile shows.

### Measurement (06)

- **The Cloudflare Workers project** (`workers/`, deployed to staging; `wrangler dev` locally), with the telemetry
  Worker first.
- **Convex log streams** to the telemetry Worker, the wrapper that logs the person and school per call, Analytics
  Engine and the D1 daily totals.
- **AI cost**: tokens by kind per call, the daily Artificial Analysis price job and `modelPrices`, OpenRouter's
  reported cost as a check, own-subscription use in its own series, `aiUsageMonth` and the $2 default allowance.
- **Raw and dollars** for every measurement (06), so prices can change without losing history.
- **Sampled page timings**, and a baseline: rows loaded per page, page load and interaction delay for the Library,
  Calendar and an open artifact on a low-end laptop. The lag Pablo sees is located here and fixed in the phase that
  owns its page.
- A first, plain **Costs** tab for the superadmin (by service and by person); Phase 9 completes it.
- The monthly check against the bills.

### Acceptance

- An hour of editing makes at most 360 persists, and the artifact row is never patched per keystroke.
- The sweeper's counters show rows removed every night.
- No admin card shows "0" for an unmeasured meter.
- `check:copy` finds no "Bridge" on screen.
- A day of Convex calls on staging is attributed to people or "Spectra", and every AI run has its tokens and a priced
  cost.
- Staging receives a real Notion event.

## Phase 1 · The App Map, choreography and AI writing

Files: 07; 01 (pages and homes); 08 (the help fields the manifests carry).

- **Manifests** for every page as it is today. Each later phase updates the manifests of the pages it changes.
- **Commands** are declared once, and the parity test is extended to cover them.
- **Generated from the map**:
  - the rail, the routes the AI may follow and the choreography surfaces;
  - Ctrl+K's pages, settings and commands;
  - the AI's app index and `describe_app`;
  - the HARNESS tool table.
- **Kit attributes**, the generic performer and `check:app-map`. Unused choreography code is wired in or deleted.
- **AI writing inside artifacts**: committed at once, revealed at a steady pace, no flash, the pill with the writing
  (07).
- **Permission classes**: Change can be set to Ask first, and Outward and Remove always ask.

Experiments: none.

Acceptance: 07's "Done when", apart from runtime switching, PDFs (Phase 2) and Ctrl+K's things (Phase 2). For each
rail page, a Playwright run asks for one placed action and checks that the action plays on that page.

Why first: every later phase adds pages and commands. With the map in place, Spectra knows them the day they ship.

## Phase 2 · The Library and the shell

Files: 01; 04 ("Tasks are items" and "Moving existing data over"); 06 ("Bytes go to R2", "Loading fast"); 07
("Reading PDFs and images", "Ctrl+K and the island").

- **The shell**: the rail (each destination appears when its phase ships), page headers with sub-pages as
  addresses, the account menu, the redirects of old addresses, and the duplicate settings removed.
- **Moving around**: sub-pages slide in place, Back restores scroll and state, the opened row lights up (kit `<Page>`
  and `<ScrollArea>`).
- **New and Add**: the Add sheet with multi-select and folders for every source already connected, the footer with
  **Sync** and **Copy**, and toasts with Show. Nothing opens by itself. Sync uses today's engine with the mapping in 02
  until Phase 3 completes it.
- **The rest of the Library**: the Connected section, object menus, the six states and their glyphs, the Needs you
  list (`needsYou`), General never root, and Trash for 30 days.
- **The Library index on the device**, the changes-since query, and sorting and search in a worker.
- **The PDF and image viewer**, and the AI reading them like attachments.
- **Ctrl+K** in full: pages, settings, commands, things, "Not in your Library yet", and the island fallback.
- **Tasks become items**: ManageBac stops making artifacts, the migration runs for ManageBac task works, and Library
  counts show artifacts only. A school task opens as its own card (done, notes, its work, "Make a plan for this").
- **Bytes to R2**: new bytes go to R2 at once, and a budgeted mover copies the old ones.

Experiment: the Google folder pick (WORKSPACE). It decides what picking a Drive folder in the Add sheet does.

Acceptance:

- 01's "Done when".
- From 04: a ManageBac sync creates no Library nodes, and Library lists and counts hold no tasks, events or emails.
- From 06: file bytes live in R2; the Library opens from the device's index.
- From 07: the PDF and Ctrl+K checks.

Rollout: the flag is per person. The task migration is undoable for 30 days.

## Phase 3 · The sync protocol

Files: 02; 03 ("One change pipeline", "Developing and testing"); 06 (snapshots).

Everything in 02 lands here:

- Sync and Copy, Sync settings, and the mapping onto the engine;
- `shared/sync-protocol.ts`, with the desktop, Drive, OneDrive (when Phase 4 connects it) and Notion adapters;
- every row of the operation tables, in both directions;
- "No work is ever lost": confirmed writes, the device outbox, R2 snapshots, deletes at the source into Trash;
- first-time questions (`syncStructureDecisions` gains its operation);
- "Edited in two places" and the mass-change guard on both sides;
- formats (Spectra files, Notion link pages) and name rules;
- what comes in, and when changes travel (structure now, content when needed);
- budgets and breakers, and idle content to R2;
- `sourceMounts` and `syncedFolders`;
- 02's desktop and cloud fix lists, and its migration;
- Office files locked by an open app: retries back off and stay bounded per file, and a pending edit saves within a
  minute of the unlock without resyncing the folder (one locked Word save made 514 attempts, and one computer 16,199
  requests in a day against a median of 103).

Experiment: Notion child pages (WORKSPACE).

Acceptance: 02's "Done when". The protocol tests run in three places:

- against real temporary folders and the simulator fleet in CI;
- against recorded provider responses in CI;
- live every week against staging test accounts.

Rollout:

- Existing synced folders behave as before until their owner turns on the new behaviour.
- A new desktop version carries the protocol additions, and older versions keep today's behaviour.
- **Signed installers** are needed before this phase's school ring: an Apple Developer ID (about $99 a year) for
  notarisation, and Azure Trusted Signing (about $10 a month) for Windows. Today installers are unsigned on Windows
  and ad-hoc signed on macOS (`bridge-release.yml`). School-managed computers and SmartScreen block unsigned apps.

## Phase 4 · Connections and Microsoft

Files: 03; 02 (the access-lost rule).

- **The Connections page**: the map, each computer (today's Devices), each account, School, Activity and Settings.
  `/devices` and Profile's Connections tab redirect to it.
- **Connecting**: the Connect sheet, abilities and their states, up to 20 accounts, none tied to the sign-in email,
  and plain messages when a provider refuses an account.
- **The change pipeline on Cloudflare**: the events Worker, a Durable Object per connection, one Convex call per
  batch, `providerChannels` and its renewal job. `cloudConnections` is extended (Microsoft, calendar links,
  per-ability state, nickname, colour).
- **Browser-direct calls**: short-lived access tokens for Google and Microsoft; the Notion proxy Worker.
- **Microsoft**:
  - one app;
  - the OneDrive picker, the OneDrive adapter and synced OneDrive folders;
  - Office files read and written in the browser with the desktop app's reader.

  Its calendar and mail abilities show "Not available yet" until Phases 5 and 6.
- **Disconnect and reconnect** (03), with "Remove from Spectra too" as a choice when a connection or a link goes.
- **Panes and tabs** (01): Main and Side with their tab rows, dragging between them and from the island, the thread
  as Main's full-size view without a reload, and the tabs kept per device. The Connections page is the first to open
  computers and accounts in Side tabs. Trimmed in Phase 5 after review: the top row is the Library's alone, and the
  Side's row shows only its threads (01).

Experiment: the Microsoft tenant (WORKSPACE).

Acceptance: 03's "Done when", its Outlook calendar and mail parts completed by Phases 5 and 6.

## Phase 5 · Calendar and Tasks

Files: 04; 03 (calendar abilities).

- **Layers** for Google, Outlook and calendar links: `calendarLayers`, `outsideItems` and `outsideItemLinks`.
- **Keeping them current**: sync tokens and delta, repeating events expanded in the browser, far ranges fetched by the
  browser, and the 2,000-event cap.
- **Lessons**: `schoolDays`, the shared lesson expander, school days only, the break rule and the Week 2 correction,
  the daily re-read; per-date lesson rows removed.
- **The Tasks page**, task sources and retention windows. Hand-made single tasks become rows here, by the same
  undoable migration Phase 2 ran for ManageBac tasks.
- **The Timetable view**; Spectra's events seen elsewhere (the secret link, or a "Spectra" calendar); the AI's
  calendar tool.

As shipped:

- The Calendar page redesigned (week, day, month, Timetable; layers in the sidebar with colour and "Only show this";
  "Add calendar" for links and accounts), Tasks at `/calendar/tasks`, and the AI's `add_task`.
- Hand-made tasks are rows written in place on Tasks and in the Calendar card (`editPersonalItem`), with "Make a plan
  for this" (`makePlanFor`); the hand round of `taskMoves` turns untouched old task works back into rows, undoable.
- Lessons respect the classes a student chose in ManageBac; calendar links refresh by cron
  (`refresh-calendar-links`); erasure and the sweeper cover the new tables.
- Left for later, by rule (no new writes to someone's outside calendar unasked): choosing which calendar new events
  go to, and writing events into outside calendars. Spectra's events reach them through the secret link.

Acceptance: 04's "Done when".

## Phase 6 · Mail

Files: 05.

- The Mail page and `mailboxes`, for Outlook, with the browser fetching mail directly.
- Gmail send-only.
- The `email` artifact kind with `emailEnvelopes`, and scheduled sends through Convex's scheduler.
- Opt-in sorting with `mailDigest`, and the mail tool.

Experiment: Outlook deferred send (WORKSPACE).

As shipped:

- `/mail` with a sidebar (All inboxes, each account and its live folders, Drafts, Scheduled, Sent from Spectra), filter
  chips, the provider's search, a paged list and a sandboxed reader (remote pictures held, tracking pixels dropped,
  misleading links marked). The rail shows the unread count.
- `mailboxes`, `emailEnvelopes` and `mailDigest`. An email's body lives on its envelope (`bodyHtml`), not in a
  separate artifact document, so emails stay out of the Library by construction; compose uses Spectra's editor.
- Sending: Send waits 10 s for Undo, Schedule offers tomorrow or Monday at 8:00 or a time; retries after 1, 4 and
  10 minutes, then Couldn't send in Needs you (Try again, Edit); a lost permission fails at once with Reconnect. An
  email being edited at its time waits for 60 s of quiet, 10 minutes at most. Above 50 recipients it asks once.
- Gmail is send-only ("Sending only" in the sidebar). Attachments are artifacts, sent as links under the words.
- The AI's `mail` tool drafts or sends (always the approval card); "Sort my inbox with AI" is opt-in in Mail settings.
- The experiment was not run (no Microsoft test account here): Spectra's scheduler sends for Outlook and Gmail alike.
- Left for later, by rule (smallest safe step): the AI reading or searching mail, "Include email" in the morning brief,
  "Save to Library" on a received email, "Email it" on artifacts, and attachments as PDF or Word files. Received
  attachments download only.

Acceptance: 05's "Done when".

## Phase 7 · Sharing and assignments

Files: 11; 02 (edits by other people); 04 (assignments in Tasks).

- The Share sheet with **Send a copy** and **Edit together**; Shared with me; "Shared in this class".
- `sentCopies` and `sentCopyRecipients`; snapshots in R2; the copy made on first edit.
- `shareInvitations` stays inside the sharer's school: anyone can share with anyone there, never across schools.
- Leaders and members in workspaces; groups with leaders made by the school admin; `schoolGroupMembers.role` becomes
  `leader` or `member`.
- **Assignments**: `assignments` and `handIns`, answer boxes and the lock, quiz hand-ins, Return with feedback, Take
  back, Remind, Export.
- **Writing** (from production feedback): export one or many artifacts to PDF or Office at once (one file, or a zip);
  equations found while typing (`$…$` and common forms), written inline and left with →; the embedded graph drawn
  once, with no double overlay or twitch; autocomplete only if it is free, runs in the browser, answers within 100 ms
  and stays out of the way while the person is plainly not waiting for it (fast typing, lists, code, after a
  dismissal). Already done in Phase 3: word and character counts follow the selection, and the stock endings
  ("because the available evidence…") are gone, so only the person's own phrases are offered until then.

Acceptance: 11's "Done when", tested with the superadmin account as a student and Andrew Freeman as the teacher.

As shipped:

- Share opens on **Send a copy** (people, classes and groups of the person's school, at most 50 people and 10 places)
  with **Edit together** beside it, which keeps the existing invitations. A send is one `sentCopies` row per place
  (one per batch for people) holding one content-addressed snapshot in R2; `sentCopyRecipients` only for people.
  The copy becomes the member's own artifact the first time they open it. Send a new version and Unsend work from the
  same sheet.
- **Shared with me** is a band at the top of the Library's Shared view; "Shared in this class" and "Assignments" are
  sections on a class's shelf (and on a workspace folder's). Sharing notices in the bell are derived and never
  unread; there are no opened receipts for senders.
- Leaders are the workspace's owner and a school group's `leader` (the old `manager` reads as one). Assign to a class
  (any work but agents, timetables and tasks) sets a title, instructions, a due time or none and the classes; each
  member's copy is made on first open, and a quiz is taken from the template shared with the workspace instead.
- Answer boxes are a callout kind; with "Only the answer boxes can be edited" on, the copy's editor refuses any edit
  outside them (sync and undo pass). Hand in freezes the copy (a quiz: its latest finished attempt), with or without
  AI changes; Take back reopens it until it is returned. Return with a score and feedback, Remind (at most hourly),
  and Export scores (CSV) are on the assignment page; the hand-in bar sits on the work itself.
- Assignments appear in Tasks with their class's colour and a check that only handing in ticks.
- Writing: Export (Library menu, one or many) writes PDF, or Word, PowerPoint and Excel through the studios' own
  writers, as one file (PDF of anything, Word of documents) or a zip; `x^` opens an equation and types into it, → leaves
  it, and `a_n`, `\alpha` and other forms become one at the space; the editor no longer closes after each key; a
  sandboxed visual whose height flips between two values keeps the taller one instead of twitching; autocomplete stays
  quiet in lists and code, after Escape in that paragraph, waits longer after a quick burst and drops any answer slower
  than 100 ms.
- Left for later, by rule (smallest safe step): the AI sending or assigning, email invitations, "Can comment",
  extra leaders on a workspace, a copy's provenance line, comparing a hand-in with the original, and a collaborator's
  delete of a synced document waiting in the owner's Needs you.

Why here: editing together relies on the sync protocol (Phase 3) for synced artifacts, and assignments appear in Tasks
(Phase 5).

## Phase 8 · First run and help

Files: 08; 07 (manifests carry intros and help).

- **Setup**: the six screens, open hints on key buttons, the Spectra for desktop step with the AI
  subscription offer after pairing, and the Finish setup card, for members and leaders.
- **New for you** cards for each ability gained.
- **Page help**: intros from the manifests and the help panel. The tour and the seven tips are removed, and the
  recurring diagrams are built in the kit.
- **Passport**: the draft before writing with one Undo, and Copy for another AI.
- **Checks and counts**: `check:copy` with the full banned list, and the activation counters.

Acceptance: 08's "Done when", including the five-person usability test.

As shipped:

- Setup is five screens and then Home: Welcome (the prism splitting into folders, calendar, mail and the AI), Classes
  (school only), Bring in your accounts (Google, Microsoft and Notion tiles run the Connect sheet with Files, Calendar
  and Tasks ticked, a check once connected; Upload opens the Library's Add sheet after setup), Spectra for desktop
  (skipped on Chromebooks, iPads and phones; once paired, the computer's card, where new artifacts are kept, and Use
  your own AI subscription when Claude Code or Codex is found) and Ask Spectra anything (one first message made from
  what was added, sent through the island). Every screen has Finish later; an older Setup's saved step resumes at the
  screen that holds it now.
- Six open hints, declared in the App Map (`guide.ts`): Search, the island, New, Add, Share and Hand in. One at a
  time, after the intro and 1.5 s of stillness, gone once used or after three visits. Sync and Copy keep the Add
  sheet's quiet lines instead of a hint of their own.
- Finish setup on Home: a ring and only what applies (Add, Make, Spectra for desktop on Windows and Mac, the island,
  Passport; leaders also Send something to a class and Create an assignment), each opening its place and playing Show
  me. Hidden, only the desktop item stays as one line. New for you cards per ability, once, on Home and smaller at the
  top of the page where it lives. Both read `firstRun.status`, a few indexed reads.
- Every rail page has its intro and a ? beside the title (and the `?` key) opening the help panel: what the page is
  for, sections with Show me, questions, what's new in 14 days, its keys and Ask Spectra about this page. The tour and
  the seven tips are gone; the sync picture and the connection map are kit diagrams (`kit-diagrams.tsx`).
- Passport writes wait as a draft on Profile: lines edited or removed, Save writes them at once with one Undo, or
  Don't save any. Copy for another AI gives About me, With topics or Everything, to copy or download as text.
- `check:copy` reads the full never-on-screen list (`scripts/banned-words.mjs`); activation milestones are counted
  once per person as telemetry lines (`firstRun.reach`), no table of their own.
- Left for later, by rule (smallest safe step): See what members see on a leader's card, the Where it went path in
  toasts, the Both trashes picture, and the "Your school joined Spectra" card for a school that arrives later. The
  five-person usability test needs five people new to Spectra; it is Pablo's to run.

Why here: setup and the intros describe pages that exist only after Phases 2 to 7.

## Phase 9 · Admin

Files: 09; 06 ("What everything costs, measured", "Limits").

- **Superadmin**: Costs (by service, feature, school and person, projections, upgrades), Usage, Speed, Limits with
  overrides at three scopes and end dates (`limitOverrides`), and Messages with the scope picker.
- **The scope picker, Split by and drill-down** on every chart, with filters and a table view.
- **School admin**: People and the person page, Groups with leaders, Usage split by person, ManageBac with the
  timetable settings, Set up your school, read-only limits with "Ask for more".
- **Who is using Spectra**, one component for both, reading Cloudflare with a short-lived token.
- **The registry**: every admin number has an id; the test that no admin query returns a title.
- **Accessibility**: the axe pass and keyboard paths for every rail page and the admin pages.

Acceptance: 09's "Done when".

As shipped:

- Limits are two hard limits only, AI each month (dollars per person) and storage (per person), with defaults in
  `shared/limits.ts` and overrides in `limitOverrides` for everyone, a school or a person, now or until a day, ended
  with End now. AI is one feature: there is no per-feature cap. `limitPolicies` is no longer read. Storage is counted
  per person in `personStorage` (backfilled on instance 8). Ask for more is a `schoolRequests` row of type "limit"
  that lands in the superadmin's inbox and opens Give more already filled in.
- Superadmin: Costs keep fixed bills out of the per-person spread; Usage is the scope picker with Split by and the
  drill from everyone to a school to a person and Back, range kept, as a chart or a table, token meters included;
  Speed ranks Convex functions by average time per call; Limits shows the defaults, what is running now and Give more.
- School admin: Set up your school on the Overview (a ring with only the steps that apply: profile, people, groups,
  school calendars); People shows each person's share of their AI allowance as a small meter; Groups have leaders,
  chosen with a star beside each person (a leader is also a member); ManageBac holds School days (the year as one
  ribbon of terms and days off, This week is Week N, days in a cycle, after a break) and School calendars; Usage is
  the same scope picker, split by person.
- The no-titles test (`convex/admin-no-titles.test.ts`) reads every admin query against a school full of private
  titles; the allowance read is held to three documents. Archiving a group no longer empties it. The axe pass is
  clean on the admin pages; it also fixed the rail's quiet text on the desk, the More menu inside the tab list and
  the mint text on ManageBac.
- Left for later, by rule (smallest safe step): filters by role, class, provider or feature (telemetry has no such
  dimensions yet), sync health per provider, Google and Microsoft steps in Set up your school (no school-level
  backend), CSV import of people (does not exist), and dropping the `limitPolicies` table once production has no
  reader of it.

## Phase 10 · Runtime switching and replies (beside the others)

Files: 07 ("Switching runtime", "Replies that show", "Remembering past chats", "Fix it, don't explain it").

- **Replies that show**: inline SVG that renders as it streams, idea pills, cards, steps and key lines, the
  sanitiser, Open full size and Add to Library.
- **Past chats**: `search_threads` and `read_thread`, with the thread linked in the reply.
- **Agents fix themselves**: a stalled release restarts once, then Retry and Open logs.

- The runtime is chosen per thread, with a divider when it changes.
- The handoff packet carries attachments and `read_attachment`, and `runtimeHandoffs` holds it.
- Approvals stay with Spectra.
- A visible thinking summary is kept.
- An unavailable runtime offers "Continue with Spectra".

It touches the harness and threads, not the pages of Phases 2 to 9. It can start once Phase 1's command declarations
exist, in its own session.

Acceptance: 07's runtime "Done when".

As shipped:

- Replies that show: a reply's ```svg block draws as it streams (each finished element traces or fades in, the rest
  stay still), through a DOMPurify profile that keeps shapes, text, gradients, markers and SMIL motion and drops
  anything that runs, links or loads. Colours are the reply's own names (`--ink`, `--muted`, `--line`, `--paper`,
  the six hues), so a figure is right in light and dark. A figure written without its fence is fenced before it is
  parsed. Each figure opens full size in the file viewer, with Add to Library and Save as image. ```pills,
  ```cards, ```steps and ```key draw as idea chips that open, cards, a numbered rail and a key line. Elsewhere
  (comments, documents) the same blocks stay code.
- Past chats: `search` returns conversations as sources with their threadId, the reply cites them, and the citation
  opens the conversation. `read_thread` was already there.
- The runtime belongs to the thread: `spectraThreads.runtime`, stamped with the account default by the first run and
  changed with `setRuntime`. The thread header has a runtime chip (Spectra, Claude Code, Codex); the composer's Model
  menu acts on the open thread and, in a new chat, on the default. When the runtime can't answer from this computer
  the chip says why and Continue with Spectra sits beside it. Each reply records `answeredWith`, and a divider marks
  where the runtime changed ("Continued with Claude Code. It has the whole conversation, your files and what was
  done so far."), drawn at once when the switch is made.
- The handoff: a run that takes a conversation over from another runtime gets the newest earlier pictures again (8
  images or 20 MB); the rest stay named with their ids in the history, and `read_attachment` opens any of them on
  every runtime. Approvals stay Spectra's: allowed categories live on the thread, and a continued run reads the
  thread's runtime again.
- Fix it, don't explain it: a turn that stalls (90 s without a sign of life) starts again once by itself; then the run
  stops with Retry and Open logs, which opens the run's details.
- Left for later, by rule (smallest safe step): the visible thinking summary per run, the `runtimeHandoffs` table (the
  thread's running notes already are the cached compaction; there is no packet version), receipts and open ends as
  their own part of the packet, the computer's name in the chip ("needs Ana's laptop on": the Bridge check does not
  name it), and per-runtime tests that drive a real CLI with every attachment.

## Later

| What | When |
| --- | --- |
| **Spectra as a read-only connector** inside the person's own AI (a remote MCP server: deadlines, notes, artifacts) | After Phase 9, once Passport has proved itself. Checked against each provider's plans when it starts |
| **Google Stage B** (Drive folders if the experiment failed, Gmail reading), with the yearly security assessment | At 1,000 people on Google accounts, or when a signed school needs it (WORKSPACE decision 16) |
| **Privacy and security** (agreements, data regions, security review) | Its own plan, when Pablo starts it (09) |
| **Notion databases** | When many people ask for them |
| **Self-hosted Convex, rooms on Durable Objects** | At about 50,000 people, with the measured numbers (06) |
| **Translation** | The first school that asks; wording is already in one file |
| **Notion toggles, columns, comments; the full-archive Passport** | When a test shows people missing them |

## Across every phase

- **Release targets**: Windows, macOS, iPad Safari and a Chromebook, each with a smoke run on every release.
- **The release checklist** adds:
  - Google Admin screenshots, every three months;
  - each provider's permission list;
  - the minimum desktop version;
  - the price table in 06, rechecked.
- **Cost**: each phase compares calls, persists, bytes and dollars per person on staging, before and after, from the
  telemetry (06), with the simulator fleet. The daily canary keeps running.
- **Documents**: HARNESS.md and the tool table are generated from code; `docs/connectors/README.md` is updated by the
  phase that changes a connector; `docs/design/` is updated by any phase that adds a token, pattern or motion;
  FOUNDATION stays as history.

## New tables and fields

| Name | Phase | File | Class (06) |
| --- | --- | --- | --- |
| `artifactContent`, `artifactLiveState` | 0 | 06 | Truth, kept and removed with their artifact |
| `aiUsageMonth` | 0 | 06 | Truth for the month; kept 13 months |
| `modelPrices` | 0 | 06 | Cache of Artificial Analysis, daily; kept 13 months |
| Telemetry (Analytics Engine, D1) | 0 | 06 | In Cloudflare, not Convex: 3 months raw, 13 months daily |
| `calendarItems.schoolId` optional (field) | 0 | 04 | Truth |
| `needsYou` | 2 | 02 | Truth while open; cleared when settled or when its cause goes away |
| `sourceMounts`, `syncedFolders` | 3 | 02 | Truth |
| `syncStructureDecisions.operation` (field) | 3 | 02 | Truth |
| Snapshot references on `cloudBindings` and `workReplicas` (fields) | 3 | 02, 06 | Truth |
| `providerChannels` | 4 | 03 | Ephemeral: renewed or removed when expired |
| `cloudConnections` (Microsoft, calendar links, per-ability state, nickname, colour) | 4 | 03 | Truth |
| `calendarLayers` | 5 | 04, 09 | Truth |
| `outsideItems` | 5 | 04 | Cache |
| `outsideItemLinks` | 5 | 04 | Truth |
| `schoolDays` | 5 | 04 | Cache of ManageBac, re-read daily |
| `mailboxes` | 6 | 05 | Cache |
| `emailEnvelopes` | 6 | 05 | Truth; sent emails removed after 30 days |
| `mailDigest` | 6 | 05 | Cache, 30 days, only while sorting or the brief option is on |
| `sentCopies`, `sentCopyRecipients` | 7 | 11 | Truth |
| `assignments`, `handIns` | 7 | 11 | Truth |
| `shareInvitations.schoolId` optional, `schoolGroupMembers.role` leader (fields) | 7 | 11 | Truth |
| `limitOverrides` | 9 | 09 | Truth; ended overrides removed after 30 days |
| `schoolIntegrations` kinds `google_workspace`, `microsoft_365` | 9 | 09 | Truth |
| `runtimeHandoffs` | 10 | 07 | Truth with the thread |

## Decisions

| Decision | Rule | What would change it |
| --- | --- | --- |
| Phase 0 before anything visible, with measurement in it | Every later phase is measured against a real baseline | None expected |
| The App Map first | Spectra describes itself once; later phases arrive known | None expected |
| Library before sync | Finding and placing things is what friends struggled with first; sync builds on its pieces | None expected |
| Sharing after sync and Calendar | It relies on both | None expected |
| First run after the pages it introduces | Setup and intros describe the real app | None expected |
| Admin dashboards last; their data from Phase 0 | The numbers exist early; the pages need every feature to count | None expected |
| Signed installers before the first school ring | School computers block unsigned apps | None expected |
| One commit per phase; nothing pushed; never production Convex | WORKSPACE decision 34 | Pablo asking for a release |
| Runtime switching beside the others | It touches different code | It needing kit or page changes |

## Done when

- Every phase's acceptance checks pass in the "everyone" ring.
- Every row of the fix list is fixed or marked "left alone" with its reason.
- `check:retention`, `check:app-map` and `check:copy` pass, and the protocol tests run every week on staging.
