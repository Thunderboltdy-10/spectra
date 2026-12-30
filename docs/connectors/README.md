# Cloud connectors: Notion and Google Docs, Sheets and Slides

A Spectra work can be linked to more than one place at once: a document can be a Word file on a computer (the Bridge),
a Notion page and a Google Doc, all at the same time. This folder describes how those links work. FOUNDATION.md §3 is
the why; this is the how, as built.

## The shape

**Spectra is the hub.** Every connection merges against Spectra on its own, never against another connection. A
document linked to Word and to Notion is two independent pairs (Spectra–Word, Spectra–Notion), so an edit in Notion
reaches Word by going through Spectra. Each pair has its own base (what both sides last agreed on), its own state and
its own budget. One more connection is one more pair; nothing grows quadratically.

| Work type | Connections it can have |
| --- | --- |
| Document | Word file (Bridge), Notion page, Google Doc |
| Sheets | Excel file (Bridge), Google Sheet |
| Presentation | PowerPoint file (Bridge), Google Slides |
| Whiteboard | OneNote page (Bridge) |

At most one connection per provider per work. Local plus backup stays the default home of a work; a connection is
something the student adds.

**What runs where.**

| Part | Runs in | Why |
| --- | --- | --- |
| Connections, bindings, flags, scheduling, budgets | Convex (`cloudConnections`, `cloudBindings`, `cloudSync.ts`) | It is state, and the scheduler is free |
| Webhooks from Notion and Google | Convex HTTP actions (`convex/http.ts`) | One hop: verify, flip one flag, done; no Next cold start |
| Provider calls, lens, three-way merge | Next server routes (`/api/spectra/connectors/*`) | Provider calls are I/O-bound and rate-limited. Convex bills actions by wall-clock time, Vercel by active CPU, so a page that takes 20 s of Notion waits costs nothing on Vercel and a lot in Convex |
| Committing an external change into a work kept online | `cloudGateway:exchange` (operation `commit`, signed with a key derived from `SPECTRA_COLLAB_BRIDGE_KEY`) into `cloudSync.commit` | The same fenced provider append ManageBac uses: no claims, CAS on the room sequence, a history checkpoint first |
| Committing an external change into a work kept on a computer (the default) | The sync joins that work's room on the computer through the agent hub, as the AI does; Convex gets only title, summary and tags | The words never leave the computer for Convex; Bridge keeps a version either side of the change |
| OAuth token exchange and refresh | Next server | Client secrets and refresh tokens never reach a browser or Convex in plain text |

The browser never talks to Notion (its API has no CORS) and never holds a Google refresh token. The only browser part
is Google's Picker, which needs a short-lived access token and is how a student grants Spectra one file.

**Tokens.** Encrypted in Next with `SPECTRA_MASTER_ENCRYPTION_KEY` (AES-256-GCM, the connection's account and provider
as associated data, so a ciphertext can't be replayed onto another account). Convex stores the envelope only. Notion
rotates its refresh token on every refresh, so a refresh writes the new pair back before using it. Google access tokens
are sealed into the same envelope as the refresh token, with their expiry, so a server call reuses one for its hour
instead of refreshing every time.

**Scopes.**

- Notion: a public integration with read, update and insert content. The student picks the pages in Notion's own
  picker; Spectra sees nothing else.
- Google: `drive.file` only (with `openid email`). It is non-sensitive, so no security assessment and no restricted
  verification. It covers the Docs, Sheets and Slides APIs for files the student picked in the Picker or that Spectra
  created. The cost is that Spectra can't browse a student's Drive, which is the point.
- Exports to Drive and OneDrive: `/api/spectra/connectors/send` asks the service for an upload address for one file and
  the browser puts the file there. The file never passes through our server. Drive turns Word, PowerPoint and Excel
  files into Docs, Slides and Sheets.

## Change detection: no idle polling

| Provider | Signal | Cost when nobody changes anything |
| --- | --- | --- |
| Notion | `page.content_updated`, `page.deleted`, `page.undeleted`, `page.moved` webhooks, signed (`X-Notion-Signature`, HMAC-SHA256 of the raw body with the subscription's verification token) | Zero |
| Google | One `changes.watch` channel per connection (up to a week), renewed by a daily cron only for connections used in the last week. A ping means "something in this person's granted files changed"; Next runs one `changes.list` from the stored page token and flags only bound files | Zero, plus one renewal a week per active connection |
| Both | When a linked work opens, one cheap version check (Notion `GET /pages/:id` `last_edited_time`, Drive `files.get?fields=version`) | Only while a student is there |

A webhook only flips a flag. Our own writes come back as webhooks too: Notion events whose authors are only our bot,
and Google versions equal to the one our last write produced, are dropped before any fetch.

## Changes going out

A Spectra edit marks the work (`spectraArtifacts.cloudBound`, read with the artifact the append already loads, so an
unlinked work pays nothing), then its bindings get a `push` flag. The same rules as the Word outbox:

- 5 s coalescing (rapid edits write the row once), 15 s quiet before a send.
- A send clears only the generation it saw, so an edit during a send runs again.
- A pace per binding: past 30 sends an hour or 240 a day its syncs come 2 to 15 minutes apart; they never stop.
- A synced OneDrive or Drive folder is walked by the server (job `walk`, `src/lib/connectors/walk-job.ts`), six files at
  a time, each in the Library as soon as it is in, with no Spectra open. The provider's change list says when a file or
  folder appears, or a PDF or picture changes, and only its folder is looked through (`followSourceChanges`). Opening
  Spectra also asks each drive once (`cloudConnections.catchUp`). An open Spectra takes a round itself only when the
  server hasn't. Under Drive's per-file permission Google may not list files added later in Drive itself.
- Retries back off (30 s, 2 min, 10 min, 1 h, 6 h), then the binding parks with its error. Any new change, opening the
  work, or "Sync now" sends it again.

Pull before push: a send always reads the remote first; if it moved, the merge runs and the merged result is what is
written.

Limits that park a link with a worded reason rather than retrying: one sync's change to the live document must fit in
760 KB (`WORK_TOO_LARGE`; past that it would need a durable payload), and a request Google refuses as invalid (400 on
Sheets or Slides writes) parks as `REMOTE_REFUSED` with Google's message, because sending it again would fail the same
way.

## Works kept on a computer

Local plus backup is the default home, so most linked works live in Bridge's store on the student's computer, not in
Convex. The sync treats that computer as the work's live document:

- **Reading and writing.** `src/lib/connectors/device-head.ts` asks the store (through the hub, on the computer that
  holds `storageStoreId`) whether it holds the work, seeds it only if its words never reached a computer, then joins
  its room as a Hocuspocus client. The merge is applied as one Yjs edit, with a version on the computer before and
  after ("Before the changes from Notion", "Changes from Notion"). The commit then carries a `device` change: title,
  summary and tags for lists, never content.
- **Noticing Spectra edits.** Edits there reach Convex only as the work's `updatedAt` stamp (`deviceWorks.touch`);
  the artifact trigger treats a stamp that moved by more than the 1 ms a plain touch adds as a change, like a new
  `contentHash` for an online work.
- **When the computer is off.** `DEVICE_WORK_OFFLINE` waits 15 minutes without using up a try, at the cost of one
  small hub probe. After three days off the link rests; an edit on that computer, opening the work there or through
  the relay, or Sync now wakes it at once.
- **Bringing something in.** The import route makes the work online (it has the content in hand); the browser then
  moves it onto this computer with the normal move when that is where the person keeps their work, so a brought-in
  page ends up where everything else is. If Spectra for desktop isn't answering it stays online and syncs from there.

## In the app

- **A work's More menu** (owner only, document, sheets and presentation): Open in Notion or Google with how the link
  stands under it, Sync now, Sync with Notion or Google…, Stop syncing with …. Opening a linked work runs one version
  check per link (`cloudConnections.opened`).
- **The Library's New menu:** Bring in from Notion or Google, into the folder that is open.
- **Profile, Connections:** each account, Connect Notion or Google, Disconnect (stops its links; the pages and files
  stay). Coming back from a provider's sign-in, the page says how it went (`?connector=…`) and drops the parameter.

## The merge

Every lens turns the remote file into a list of **regions** with stable ids (blocks, cells, slide objects) and the
Spectra work into the same list. The base is the list both sides last agreed on, stored in Convex file storage (one
blob per binding, replaced on each sync, the old one deleted in the same mutation). Three-way merge by region id:

- changed on one side only: that side wins;
- changed on both sides to the same thing: fine;
- changed on both sides differently: **the remote wins in Spectra, and Spectra's version is kept in history** (a
  checkpoint "Before the Notion changes" is committed first, as ManageBac does). The student sees which block in the
  sync note. Rationale: a pull only runs because the remote changed after our last write, and the remote has its own
  history too, so nothing is lost on either side.

Region identity per provider:

- **Notion:** block ids. A Spectra block's `blockId` is the Notion block id for anything that came from or went to
  Notion. Writes are by id: update rich text, append after a block, delete a block. A type change is delete-and-create.
- **Google Docs:** paragraphs have no ids. The lens aligns remote paragraphs to the base by content (an LCS over
  paragraph hashes), so an unchanged paragraph keeps its Spectra id wherever it moved. Writes are index-based
  `batchUpdate` requests built from the end of the document backwards, with `writeControl.requiredRevisionId`; a
  revision mismatch re-reads and merges again.
- **Google Sheets:** cells by A1 address, sheets by `sheetId`. Values and formulas go through `values.batchUpdate`
  (`USER_ENTERED`), formats through `updateCells` with a field mask.
- **Google Slides:** slides and page elements by `objectId`. Spectra ids for objects that came from Slides are the
  Slides object ids. Text is replaced per shape (`deleteText` ALL + `insertText`), positions through
  `updatePageElementTransform` (ABSOLUTE), new slides and text boxes through `createSlide` and `createShape`.

## Fidelity

Classes are the Word ones: NATIVE (round-trips), EQUIVALENT (round-trips in a different form), PRESERVED (shown,
kept, never written: an "Edit this in Notion/Google" card) and EXTENSION (Spectra-only, never sent).

**Notion.**

| Notion | Spectra | Class |
| --- | --- | --- |
| paragraph, heading 1–4, quote, divider | the same | native |
| bulleted, numbered, to-do (nested) | lists, task list | native |
| callout | callout | native |
| code | code block | native |
| equation, inline equation | equation, inline equation | native |
| table | table (header row) | native |
| bold, italic, strike, underline, code, colour, link | marks (background colour → highlight) | native |
| image (external or Notion file) | image through the media proxy (fresh URL each view, never copied) | equivalent |
| children of a paragraph or quote | following blocks (their parent is kept in the base) | equivalent |
| mentions, toggle, columns, synced block, child page, database, embed, bookmark, file, PDF, video | read-only card, kept verbatim | preserved |
| Spectra heading 5–6 | heading 4 | equivalent |
| Spectra images, visuals, references, footnotes, page breaks | not sent | extension |

**Google Docs.** Paragraph styles (normal, title → heading 1, subtitle → heading 2, heading 1–6), bullets and numbering
with nesting, bold, italic, underline, strike, links, text colour, super- and subscript, horizontal rules and page
breaks are native. Tables are native for text. Inline images come in through the media proxy (equivalent). Equations,
tables of contents, footnotes, drawings, smart chips and section breaks are preserved. Spectra callouts and quotes are
written as plain paragraphs and come back as paragraphs (equivalent, one way).

**Google Sheets.** Values, formulas, bold, italic, underline, strike, text and fill colour, alignment, number formats,
frozen rows and columns, merges, column widths are native. Charts, pivot tables, filters, conditional formats, data
validation and protected ranges are preserved (kept in the file, not shown as editable).

**Google Slides.** Slides, text boxes and placeholders (text with bold, italic, underline, links, size, colour,
alignment and bullets), images, positions and sizes, speaker notes are native. Tables are native for text. Shapes keep
their text; their geometry is preserved. Videos, charts, word art, groups and lines are preserved.

## Lifecycle

| Thing | Lives until | Removed by |
| --- | --- | --- |
| `cloudConnections` row and its token envelope | The student disconnects, or the account is erased | `cloudConnections.disconnect` (also revokes the Google token and stops its channel), account erasure |
| `cloudBindings` row | The work is deleted, the link is removed, the remote page is deleted, or the connection goes | `unlink`, the work's deletion, `disconnect`, the daily sweep |
| Base blob (file storage) | The next sync of that binding | The sync that replaces it, and anything that deletes the binding |
| Webhook events | Never stored | Nothing to remove |
| Google push channel | Its expiry (at most a week), renewed only while used | Not renewing it; `channels.stop` on disconnect |
| Media proxy cache | Browser cache, 50 minutes | Itself |
| Versions on the computer around a sync | The computer's own version history rules | Bridge, as for any edit |

## When an account goes away

Spectra never loses a person's words because an account stopped answering.
Each case below is what Connections › Overview shows in the opened account
(`connectionDetails.forConnection`), with the fix beside it, and what Spectra
does meanwhile. Covered by `convex/connectionDetails.test.ts`,
`convex/sources.test.ts` and `convex/sourceMounts.test.ts`.

| What happened | What Spectra does | What the person sees and can do |
| --- | --- | --- |
| **Signed out or access revoked** (token refused, `CONNECTION_REVOKED`) | Works stay editable. Each link parks; edits wait in Spectra. A source with a computer route moves writing to the computer (`writerOf`). | One entry, "12 files can't reach Microsoft": **Sign in again** (every parked link goes again, `saveConnectionFor`), or **Keep in Spectra** (`keepLostInSpectra`: the links go, the words stay). Switching the folder to another account (Add, from that account) keeps every work. |
| **A file no longer reachable** (`REMOTE_FORBIDDEN`, `REMOTE_GONE`) | Same as above, per file. | Same entry, counted with the rest. |
| **Deleted at the source** | Read once more, then the work goes to Spectra's Trash with its newest words, through the mass-change guard (`REMOTE_TRASHED`). | "'Essay' was deleted in OneDrive": **Restore** puts it back in the Library as Spectra's own. A held batch says it is still in the Library. |
| **Adding a folder stopped** (six failed rounds in a row) | What came in stays. Nothing retries by itself. | "Adding 'IBDP1' stopped": **Try again** (starts the walk over; files already in are passed over) or **Stop syncing**. |
| **Files switched off** | Every link rests (`FILES_OFF`), not a problem, so no Needs you. Walks stop. Writing moves to a computer route if there is one. The grant stays (`filesOffAt`). | The folders show "Files off". Switching Files on again resumes every link with no sign-in. |
| **Disconnected** | Default: each link is read one last time and cut; the works stay as copies; the synced folders' routes are kept 180 days (`retiredAt`, `formerAccount`). "Move to Trash" instead puts them in Trash (30 days). | The dialog lists what stays and what goes. Signing in to the same account within 180 days picks the folders up again (`reattachFormerRoutes`), each file finding its work by its bytes. |
| **Switched to another account** | The old route retires with its links cut; the source's Library folder and works stay; the new account's files find their works by hash, then by name inside the source. | The old account lists the folder under "Switched away" with **Switch back** until its 180 days end. |
| **A computer removed** | Its routes stop; a source that also syncs online keeps going online; one that doesn't keeps its works, waiting. | The computer's folders leave Computers; the works stay in the Library. |

Every change to an account is staged first: pressing an ability only marks
it, and **Review and apply** opens a dialog that lists, counted, what the
change does (`connectionDetails.previewChange`). Disconnect shows the same
lines for whichever choice is ticked.

## Setting it up

Spectra registers with each provider once per environment. Each user then authorizes their own account in **Profile → Connections**. The app reads the same variable names in each environment. The credentials and callback hosts are specific to the environment.

| Setting | Development instance 8 | Production |
| --- | --- | --- |
| Notion OAuth integration | **Spectra Dev**, scoped to test workspaces | **Spectra**, with **Any workspace** as the installation scope |
| Notion redirect URI | `http://localhost:3000/api/spectra/connectors/notion/callback` | `https://spectra.ink/api/spectra/connectors/notion/callback` |
| Google Cloud project and consent | **Spectra Dev** project, **External / Testing** with named test users | Separate **Spectra** project, **External / In production** at launch |
| Google authorized JavaScript origin | `http://localhost:3000` | `https://spectra.ink` |
| Google redirect URI | `http://localhost:3000/api/spectra/connectors/google/callback` | `https://spectra.ink/api/spectra/connectors/google/callback` |
| Next configuration | `.spectra-local/instances/8/env.local` | Vercel **Production** environment variables |
| Convex | Instance 8 deployment | Production deployment |

Use the exact host seen in the browser during consent. A hosted preview that exercises OAuth needs an explicitly registered preview origin and callback, non-production credentials, and a separate Convex deployment. Scope the production credentials to Vercel **Production** only. Vercel applies changes to new deployments. [Vercel environments](https://vercel.com/docs/environment-variables)

### Provider registrations

1. Create each Notion OAuth integration with **Read content**, **Update content**, and **Insert content**. Choose its installation scope when creating the integration. The public production integration can be used directly from Spectra without a Marketplace listing. Set `NOTION_CLIENT_ID` and `NOTION_CLIENT_SECRET` in Next. [Notion authorization](https://developers.notion.com/guides/authorization/overview)
2. In each Google Cloud project, enable Drive, Docs, Sheets, Slides, and Picker. Create a **Web application** OAuth client with the matching origin and callback. The consent scopes are `openid`, `email`, `profile`, and `https://www.googleapis.com/auth/drive.file`. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in Next. [Google web-server OAuth](https://developers.google.com/identity/protocols/oauth2/web-server) · [Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)
3. Create a Picker browser key in the same Google project. Limit it to the Picker API and allow the environment's website plus `https://docs.google.com/*`. Set `NEXT_PUBLIC_GOOGLE_PICKER_KEY` to the key and `NEXT_PUBLIC_GOOGLE_APP_ID` to the numeric project number. Use production branding, the live homepage and privacy policy, and Google’s applicable verification checks for the public project. [Google Picker setup](https://developers.google.com/workspace/drive/picker/guides/web-picker) · [Google branding and verification](https://support.google.com/cloud/answer/15549049?hl=en)

### Sync and rollout checks

- Replace a deployment's `SPECTRA_MASTER_ENCRYPTION_KEY` only as `../RUNBOOK.md`, "Replacing keys", says. Use the matching `SPECTRA_COLLAB_BRIDGE_KEY` in Next and Convex for signed sync calls. Set `SPECTRA_APP_URL` on Convex to the matching Next origin. [Convex environment variables](https://docs.convex.dev/production/environment-variables)
- On the local instance, restart after adding credentials and use **Sync now** to test changes both ways. For automatic updates, give the hosted environment its own HTTPS Convex HTTP Actions endpoint.
- In the production Notion integration's Webhooks tab, subscribe to page content updates, property updates, creation, deletion and restoration at `https://<production-convex-site>/connectors/notion`. Use the verification token from the matching Convex logs to verify the subscription and set `NOTION_WEBHOOK_VERIFICATION_TOKEN` on that Convex deployment. [Notion webhooks](https://developers.notion.com/reference/webhooks)
- Set `NEXT_PUBLIC_CONVEX_SITE_URL` in the hosted Next environment to that deployment's HTTP Actions origin. Spectra registers the Google Drive change channel at its `/connectors/google` route when the first file is linked.
- Before broad rollout, verify consent, file selection, both sync directions, background notifications, and disconnect with two separate accounts. Start with disposable files and confirm each user sees only their own connections. See the [Foundation review](../testing/foundation-review-2026-11-28.md) for the remaining connector findings.

## Decisions

| Decision | Rule that decided it | What would change it |
| --- | --- | --- |
| Star topology, one base per connection | N connections must cost N, and a broken connection must not stop the others | Nothing |
| Provider calls in Next, not Convex actions | Action billing is wall-clock; provider calls mostly wait | Convex billing active CPU only |
| Webhooks in Convex HTTP actions | One hop, one flag write | Needing the provider body for more than a flag |
| Tokens encrypted in Next, envelope in Convex | Secrets never readable where queries run; `secretRecords` is school-scoped and admin-gated | Nothing |
| `drive.file` only | Non-sensitive scope, no assessment, least access | A school asking for whole-Drive import |
| Remote wins on a same-region conflict, Spectra's side in history | A pull runs because the remote moved last; both sides keep history | An in-place conflict view for connectors (planned, as Word has) |
| Blocks API, not Markdown, for Notion sync | A merge needs block ids | Markdown edits gaining ids |
| Notion files proxied, never copied | Storage and egress | Offline viewing becoming a requirement |
| Works on a computer synced through their room there, not moved online | Local plus backup is the default and linking is not a reason to move a work | Hub egress for large works becoming a real cost |
| A computer that is off waits, then rests after three days | No retries burnt on something only the student can fix; one probe per 15 minutes is cheap | A Bridge presence signal that could wake links the moment it connects |
