# Spectra on Cloudflare

Spectra used to be three things: Convex (rows and functions), Vercel (the app) and the Bridge (Spectra for desktop).
Fly runs the editing rooms. Cloudflare now does three jobs on top of those, and Convex still decides everything:

- **R2** keeps file bytes, so Convex stores and serves none.
- **Workers** are small programs at Cloudflare's edge: one hands out and takes in those bytes, one gathers
  pings from Google, Microsoft and Notion.
- **D1 and Analytics Engine** (not live yet) would keep usage telemetry outside Convex.

The reasons and prices are in `workspace/06-data.md` ("Bytes go to R2", "Prices compared"). This page is how it
works, what holds which setting, where things stand and how the rest moves.

## The picture

```
                 Browser (spectra.ink)                         Spectra for desktop
            pages │      editing │      file bytes │                    │ file bytes
                  ▼              ▼                 ▼                    ▼
              Vercel        Fly gateway  ───►  spectra-blobs Worker ◄───┘
             (Next.js)        (rooms)              │        ▲
                  │              │                 ▼        │ signed addresses
                  └──────────────┴──► Convex ──────┼────────┘ and receipts
                                        ▲          ▼
   Google, Microsoft, Notion pings      │     R2 bucket spectra-blobs (Western Europe)
          └──► spectra-events Worker ───┘ one signed batch per connection
```

| Part | What it does | What it holds | Deployed by |
| --- | --- | --- | --- |
| Convex `terrific-spider-963` (US) | Every row, every rule, signs every address | Rows; file bytes from before R2 | `npx convex deploy` |
| Vercel | The web app | Nothing | A push to `main` |
| Fly `spectra-collaboration-gateway` | Live editing rooms | Nothing lasting; saves through Convex | `fly deploy` |
| Worker `spectra-blobs` | Checks a signed address, then reads, writes or deletes in R2; serves the spelling lists at `/spelling/<name>` to anyone | Nothing | `npm run deploy` in `workers/blobs` |
| R2 bucket `spectra-blobs` | File bytes: payloads, snapshots, images, attachments, backups; `spelling/` holds the word lists (`scripts/spelling/build.mjs`, then `upload.mjs`, then the new names in `shared/spelling-files.ts`) | The bytes | Made once in the dashboard |
| Worker `spectra-events` | Checks provider pings, gathers each connection's for a few seconds, sends Convex one batch | A Durable Object per connection, for the gathering | `npm run deploy` in `workers/events` |
| Worker `spectra-telemetry` | Usage and costs per person, page timings | D1 and Analytics Engine | Not made yet |

All of them are deployed together, in the right order, by `npm run deploy:prod` (`RUNBOOK.md`, "Deploying").

## How a file goes in and out

Convex never touches the bytes. It signs short-lived addresses with a secret, `BLOB_SIGNING_KEY`, and the Worker
holds the same secret to check them. Nothing else is shared between them.

**Upload** (an image, an import, a desktop save):

1. The app or Spectra for desktop asks Convex for an upload address and says it can read receipts (`blobs: true`).
2. Convex signs an address for one new key (`p/<account>/<random>` for a payload), one method (PUT) and 15
   minutes, and hands back the Worker's URL with the signature.
3. The bytes go straight to the Worker. It checks the signature, refuses anything over 95 MB or a key that already
   exists, writes the bytes to R2, measures their size and SHA-256 and answers with a receipt it signs.
4. The caller hands the receipt to Convex. Convex checks the signature and that the key belongs to that account or
   row, then records the key, size and hash. A receipt is taken once.

**Read**: Convex hands out a signed GET address that lasts at least an hour (it ends on ten-minute steps, so a cached
query still hands out one that works). The browser or desktop fetches from the Worker. Downloads from R2 are free,
and Convex sees no bandwidth.

**Delete**: when a row goes (Trash purge, retention, account erasure), Convex signs a DELETE address and calls the
Worker, retrying in the background until it succeeds.

**Older clients**: a caller that doesn't say `blobs: true` (a desktop version from before R2) gets a Convex upload
address as before. Those bytes land in Convex storage and a mover copies them to R2 later. Reads try the R2 key first,
then the Convex file, so a row works wherever its bytes are.

## Where each setting lives

| Where | Setting | What it is |
| --- | --- | --- |
| Convex env (production) | `BLOB_WORKER_URL` | The blob Worker's address |
| | `BLOB_SIGNING_KEY` | The shared secret. Must equal the Worker's |
| | `BLOB_KEEP_CONVEX_COPIES=1` | While moving: keep the Convex copy beside the R2 key until the move is checked |
| | `SPECTRA_EVENTS_KEY` | Signs provider channels and the batches from the events Worker |
| Worker `spectra-blobs` | secret `BLOB_SIGNING_KEY` | The same value as Convex's |
| | var `ALLOWED_ORIGINS` (`wrangler.jsonc`) | Sites whose pages may fetch and upload bytes: `https://spectra.ink`, and the addresses Claude and ChatGPT give Spectra's view (`https://*.claudemcpcontent.com`, `https://*.web-sandbox.oaiusercontent.com`). The signed address is what guards a file, not this list |
| Worker `spectra-events` | secrets `EVENTS_KEY`, `NOTION_WEBHOOK_VERIFICATION_TOKEN` | `EVENTS_KEY` equals Convex's `SPECTRA_EVENTS_KEY` |
| | var `CONVEX_SITE_URL` | Production's Convex site. Given at deploy time (`wrangler.jsonc` holds the local one) |
| Vercel | `SPECTRA_EVENTS_URL` | The events Worker's address, where Google and Microsoft are told to send pings |
| This computer | `.env.deploy.production`, `.env.deploy.convex.production` | Copies of the app's and Convex's settings |
| | `npx wrangler login`, `fly auth login` | The sign-ins the deploy uses when `.env.deploy.tools` has no tokens |

A secret is set with `npx wrangler secret put <NAME>` in the Worker's folder, and listed (names only) with
`npx wrangler secret list`. A Convex setting is set with
`node scripts/ops/with-prod.mjs npx convex env set <NAME> <value>`.

## Where things stand

Updated on December 6, 2026, after steps 1 to 4.

- **Production runs** the R2 release (`prod-20261206-1710`); Spectra for desktop 0.3.1 sends its payloads to R2.
- **R2 holds every file**, about 1.96 GB: 1,603 payloads, 297 collaboration snapshots, 167 chat attachments and
  21 desktop backups, each checked against its row by `blobMover:checkMoved` (no problems).
- **The Convex copies are gone** (step 4, December 6): `BLOB_KEEP_CONVEX_COPIES` is unset and all 2,088 were dropped.

| Still in Convex | Files | Size | Goes |
| --- | --- | --- | --- |
| Uploads nothing points to | 73 | 15 MB | Bridge uploads from November 17 to December 4 that were never committed; step 5 |
| Feedback screenshots | 8 | 0.9 MB | No R2 path; stays |

In dollars this is small (Convex includes 1 GB of files, then $0.033 per GB a month). Every new file goes to R2,
where reads cost nothing and storage is $0.015 per GB, instead of Convex storage and Convex bandwidth.

## Moving the rest

Each step says what runs, what to check, and whether it can be undone. Commands that touch production run through
`node scripts/ops/with-prod.mjs`, written `prod` below:

```
prod = node scripts/ops/with-prod.mjs
```

**1. Release the pending commits.** Done December 6, 2026.

- `npm run deploy:prod` shows the plan. With no `prod-*` tag yet it deploys everything: Convex, the blob and events
  Workers (telemetry is skipped until it exists), the gateway, then the app.
- `npm run deploy:prod -- --yes` runs it. Convex goes first, then the blob Worker (browsers need its new upload rules
  before the app sends them there), the events Worker, the gateway, and the app last.
- Then `prod npx convex run orgNodeTallies:continueCountRebuild '{}'` once.
- Check: `npm run ops:health` (new in this release) answers with no failing jobs. A new chat attachment or image
  shows up in R2: `npx wrangler r2 bucket info spectra-blobs` in `workers/blobs` counts one more object.
- Undo: deploy the previous commit. Rows written after the release keep only an R2 key, and the old code doesn't
  read R2 keys for images and attachments, so fixing forward is better.

**2. Copy the four tables to R2.** Done December 6, 2026: 485 files, 175 MB.

- For each of `collaborationDurablePayloads`, `spectraRunAttachments`, `deviceBackups` and `artifactAssets`:
  `prod npx convex run blobMoverTables:move '{"table":"<table>","cursor":null}'`, then again with the `cursor` it
  returns until it answers `"done": true`. Each call copies at most 20 files and 64 MB.
- Then `prod npx convex run blobMover:move '{}'` until it moves 0: payloads older desktop versions still sent to
  Convex.
- A row takes its R2 key only when the Worker's receipt matches its Convex file byte for byte. Rows listed under
  `skipped` stay in Convex and keep working.
- Undo: nothing to undo. Each Convex file stays beside its new key, and reads already prefer the key.

**3. Check every moved key.** Done December 6, 2026: no problems.

- For each of `payloadObjects`, `cloudBindings` and the four tables:
  `prod npx convex run blobMover:checkMoved '{"table":"<table>","cursor":null}'`, then with the returned cursor until
  it is null. It asks R2 for each key's size.
- It must report no `problems`. A problem means stop: that row's R2 object is missing or a different size, and its
  Convex copy is the only good one.

**4. Let the Convex copies go.** Done December 6, 2026, after Pablo checked that people's files open from R2: 2,088
copies dropped. Can't be undone.

- `prod npx convex env remove BLOB_KEEP_CONVEX_COPIES`.
- For each of the six tables: `prod npx convex run blobMover:dropConvexCopies '{"table":"<table>","cursor":null}'`,
  then with the returned cursor until it is null.
- Check: Convex's file storage (dashboard, Data, Files) falls from 1.95 GB to about 17 MB.

**5. Tidy what no step above covers.** Code first, then a release.

- **Uploads never committed.** An upload address that is used but never followed by its receipt leaves bytes nobody
  points to: 73 files in Convex today, and the same can happen in R2. The fix:
  - Convex records each key it signs for upload, for a day.
  - The nightly sweeper deletes the object of any key that no row took.
  - Account erasure deletes everything under the account's `p/<account>/` prefix through a new Worker route, not
    only the keys rows point to.
  - A one-off removes the 73 old Convex files: `blobMover:dropUnfinishedUploads '{"storageIds":[...]}'` with the ids
    in `.spectra-local/unfinished-uploads-2026-12-06.json` (found by checking `_storage` against all 14 tables that
    name a file). It checks each again and skips anything under a day old.
- **Bytes from older desktop versions.** They keep arriving in Convex storage until everyone updates. The heartbeat
  starts `blobMover:move` when such a payload exists, instead of waiting for someone to run it.
- **Feedback screenshots** (under 1 MB) can stay in Convex.

**6. Telemetry, when it is worth it.** Optional, and not active: Convex is still on Starter, and with the bytes on R2
the bill may stay small enough not to need it. `npm run deploy:prod` skips the telemetry Worker until its D1 database
exists, and the app sends nothing while `NEXT_PUBLIC_TELEMETRY_URL` is unset on Vercel.

- The telemetry Worker needs a D1 database, three secrets and a Convex log stream (`workers/telemetry/README.md`).
- Convex log streams come with the Professional plan ($25 a month). On Starter, the Worker would get the gateway's
  numbers and page timings, but not the per-call Convex costs, which are the point.
- Until then the morning cost canary (`ops.ts`) and Convex's own usage page cover it.

## Limits to watch on Cloudflare

The account is on Workers Paid ($5 a month).

| What | Included | Today | When it matters |
| --- | --- | --- | --- |
| R2 storage | 10 GB a month | About 2 GB | About 5 times today's files |
| R2 writes (Class A) | 1 million a month | A few thousand | Not soon |
| R2 reads (Class B) | 10 million a month | Tens of thousands | Not soon |
| Workers requests | 10 million a month on Workers Paid | Every file opened or saved is one | Not soon; then $0.30 per million |
| Durable Objects | Included on Workers Paid (SQLite storage) | One per connection with pings | Not soon |

## When something breaks

| What you see | Likely cause | Look at |
| --- | --- | --- |
| Uploads fail with `PAYLOAD_RECEIPT_INVALID`, files answer 403 | `BLOB_SIGNING_KEY` differs between Convex and the Worker | Set both to the same value |
| Files don't load at all | The blob Worker is down or over its daily limit | `curl https://spectra-blobs.pablo-martinez-dovale.workers.dev/health`; `npx wrangler tail` in `workers/blobs` |
| Changes in Google, OneDrive or Notion stop showing up | The events Worker points at the wrong Convex, or its key differs | `npx wrangler versions view <id>` in `workers/events` shows `CONVEX_SITE_URL`; `EVENTS_KEY` must equal `SPECTRA_EVENTS_KEY` |
| Old files open but new ones don't | `BLOB_WORKER_URL` missing in Convex | `prod npx convex env list` (it prints values: don't paste the output anywhere) |
