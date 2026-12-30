# 06 · Data: where it lives, how long it stays, what it costs

## What the person sees

Almost nothing, which is the point: pages open fast, nothing they made disappears, and things whose truth is elsewhere
(a Google Doc, an email, a school task) come back the moment they are opened. Two things are visible. **Settings ›
Storage** shows what Spectra keeps for them ("1.2 GB of 5 GB: files 900 MB, copies of synced files 250 MB, everything
else 50 MB"), with what frees space. **Settings › Spectra AI** shows this month's AI use as a share of the allowance
("38% used · resets on 1 December"). Limits say what they are, how close the person is, and what to do, the moment
they matter.

## Where each thing runs

Rule: **each part runs where its pricing is cheapest for the way it is used** (WORKSPACE decision 24), and **work that
only shapes one person's view runs in the browser** (decision 25). Convex bills every function call and every byte
read and written, so it holds only what must be durable or live.

| Part | Runs on | Holds and does | How it is billed |
| --- | --- | --- | --- |
| **Browser** | The person's device | Sorting, grouping, filtering, counting and searching rows already loaded (in a worker thread when large); the Library index cache; repeating events and lessons (04); received mail as shown, in memory (its words are kept in Convex, 05 "Kept email"); provider calls with a short-lived token (03); Office files read and written with the desktop app's reader (03); the collaboration cache of the 24 most recent artifacts (64 MB, as today); unsent edits (02) | Free |
| **Spectra for desktop** | The person's computer | Watching folders, hashing, reading and writing Office files on the computer, the journal, artifacts kept on the computer, the relay's far end, the person's own Codex and Claude Code and their conversations with each thread, with a copy so that one can always go on (12) | Free |
| **Convex (US)** | Convex Cloud | Durable rows, live queries, the scheduler (sends, syncs, renewals), the nightly sweeper, AI allowance checks | Per call, per GB read and written, per GB stored |
| **R2** | Cloudflare | Bytes: files, attachments, snapshots of synced files, copies sent by sharing (11), old versions | Per GB stored; no fee for downloads |
| **Workers and Durable Objects** | Cloudflare | Provider pings (verify, drop echoes, gather, one Convex call per batch, 03), the Notion proxy, telemetry intake, signed R2 addresses | Per request and CPU time; Durable Objects per request and while awake |
| **Analytics Engine and D1** | Cloudflare | Telemetry: usage and cost per person, function, school and day (below) | Per data point written and query read |
| **Gateway** | Fly | Live editing rooms, presence, the agent hub, the run relay, the browser relay. Bytes through it never touch Convex | Flat per machine, whatever the traffic |
| **Vercel** | Vercel | Next.js, OAuth flows, the AI harness | Flat plan with included transfer, then per call |
| **Providers** | Google, Microsoft, Notion, ManageBac | Their own truths: files, events, tasks, mail | Free to Spectra |

### Prices compared

Prices checked in November 2026 on each provider's pricing page (convex.dev/pricing, Cloudflare's Workers, Durable
Objects, R2, D1 and Analytics Engine pricing pages, fly.io/docs/about/pricing, vercel.com/pricing,
openrouter.ai/openai/gpt-6-luna). Recheck them before each phase that changes placement.

| Price | Figure |
| --- | --- |
| Convex Starter (production today, US) | 1 million calls, 1 GB of database I/O, 0.5 GB stored, 1 GB of files, 1 GB of egress, 20 GB-hours of actions and 0.5 GB of search storage a month included; then $2.20 per million calls, $0.22 per GB of I/O, $0.22 per GB stored, $0.033 per GB of files, $0.132 per GB of egress, $0.33 per GB-hour, $0.55 per GB of search storage. Every index is stored as another copy of its table, and reading a file counts as a call |
| Convex Professional | $25 a month per developer: 25 million calls, 50 GB of database I/O, 50 GB stored included; then $2 per million calls, $0.20 per GB of I/O |
| Workers Paid | $5 a month: 10 million requests and 30 million CPU-ms included; then $0.30 per million requests, $0.02 per million CPU-ms |
| Durable Objects | 1 million requests included, then $0.15 per million; 400,000 GB-s of time awake included, then $12.50 per million GB-s |
| R2 | $0.015 per GB a month; $4.50 per million writes, $0.36 per million reads; downloads free. Free each month: 10 GB stored, 1 million writes, 10 million reads; deletes are free |
| Analytics Engine | 10 million data points written and 1 million queries a month included on Workers Paid; kept 3 months |
| D1 | 50 million rows written included, then $1 per million |
| Fly | About $6.70 a month for a shared 1 GB machine |
| Vercel Pro | $20 a month with 1 TB of transfer; $0.60 per million calls |
| Anthropic, Claude Haiku 5.5 (Spectra AI's answers) | $0.10 per million input tokens, $0.50 per million output, a tenth for cached input, a quarter more for storing it; five times all that over 100,000 tokens of prompt |
| OpenRouter, GPT-6 Luna (small jobs, and answers when the first can't) | $0.10 per million input tokens, $0.50 per million output, $0.01 per million cached input |

| Need | Cheapest place | Why not the other |
| --- | --- | --- |
| Provider pings | Worker and Durable Object | Every ping as a Convex call and write costs about 7 times more, and most pings are repeats |
| Editing rooms | Fly | Durable Objects bill while a room is awake; an hour of editing a day for 1,000 people is about $169 a month there against about $16 for two Fly machines |
| Telemetry | Analytics Engine and D1 | A Convex row per event would cost a write each and a read for every dashboard view |
| File bytes and snapshots | R2 | No fee for downloads; Convex charges storage and bandwidth on every file |
| Reading mail and provider files | The browser, straight from the provider | Nothing to pay at all |
| The Next.js app | Vercel | Moving it to Cloudflare is a large migration for a few dollars a month |

## How long things stay

Every table belongs to one data class (kept from FOUNDATION, now enforced):

| Class | Examples | Rule |
| --- | --- | --- |
| **Ephemeral** | Leases, nonces, digests, staged uploads, sign-in tickets | Minutes to a day |
| **Cache** of a truth elsewhere | Notion pages, Google and Office files, ManageBac task details, outside events and tasks, mailbox rows, the mail digest | A compact row is kept; live content leaves Convex when idle (02's 30 days) and stays as an R2 snapshot |
| **Trace** | Run events, harness checkpoints and states, run jobs and tabs, context snapshots, operation internals | 7 days in full, then compacted to the final message, the receipts (what changed, for undo and AI changes) and usage totals |
| **Truth** | Artifacts, messages, memory, spaces, Spectra's events and tasks, drafts, assignments and hand-ins, links on outside items | Kept while the person keeps them; Trash for 30 days, then purged |
| **History** | Artifact versions, collaboration snapshots, change groups | Thinned: everything for 48 hours, hourly for 14 days, daily for 3 months, weekly after; named versions forever. Old versions move to R2 |
| **Telemetry** | Usage, costs, timings, the activity feed | In Cloudflare, not Convex: raw data 3 months (Analytics Engine), daily totals 13 months (D1). The activity feed stays in Convex for 30 days |

The windows the person sees (done tasks 30 days, sent emails 30 days, Trash 30 days, activity 30 days) are Truth or
Cache rules written in this one place.

School sync runs are traces too. A finished run goes after 14 days with its steps, the keys it saw and the records it
quarantined; the latest run of each kind (the connection card dates the last sync from it) and any run an open
conflict still resolves through stay (`convex/schoolSyncRuns.ts`). Before December 2026 every run was kept, about ten
a day per student, and with its seven indexes each one cost about ten times its own size.

### Enforcement

- A **retention registry** in code lists every table with its class, its rule, the index the sweeper uses (a "due at"
  field) and the file that owns it. New tables don't merge without an entry: `check:retention` fails the build for a
  table without one, or an entry whose index doesn't exist.
- **One sweeper**, nightly, reads only due rows through those indexes, removes or compacts them with a budget per run
  (it continues the next night if a run's budget is used up), and records how many rows each table lost.
- Code projects ([12-code.md](12-code.md)) keep little here: `aiUsageDays` (use by hour and model, no words) goes after 100
  days, a GitHub sign-in after 15 minutes, and the GitHub keys the moment the person disconnects.
- Not built yet and part of the sweeper's first version: run compaction (the largest single win), version thinning,
  the 30-day Trash purge, retiring legacy collaboration claims. Memory maintenance (`memory.maintain`) exists and is
  never scheduled; it becomes one of the sweeper's tasks.
- The migration crons that finished long ago are removed. Seventeen crons remain (December 2026): the replica truth
  sweep every 15 minutes (it reads only expired rows), the rest hourly or slower, and the **heartbeat**
  (`convex/heartbeat.ts`). Every five minutes it asks each of sixteen frequent jobs (stale runs, announcements,
  lifecycle jobs, morning briefs, overdue school syncs, stale Bridge work, the outbox and cloud sweeps, erasures,
  semantic upkeep, calendar links, calendars and inboxes nothing was heard of, lost background work and schedules) whether it has work, with one indexed read each, and starts only those that do,
  each at its old pace. Each cron and job has a "due at" index and appears in the registry.

## Background work

What Spectra does by itself goes through one queue in Convex, whether a page is open or not: `backgroundWork`, one row per person and
kind (`convex/backgroundWork.ts`, rules in `shared/background-work.ts`).

| Kind | Does | Starts on |
| --- | --- | --- |
| `brief` | Writes the morning brief ([HOME](../product/HOME.md)) | Half an hour before they wake |
| `prepare` | Suggests edits in every work whose material changed ([WORK](../product/WORK.md#what-spectra-prepares)) | An edit, once writing has been quiet for two minutes |
| `look` | Offers works and spaces, and lets go of old suggestions ([PROPOSALS](../product/PROPOSALS.md#when-something-new-comes-in)) | A new artifact, an import, memory, school, the calendar |
| `mail` | Sorts what came in and writes replies ready ([05](05-mail.md#mail-in-the-background)) | New unread email |
| `finished` | Writes what was done in a finished work, for Passport and memory | A work being finished |

**The rules**

- **News starts it, not a clock.** 20 seconds of quiet end a burst, and one that never stops is run after five minutes, so forty
  imported files are one run.
- **Nothing new, no model call.** Each run marks what it read. The same mark as last time asks nothing. This keeps it cheap, not limits.
- **One at a time** for a person and kind. News that comes meanwhile gives one more run after it.
- **Mail and calendar news waits for a good moment**: when they open Spectra, at 10 unread emails, or 20 minutes before they usually
  come, whichever is first. A calendar change about the next 24 hours doesn't wait. When they usually come is learned from the half
  hours they open Spectra in (`openings`), weekdays and weekends apart, the last four weeks counting most. Until there are five
  days of it, it is the brief's time and the end of their school day.
- **What a run makes is no news** for the same kind, so none starts itself.
- **Over 40 runs of a kind in a day** is a fault: it stops until the next day and is logged (`spectra.background.stopped`).
- **After three days away** everything rests but schedules, which have a rule of their own. Opening Spectra wakes it.
- A run that fails is tried again after 1, 5 and 30 minutes. A lost wake-up is caught by the heartbeat.
- Spectra's own AI does it, at the same model and thinking as before, so no computer has to be on. Schedules
  ([SCHEDULES](../product/SCHEDULES.md)) run beside the queue, one after another.

**What it costs a person** (GPT-6 Luna, December 2026)

| One of | Read / written, tokens | Costs |
| --- | --- | --- |
| Brief | 3,600 / 1,200 to 1,500 | $0.0012 |
| Look | 3,300 / 230 to 520 | $0.0006 |
| Prepare, one work of 1,500 words | 3,600 / 400 | $0.0006 |
| Mail, 6 emails sorted and 3 answered | 1,800 / 285 | $0.0003 |
| A schedule's run | 60,000 to 115,000, most of it cached / 1,000 to 3,000 | $0.0035 to $0.0064 |

| Day | Before | After |
| --- | --- | --- |
| **Normal**: a brief, two works edited in four sittings, four pieces of news, 12 emails with 2 to answer | $0.0025 | $0.006 |
| **Very busy**: 25 sittings, 12 pieces of news, 60 emails with 10 to answer | $0.004 | $0.025 |
| Every kind at its limit, which means something is wrong | | About $0.12 |
| Five schedules a day, on top | | $0.025 |

- **How the numbers were made.** The cost of one call is what OpenRouter reported for real calls on 29 December 2026: the look from
  runs of the queue on a local stack with 60 artifacts and 28 dates, schedules from real runs there, and brief, prepare and mail with the
  app's own prompts on invented content of a usual size. The days are those costs times the runs, so they are worked out, not
  measured on people. In development each side job logs its tokens and cost (`[spectra:side-work]`).
- **Before**, the brief and one prepared work ran once a day, a look at most three times and only with a page open, and sorting only
  with Mail open. It cost less because most news was never looked at. A normal day now costs about $0.004 more, or $0.12 a month.
- A run makes about eight Convex calls. Finding nothing new makes four and asks no model.

## Reads and writes: the rules

Kept from FOUNDATION:

1. **Sweeps read due rows, never tables.**
2. **Hot fields live apart from big reads.** Anything written often lives in its own small row that list queries
   don't read.
3. **Lists read summaries, not documents.**
4. **Every query a page uses has a read budget in a test**; the build fails when it grows.
5. **Measure per person**: every call priced and attributed (below).

Added by this plan:

6. **One write per gathered batch.** Pings from providers, Bridge reports and presence are gathered before writing,
   and a write that would change nothing is skipped (03's pipeline).
7. **Structure now, content when needed** for cloud sources (02).
8. **A version check before a pull** on open (02).
9. **Fetch only what is on screen, then only what changed.** Pages read the rows on screen; everything else comes
   from the device's cache and a changes-since query (below).
10. **No telemetry writes in Convex.** Usage is a log line, not a row.
11. **A poll that fails waits longer each time.** Every client poll and every retry doubles its wait after a failure,
    up to five minutes, and starts over after a success. A run the server couldn't read once drew a poll every four
    seconds from one client: 57 errors in a few minutes on `/api/spectra`.

Added in December 2026, from production's numbers:

12. **Background work starts only when there is work.** A frequent job goes through the heartbeat, whose probe is
    one indexed read and never narrower than what the job reads. A cron that runs to find nothing is a call each time.
13. **A pass that read the same as the last one writes nothing.** A scheduled ManageBac pass keeps a digest of what it
    read (`passDigest`) and, when it matches the last completed pass, finishes without committing pages, seen keys or
    a reconcile. The semantic index compares an item's `indexDigest` before embedding and only stamps it when equal.
14. **Every index is another copy of its table**, stored and written with every row. An index is added for a query
    that runs, and removed with it: 53 unused ones went in December 2026.
15. **A sweep keeps its place.** A range bounded by `Date.now()` can't be paginated (the cursor goes stale), so a sweep
    over a moving bound keeps a watermark in `sweepMarks` and starts from it the next time.
16. **A read that found nothing writes nothing.** An empty ManageBac claim patched the school's integration row on
    every try, and every page subscribed to that row ran again: about 700 extra runs a day of each.
17. **Counts are rows.** A count a page shows is a counter row kept by the write that changes it (`orgNodeTallies`),
    not an aggregate component: the three node-count components cost about 15% of all database I/O in one week.
18. **The browser reads Convex itself.** A read that needs only the person's own session goes from the page straight to
    Convex (`data/reads.ts`, the same functions the `/api/spectra` route uses). The route stays for callers without a
    session in the browser and as the way back when the direct read fails. A read through Vercel is two server calls
    (the proxy and the route) before Convex is even asked.
19. **A page is a file.** Every page inside the app is static and reads its data in the browser, so opening one costs
    no server call and moving between two costs none either. The proxy runs only where the session decides something.
20. **Say what you already have.** A large answer carries a tag (calendar, original files, public pages, blobs), the
    browser sends it back, and an unchanged answer is a 304 worked out without reading the content. Its address must
    stay the same for that: never put the current time in one.
21. **Watching slows down.** A page that follows something still running looks every few seconds at first, then up to
    30 seconds apart, only while it is on screen, and at once when the person comes back (`data/follow.ts`). A
    browser runs a hidden tab's timers about once a minute, so a late timer there never means the computer slept.
22. **The host refusing isn't a failed try.** When Vercel turns a call away before the app sees it (402, a paused
    deployment, a throttle), the work waits from 30 seconds up to an hour, keeps its tries and carries on by itself.
    One such refusal lasted from December 12 to 23.
23. **Nobody there, nothing runs.** Three days without opening Spectra (`shared/away.ts`; using it from ChatGPT or
    Claude counts as being there) and what runs for that person by itself rests: school syncs, the morning brief,
    suggestions, calendar links, lesson reminders, and what Drive, OneDrive, Notion and mail push. Their watches lapse
    and are made again on return. A computer with Bridge still sends the person's own edits.
24. **Starting again is not catching up.** Coming back, or Spectra coming back after a stop, starts from now. A drive's
    change list is read once and ten changed files come in; the rest are read as they are opened. New files in a synced
    folder still appear, a folder at a time. Mail starts from its newest page. A morning more than three hours past
    gets no brief, a lesson already begun no reminder, and links that all came due while Spectra was down take their
    turns over the next half hour.

## The hot spots to fix first

| Where | Today | After |
| --- | --- | --- |
| Collaboration persistence | Every append from the gateway patches the artifact row with its full content, and each patch triggers summary and revision-fact updates. This is the largest write amplification measured | The artifact row holds only what changes rarely (title, kind, place, sharing). The live content's plain projection (for search, the AI and previews) is written to its own row (`artifactContent`, new) at checkpoints: at most every 30 seconds while editing, and when the room closes. Last-edited time and word count go to a tiny row (`artifactLiveState`, new) updated at most every 30 seconds. Summaries and revision facts update only on those checkpoints or when the rare fields change |
| Gateway flush | Persists after 180 ms of quiet, at most every second | At most every 10 seconds while editing, 2 seconds after typing stops, and at once when the room closes. Safe: editors keep their changes on the device (02) and send them again when they reconnect, so a gateway restart loses nothing |
| Sockets | One socket per open artifact per tab | One shared socket per tab for every room |
| Opening a synced artifact | A full sync when the last one was over 60 seconds ago | A version check, then a pull only if it changed |
| Cloud pings | Each ping can schedule work | Gathered on Cloudflare; one Convex call per batch |
| Usage meters | `meterEvents` and `usageMeters` rows written in Convex per event | Log lines to Cloudflare; Convex keeps only `aiUsageMonth` and storage totals for limit checks |
| Lessons | A calendar row per lesson per date | Worked out on the device (04) |
| Calendar read models | Every calendar row write also writes two read-model rows | Unchanged for Spectra's items; outside events and tasks use a lean table with no read models (04) |

## Bytes go to R2

File bytes live in Cloudflare R2. Convex keeps metadata, hashes and references; uploads and downloads use
short-lived signed R2 addresses, made by a Worker (`workers/blobs`). New bytes go straight to R2: nothing lands in
Convex file storage first to be copied later.

What goes to R2, each under a key that names its owner, so a receipt is only good for the row it was issued for:

| Bytes | Rows | Key |
| --- | --- | --- |
| Bridge and server payloads | `payloadObjects` | `p/<account>/…` |
| Cloud-link snapshots | `cloudBindings.baseBlobKey` | `s/<binding>/…` |
| Images placed in documents | `artifactAssets.blobKey` | `a/<asset>/…` |
| Large collaboration snapshots and projections | `collaborationDurablePayloads.blobKey` | `c/<artifact>/…` |
| Chat attachments | `spectraRunAttachments.blobKey` (a follow-up run's copy shares it) | `r/<attachment>/…` |
| Desktop backups | `deviceBackups.blobKey` | `d/<account>/…` |
| Backups of code projects | `codeBackups.blobKey` | `d/<account>/…` |

How it works (`convex/blobStore.ts`): a row holds an R2 key, a Convex storage id from before, or both while the
first move is checked, and every read, check and release goes through one module that knows which. Reads take the R2
key first, then the Convex file. An upload address is signed for one key, one method and 15 minutes; the Worker
measures what arrives and answers with a signed receipt of its size and hash, which is the only proof Convex accepts,
and each receipt is taken once. Read addresses last at least an hour and end on ten-minute steps, so a cached query
hands out one that works. Keys are written once. Deleting a row, retention and account erasure let its R2 object go
(retried in the background, as R2 deletes are idempotent). Collaboration writes reach storage only when an update or
snapshot is too large to keep in the row, so typing never makes an R2 write.

Older clients keep working: every call that hands out an upload address returns an R2 one only when the caller says
it can read the Worker's receipt (`blobs: true`); anyone else gets a Convex upload address as before. Spectra for
desktop sends it from this release on and falls back when an older Convex refuses the field. So Convex file storage
still receives uploads from desktop versions older than this release, until they update. Without the Worker's two
settings (a local instance without the blob Worker) bytes stay in Convex storage.

**Moving old bytes.** Two movers copy what is still in Convex: `blobMover.move` for payloads and link snapshots,
`blobMoverTables.move` for the four tables above. Nothing runs them on a schedule; they are one-off jobs in the
runbook, at most 20 files and 64 MB a call, and a row takes its R2 key only when the receipt matches its Convex file
byte for byte. While `BLOB_KEEP_CONVEX_COPIES=1` the Convex file is kept beside the key; `blobMover.checkMoved` asks
R2 for each moved key's size, and `blobMover.dropConvexCopies` lets the copies go once that is clean.

**Snapshots** of synced files (02) live in R2: one compressed snapshot per synced artifact, replaced when a new
version is agreed with the source. It is the merge base, the first thing an idle artifact opens from, what Trash
restores, and the copy that stays when the original disappears. A Document's snapshot is a few kilobytes; a PDF's is
the PDF. They count toward the person's storage.

Published code projects are still Convex files, whose addresses work for as long as the file is there. Taking a project
offline deletes its files, except a version an artifact has pinned (`convex/runtimeBuildFiles.ts`).

## Loading fast

- **The Library index on the device.** The browser keeps an index of every artifact and folder the person can see
  (name, kind, place, source glyph, size, sharing, last edited; a few hundred bytes each, about 2 MB for 5,000
  artifacts) in IndexedDB. Opening the Library draws from it at once, then asks one query for what changed since the
  index's cursor (an `updatedAt` index on Library nodes, with deletions kept as markers for 30 days; an older cursor
  reloads the index in pages of 500, the visible place first). Only the rows on screen are subscribed live, and, while a
  search the index answers is open, what changed since it opened. The index
  is cleared on sign-out. Today the Library loads its lists fresh on every visit; the first measurement (Phase 0)
  records how many rows each page loads.
- **Work in a worker thread.** Sorting, filtering, grouping and search over the index run in a Web Worker once there
  are more than 2,000 rows, so typing never waits. Search over content (not names) stays on the server.
- **Weak devices.** When a device reports 2 GB of memory or less, or the index takes over 1.5 s to build, the
  Library keeps only the open space's index and search uses the server. Lists over 100 rows are virtualised
  everywhere.
- **The lag today** is measured before it is fixed: sampled page timings (below) and a profile of the Library,
  Calendar and an open artifact on a low-end laptop; each fix is checked against the same numbers.
- **What a page downloads first** (production build, brotli, December 23, 2026): Home 1,351 KB of code before and
  1,028 KB after, the Library 1,450 and 1,032, the Calendar 1,363 and 779, the other app pages 1,308 to 1,349 and 715
  to 875, the landing page 933 and 643, a shared public page 826 and 651, sign-in 467 and 388. Whatever only some
  pages or some people need is a part of its own (`shell/ready-part.tsx`): it is read once the page has settled, so it
  is there before it is asked for and no page waits for it. Several parts are read one at a time, each waiting for the
  page to be idle (`readInSteps`), so reading ahead never freezes the page someone is already using.
- **What opening a large artifact does** (production build, laptop slowed four times, December 27, 2026; how long the
  page cannot answer, first opening and opening again): a board of 400 objects 2.4 and 3.1 s before, 0.9 and 0.5 s
  after; 300 cards 1.4 and 0.9 s before, 0.8 and 0.3 s after; 60 slides 1.0 and 1.2 s before, 0.8 and 0.5 s after; 80
  questions 1.0 and 0.5 s before, 0.7 and 0.2 s after. The rules behind it: a picture in the contents rail is laid
  out only as it nears the screen, and nothing asks the browser for the place of something it has not laid out; the
  content is written out for comparison once per version; changes that arrive together are applied as one; and a
  picture at rest is still.

## What everything costs, measured

Every cost is measured per person, cheaply, and reconciled with the bills. Nothing is estimated where a real number
exists.

**Raw and dollars, both.** Every measurement is kept twice: as its raw quantity (calls, database bytes read and
written, CPU milliseconds, room minutes, bytes stored, requests; tokens split into input, cached input, output and
reasoning) and as dollars at that day's price. Dollars are worked out from the raw numbers, never stored instead of
them, so a price change can be re-applied to past months and every dashboard can show either.

### Convex

- Convex's **log streams** (included in Professional) send one `function_execution` event per call, with the function,
  its duration, the database bytes read and written, and its request id. They are sent to a Worker.
- Calls don't know who they are for, so every public function goes through one wrapper that writes one short log line
  with the person and the school (scheduled and internal functions take the person from their arguments, or count as
  "Spectra" for system work such as the sweeper). Log lines cost nothing in Convex.
- The Worker joins both by request id, prices each call with the plan's rates (calls, database I/O), sums them per
  person, function and minute, and writes one data point per sum to Analytics Engine. A daily job writes daily totals
  to D1, kept 13 months.
- Storage per person comes from the payload records (already measured), and Convex's database size per table from its
  usage page.
- **Monthly check**: the sum of attributed costs is compared with Convex's bill; the difference is shown as
  "Unattributed", and above 5% it is a bug to fix.

### AI

- **Raw**: every model call records its model, provider and tokens by kind (input, cached input, output, reasoning).
  Today the harness keeps tokens; it starts keeping them by kind and per model. Input the provider stores for later
  requests costs a quarter more and is priced so. A stopped answer is billed but never reports its tokens, so it is
  counted by an estimate. Claude Haiku 5.5 costs five times as much for a request with over 100,000 tokens of prompt, so
  those are counted apart (`long`). A web search is counted at what OpenRouter billed, since the search fee is not in the tokens.
- **Prices** come from Artificial Analysis. A daily Convex job fetches its model list with prices
  (`ARTIFICIAL_ANALYSIS_API_KEY`, set in production, in `.env.local` and passed to local instances by the stack) and
  caches it in `modelPrices`, one row per model and day, kept 13 months. A model Artificial Analysis doesn't list, or
  a token kind it has no price for (cached input), takes OpenRouter's models list as a fallback, marked as such.
- **Dollars** for a call are its tokens times that day's cached prices. OpenRouter's reported `usage.cost` is recorded
  beside it as a check of its part (Anthropic reports tokens, no dollars); a gap above 5% across a day is listed in Superadmin › Costs.
- **Own subscriptions** (Codex, Claude Code through Spectra for desktop) cost Spectra nothing and never count toward
  the allowance. Their raw tokens are recorded with what they would have cost at the same prices, in a separate
  series (`source: own_subscription`), never added to Spectra's costs. They answer "what would this person cost if
  Spectra paid", for future pricing.
- Each run adds its Spectra cost to the person's `aiUsageMonth` row (one row per person per month, one write per run),
  with own-subscription use in separate fields. That row is what the allowance check reads; the same numbers go to
  Analytics Engine for the dashboards.
- **Side work** outside a run (the morning brief, sorting mail, marking a quiz, building, testing and checking an
  agent, a note told to Memory) adds its cost to the same row when it ends (`countedSideWork`,
  `src/features/spectra/ai/side-usage.ts`). It begins through `admitSideWork`, which also holds a script that starts
  more than 600 in an hour. The brief is always written: once a day, and plain when the model can't be reached.

### Everything else

| Part | What is measured | How |
| --- | --- | --- |
| Gateway (Fly) | Bytes and room time per person | The gateway sends sums per minute to the telemetry Worker |
| Workers | Requests per person and per provider | Counted by the Workers themselves |
| R2 | GB stored per person | From the payload records |
| Providers | Calls per connection and their errors | Logged by the sync worker |
| Pages | Load time, interaction delay, slow renders | 10% of page views send timings to the Worker |
| Vercel, Fly, Workers base fees | Monthly fixed costs | Entered once a month; divided by active people for "cost per person" |

Dashboards (09) read Cloudflare's numbers with a short-lived read token from Convex, so viewing them costs no Convex
reads. The daily cost canary (built) moves to the same data: any person above ten times the median of cost, reads,
writes or bytes is listed; its floors and the platform stop at five times the baseline are kept from FOUNDATION.

Meters with no data show "Not measured yet", never "0".

## What it costs, estimated

Until the measurements above run, these are the estimates (November 2026 prices).

**One active person, one month, after the fixes:**

| Work | Calls | Notes |
| --- | --- | --- |
| Editing (an hour a day) | About 11,000 | One persist every 10 seconds |
| Live queries re-running | About 3,000 | Pages subscribe only to rows on screen |
| Connector syncs | About 1,000 | Gathered on Cloudflare; content only when needed |
| AI runs | About 1,200 | Runs, tool calls and receipts |
| **Total** | **About 16,000** | About 40 MB of database I/O, about 20 MB of rows stored, about 300 MB of bytes in R2 |

| Scale | Monthly bill | Per person |
| --- | --- | --- |
| 1,000 people | Convex $25 (inside the included quotas), Fly $14, Workers $5, Vercel $20, R2 about $5, Resend up to $20: **about $70 to $90** | About $0.08 |
| 10,000 people | Convex about $400, Fly about $25, Workers about $10, Vercel about $40, R2 about $45, Resend $20: **about $540** | About $0.055 |

**AI is the real cost.** At GPT-6 Luna's prices, with most of each conversation's context cached, an active person
costs about $0.05 to $0.50 a month; heavy use of stronger models costs more. Side jobs (sorting mail, splitting a
pasted flashcard set, titles, summaries, the brief) use the cheapest capable model.

## Measured on production, December 2026

Read from Convex's usage API for the billing period from November 14 (Starter plan), before the December efficiency
pass. The spikes (56 GB of egress on November 25, a ManageBac failure loop, a sweep that re-read its first page every
hour) were bugs, fixed, and are left out of "a normal day".

| | Calls a day | Database I/O a day | Stored |
| --- | --- | --- | --- |
| A normal day before Spectra 3.0 (December 4 to 5) | About 31,000 | About 980 MB | 1.43 GB of rows, 1.19 GB of it indexes, growing |
| A normal day on Spectra 3.0 (December 6, adjusted for one-off moves) | About 11,800 | About 500 MB | The same |
| After the December pass (projected from each function's share) | About 8,000 | About 120 MB | 53 fewer indexes; sync runs after 14 days |

The cut is about 88% of I/O against the days before 3.0 and about 76% against 3.0 alone; a third of the calls. In
dollars, I/O beyond the included gigabyte goes from about $6 a month (before 3.0) and $3 (3.0) to about $0.55;
stored rows from 1.43 GB to about 1.25 GB once the old sync runs are gone, about $0.15 a month beyond the included
half gigabyte. Calls stay inside the included million.

**Where it went, and what changed:**

| Flow | Before | Now |
| --- | --- | --- |
| Freeing finished Bridge write bases | 36% of I/O: a paginated range bounded by `Date.now()` lost its cursor, so page one was read again every hour and nothing was freed | A watermark over finished requests (rule 15) |
| Space counts | Three aggregate components written on every node change and read by Bridge detaches (17 MB a call) | Counter rows per space and type (rule 17); rebuilt by itself after a deploy |
| ManageBac scheduled syncs | 16% of I/O in claims; a failure loop; the integration row patched on every empty claim | Current tasks every 2 hours in the background (30 minutes on open), classes daily, quiet hours 22:00 to 06:00 school time, the claim returns the connector context, unchanged passes write nothing (rules 13, 16) |
| Replica truth sweep (every 15 minutes) | Read every pending write request | Reads only expired ones; open conflicts daily and payload release weekly, from watermarks |
| Semantic index | Each reindex read every chunk; finishing a slot read the due range and conflicted | Digest first (rule 13); the next slot starts in its own call |
| Twelve frequent crons | A call on every tick, almost always for nothing | The heartbeat (rule 12) |
| Version thinning | Failed nightly past the 16 MB read limit | 16 versions a pass |
| Storage | 740 indexes; school sync runs kept forever | 687 indexes; runs after 14 days |

**What is left**, largest first: `calendar.overview` (about 21 MB a day, read on navigation, about 300 KB a call), the
nightly sweeper (about 21 MB), Bridge folder reports (about 12 MB, bounded by the Bridge's 6-hour reconciliation),
semantic finishes and the Library's changes-since query (5 to 7 MB each). These are the person's own reads; they grow
with people, not with idle time. `calendar.overview` has its check since December 23: one row per person says when
their calendar last changed (`calendarStamps`), and an unchanged calendar answers 304 without being read.

**The second December pass (December 23)** went after server calls, loops and AI. Between November 14 and December 6
the browser's own reads made about 81,000 calls through Vercel (`identity:me` 29,000, open tabs 18,000, whole works
13,000, notifications 8,000), each one a proxy call and a route call; those now go to Convex directly (rule 18). The
savings below are worked out from the code and the counts, not yet measured in production:

| Flow | Before | Now |
| --- | --- | --- |
| Opening or changing a page in the app | A proxy call and a rendered page | A file from the edge, and the proxy only for the first document (rule 19) |
| A computer whose Spectra can't be reached | 1,400 to 2,800 failed calls a day | About 50 (`bridge-core/src/cloud_gate.rs`) |
| A quiet pass of the Bridge | Four claims | One (`bridgeSync.claimWork`) |
| A partial school sync that stops at the same place | Up to 288 tries a day | About 4 |
| Drive or OneDrive pings with no linked file | Up to 1,440 scans a day | 1 |
| The Calendar's undated lists, unchanged since the last visit | Six answers, about 600 KB on a full account | Six 304s: they are asked for at one fixed address |
| A tab left hidden in an app with a composer | A runtime check a minute, all day | None until the person comes back |
| The first model call of a run | 3 to 4% of its input from the provider's cache | The shared prompt and tools come first, so most of it can be (HARNESS, "The environment block") |

**Growth.** A space grows by its rows and versions; what bounds it is the retention above: traces after 7 days,
sync runs after 14, versions thinned, caches leaving Convex when idle (02's 30 days), bytes in R2 at $0.015 per GB.
R2's free tier (10 GB, a million writes, ten million reads a month) covers today's use; blob reads go through a
Worker, so the Workers free plan's 100,000 requests a day is the first limit to watch.

## Limits

Hard limits exist only where money is real: **AI dollars and storage** (WORKSPACE decision 28). Everything else is an
automation budget (02) that slows automatic work and never blocks what the person does.

| Limit | Default | Kind | Who changes it |
| --- | --- | --- | --- |
| AI each month | $2 of AI per person (shown as a share, never as dollars to members) | Hard: at 100%, new runs wait until the 1st with "You've used this month's AI" | Superadmin |
| Storage per person | 5 GB (artifacts, files, snapshots, sent copies) | Hard for new bytes: when full, new synced files come in listed only (02); nothing is deleted, everything stays editable | Superadmin |
| One file | 100 MB; larger files are listed, not brought in (02) | Fixed | Nobody |
| Synced folder | 10,000 items (02) | Fixed | Nobody |
| Uploads from one computer | 2 GB of newer versions in a day and 15 GB in a week; first copies don't count (02) | Budget | The person, for today |
| Connections | 20 (03) | Fixed | Nobody |
| AI runs at once | 4 at once, 120 an hour (today) | Guard against runaway loops | Superadmin |
| Automatic syncs | 02's budgets | Budget | Superadmin |

- Every limit the superadmin changes can be set for everyone, a school or one person, now or until a date
  ("+$3 of AI for Ana until 31 December"). The most specific one wins.
- The $2 default follows the rule "about ten times the typical measured cost", and is revised from the measurements
  above once a month of data exists.
- The AI allowance warns once at 80% ("You've used 80% of this month's AI"). At 100% a conversation in progress
  finishes its current answer. People with their own AI subscription keep using it.
- Each limit appears where it matters, says how close the person is and what to do. Reaching one never deletes
  anything.

## Cloudflare, Fly and Convex

- **Keep Convex, in the US**, as the database. Self-hosted Convex (same code, a flat machine cost) is the escape hatch
  if cloud pricing is still a problem after the rules above.
- **R2 now**, for bytes and snapshots.
- **Workers now**, for pings, the Notion proxy, signed R2 addresses and telemetry.
- **Rooms stay on Fly.** One shared socket per tab first. From the first school that pays, two machines, for
  resilience rather than load: each room lives on one machine and `fly-replay` sends its editors there; if a machine
  goes, its rooms move to the other. Around 10,000 people, three machines.
- **The Next.js app stays on Vercel.**
- **Any other change of place** only if the measurements show it saves at least $50 a month at the scale of the day,
  or removes a single point of failure.

## Scale steps

| People | What changes |
| --- | --- |
| Up to 1,000 | Today's setup with the fixes above, R2, Workers, two gateway machines |
| About 10,000 | Three gateway machines with `fly-replay`; Convex overage as measured |
| About 50,000 | Revisit self-hosted Convex and Durable Objects for rooms with the measured numbers |

## Edge cases

- **A gateway restart mid-edit**: editors re-send their changes; nothing is lost (the 10-second flush relies on this,
  and a test proves it).
- **The sweeper falling behind**: its budget per run holds; the counters show the backlog; the superadmin sees it.
- **A person over their storage**: new bytes wait with a card; nothing is deleted; artifacts stay editable.
- **A table someone forgot**: the build fails at `check:retention`.
- **The log stream drops events**: the monthly check shows the gap; the AI allowance never depends on the log stream,
  only on `aiUsageMonth`.
- **IndexedDB cleared by the browser**: the index reloads in pages; unsent edits are protected by persistent storage
  (02), and the server copy of everything else is whole.

## Decisions

| Decision | Rule | What would change it |
| --- | --- | --- |
| Each part runs where its pricing is cheapest | WORKSPACE decision 24 | Prices changing; rechecked each phase |
| Browser first for view-shaping work; the Library index on the device | WORKSPACE decision 25 | Weak devices slower than the server (the fallback) |
| One retention registry and one sweeper; `check:retention` | WORKSPACE decision 22 | None expected |
| Live content leaves the artifact row; checkpoints at most every 30 s | WORKSPACE decision 23 | None expected |
| The gateway persists every 10 s while editing | Clients re-send their updates | A lost-edit report traced to the flush |
| Bytes and snapshots in R2 | Downloads are free there | None expected |
| Costs measured per person from Convex's log streams and AI tokens priced with Artificial Analysis; telemetry lives in Cloudflare | WORKSPACE decision 27 | Unattributed cost above 5% for two months |
| Raw quantities kept beside dollars; prices from Artificial Analysis, cached daily | Prices change; past months can be re-priced | Artificial Analysis dropping a model Spectra uses (then OpenRouter's list) |
| Hard limits only for AI dollars and storage; $2 of AI per person by default | WORKSPACE decision 28 | A month of measurements |
| Rooms on Fly, not Durable Objects | About $16 against $169 a month at 1,000 people | Rooms needing several regions |
| 5 GB per person by default | About $0.075 a month at worst in R2 | Schools asking for more |

## Done when

- `check:retention` passes with every table listed, and the sweeper's counters show rows removed every night.
- An hour of editing produces at most 360 persists and no per-keystroke patches of the artifact row.
- File bytes and snapshots live in R2, and Convex file storage holds nothing new.
- Every Convex call in a day is attributed to a person or to "Spectra", and the monthly check is within 5% of the
  bill.
- Every AI run has its tokens by kind and a dollar cost from that day's cached prices, with OpenRouter's reported cost
  beside it; own-subscription runs are in their own series.
- The Library opens from the device's index with one changes-since query, in tests and on a low-end laptop.
