# 03 · Connections

## What the person sees

**Connections** is where every computer and account linked to Spectra lives. Its Overview is a map: the prism in the
middle, computers on the left, accounts on the right, each joined to the prism by a line whose look is its state,
with small chips for what it brings (files, calendar, mail, tasks). Under the map, **Used in** says which connections
feed the Library, Calendar, Mail and Tasks. One sentence says how things are ("Everything is synced", "Notion needs
you"), at most three Needs you entries follow, and an empty node offers **Add a connection**.

ManageBac is the only connection that appears by itself (when the school uses it). Google, Microsoft and Notion are
never connected for the person, never required and never inferred from the school email: the person adds them when
they want, from here, from setup or from the page that needs them.

Connecting anything is one sheet, the same from every page. It asks what Spectra should use from the account, sends
the person to the provider's own consent screen, and on return draws the line and offers the next step for what was
switched on. One Google connection carries files, calendar, tasks and sending mail; the person never connects the
same account twice for different pages.

## The page

Sub-pages (addresses under `/connections`):

| Sub-page | What it holds |
| --- | --- |
| **Overview** | The map, Used in, the state sentence, Needs you (three, then "See all"), Add a connection |
| **Computers** (`/connections/computers`) | Today's Devices page inside Connections' tabs, its own sections as a quieter second row (Computers, Activity, Files, Office, Settings). Per computer: on or off, version and updates, synced folders, files found but not added, where new artifacts are kept, saving Spectra's changes to its files, OneNote, which AI runtimes it has (shown, configured in Settings), diagnostics, Remove this computer |
| **Each account** | Not a page: its row in Your connections opens in place (`/connections?open=<id>`). What Spectra uses (one chip per ability, pressed to switch; the permission in plain words on hover), its colour, Rename, Sync now, Sign in again, Disconnect |
| **School** | Not a page: its row opens in place (`/connections?open=school`). What ManageBac brings (classes, tasks, lessons), last update, links to the person's own choices on School. Admin settings stay in School admin |
| **ChatGPT and Claude** | Not a page: a row each, opened in place (`/connections?open=ChatGPT`). They are connected from their side, so the row copies Spectra's address, opens the right page there and lists the presses left. Connected, it says what each connection may do, with Disconnect, and the two things worth doing once: pinning Spectra and fewer permission prompts. Hidden where Spectra isn't offered to them ([MCP.md](../MCP.md#connections-and-setup)) |
| **Activity** | The one feed of what syncing did, filtered by connection and by kind (added, changed, renamed, moved, deleted, clashes); each line opens its thing |
| **Settings** | Computers › Settings, not a tab of its own: defaults for new synced folders, where new artifacts are kept (shown once a computer is connected), the Sync settings defaults (02), which kinds of files to skip, the default answers to the first-time questions. Only computers have these defaults today; when an account gains one, it goes in that account's row |

### The map

- Nodes: the prism in the centre and a column on either side, close to it at any width; each computer (left) with its
  name and a laptop or desktop glyph; each account (right) with the provider's mark, the nickname and the account's
  colour; the School on whichever side is shorter. When one side is much longer its last nodes cross over. The page
  lays the columns out, so nodes never overlap.
- Chips under each node: the abilities switched on. An ability the provider offers but that is off shows as a faint
  chip; pressing it switches it on (the Connect sheet at step 2).
- Lines show the six states (01): solid for Synced, a dot travelling along it while Syncing (only after 2 s), a clock
  on it while Waiting, a filled dot on the node for Needs you, dotted for Paused, broken for No access. A connection
  with nothing in use yet is dashed.
- Pressing a node opens its row in Your connections (a computer opens on Computers); hovering shows its state sentence.
- Any node can be dragged anywhere on the map (Alt+arrows from the keyboard). Its line follows live and leaves from
  the side facing the prism. The place is kept with the account (`integrations.mapPlaces`, an offset from the node's
  own spot), written once when the node is put down, never during the drag, and with no "saved" sign. "Put everything
  back" (top right, only when something was moved) returns every node to its spot. One let go on top of another lands
  beside it; one kept where another now stands goes back to its own spot.
- At rest the map draws nothing: no blur, no masks, and the syncing dot moves by transform.
- Marks stand alone, with no tile behind them: Google's G, Microsoft's squares and Notion's N in their own colours;
  an account's colour is the small dot at its mark's foot.
- On narrow screens the map becomes a vertical list with the prism at the top and lines drawn down the left.

### Used in

Four tiles: Library, Calendar, Mail, Tasks. Each shows the glyphs of the connections feeding it and a count ("3
calendars from 2 accounts"). Pressing a tile opens that page. A tile nothing feeds shows what connecting would bring
("Connect Outlook or Gmail to see mail here").

### An account's abilities

| Ability | Chip in the account's row | Switching it on | Used in |
| --- | --- | --- | --- |
| Files | "2 synced folders, 14 synced files · Show in Library · Add" | The provider's consent for files, then the Add sheet on this account | Library › Connected |
| Calendar | "3 calendars · Choose" | Consent for calendars, then "Choose calendars": calendars the person owns on, subscribed ones off | Calendar layers (04) |
| Mail | "Inbox · Open Mail" | Consent for mail, then Mail opens on this account | Mail (05) |
| Tasks | "2 lists · Choose" | Consent for tasks, then "Choose lists": the default list on | Calendar › Tasks (04) |

Each ability is in one of these states: off, on, needs permission (the person switched it on but the provider's
consent wasn't completed), not available yet (a later stage, below). Switching an
ability off stops Spectra using it and deletes what Spectra cached for it (calendar cache, mailbox state); the
permission itself stays granted until Disconnect, which removes everything.

## The Connect sheet

Opened from Add a connection, from the Add sheet's "Connect another", from Calendar's "Add calendar", from Mail's "Add
account", from the Library's Connected "+", from setup (08), and by the AI (which opens it; it never completes a
consent itself).

1. **Provider tiles**: Google, Microsoft, Notion, This computer (download or pair Spectra for desktop), Calendar link
   (.ics). Personal and school accounts are both fine. The School is not a tile: it is there by itself when the school
   uses ManageBac.
2. **"What should Spectra use?"**: one switch per ability the provider offers, each with the permission in plain
   words ("See and change files you choose", "See and change your calendars", "Read your email and send it for you",
   "See and change your task lists"). Pre-ticked by where the person came from: Calendar ticks Calendar, Mail ticks
   Mail, the Library ticks Files. From setup, Files, Calendar and Tasks are ticked and Mail is not, so the person
   switches mail on when they first open Mail.
3. **The provider's consent screen**, asking only for the ticked abilities.
4. **Back in Spectra**: the line draws itself into the map, "Connected as ana@school.org", a nickname (provider plus
   the account's domain, "Google · school", editable) and a colour (the next free one from the connection palette,
   editable). Then the next step for each ability switched on, in the order Files, Calendar, Mail, Tasks, starting
   with the one for the page the person came from. Each next step can be skipped.

Later, switching on another ability in an account's row asks the provider only for that permission (incremental
consent). Nothing already granted is asked again.

## Accounts

- Several accounts per provider, independent of the email the person signs in to Spectra with, up to 20 connections in
  all (as today). Each has a nickname and a colour, used everywhere it appears: its source glyph tint in the Library,
  its calendar layers, its stripe in Mail.
- One connection per remote identity: connecting the same Google account again opens the existing connection.
- Two Spectra people may connect the same outside account (siblings sharing a family calendar); each has their own
  connection and tokens.

## Providers

### Google

| | Stage A (now) | Stage B (later) |
| --- | --- | --- |
| Files | Files picked in Google's picker (many at once, Shared drives, folders if the experiment works) and files Spectra creates | Whole-Drive access: synced Drive folders without picking each, "New" files in them |
| Calendar | Read and write events in the person's calendars; create Spectra's own calendar there when asked (04) | |
| Tasks | Read and write task lists | |
| Mail | Send only (scheduled sends and replies from Spectra) | Reading Gmail |
| Google's review | Verification of the consent screen (sensitive permissions): justification, demo video, about 10 working days. Needed before more than 100 people can connect | Restricted permissions: a yearly security assessment (CASA), plus verification |

- Stage B starts when 1,000 people connect Google accounts, or when a school that signs needs it (WORKSPACE
  decision 16). Until then Mail shows Gmail as "Sending only" with a line on why: reading Gmail needs Google's yearly
  security assessment, which Spectra will pay for once enough people use it.
- The folder experiment (WORKSPACE): picking a folder with the files permission, listing it, adding a file in Drive,
  listing again. If it works, Drive folders become synced folders in Stage A. If not, picking a folder adds the files
  inside it once, as synced files in a plain Library folder with the same structure, and Spectra for desktop with
  Google Drive for desktop covers whole folders of Office files and PDFs.
- **Send to Drive** saves into a "Spectra" folder Spectra creates in the person's Drive, in a subfolder named after the
  space; the placement footer lets them choose another folder through the picker. Today exports land in the
  Drive's root.
- **Open with Spectra**: Spectra registers with Drive's "Open with" menu, for Spectra files and Google Docs. Opening
  from Drive opens the artifact, or adds the file first with the placement footer. Shipped after Stage A's basics.
- **Google Drive for desktop**: a Drive folder on a computer is also a computer folder. Spectra for desktop syncs its
  Office files and PDFs. Google Docs there are small pointer files (.gdoc); Spectra recognises them and links the Doc
  through the Google account instead (the "same original twice" rule in 02).
- Some school Google accounts can't use outside apps until the school's Google admin allows them. Spectra catches the
  provider's error and says it plainly: "Your school's Google account doesn't allow outside apps yet. Ask your school's
  IT, or connect a personal Google account." The school admin's setup in 09 includes the steps for IT.

### Microsoft

- One Microsoft app for work, school and personal accounts.
- Permissions, each asked only when its ability is switched on: files (OneDrive), calendars, mail (read and send),
  tasks (To Do), plus staying signed in. These need no admin by default; some school Microsoft accounts require the
  school's IT to allow the app first, which is the tenant experiment (WORKSPACE) and an optional step in the school
  admin's setup (09). The error is shown the same plain way as Google's.
- **Files**: OneDrive's own picker (many files and folders at once). Synced OneDrive folders. Changes come from
  OneDrive's change list for the whole drive (school accounts only offer it from the root), filtered by Spectra to the
  synced folders.
- **Office files** from OneDrive and Drive open in the browser: the reader and writer Spectra for desktop uses for
  Word, Excel and PowerPoint, compiled to run in the browser, so Office files behave the same everywhere. Saving writes
  the new file back with the version Spectra last read, so a change made meanwhile is merged, never overwritten. When a
  closed Office file is needed (the AI reads it), the same reader runs in a server function.
- **Calendar, Mail, To Do**: 04 and 05.
- Push subscriptions expire quickly (mail and events after 7 days, files after about 30, To Do after about 3); the
  renewal job below keeps them current.

### Notion

- One connection per Notion workspace.
- Pages are shared with Spectra in Notion's own page chooser during connecting. **Share more pages** in the account's
  row opens it again.
- A shared page with children is a synced folder (02). The child-page experiment (WORKSPACE) decides whether pages
  added later come in by themselves or wait in New with "Share with Spectra".
- Spectra is for notes: pages and page trees. Databases are skipped and listed in Skipped files ("Notion databases
  aren't synced"); a page inside one can still be added on its own.
- Notion's API doesn't allow calls from a browser, so Spectra's Notion calls go through a small Cloudflare Worker proxy
  (below) that adds the token; the token never reaches the browser.
- Webhooks: Notion gathers content events for about a minute and sends them signed; Spectra drops events caused by its
  own edits (the connection's bot). Notion allows about three requests a second; Spectra spaces calls 340 ms apart.
- Notion Calendar and Notion Mail have no API. Notion Calendar shows Google calendars, which Spectra reads directly.

### GitHub

- For code projects only, and there while the Code page is ([12-code.md](12-code.md#github)). One account each. Nothing of
  it is a file in the Library, so it has no folders, no sync and no Skipped files.
- Its row says who it is, how many repositories they chose, the way to choose others on GitHub, and the switch **Add
  Spectra to commits and pull requests**.
- Connecting shows a code to type on github.com. Disconnecting deletes the keys at once.

### Computers

- Spectra for desktop, paired as today. Its page is today's Devices content for that computer.
- When this browser can't reach the computer directly (Safari, a network that blocks local addresses, another
  computer at home), it reaches it through the relay, as today.
- Older desktop versions keep working; the page offers only what that version supports.

### School

ManageBac stays school-level: the school admin connects it once, and people are matched by their verified email.
Nothing for the person to connect. The School page shows what it brings and the person's choices. It is the only
automatic connection.

### Calendar links

Pasting an .ics or webcal link adds a read-only calendar layer (school sports fixtures, a club's calendar). Spectra
fetches it every 6 hours, only while the person is around (06, rule 23).

### Flashcards from Quizlet or Anki

Not a connection: a source in the Add sheet. Quizlet has no public API and only a set's creator can export it, so:

- **Paste a set**: the person copies a set from Quizlet (its export, or the set page's text) and pastes. Spectra's
  model splits it into terms and definitions, shows the pairs to check and fix, then adds a Flashcards artifact as a
  copy. Today's flashcards import has no paste handler; it gets one.
- Anki packages (.apkg), CSV and TSV, and plain text, as today.

## One change pipeline for every provider

Pings are many, small and mostly repeats; Convex bills every function call and every byte read and written, while a
Cloudflare Worker request costs a fraction of that (06). So pings never reach Convex one by one. Every push from every
provider goes through the same steps:

1. **A ping arrives** at Spectra's events Worker on Cloudflare, one route per provider.
2. **Verify** it in the Worker: Notion's signature, Graph's client secret (and its validation handshake), Drive's
   channel token, Gmail's Pub/Sub signature. Anything else is dropped. Notion events made only by the connection's own
   bot (Spectra's edits coming back) are dropped here for an hour; Convex names those bots in its answer to each
   batch. Drive and Graph echoes are dropped in Convex when it reads the change list (step 5), because only Convex
   knows which version it wrote last; one batch costs one call either way.
3. **Gather** in a Durable Object per connection: it keeps the set of changed resources and starts a 5 s timer on the
   first ping (10 s for mail and calendars). Repeated pings inside the window cost nothing in Convex.
4. **One Convex call per batch**: when the timer fires, the Durable Object sends the batch (connection, resources,
   provider cursors) to one Convex action. The channel lookup happens in the Durable Object, which caches
   `providerChannels` rows for an hour.
5. **The worker in Convex** lists what changed (Drive's change list from its saved page token, Graph's delta, the page
   named by Notion's event, Gmail's history), applies structure changes at once, and pulls content only where 02 says
   (open artifacts) or marks it changed.
6. **Budgets** (02) and provider spacing apply inside the worker; retries follow 02's schedule.
7. **Results** update the link's state, add an activity line and, when needed, a Needs you row. Pages see them through
   their live queries of the rows on screen; nothing is pushed to pages that aren't looking.

Mail and calendar pings use steps 1 to 4. A mailbox's row gets a new version and its new emails are read (05); a calendar is
read again from its sync token (04). So a busy inbox costs at most one Convex write every 10 s. Each says that there is
news, and thinking about it waits for a good moment ([06](06-data.md#background-work)).

**When no push comes.** A calendar or inbox with a working channel is still looked at every 6 hours, and one without (Gmail
until its Pub/Sub topic exists, local development) every 30 minutes, for people who were around in the last three days.
Opening Spectra looks at once.

**Calls to providers.** Wherever the provider allows it, the browser calls it directly: Spectra's server hands the
browser a short-lived access token (Google and Microsoft allow browser calls; their access tokens last about an hour),
and the refresh token never leaves the server. Opening a Drive folder, reading a calendar week or fetching mail
therefore costs Spectra no bandwidth and no Convex reads beyond the token. Notion blocks browser calls, so its calls
go through the Worker proxy, which holds the token for the request only. Server-side calls remain for work nobody is
watching (syncing an unopened folder, writing an edit after the tab closed).

**Channels.** Every push subscription is one row of `providerChannels` (new): provider, connection, ability, the
resource watched (a drive, a calendar, a mailbox, a task list, a Notion workspace), the channel id, its expiry, the
last ping, its counters and its state. The secret a channel carries (Drive's channel token, Graph's clientState) is
not stored: it is the connection id signed with the events key, so the Worker checks a ping with no lookup. One job every 6 hours renews each channel that expires within the next 24 hours.
A channel found lapsed is created again and followed by one catch-up listing from the saved cursor, so nothing is
missed, only late.

## Where the data lives

| What | Where |
| --- | --- |
| Accounts | `cloudConnections`, extended: Microsoft and calendar links as providers; a state per ability; nickname; colour; the permissions granted |
| Tokens | Sealed with AES-GCM in the connection row (as today). One refresher at a time; Notion and Microsoft rotate refresh tokens |
| Computers | `bridgeDevices` (as today) |
| School | `schoolSync*` tables (as today) |
| Push subscriptions | `providerChannels` (new) |
| Synced folders | `bridgeMounts` and `sourceMounts` (02) |
| Synced artifacts | `workReplicas` and `cloudBindings` (02), `cloudBindings` gaining Microsoft and file kinds |
| Gathering pings | A Cloudflare Durable Object per connection (memory only; nothing lasting) |
| Calendar, tasks, mail | 04 and 05 |

**Rule: unify what the person sees, keep the mechanics separate.** Computers, accounts and the school stay in their
own tables, because their mechanics differ. The Connections page, the Library's Connected section and the AI read them
through one query that returns every connection in the same shape (kind, name, glyph, colour, state, abilities, counts).

## Developing and testing

Providers only push to public HTTPS addresses. Local development needs no tunnel by default:

| Where | How changes are noticed |
| --- | --- |
| Local development | No pushes. The version check on open, Sync now, and an optional poll every 2 minutes for links opened in the last hour (dev only, off by default). The events Worker runs locally with `npm run dev` in `workers/events` (its README); **Send a test event** on `/dev/events` posts a correctly signed fake event for each connection to it, so the whole pipeline runs locally. Microsoft needs `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET` in the instance's env before a real account can connect; until then the Connect sheet says it isn't set up |
| Local, with real pushes | When a test needs a real provider push, the agent starts a free Cloudflare quick tunnel (`cloudflared tunnel --url http://localhost:8787`, no account needed; the `cloudflared` npm package downloads the binary) and registers that address as the test channel's webhook. The tunnel is stopped and the channel removed when the test ends. Notion's webhook address is fixed per integration, so Notion real-push tests run on staging |
| Staging | A separate Convex deployment, a Vercel deployment and a Worker at fixed HTTPS addresses. It reuses the development OAuth apps with one more redirect address. The development Notion integration's webhook points at staging. Drive and Graph subscriptions are created by staging with its own address |
| Production | Production OAuth apps and keys, used nowhere else. Nothing in this plan deploys to production Convex (10) |

Development and staging share the development keys; production keys never leave production.

## Disconnect and reconnect

- **Disconnect** shows what will happen before it happens: "Spectra stops using this Google account. 2 synced folders
  and 14 synced files: **keep them in Spectra as copies** · remove them from Spectra. Its calendars, tasks and mail
  leave Spectra. Nothing changes in Google." Copies are fetched first where Spectra's snapshot is older (02). Then it
  revokes Spectra's access at the provider where the provider allows it (Google does), deletes the tokens, stops its
  channels, and links to the provider's own page for removing the app (Microsoft, Notion).
- **Revoked from the provider's side**: the next call fails; the connection shows No access, its line breaks, one
  notification. Its links wait (02).
- **Reconnect** runs the consent again. The same remote identity unparks everything and catches up from the saved
  cursors. A different identity is refused: "That's ana.personal@gmail.com; this connection is ana@school.org. Sign in
  with that account, or add it as a new connection."

## What the AI can do here

The connections tool (07) lists connections, their abilities and states; opens the Connect sheet; runs Sync now; pauses
and resumes. It never disconnects, and never switches on an ability without the person's approval card.

## Edge cases

- **The provider is down or slow.** Waiting, with "Google isn't answering; trying again at 14:20".
- **The provider refuses the account** (a school Google or Microsoft account whose IT hasn't allowed outside apps).
  The plain message above, with "Connect a personal account instead".
- **The sign-in email is not the account's email.** Normal; nothing ties them.
- **The sign-in ends in a browser with another Spectra account.** Nothing is connected: the browser that comes back must be
  signed in to the Spectra account that started it (`src/lib/connectors/sign-in.ts`), also when the desktop app started it.
- **An account deleted at the provider.** No access, then 02's 30-day rule.
- **The Worker or Durable Object is down.** Providers retry their pushes (Drive and Graph for hours, Notion for a
  day); the version check on open and the 6-hourly channel job catch anything missed.
- **Google before verification.** Only listed test people can connect; others see "Google sign-in opens to everyone
  soon" instead of the tile's consent step.
- **A connection used by an agent.** Agents use the same connections through the person's permissions (07).

## Decisions

| Decision | Rule | What would change it |
| --- | --- | --- |
| Devices becomes Connections, with computers and accounts on one map | WORKSPACE decision 1 | A usability test where people look for computers elsewhere |
| One connection carries every ability; incremental consent | Principle 2 | None expected |
| ManageBac is the only automatic connection; nothing else is required or connected for the person | Pablo's brief | None expected |
| Mail is not pre-ticked from setup | Setup stays short; Mail asks when it is first opened | None expected |
| One change pipeline and one channels table for every provider | Every automatic loop has a budget, a breaker and a counter | None expected |
| Pings are verified, de-duplicated and gathered on Cloudflare; Convex sees one call per batch | Each part runs where it is cheapest (WORKSPACE decision 24) | None expected |
| The browser calls Google and Microsoft directly with a short-lived token; Notion goes through the Worker proxy | Fetch when needed; no bandwidth through Spectra | A provider withdrawing browser access |
| Content of unopened cloud artifacts is pulled when needed, not on every ping | Cost; Pablo's "don't flood Convex" | Stale content complaints above 1 in 100 opens |
| Office files open in the browser with the desktop app's reader | Browser first; one behaviour everywhere | The reader not compiling for the browser: then a TypeScript reader with the same tests |
| Microsoft before Gmail reading and Drive folders | WORKSPACE decision 15 | Pablo choosing to pay for Google's assessment earlier |
| No tunnel by default; staging for fixed pushes; a free quick tunnel when a local test needs real pushes | WORKSPACE decision 26 | None expected |
| Disconnect keeps artifacts as copies by default | No work is ever lost | None expected |

## Done when

- `/devices` and `/profile?tab=connections` redirect to Connections; every computer's old Devices content is on its
  page.
- A Google account connected once shows files, calendar and tasks with no second connect.
- A Microsoft account brings OneDrive, Outlook calendar, Outlook mail and To Do.
- Pings from Notion, Drive and Graph on staging travel through the one pipeline, and the counters show one Convex
  call per gathered batch and no Convex call for Spectra's own echoes.
- Local development exercises the pipeline with the signed test events, and a real Drive or Graph push through a quick
  tunnel.
- Opening a Drive or OneDrive folder and a calendar week in the browser calls the provider directly (network panel),
  with no file bytes passing through Spectra.
