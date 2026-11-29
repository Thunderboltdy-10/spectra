# Spectra at school scale: the foundation

> Legacy (28 November 2026): superseded by [WORKSPACE.md](WORKSPACE.md) and [docs/workspace/](workspace/). Kept for
> history; where they disagree, WORKSPACE wins.

Written 26 November 2026, at `46556447` (Spectra 0.2.3), while a feedback run was in flight. It is a starting point to
argue with, not a spec: every section ends in decisions taken by rule, so the work can start from it, and each decision
says what would change it.

## 1. The shape of the next year

### Where Spectra stands

Ten months of work: about 200 Convex tables, a Rust desktop app, a collaboration gateway, Office and OneNote lenses with
real three-way merges, an AI harness that edits real work with receipts, ManageBac sync, and a design language with its
own physics. For a few students it works well. What has not been tested is everything that only shows up with hundreds:
costs that grow with total data instead of activity, loops nobody watches, browsers and school computers that refuse
loopback, students who never read an explanation, and IT departments that block unsigned software.

Going from a few students to hundreds is less about new features than about Spectra working **without Pablo
watching**: every loop has a budget, every failure reaches the operator before a student, every release can be stopped,
every page explains itself, and every byte lives in the cheapest place that is still truthful.

### Principles that decide the rest

1. **Complete without the Bridge, better with it.** Chromebooks, iPads, Safari and locked-down school machines are
   normal. Every core path has a cloud or relay answer; the Bridge makes it faster, more private and more native.
2. **The database holds what must be shared, authorized or reactive.** Bytes go to object storage, history is thinned,
   traces are compacted, and anything with an upstream source of truth is a cache that may be evicted.
3. **Meet students where their AI already is.** The passport brings their context in, the reverse passport takes it
   out, subscriptions let them think with what they pay for, and later Spectra answers inside their own AI.
4. **Every automatic loop has a budget, a breaker and a counter.** No exceptions, enforced in review and in tests.
5. **Every action on a thing is on that thing.** The Library is where things are managed; Devices explains and repairs.
6. **Speed beats spectacle on weak machines.** The formation stays where it is free; on a slow computer the content
   wins.
7. **Schools adopt what they can explain** to parents and IT: privacy for minors, signed software, safeguarding, and an
   honest record of AI use.

### At a glance

| Area | Decision |
| --- | --- |
| Passport | Paste-first, three depths (quick, per project, full archive later); projects become workspaces, briefs, drafts and threads; review screen, receipt and undo; also the way out |
| Notion | Server-side on a provider-neutral `cloudBindings`, shown as a Library place; blocks API with the shared three-way merge; webhooks plus active-only catch-up |
| Slow computers | Ghosts after 300 ms, line skeleton at once on the light tier, no body-wide observer, shell before identity, lighter shell bundle |
| Cost | Keep Convex; due-row sweeps, run compaction, version thinning, read budgets in tests, bytes to R2; Cloudflare for rooms, presence and relay; self-hosted Convex as the escape hatch |
| Reliability | Budgets on the computer, the server and the platform; fleet view and cost canary; minimum and blocked Bridge versions; release rings; signed installers; backup by default and a browser relay |
| Familiarisation | Setup of four steps; Home readiness card; page intros and a "?" help panel from one registry; Bridge actions in the Library's right-click menus |
| Schools | Chromebook-complete, DPA and sub-processors, safeguarding policy, the AI-use record, accessibility checks |

### How to read this

Sections 2 to 4 are the committed features (Passport, Notion, slow computers). Sections 5 to 8 are the
four pressures Pablo named (scale, reliability, familiarisation, reach) and what schools add to them. Section 9 parks
Outlook, section 10 orders everything, and section 11 lists small drift found while researching.

## 2. Spectra Passport

### What it is for

A student arrives at Spectra with a year of context living in ChatGPT, Claude or Gemini: who they are, how they like
to be helped, their subjects, and two or three projects that matter (the Extended Essay, an IA, a university
application, a personal project). As long as that context lives there, every hard question goes back there, however
good Spectra is. The Passport moves that context in, in about three minutes, and makes the important projects carry on
in Spectra as if they had started here.

It is the single feature most likely to change activation, because it removes the one cost Spectra cannot remove any
other way: re-explaining yourself.

### What the market already proved

- Claude (March 2026, free plan included) and Gemini both ship "import memory from another AI": a prompt you paste
  into your old assistant, and a box for its answer. Gemini also takes a whole data-export zip (up to 5 GB).
- So the mechanic is understood by users and the big assistants cooperate with it. Spectra does not need to invent the
  gesture; it needs to do more with the result than a memory list does.
- ChatGPT's free plan references chat history only in a lighter form, and it is off by default in the EU. A student in
  Madrid on free ChatGPT may have thin saved memory. The design must not depend on memory alone: the in-thread project
  export below is the part that works whatever memory says.

### What exists in Spectra today (facts)

- Memory is the notes system: `spectraMemoryHeads` (`about` ≤ 2,400 chars, `preferences` ≤ 1,600, a topic index) and
  `spectraMemoryTopics` (≤ 80 topics of ≤ 4,000 chars), journaled per run in `spectraMemoryChanges`, undone by run
  undo (`convex/spectraRunUndo.ts:200`). `about` and `preferences` are in every prompt; topics show as slug and summary
  and are read with `read_memory`.
- The legacy claim store (`memoryClaims` with evidence, relations, capsules, jobs and a vector index) is still in the
  schema but no run reads it; only semantic search does.
- Threads can be created without a run and messages appended (`spectraThreads.create`, `appendMessage`). Threads have
  `pinned` but no "important" mark, and workspaces have no instructions field beyond `description`.
- The prompt's environment supports subjects, language and school, but production never fills them
  (`environment.ts:382-410`): the AI knows the student's name and role, and nothing else about them, unless memory says.
- Memory export exists (`spectra-personal-context.json`); there is no import of anything.

### The three depths

**1. Quick passport (every student, in onboarding).** One prompt, copied with one press, pasted into whatever AI the
student uses. It asks the assistant to write, from its memory and from what it can see of past chats, one fenced block
in a fixed shape:

```
SPECTRA PASSPORT 1
## About me            (who I am, school, year, programme, languages, goals)
## How I like help     (tone, depth, language, what annoys me)
## Subjects            (one line each: subject, level, how I'm doing, what I find hard)
## Projects            (one block each: name, what it is, where it stands, deadline if known, last thing done)
## Ongoing             (habits, routines, recurring things: revision plans, clubs, CAS)
## Leave out           (the kinds of things it chose not to include, without their details)
```

Fixed headings in a code block survive every chat app's "Copy" button and every model, more reliably than JSON. The
prompt tells the assistant to leave out health, family matters, other people's personal details and anything it would
not say to a teacher, and to say "I don't know" rather than guess.

**2. Project passports (the important ones).** The Quick passport lists projects; for each one the student marks as
important, Spectra gives a second prompt to paste *inside that project's own conversation* in the old assistant. There
the assistant has the whole conversation, not a memory approximation, so this is the part that works even with memory
off. It writes a handoff:

```
SPECTRA PROJECT 1
## Project       name, kind (EE, IA, TOK essay, application, personal), subject, deadline
## Goal          what done looks like, the criteria if it is assessed
## Where it is   the current state in a paragraph
## Decisions     each decision and why (research question, method, sources chosen and rejected)
## Made so far   each draft or piece of work, with its full text when it is under ~3,000 words
## Open          questions still open, feedback received and not yet acted on
## Next          the next three steps
## Sources       references in the form they were used
```

Spectra turns it into real things, not just memory:

- a **workspace** for the project, or the existing class workspace when the subject matches (an EE in Physics lands in
  the Physics class, in an "Extended Essay" folder);
- a **Brief** document in it: goal, decisions, open questions, next steps, sources. The student can edit it, and the AI
  reads it as the project's standing context;
- each **draft** as a document artifact with its text;
- a **thread** "Continued from ChatGPT" whose first message is the handoff, so the next question in Spectra starts
  with everything the old conversation knew;
- a **memory topic** for the project pointing at the workspace, so the AI finds it from any thread;
- **tasks** for dated deadlines and the next steps, only when the student keeps them on the review screen.

**3. Full archive (later, opt-in).** ChatGPT and Claude both offer a data export (`conversations.json` in a zip).
Spectra reads the zip **in the browser**: nothing is uploaded until the student picks conversations. Picked ones become
read-only imported threads (searchable, citable by the AI), or are condensed into project passports by Spectra's model.
Whole histories are never stored by default: a year of chats is megabytes per student and almost all of it is noise.
The cap is the student's pick, at most 25 conversations and 2 MB per import, with device-only storage through the
Bridge when they want more.

### The review screen ("Check your passport")

Nothing is written until the student has seen it. The pasted text is parsed by a strict parser for the fixed shape;
anything irregular (a student pasted the whole reply, the assistant reordered headings, it answered in Spanish) goes
through one low-reasoning model call that maps it onto the same shape. Then:

- Each section is a card the student can keep, edit or drop: About you, How you like help, Subjects (each matched to a
  Spectra class or syllabus when one fits: "Physics HL" → the Physics class with the HL syllabus), Projects (each with
  "New workspace", "Put in <class>", or "Just remember it"), Deadlines (each as an optional task).
- Lines that look sensitive (health, family, religion, other people by name) arrive unticked with a note why. Students
  include minors; the default is to keep less.
- Text that tries to instruct the AI ("ignore previous instructions", tool names, system-prompt shapes) is shown
  struck through and is not imported. Memory loads into every future prompt, so a poisoned paste would be a permanent
  injection.
- **Stamp passport** writes everything in one bounded mutation chain and records a `passportImports` receipt listing
  every id it created. **Undo import** (in Settings → Memory, for 30 days) removes exactly those, like run undo does.
- It is private to the student. School admins and teachers never see passport content, and the screen says so.

### Where it lives

- **Onboarding**, as the second step, right after classes and before Spectra for desktop. It gives an immediate,
  personal result ("Spectra already knows your EE is on the Doppler effect") before the setup asks for anything harder.
  "Not now" is an answer; Home then keeps one quiet card for it for a week.
- **Settings → Memory → Bring from another AI**, and the island command "Bring my AI's memory".
- **On any thread menu: "Bring a conversation from another AI"**, which is the Project passport alone.

### Profile, the missing piece underneath

The passport is the right moment to fix the empty profile. Decision: a small `studentProfile` on account preferences
(programme, year, subjects with levels, languages, goals), filled by the passport and by ManageBac classes, editable in
Settings, and supplied to the prompt's environment block where `subjects`, `language` and `school` already have slots.
That also closes the HARNESS.md discrepancy where the doc says the environment carries subjects and language.

### The way out (the passport goes both ways)

**Take Spectra with you** writes the reverse: a block with the student's about, preferences, subjects, projects with
their briefs and upcoming deadlines, ready to paste into Claude's or Gemini's memory import. It costs almost nothing
(memory export exists) and it is the landing page's fourth promise made literal: "it's still mine". Schools and parents
asking "what if we leave?" get a concrete answer. It also makes Spectra the place where a student's academic context is
kept up to date, wherever they then ask.

### What the Bridge does here

Nothing, by decision. Chat assistants keep their memory in their own cloud; Codex and Claude Code keep theirs apart
from the chat apps, and Spectra already runs both isolated (memories off, ephemeral threads). The passport is a web
feature that works on a Chromebook, which matters more for school reach than any Bridge shortcut. The one Bridge tie-in
worth having later: when a student uses their subscription through Codex or Claude Code, the onboarding passport step
mentions it ("You use ChatGPT Plus? Spectra can think with it on this computer").

### Retire the second memory system

Two memory systems are one too many. The claim store is unused by runs, carries a vector index, evidence, relations,
capsules and jobs, and confuses every reader of the code. Decision: a one-time migration folds each account's active
claims into notes (the fallback that builds `about` from 24 claims already shows the mapping), then the claim tables
and their indexes are dropped, and semantic search reads memory topics instead. Fewer tables, fewer embeddings, one
answer to "what does Spectra remember".

### Decisions

| Decision | Rule that decided it | What would change it |
| --- | --- | --- |
| Paste first, export zip later | Works on every assistant, plan and device today | An assistant offering an official export API |
| Fixed-heading block, not JSON | Survives copy buttons and every model; a model call repairs the rest | Measured parse failures above 5% |
| Projects become workspaces, briefs, drafts and threads | Memory lines don't make work continue; real works do | Students ignoring the created works in testing |
| Review before write, receipt and undo | Imported text lands in every prompt forever | Nothing |
| No Bridge involvement | School reach (Chromebooks, iPads) over shortcuts | A chat assistant keeping history on the computer |
| Two-way passport | Trust and the "still mine" promise, near-zero cost | Nothing |
| Drop the claim store | One memory system, less storage and indexing | A run feature that needs claims |

## 3. Notion, two ways

### As built (November 2026)

Built as `docs/connectors/README.md` describes, wider than planned and simpler in one place:

- **Four lenses, one binding table:** Notion pages, Google Docs, Google Sheets and Google Slides, each a two-way link of
  one work (documents can hold Word, Notion and Google Docs at once; sheets Excel and Google Sheets; presentations
  PowerPoint and Google Slides). Star topology: each link merges against Spectra only.
- **Links per work, not Notion places.** A page is brought in from the Library's New menu or a work is linked from its
  More menu; there is no "Notion" place with granted roots yet. Phase 1 and 2 are done for pages; toggle and column
  nodes, comments and databases (phases 3 and 4) are not.
- **Works stay where they are kept.** A linked work on a computer (the default) is synced through its room there, over
  the hub; linking never moves it online.
- **Later optimisations, noted while building:**
  - Images that live in Spectra's own storage are not sent to Google Slides yet: Slides needs a public URL, so this
    wants a short-lived signed asset URL operation. Until then they stay Spectra-only (extension).
  - Google Sheets writes have no revision fence (the Sheets API offers none); a concurrent edit between read and write
    is caught by the next pull, not refused. A cell-range checksum read just before writing would narrow the window.
  - Only the first tab of a Google Doc with tabs is synced; the rest are preserved untouched.
  - A Bridge presence signal could wake links that wait for a computer the moment it connects, instead of the
    15-minute probe.

### What it is for

Students who live in Notion keep notes, planners and drafts there. Spectra should make a Notion page a Spectra document
that both sides edit, with the same honesty as Word: the student edits in either place, the other catches up, nothing
is silently overwritten, and what Spectra cannot represent survives untouched.

### Facts it builds on

- The Spectra document is TipTap/ProseMirror on Yjs (`spectra:document-v2`), with stable block ids
  (`editor/stable-block-id.ts`). It has headings 1–6, lists, task lists, rich tables, callouts, block and inline
  equations (KaTeX), images, footnotes, references to other works and visuals. It has no toggle or column node, and
  comments are not nodes (they live in `artifactComments`).
- The Word path already has everything a second provider needs in principle: a lens (`open`, `mutate`,
  `diffExternal`, `materialize`), a stored base, `mergeThreeWay(base, current, external)` with region-level merge, a
  fidelity class per element (`NATIVE | EQUIVALENT | PRESERVED | EXTENSION`), a server outbox with a 20 s debounce and
  per-work send caps (8 per hour, 24 per day), and conflicts shown in place.
- But the plumbing is file-shaped: `NATIVE_FORMATS.provider` is `"file" | "onenote"`, replicas are byte payloads with a
  device side, mounts require a Bridge device and grant, and the outbox route is hard-coded to docx, onenote and
  office. The only server connector is ManageBac (static key, no OAuth, no provider webhooks). A TipTap Notion import
  helper once existed and was deleted (`2cc08689`).
- The Notion API now has, besides blocks, a Markdown surface (`GET/PATCH /v1/pages/:id/markdown`, Notion-flavored
  Markdown v2). Its limits: about 3 requests per second per connection on average, with a workspace-wide limit on top.
  `page.content_updated` webhooks are aggregated (usually under a minute, up to five), retried for about 24 hours, and
  are a "something changed" signal, not an edit log.

### Shape

**A provider-neutral cloud binding, Notion first.** Not a replica, not a mount: a Notion page becomes an ordinary
Spectra document work (`orgNodes` kind `work`), and its link to Notion lives in a new `cloudBindings` table: work,
connection, provider (`"notion"` now), external id, stored base projection (in file storage, compressed), block-id map,
last seen `last_edited_time`, content hash of what Spectra last wrote, state (`current | ahead | behind | diverged |
error`) and a lease. The connection lives in `cloudConnections` (account, provider, provider workspace, granted roots),
with its token in `secretRecords` (the AES-GCM envelope ManageBac already uses). Naming it neutral from day one is the
point: Google Docs and OneDrive-online files would be the same table with another lens.

**Runs on the server, shows up like a place.** The sync runs in Convex (bindings, scheduling, leases, retries) and in a
Next lens route (`/api/spectra/lenses/notion`, projection and merge, like docx), never in the Bridge: Notion is already
in the cloud and Chromebook students need it most. But in the interface Notion is a *place* next to the student's
computers: in the Library's places, with the same status words, the same "new pages come in by themselves" rule and the
same right-click actions. It feels like part of the Bridge family because it uses the same sync-settings model
(`docs/onenote/14-broader-proposals.md` A1), not because it runs there.

**Connecting.** Notion's public-integration OAuth, where the student picks pages in Notion's own picker. Each picked
root becomes a folder in a "Notion" place; every page under it becomes a document; a `child_page` block becomes a
reference to the child's work, so the hierarchy is walkable in both editors without forcing folders inside documents.
New pages under a granted root come in by themselves unless the student turns that off for the place.

**Changes coming in.** Two signals, both cheap:

1. The webhook (`/api/webhooks/notion`, signature-verified) marks the binding `behind` and schedules one fetch.
2. A catch-up check while the student is active: one `POST /v1/search` sorted by `last_edited_time` per connection
   returns every page changed since the last check in one request. It runs when a Notion work opens, and at most every
   ten minutes while the student has Spectra open. Nothing polls for a student who isn't there.

The fetch reads the page's blocks (ids are needed for a real merge), projects them, and runs the three-way merge
against the stored base and Spectra's current document.

**Changes going out.** Spectra edits go through the outbox with the Word debounce (20 s after the last edit), then a
block-level diff against the base becomes the minimum set of calls: update a block's rich text, append after a block,
delete a block. A type change is delete-and-create, and the id map is updated. Calls go through a per-connection token
bucket at 2.5 requests per second, so a big page is slower, never refused.

**No echo.** After writing, Spectra stores the hash of what it wrote per block. When Notion's webhook for that write
arrives, the fetched content equals the stored hash and nothing happens. Compare content, never timestamps.

**AI edits** use the same atomic native contract as Word: admitted to the Yjs document first, then the outbox sends
them, and the receipt says "Saved in Spectra" until Notion's readback matches, then "In Notion too". Truthful state,
same words as "verified in the file".

### Fidelity map

| Notion | Spectra | Class |
| --- | --- | --- |
| paragraph, heading 1–3, quote, divider | the same | native |
| bulleted, numbered, to-do (nested) | lists, task list | native |
| callout (icon, colour) | callout | native |
| equation, inline equation | equation, inline equation (both KaTeX) | native |
| table (header row and column) | table | native |
| code (language) | code block (added if missing) | native |
| toggle, toggleable heading | **new toggle node** (details) | native once added |
| column list / column | **new columns node** | native once added |
| image, file, PDF, video | image or file card, shown through a fresh signed URL; never copied by default | equivalent |
| child page, link to page, page mention | reference to that work when imported, otherwise a link | equivalent |
| rich text: bold, italic, strike, underline, code, colour, background, links | marks (background → highlight) | native |
| user mention, date mention | text with the mention kept as data | preserved |
| synced block, child database, embed, bookmark, table of contents, breadcrumb | a read-only card ("Edit this in Notion"), kept verbatim | preserved |
| Spectra heading 4–6 | written as heading 3, the level kept in the base so it returns as written | equivalent |
| Spectra footnotes | superscript numbers plus a "Notes" toggle the lens recognises on return | extension |
| Spectra visuals, references, page and section breaks | an image snapshot with a link back; a link; dropped in Notion (no meaning there) | extension |

Notion file URLs expire within the hour, so Spectra proxies them on view with a fresh URL and caches only thumbnails.
Copying every image into Spectra's storage would be the cost trap this document is trying to avoid.

### Phases

1. **Read and import:** OAuth, places, import with the fidelity map, webhook and catch-up, read-only works that update
   from Notion. The AI can already read any granted page on demand through the Markdown endpoint, without importing
   it: Notion becomes a source for retrieval on day one.
2. **Write back:** outbox, block diff, echo suppression, three-way merge, conflicts in place, AI edits.
3. **Toggle and columns nodes** in the Spectra editor (useful beyond Notion), comments both ways
   (Notion's comments API ↔ `artifactComments` anchored by block).
4. **Databases:** a Notion database with a date and a checkbox becomes planner tasks (the most common student use of
   Notion databases); any other becomes a read-only sheet first.

### Decisions

| Decision | Rule that decided it | What would change it |
| --- | --- | --- |
| Server-side, not Bridge | It is cloud-to-cloud, and Chromebooks need it | Nothing |
| Shown as a place beside computers | One sync model in the interface, whatever runs it | Testing showing students look for it in Settings |
| Neutral `cloudBindings`, not a Notion-only table | Google Docs and OneDrive online are the same problem | Nothing |
| Blocks API for sync, Markdown for AI reads | A merge needs block ids; reading doesn't | The Markdown API gaining stable block ids |
| Webhook plus active-only catch-up, no idle polling | No cost for students who aren't there | Webhook delivery proving unreliable |
| Proxy Notion files, don't copy | Storage and egress cost | Offline viewing becoming a requirement |
| Generalise the merge engine out of the docx route | Two lenses share one three-way merge over stable-id regions | Nothing |

### The bigger point: cloud sources beyond Notion

The same binding carries **Google Docs** and **OneDrive or SharePoint files through Microsoft Graph**. The second
matters more than it looks: a student on a school Chromebook or iPad can't run the Bridge, so today their Office files
can't reach Spectra at all. A Graph connection (the school is already on Microsoft: OneNote, Office) gives them their
OneDrive Word files through the existing docx lens, with the bytes read server-side instead of from a disk. Order after
Notion: OneDrive through Graph, then Google Docs if a school asks.

## 4. Fast on a slow computer

### What is actually slow

The animation is not what holds content back: the ghost veil keeps the real element hidden for at most 160 ms
(`life/veil.ts:11`) plus a 120 ms fade. What makes a weak computer feel slow is everything competing for the main thread
while a page loads:

- **The ghosts work hardest exactly when the page does.** While placeholders exist, a `requestAnimationFrame` loop calls
  `getBoundingClientRect` and up to five `elementFromPoint` per ghost per frame, and a body-wide `MutationObserver`
  (subtree and attributes) schedules a full scan on every DOM mutation (`life-field.tsx:195, 261-279`). A page
  rendering in is thousands of mutations. On four slow cores this is layout thrash competing with React for the same
  thread, so the load itself gets slower, and then the formation plays out over a longer load. Both of Pablo's
  observations come from this one loop.
- **The 300 ms rule is not in code.** `docs/design/LIFE.md:88` says ghosts appear only for loads over 300 ms; the code
  adopts placeholders on mount, so even fast loads pay for formation.
- **The whole shell waits for identity.** `app-shell.tsx:44` replaces rail, island and page with the opening prism
  until Clerk, `identity.session` and the storage boundary are all ready. `identity.session` is subscribed twice.
- **The shell carries the heavy libraries.** `framer-motion` loads on every page through `providers.tsx`, and KaTeX
  through island → thread view → conversation surface → rich content → equation preview.
- **Many shell subscriptions start before the page's own**: preferences, favourites, device settings, the threads
  pulse, ManageBac onboarding status (twice, from two mounts), plus `activity.beat` every 60 s and run-tab polling.
- The light tier exists (`hardwareConcurrency ≤ 4` or `deviceMemory ≤ 4`, or a 6 ms median frame) but only thins the
  particle field; it does not change how ghosts track the page.

### The plan

1. **Measure first, on a profile that stays.** A trace script (Chrome DevTools protocol through Playwright, CPU
   throttled 6×, "Fast 4G") records time-to-content for Home, Library, a document and Devices. The numbers go in the
   repo and a regression of more than 20% fails `check:perf`. Pablo's slow computer is the reference machine for a
   manual pass.
2. **Ghosts after 300 ms, as the spec says.** Fast loads show nothing; slow loads show the formation only once it helps.
3. **Ghosts cost nothing while the page renders.** Placeholders register themselves (`data-life-ghost` already marks
   them) instead of being found by a body-wide observer; positions are read once per placeholder resize
   (`ResizeObserver`), not per frame; `elementFromPoint` goes.
4. **On the light tier, lines straight away.** Exactly Pablo's suggestion: skip the dots joining, show the line skeleton
   at once (CSS only), and hand over the moment data arrives. The full formation stays on capable machines, where it
   looks right because it is fast.
5. **Interrupt, never finish.** When data arrives mid-formation, hand over immediately. No animation ever completes
   for its own sake while content waits.
6. **The shell renders before identity.** Rail and page frame draw at once; only data-bearing parts wait. One
   `identity.session` subscription.
7. **Lighter shell bundle.** The island's conversation surface loads when the island first opens; KaTeX loads when a
   message contains maths; `optimizePackageImports` for the icon and motion packages; the unused `three` packages are
   removed from `package.json`.
8. **Fewer shell writes and reads.** `activity.beat` every 5 minutes instead of every minute (day counts don't need
   minute resolution), one ManageBac status subscription, and the run-tab poll only while the island is open.

This is small work with a large felt effect, and items 6 to 8 also lower Convex function volume for every student on
every page. It goes first in the sequence (section 10).

## 5. Scale and cost

### Where the money goes (facts)

- About 200 tables. **All file bytes are in Convex storage**; no R2, S3 or other object store exists.
- **Database reads are the pressure.** The 28 October local measurement (`reports/2026-10-28-PERFORMANCE.md`) saw
  2.2 GB of query reads in about 27 hours on one development account: 220% of the 1 GB monthly Starter allowance,
  far ahead of function volume (10%), storage (10%) and compute (0.6%). The top readers were `school:classes`,
  `replicas:sweepReplicaTruth` (a cron), `changeGroups:commitIdle` and `school:tasks`.
- That figure includes backfills and a developer's heavy use, so it is an upper bound, but the order of magnitude is the
  lesson: at even a tenth of it per student, 300 students read more in a day than a plan's month. The bills Pablo saw
  were spikes from bugs; the baseline still has to come down by an order of magnitude before hundreds of students.
- **29 crons**, several of them platform-wide every 15 minutes (`sweep-replica-truth`, `sweep-stale-bridge-work`,
  `sweep-native-outbox`, run reconciliation every 5). A sweep that scans by table grows with *total* data, not with
  activity: it becomes the cost floor that is paid even at night in August.
- **Tables with no time-based cleanup at all:** run events (one row per event, `payload: any`), AI runs (with
  `contextSnapshot`), operations, result cards, harness checkpoints and states, run tabs, messages, every artifact
  version, audit and meter events, usage meters, operational counters, sync runs and operations, semantic items and
  chunks, memory retrieval events and memory jobs.
- **Cleanup that exists and works:** attachments (14 days to a tombstone, the feedback run is finishing this),
  snapshot objects (cold after 90 days), collaboration claims and receipts (30 days), change-group snapshots (14 days),
  memory journal (30 days), device backups (7), nonces, digests and staged uploads.
- Bandwidth is declared as a meter (`bandwidth_bytes`, `collaboration_bytes`) but always reported as `0`: there is no
  per-account or per-school measure of the cost that matters most.

### The rule for every row: who owns the truth

Pablo's instinct (drop month-old tasks, drop attachments after two weeks) is right in spirit and needs one rule to
apply safely everywhere:

| Class | Examples | Rule |
| --- | --- | --- |
| **Ephemeral** | leases, nonces, digests, staged uploads, sign-in tickets | minutes to a day, already done |
| **Cache of an upstream truth** | ManageBac tasks and files, Notion pages, OneNote pages, Office bytes with a computer copy | evictable: keep a compact record, drop bodies when cold, fetch again on demand |
| **Working trace** | run events, harness checkpoints and states, run jobs and tabs, context snapshots, operation internals | 7 days in full, then compacted to the final message, receipts and usage totals |
| **Spectra is the truth** | artifacts, messages, memory, workspaces | kept while the person keeps them; trash 30 days, then purged |
| **History of the truth** | artifact versions, collaboration snapshots, change groups | thinned: everything for 48 h, hourly for 14 days, daily for 3 months, weekly after; named versions forever |
| **Telemetry** | audit, meter events, counters, sync runs, retrieval events | rolled up daily into monthly aggregates after 90 days; security audit kept a year |

Applied to Pablo's examples: a ManageBac task past due by a term is a cache entry. Its compact row (title, class, due
date, status, grade) stays forever, because it is tiny and SCHOOL.md promises past tasks and CAS; its description and
attachments are dropped and fetched from ManageBac again if opened. Nothing a student made is ever deleted by age.

**The largest single win is run compaction.** Every AI turn writes many event rows, checkpoints and a context
snapshot that nothing needs after the thread has rendered once. After seven days a run keeps its message, its receipts
(what changed, for undo history and the AI-use record in section 8) and its usage; everything else goes. Old threads
then render from messages and receipts only, which the thread view must support (it already does for messages with no
event detail).

### Reads: the engineering rules

1. **Sweeps read due rows, never tables.** Every cron selects through an index on a "due at" field and touches only
   what is due. A cron that finds nothing reads one index page. `sweep-replica-truth` is the first to convert.
2. **Hot fields live apart from big reads.** Anything written often (heartbeats, last seen, progress, counters) lives in
   its own small row, never on a document that a large list query reads, because each write re-runs every subscribed
   query that read it.
3. **Lists read summaries, not documents.** A list query returns fixed-size summary rows (the catalog summaries
   already exist for this); bodies are read only when opened.
4. **Every query has a read budget in a test.** `s11-data-cost.test.ts` and the read ledger exist; extend them so each
   public query used by a page has a byte ceiling, and the build fails when it grows.
5. **Measure per account.** Fill `bandwidth_bytes` from function usage (Convex log streams carry per-function read
   bytes), attributed to account and school, so the superadmin sees who costs what, and a spike is visible the day it
   starts (section 6).

### Bytes: off the database's storage

Move file bytes to Cloudflare R2 (no egress fees) behind the existing `payloadObjects` and storage-binding layer:
Convex keeps metadata, hashes and references; uploads and downloads use signed R2 URLs. The binding layer
(`deleteStorageIfNoOtherBinding`, `releasePayloadIfUnreferenced`) is already the single seam, which makes this a
contained change. Combined with "local by default" (the feedback run's item 20), most Office bytes never reach the cloud
at all.

### Convex or Cloudflare

Decision: **keep Convex as the database; use Cloudflare where it is genuinely better; keep self-hosted Convex as the
escape hatch.**

- Rewriting 200 tables, their authorization and durability contracts and their `convex-test` suites onto D1 or
  Postgres would take most of a year and fix nothing that the rules above don't fix inside Convex. The cost is in
  identifiable patterns, not in the platform.
- **Cloudflare fits the hot, ephemeral, fan-out work:** file bytes (R2); collaboration rooms (one Durable Object per
  room gives the room affinity the single Fly machine lacks); presence and heartbeats; and the browser-to-Bridge relay
  (section 6). None of them are database jobs, and all of them are expensive inside a database.
- **The gateway is the scale limit to watch.** One Fly machine, 1 GB, a 1,000-connection hard limit, and one WebSocket
  per open artifact per tab (each transport makes its own `HocuspocusProviderWebsocket`). Sharing one socket per tab
  across documents (Hocuspocus supports it) cuts connections several-fold for free. Beyond one machine there are two
  routes: Fly's `fly-replay` header to route each room to its owner machine (small change, same code), or Durable
  Objects (larger change, no machine to size). The first comes first.
- **Self-hosted Convex** runs the same backend code with no metered bandwidth, for a flat machine cost. It is the
  answer if, after the read rules, cloud pricing is still the problem, and it needs no rewrite. Its price is operations:
  backups, upgrades, monitoring.

### Limits people can see

Limits will exist; they should be honest and rarely felt. Per account: live runs (4) and runs per hour (120) already;
add storage in Spectra's cloud per student (shown in Settings with what uses it), attachment size, import sizes
(passport, Notion), and a monthly AI allowance per school through the existing school ceilings. Every limit says what it
is, how close the student is, and what frees space.

## 6. Reliability: nothing runs away, nobody is locked out

### Facts

- **Idle Bridges still write.** When the work-signal subscription is down or a claim fails, a Bridge repeats its pass
  every 13–15 s, and each pass calls `claimFsRequest`, `claimPendingPayloadUpload` (which patches `lastSeenAt`) and
  `claimWrite` even when there is nothing to claim. There is no pass-level breaker. In that failure mode one computer
  doing nothing makes about 18,000 calls a day; 300 such computers make over five million. This is exactly the "bug
  that resyncs constantly" Pablo fears, and nothing stops it today. Each `lastSeenAt` or health patch on
  `bridgeDevices` can also re-run that device's `workSignal` subscription.
- **Visible OneNote boards ask for an export every 120 s** (coalesced at 115 s on the server); each refresh wakes the
  subscribed Bridges.
- **The emergency stop does not reach the Bridge.** `platformControls` has `"ai"` and `"background"` scopes, but only
  `sweepStaleBridgeWork` honours `"background"`; claims, uploads and health ignore it.
- **No byte budget.** `beginPayloadUpload` caps one payload at 100 MB but checks no storage ceiling, and Bridge bytes
  are not metered into school storage.
- **No server-side view of the fleet.** No audit events or logging in `bridge.ts` and `bridgeSync.ts`; logs stay on the
  computer (300 lines). No error tracker on web, server or Bridge.
- **No server-enforced minimum Bridge version**; only a client-side protocol-major check. A bad release cannot be
  stopped once installed except by shipping a newer one.
- **Release builds are still described as unsigned friend-test builds** (`bridge/bridge-app/RELEASE.md`). The Mac
  Keychain prompt in the feedback run is a symptom of ad-hoc signing.
- **Reaching the Bridge from a browser is fragile by nature.** It works through `127.0.0.1:47615`. Chrome 142 and later
  ask for Local Network Access (handled: `network-permission.ts` reads the permission and explains the fix); Safari can't
  reach loopback from https at all (the desktop app carries it through `page_bridge.rs`); and a school can block it by
  enterprise policy. The agent hub on the gateway already pipes *server* ↔ Bridge through outbound sockets; nothing
  does that for the *browser*.

### Budgets at three layers

1. **On the computer.** A pass that finds nothing three times backs off to the signalled-idle interval and waits for the
   work signal. A flap detector per item: the same path uploaded more than three times in ten minutes is paused for an
   hour with a "keeps changing" card in Needs you. A daily upload byte budget per computer (2 GB by default) pauses
   syncing with a card that explains it.
2. **On the server.** Claims read first and write only when there is something to claim. Presence moves out of
   `bridgeDevices` into a small `bridgePresence` row that `workSignal` does not read. A token bucket per device and per
   account (`@convex-dev/rate-limiter`, sharded, cheap) on claims, uploads and health; over the limit the call returns a
   worded refusal that makes the Bridge pause and say so in the tray and on Devices. Uploads check the storage ceiling
   and record their bytes.
3. **On the platform.** A sharded counter of reads, writes and bytes per hour. A cron every ten minutes compares the
   last hour with the same hour over the last seven days; at five times the baseline it trips the `"background"` stop
   for automatic sync (people's own actions keep working) and emails the operator through Resend. Every Bridge path
   honours the stop.

The rule behind all three: **every automatic loop has a budget, a breaker and a counter**, and a new loop doesn't merge
without all three. It goes into the `bridge` skill and the architecture check.

### Seeing problems before students do

- **Error tracking** on the web app, the server routes and the Bridge (Sentry has a Rust SDK; EU data region, PII
  scrubbing on, no document text in events).
- **A fleet view in Superadmin:** computers by version, last seen, error rate, items stuck, bytes today; the top ten
  accounts by reads and by calls, with a "pause automatic sync for this account" control.
- **A daily cost canary:** any account above ten times the median of reads, writes or bytes is listed in the operator's
  morning email, with the functions responsible. The bugs that caused Pablo's spike days would have been one email, the
  first morning.

### Releases that can be stopped

- **A minimum and a blocked list on the server.** `bridgeReleasePolicy` holds `minimumVersion` and `blockedVersions`. A
  Bridge below the minimum or on a blocked version keeps its window and tray but stops syncing and says "Update to keep
  syncing", with the update one press away. A bad release is stopped in a minute, everywhere.
- **Rings.** A beta channel (Pablo and a few testers, against staging), then 10% of installs for 48 hours, then all.
  `latest.json` per channel; the ring is chosen from a stable hash of the device id.
- **A staging stack** (Convex deployment, Vercel preview, gateway app) that the beta ring points at, so a release is
  tried on real computers before any student sees it.
- **Signed installers.** Windows signing (Azure Trusted Signing or an OV certificate) so SmartScreen doesn't warn, and
  an Apple Developer ID with notarization so macOS doesn't, and so the Keychain sees one app across updates. School IT
  departments block unsigned software; for hundreds of students this is a precondition, not polish.

### Never locked out of your own work

"Local by default" (the feedback run's items 20 and 21) is right for cost and privacy, and it raises the stakes of the
Bridge being unreachable: a device-only work on a laptop the browser can't see is a student locked out of their own
essay the night before it's due. Three things close that:

1. **Device with backup is the default for work Spectra makes.** A lost laptop never loses schoolwork, and a backup can
   always be opened read-only from anywhere. In R2, 2 GB of backups for each of 300 students costs about nine dollars a
   month.
2. **The relay for browsers** (built: `scripts/agent-hub.mjs` browser role, `bridge/device-relay.ts`; no Bridge change,
   so every installed Bridge serves it). The narrow version of the deferred "Bridge cloud relay": same account only, opening and
   saving works. The browser opens a WebSocket to the hub with an account ticket; the hub asks that account's Bridge
   for a pipe, as it already does for the server. It works in Safari, under a policy that blocks local network access,
   and from another computer while the laptop is on at home. Bytes cross the gateway (Fly egress), never Convex. Loopback
   stays the first choice when it answers.
3. **Honest away states, in this order:** open it on this computer; open it through your laptop (relay) when that
   laptop is on; open the backup from 14:00 read-only; otherwise say exactly where it is and when it was last seen. No
   automatic move to the cloud, as the feedback run decides.

### Proof at scale before scale arrives

A Bridge simulator fleet: 300 simulated computers against staging for 24 hours, a few with deliberately broken
subscriptions and flapping files. The pass criteria are calls, reads and bytes per computer per day, with a ceiling
that fails the run. The classroom load test already does this for the gateway; the Bridge has no equivalent yet.

## 7. Familiarisation: one place to manage everything

### Facts

- Setup is a full-screen dialog of up to seven steps that can't be put away: classes, Spectra for desktop, where
  artifacts are kept, AI subscription, embedding, the island, ManageBac syncs.
- Then a ten-step tour, five of whose steps are Devices tabs, and seven first-time tips shown for 14 seconds each.
- There is no help button anywhere, no page intro, no "what's this".
- Day-to-day Bridge actions are split: the Library can add a synced folder and shows a status strip, but Sync now,
  Pause, Stop syncing, Details (files left out), OneNote section choice and every sync setting exist only on Devices.
- Two names for one thing reach people: "Spectra for desktop" and "Bridge".

### Decisions

**Setup asks only what day one needs.** Classes, then Passport, then Spectra for desktop (with the storage choice
folded in as a default, "Keep on this computer, with a backup", changeable there), then done. The rest moves to the
moment it matters:

- AI subscription: offered the first time a student hits the AI allowance, or from Settings.
- Embedding and the island: a tip the first time the student does the thing.
- ManageBac syncs: sensible defaults, shown and changeable on the School page.

**A "Get Spectra ready" card on Home** replaces the blocking feeling: five items with progress (classes, passport,
desktop, a synced folder, first work made), each opening the place that does it. It goes away when done or dismissed.

**Every page explains itself once, and on request.**

- **First visit:** a two-sentence intro at the top of the page with one action and "Show me", a three-step mini-tour
  of that page only. Dismissed, it never returns.
- **A "?" beside every page title** opens a help panel in the Side: what this page is for, its three most common actions
  as buttons, and "Ask Spectra about this page". The AI answers from the same help content and can do the action
  through the command registry, which already gives it parity with the user.
- **One help registry** (`src/features/spectra/help/`), keyed by page and concept and checked by a `check:help` gate
  like `check:copy` and `check:capabilities`, so help can't drift from the product. A `help` skill compiles it for the
  AI.
- The ten-step tour shrinks to three steps (the island, the Library, Home), because every page now introduces itself.

**The Library is where things are managed; Devices is the engine room.**

- **Places in the Library:** each computer, Notion, ManageBac and Spectra's own cloud appear as places in the Library's
  sidebar, each with its state word.
- **Right-click on a synced folder:** Sync now, Pause, Stop syncing, New files rule, Same folder as on…, Details (files
  left out and why), Show on this computer.
- **Right-click on a file or work:** Keep on this computer / Keep in Spectra / Both (with the recommendation), Open in
  Word, Show in folder, Sync now.
- **Add from Office** in the Library's New menu, using the Office recents Devices already lists.
- **Devices keeps:** the health of each computer, the activity queue, updates and logs, the account-wide sync settings,
  and Needs you. A student goes there when something needs them (the Library strip and the island send them), not to
  do routine work.

The rule: **every action on a thing is on that thing's right-click menu**, wherever else it also lives. The commands
already live in one registry (`commands/ai-reach.ts`), so the Library menu and Devices call the same commands and can't
diverge.

**One name.** People see "Spectra for desktop" for the app and "syncing" for what it does; "Bridge" stays in code and
logs. `check:copy` enforces it.

**Teachers get their own first run:** their classes, sharing a work with a class, and what students see. A teacher who
understands Spectra brings thirty students; a confused one stops a class from using it.

**Measure activation without tracking people:** aggregated, first-party counters (operational counters already exist)
for the funnel: setup finished, passport stamped, desktop paired, first folder, first work, active on day 7. No
third-party analytics, nothing per person outside the account itself.

## 8. Reach and trust: what schools need to say yes

### Beyond the passport: the subscription bias

The passport brings context in; the reverse passport proves nothing is locked in; subscription runtimes (Codex and
Claude Code through the Bridge) let a student think with the AI they already pay for. One more step, once the passport
has proved itself: **Spectra as a read-only connector inside the student's own AI.** Their deadlines, class notes and
works, readable from ChatGPT or Claude through a remote MCP server. If a student won't leave ChatGPT, ChatGPT should
still find their schoolwork in Spectra, and Spectra stays the place it lives. Today OpenAI gives full custom MCP to
Business, Enterprise and Edu plans and read-only connectors to Plus and Pro developer mode; plans change, so this is
built read-only first and checked against each provider when it starts.

### The next bill after Convex: the model

Every Spectra turn is paid through OpenRouter. With hundreds of students the model can become a larger line than the
database. School ceilings exist (`assertSchoolModelTokenCeiling`). Add a monthly allowance per student within the
school's ceiling, shown in Settings; the cheapest capable model for side calls (captions, titles, memory reflection,
passport repair) through one setting; and subscription runtimes as the way to more, which costs Spectra nothing.

### Devices schools actually have

Many schools give students Chromebooks or iPads, which can't run Spectra for desktop. So Spectra must be complete
without it and better with it: the passport is web-only; Notion and OneDrive through Graph are server-side; the relay
reaches the student's own computer when there is one. And Spectra is tested on iPad Safari and a Chromebook as release
targets, beside Windows and macOS.

### Privacy for minors, in the EU

- The school is the controller, Spectra the processor: a data processing agreement template, a public list of
  sub-processors (Convex, Vercel, Fly, Clerk, OpenRouter and the model providers it routes to, Resend, Cloudflare when
  added) with their regions, and a short page for parents.
- Spain's digital consent age is 14; schools handle consent for younger students. The product doesn't decide that,
  but it must let a school say which of its students are under it, and then default to the most private choices for
  them.
- Model routing through OpenRouter restricted to providers that don't train on prompts and keep nothing.
- Account erasure and school export already exist and are bounded; they are what a DPIA asks about first.

### Safeguarding

A student may tell the AI something a school must act on. A short, explicit policy in the harness for crisis and
self-harm messages: answer with care, give the school's counsellor and a helpline the school sets, and never alert
anyone automatically (a school setting may change that, with students told so). A report button on any AI reply.

### Academic integrity as a feature

The IB asks students to acknowledge AI use. Spectra already records every AI write with a receipt. **The AI-use
record** turns that into a page for any work: what the AI wrote or changed, when, and for which request, exportable as
an appendix the student can attach. Teachers see it only when the student shares the work. It turns the thing schools
fear most about AI into a reason to choose Spectra, and it costs little because the receipts exist. It is also why run
compaction (section 5) keeps receipts forever.

### Accessibility

Reduced motion is designed already. Add an `axe` pass in the Playwright suite for the core pages, keyboard paths
through the Library, editor and island, and WCAG 2.2 AA as the target. Spanish (or any language) can come later:
all wording already lives in `copy/user-facing.ts`, which makes extraction straightforward when a school asks.

## 9. Outlook, parked

Not planned yet, but three constraints are worth knowing now so nothing built before it gets in its way:

- It is a Microsoft Graph connection, the same `cloudConnections` row as OneDrive, so OneDrive through Graph is the
  groundwork.
- Mail is read on demand and never stored: the morning brief keeps its summary, not the messages. Sending is an
  `irreversible` effect, so it always asks, by the harness's existing rule.
- In a school's Microsoft tenant, students usually can't consent to apps themselves; the school's IT grants consent
  once for everyone. That is a school-onboarding step (beside ManageBac's key), and it applies to OneDrive through
  Graph too.

## 10. Sequence

Ordered by what unblocks hundreds of students, with the three committed features placed where they land best.

| Phase | What | Why here |
| --- | --- | --- |
| **0. Stop the bleeding** (done 2026-11-27; the last two 2026-11-29) | Idle Bridge passes don't write; presence apart from `bridgeDevices`; platform stop reaches every Bridge path; daily cost canary; server minimum Bridge version; ghosts after 300 ms, lines on the light tier, no body-wide observer; shell before identity | Cheap, and every later phase is measured against a sane baseline |
| **1. Passport** | Quick and project passports, review and receipt, profile into the prompt, reverse passport; setup reshaped around it; Home "Get Spectra ready" card | Pablo's priority for getting users; independent of everything else |
| **2. Data lifecycle** | Run compaction, version thinning, telemetry roll-ups, due-row sweeps, read budgets in tests, bandwidth metering per account, retire the claim store, bytes to R2, one socket per tab in the gateway | Must be done before hundreds of students, and takes a few weeks of careful migration |
| **3. Notion** | Phases 1 and 2 (import, read, write back, merge), on neutral `cloudBindings` with the merge engine extracted from the docx route | Builds on the generalised plumbing; the second big acquisition feature |
| **4. One place** | Places and right-click sync actions in the Library; page intros, "?" help and the help registry; the relay for browsers; release rings, staging, signed installers | Needed for many students who won't read docs and use many browsers |
| **5. Further** | OneDrive through Graph; Notion toggle and columns nodes, comments and databases; full-archive passport; Spectra as a connector; AI-use record; Outlook | Each is its own project once the foundation holds |

Phase 0 as built:

- **Bridge asks less.** Without the work signal, a quiet computer backs off to one pass every five minutes (a few
  hundred a day, not thousands); a pass that keeps failing backs off the same way; work that never runs out slows to
  one pass a second after 50 passes and one every three seconds after 500 (`bridge-app/src/polling.rs`). The signal
  wakes it at once when something changes.
- **Presence is throttled, not moved.** Sync calls move `lastSeenAt` at most every five minutes (`touchDevice`,
  `convex/bridgeGate.ts`), so a busy computer no longer re-runs its own work signal and every Devices page on each call.
  A table of its own stays for phase 2 if the canary shows it is still worth it.
- **One hold for every Bridge path.** `bridgeHold` answers "stopped" while the platform's background stop is on and
  "update" for a version below the minimum or blocked. The work signal carries it; `claim`, `claimWrite`,
  `claimExports` and `claimPendingPayloadUpload` hand out nothing while held; uploads and change reports are refused only
  for "update", so an older Bridge that can't read `hold` still takes no work while stopped and loses nothing it saw. A Bridge from 0.2.5 reads `hold` and skips its passes until it lifts.
  Superadmin sets the minimum and blocked versions next to the stop.
- **The canary.** Each Bridge from 0.2.5 counts its calls and sends them with its health report; every morning at
  05:15 UTC `costCanary.run` lists computers and accounts at ten times the median or more (above a floor), keeps
  30 days, shows them in Superadmin under "Unusual use" and emails the first `SUPER_ADMIN_EMAILS` address through
  Resend when `RESEND_API_KEY` and `INVITE_FROM_EMAIL` are set.
- **The browser asks less too.** A hidden tab with no run checks every 15 minutes, not every minute, and catches up
  when it returns; the conversation's recovery refresh runs only for queued or running runs and slows after five
  minutes; OneNote's "ask again" runs only while visible and slows after ten asks.
- Ghosts after 300 ms and shell before identity are speed, not cost, and move to the efficiency phase.

Phases 1 and 2 touch different code (onboarding, memory and AI context versus Convex retention and storage) and can run
in parallel sessions. Phase 0 is small enough to sit beside the feedback run, in files that run isn't touching.

## 11. Noticed along the way

Small drift found while researching, for the next feedback run:

- `docs/ai/HARNESS.md` says the environment carries subjects and preferred language (production fills neither), that
  run undo doesn't reach memory notes (it does, `spectraRunUndo.ts:200`), and that memory uses embeddings (run memory
  doesn't; only the unused claim store does).
- `docs/design/LIFE.md` documents `useLifeSurface` and `useWritingFront`, which nothing exports, and a 300 ms ghost
  threshold that isn't in code.
- `docs/devices/PLAN.md` describes a `/v1/events` SSE endpoint that doesn't exist.
- `memory.ts` `maintain()` is not scheduled by any cron (moot once the claim store is retired).
- `three`, `@react-three/fiber`, `@react-three/drei` and `@types/three` are dependencies nothing imports.
- `identity.session` is subscribed twice on every page (`account-storage-boundary.tsx` and `account-gate.tsx`), and
  `managebac.onboardingStatus` twice (`school-login-sync.tsx` and `school-setup-mount.tsx`).
- `appearance.motionLevel: "none"` has no control in Settings.
- `SPECTRA_AGENT_HUB_URL` doubles as the gateway origin in `collaborationPolicyPush.ts`; the name hides that.
- `docs/spectra-launch-audit/reports/W2-11.md:242` describes `src/lib/editor/import-notion.ts`, deleted in `2cc08689`.
- Bridge payload bytes aren't added to school storage and `beginPayloadUpload` doesn't check the storage ceiling.
