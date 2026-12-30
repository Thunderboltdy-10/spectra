# Production runbook

How Spectra's production is checked, deployed and looked after. Secrets never
go in this file or in git.

## Where things run

| Part | Where | Deployed by |
|---|---|---|
| App rows and functions | Convex `terrific-spider-963` | `npx convex deploy` |
| Web app | Vercel, spectra.ink | a push to `main` |
| Editing rooms | Fly app `spectra-collaboration-gateway`, one machine | `fly deploy` |
| File bytes | R2 bucket `spectra-blobs` behind the `spectra-blobs` worker | `wrangler deploy` in `workers/blobs` |
| Provider pings, Notion proxy | `spectra-events` worker | `wrangler deploy` in `workers/events` |
| Spectra for desktop | Release of the public `spectra-desktop` repository, built there | `.github/workflows/bridge-release.yml`, started by hand or by a `desktop-v*` tag (LAUNCH, section 5) |

Worker URLs: `https://spectra-blobs.pablo-martinez-dovale.workers.dev` and
`https://spectra-events.pablo-martinez-dovale.workers.dev`.

How the Cloudflare parts work, where each of their settings lives, and the
steps that move the remaining files to R2: `CLOUDFLARE.md`.

### A machine with no local instance (a cloud session, a new computer)

`node scripts/local/fresh-instance.mjs --instance 1` makes one without a Convex account: it writes `.env.local` from the
shell's own variables with new random values for Spectra's keys, then `npm run local:start` runs it. Sign two people in
once, put one of them in `SUPER_ADMIN_EMAILS` (in `.spectra-local/instances/1/env.local`) and run `scripts/local/seed.mjs`
to make the school. AI needs a real `OPENROUTER_API_KEY`; the rest works without.

`node scripts/local/test-person.mjs ada 9333` (or `ben`, `operator`) signs a made-up student in and keeps their browser
open for a script to join. It only accepts a development Clerk key.

The Bridge builds and runs on Linux too, enough to test syncing for real. It needs the packages Tauri lists for Linux and
`xvfb`, `openbox` and `dbus-x11`:

1. Make the icon sizes git ignores in `bridge/bridge-app/icons/` (`32x32.png`, `128x128.png`, `128x128@2x.png`) from
   `app-icon.png`.
2. In `bridge/`, with `SPECTRA_CONVEX_URL=http://127.0.0.1:3002 SPECTRA_ORIGINS=http://localhost:3000`:
   `cargo build --locked -p spectra-bridge`.
3. Run `spectra-bridge --autostart` under `dbus-run-session` on an `Xvfb` screen with `openbox`, with the same two
   variables, its own `HOME` and `SPECTRA_BRIDGE_DATA_DIR`, and `LIBGL_ALWAYS_SOFTWARE=1`.
4. Open Connections in the signed-in browser: it pairs by itself, and "Add a folder" opens the picker on that screen.

### Trying the desktop download on this computer

"Get Spectra for desktop" sends the released installer. To try the one built here instead, set `SPECTRA_DESKTOP_LOCAL_INSTALLER` to its
full path in the instance's environment. Build it with `cargo tauri build --bundles nsis --features dev-app` and a `--config` that names it Spectra Dev
(`productName`, `mainBinaryName: spectra-dev`, `identifier: com.spectra.bridge.dev`, no updater artifacts), so it installs beside a real Spectra. It is only read when Spectra is
opened at `localhost`, so a hosted Spectra always sends the real one.

In development, `localStorage["spectra.dev.setup"] = "1"` shows Setup to any account, and `"desktop"` the desktop app's own part.

## Where the keys live

All git-ignored, at the repository root, plain `KEY="value"` lines:

- `.env.deploy.production`: the app's keys, including `CONVEX_DEPLOY_KEY`.
- `.env.deploy.convex.production`: what the Convex deployment's environment holds.
- `.env.deploy.tools`: the tokens the deploy script uses: `VERCEL_TOKEN`,
  `FLY_API_TOKEN`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`
  (and `VERCEL_TEAM_ID` if the project sits in a team).

`node scripts/ops/with-prod.mjs <command>` (or `npm run ops:prod -- <command>`)
runs any command with these loaded, so nothing is pasted into a terminal.

## Before every commit

Nothing checks a push. These run locally, and a commit waits until they pass:

```
npx tsc --noEmit -p convex
npx tsc --noEmit -p .
npm run lint
npx vitest run
cd bridge && cargo test --workspace     # when bridge/ changed
npm run prebuild                        # the check:* scripts the Vercel build runs
```

Commits have no `Co-Authored-By` line.

## Releasing from anywhere

Two workflows on GitHub release Spectra without this computer. Start them on the repository's Actions page, in GitHub's
phone app, or by asking an assistant that can reach the repository. The keys are GitHub's own secrets, so whoever starts
one never sees them.

**Deploy production** (`deploy-production.yml`) checks a branch and then runs `npm run deploy:prod` on it, in the order below.

- `branch`: the branch to release. It has to hold everything `main` does; the run moves `main` to it after Convex. Don't push to
  `main` yourself first: Vercel builds that at once, before Convex has the functions it calls.
- `deploy`: off shows the plan and changes nothing.
- `job`: a one-off job to run on Convex after it, such as `orgTreeIntegrity:settleImports`.
- A change to `.github/workflows` can't go this way, because GitHub doesn't let a workflow change workflows. Push it to `main` first, by itself.
- Secrets: `CONVEX_DEPLOY_KEY` (made on the Production deployment, so it starts with `prod:`; a preview key deploys to an empty copy), `CLOUDFLARE_API_TOKEN` (template "Edit Cloudflare Workers"), `CLOUDFLARE_ACCOUNT_ID`, `FLY_API_TOKEN` (a
  deploy token of the gateway app).

**Spectra for desktop release** (`bridge-release.yml`) tests the Bridge on Windows, a Mac and Linux, then tags the commit and starts
the build. `version` is such as `0.4.0`; left empty, it only tests. Only when Pablo asks: installed copies update by themselves.
Release the desktop app after production, since it calls it.

## Deploying

```
npm run deploy:prod            # shows what would deploy
npm run deploy:prod -- --yes   # deploys it
```

It deploys only what changed since the last `prod-*` tag (everything when
there is none yet), in this order, so each part only calls parts already out:

1. **Convex** when `convex/` or `shared/` changed. Functions go first so the new
   app never calls one that isn't there. Changes must work with the app and
   Bridges still running the old code.
2. **Push `main`**; Vercel builds it. The app now live and the new Convex may
   not fit together (`shared/from-server.ts`), so its build begins at once and
   the rest goes out while it runs. A build that fails then leaves people
   without answers: try the commit first, in a fresh copy (`git worktree add`,
   `npm ci`, `npm run build`).
3. **Workers** whose folder changed, each with its own `npm run deploy`. The
   events worker gets production's Convex site address
   (`NEXT_PUBLIC_CONVEX_SITE_URL`) in place of the local one in its
   `wrangler.jsonc`. The telemetry worker is skipped until its D1 database
   exists (`workers/telemetry/README.md`). The assistants worker goes with any
   change to the app: it serves the view ChatGPT and Claude show, built from the
   app's own code (`workers/assistants/README.md` has its first-time steps).
4. **Gateway** when any file its Dockerfile copies changed (the script reads
   the `COPY` lines), or the Dockerfile or `fly.toml` did. Always one machine:
   `--ha=false`.
5. Waits for the build when `VERCEL_TOKEN` is set, tags the commit `prod-<date>-<time>` and lists the one-off jobs below that
   are still open.

Workers and the gateway use `CLOUDFLARE_API_TOKEN` and `FLY_API_TOKEN` from
`.env.deploy.tools` when they are there, and otherwise this computer's
`npx wrangler login` and `fly auth login`. The script checks both before
anything runs.

Spectra for desktop is never released from here: it has its own workflow
(above), and only when Pablo asks.

## Checking on production

- `npm run ops:health`: a day of background jobs (any running like a loop, the
  busiest, the ones failing), the busiest computers today and yesterday,
  failing school syncs, queue sizes and files left to move to R2.
- The cost canary emails every morning at 05:15 UTC: who used more than their
  own work explains, background jobs that ran like a loop, two weeks of Bridge
  calls. The same lines are in Superadmin, under Costs.
- Logs: `node scripts/ops/with-prod.mjs npx convex logs` streams until stopped.

A background job counts as a loop past 3,000 runs a day or 25 failures a day
(`convex/ops.ts`).

## Replacing keys

Names only; values never go in git, a chat or a command line. Put a new key in only when the code that could have
shown the old one is no longer live: until then the new one can be read the same way. For the keys the old
server-side Python and picture reading could have shown, that means: both fixes live first, then every key. "Vercel" is the project's
production settings, and a change there counts from the next deployment. Change `.env.deploy.production` too.

| Key | Where to replace it | What breaks meanwhile |
|---|---|---|
| `CLERK_SECRET_KEY` | Clerk, then Vercel | Sign-in on the server until both match. Clerk can hold two keys: add the new one first |
| `CLERK_WEBHOOK_SECRET` | Clerk webhook, then Vercel | Account changes wait, and Clerk sends them again |
| `ANTHROPIC_API_KEY` | Claude Console, then Vercel (not Convex) | Nothing: OpenRouter answers meanwhile, and a new key is tried with the next answer |
| `OPENROUTER_API_KEY` | OpenRouter, then Vercel and Convex | AI answers. Make the new key first and nothing stops |
| `RESEND_API_KEY` | Resend, then Vercel | Invitations and contact letters. Same order |
| `GOOGLE_CLIENT_SECRET`, `MICROSOFT_CLIENT_SECRET`, `NOTION_CLIENT_SECRET` | Each provider's console, then Vercel | New connections and token renewals. Google and Microsoft can hold two at once |
| `SPECTRA_COLLAB_TOKEN_SECRET` | Vercel, Fly, and `GATEWAY_KEY` of the assistants Worker (`workers/assistants/key.mjs`) | Open rooms and Bridges reconnect. ChatGPT and Claude must be connected again |
| `SPECTRA_COLLAB_BRIDGE_KEY` | Vercel, Convex and Fly together | Saving from rooms, scheduled jobs and the Bridge's ticket until all three match |
| `SPECTRA_SECRET_BRIDGE_KEY` | Vercel and Convex together | Uploads, the contact form (its key is made from this one, so the site and Convex have to go out together). Public links made by the AI get new addresses, so old ones stop |
| `SPECTRA_CONNECTOR_BRIDGE_KEY` | Vercel and Convex together | ManageBac sync |
| `SPECTRA_EVENTS_KEY` | Vercel, Convex, and `EVENTS_KEY` of the events Worker | News from Google, OneDrive and Notion until the watches are renewed |
| `SPECTRA_AGENT_EVAL_BRIDGE_KEY`, `SPECTRA_AGENT_MANIFEST_SIGNING_KEY`, `SPECTRA_MANAGEBAC_WORKER_HTTP_KEY` | Vercel (and Convex), only if set | Agent checks, agent files, ManageBac work |
| `SPECTRA_MASTER_ENCRYPTION_KEY` | Vercel, with the steps below | Nothing, with the steps below |

These should not be on Vercel at all; replace any that is: `BLOB_SIGNING_KEY`, `TELEMETRY_READ_SECRET`,
`GATEWAY_TELEMETRY_SECRET`, `CONVEX_DEPLOY_KEY`, `MANAGEBAC_API_KEY`.

### The master key

**Never just swap it.** It locks everyone's Google, Microsoft, Notion and GitHub tokens and the schools' ManageBac
keys. Swapped without these steps, everyone connects again and schools enter their keys again. It also locks the
AI's own notes of a chat (`spectraTalks`), which need no moving: they open with either key, last 30 days at most, and
one that doesn't open is begun anew from the chat's words.

1. Make the new key: `openssl rand -base64 32`.
2. On Vercel and in `.env.deploy.production`: `SPECTRA_MASTER_ENCRYPTION_KEY` gets the new key,
   `SPECTRA_MASTER_ENCRYPTION_KEY_BEFORE` the old one. Deploy. Values now open with either key and are locked with the
   new one.
3. Wait 15 minutes, so nothing started under the old deployment still runs: it can't open what the job moves.
4. Look: `npm run ops:reseal`. It counts what is done and left, and changes nothing.
5. Do it: `npm run ops:reseal -- --yes`. 100 at a time. It can be stopped and run again; what is done stays done.
   Run it until it says nothing is left under the old key.
6. A value that opens with neither key is named by its row id and left as it is. That connection already didn't
   work: the person is asked to connect again.
7. A day later, remove `SPECTRA_MASTER_ENCRYPTION_KEY_BEFORE` in both places and deploy.

To go back before step 7, swap the two values, deploy, wait, and run step 5 again. Backups of Convex from before still
hold values under the old key. If somebody may have seen both the old key and the stored values, moving them isn't
enough: have people disconnect and connect again, and schools make new keys.

## Credit for Spectra AI

Spectra AI's answers use prepaid credit in the Claude Console; when it is used up, OpenRouter answers and nobody notices
([HARNESS.md](ai/HARNESS.md#when-it-cant-answer)).

1. In the Claude Console make a workspace for Spectra and give it a monthly spending limit. Leave **auto-reload off** in
   Billing: nothing in Spectra can buy credit, that setting can.
2. Add credit, make a key in that workspace, and put it in Vercel as `ANTHROPIC_API_KEY` (production, not Convex). It
   counts from the next deployment.
3. After topping up, press **Try now** under Emergency stop in the admin console, or wait: it is tried again within an
   hour.

## One-off jobs

Run with `node scripts/ops/with-prod.mjs npx convex run <function> '<args>'`.
Tick an entry once it has run on production.

- [x] Move the older images, collaboration snapshots, chat attachments and
  desktop backups to R2 (`CLOUDFLARE.md`, step 2), after the release that
  sends their new bytes there (`npm run deploy:prod` keeps the order). With
  `BLOB_KEEP_CONVEX_COPIES=1` still set, for each of `artifactAssets`,
  `collaborationDurablePayloads`, `spectraRunAttachments` and `deviceBackups`:
  `blobMoverTables:move '{"table":"<table>","cursor":null}'`, then again with
  the cursor it returns until it answers `"done": true`. Each call moves at most 20 files
  and 64 MB; rows it lists under `skipped` stay in Convex and still work.
  Then `blobMover:move '{}'` until it moves 0, for payloads that Spectra for
  desktop versions before this release still send to Convex.
- [x] Unset `BLOB_KEEP_CONVEX_COPIES` and `blobMover:dropConvexCopies` for
  `payloadObjects`, `cloudBindings` and the four tables above, after
  `blobMover:checkMoved` found no problems (December 6, 2026).
- [x] After the release that adds `blobMover:dropUnfinishedUploads`: run it
  with the 73 ids in `.spectra-local/unfinished-uploads-2026-12-06.json`, at
  most 100 per call (`CLOUDFLARE.md`, step 5). It answers how many it dropped.
  Ran December 7, 2026: dropped 73.
- [x] After the release that replaces the space count components with
  counter rows: `orgNodeTallies:continueCountRebuild '{}'` once, right after
  the Convex deploy. It continues by itself and stops when every account is
  counted; until then space counts in the Library may read low (the
  nightly sweeper starts it anyway).
- [x] After that release, delete the three unmounted components
  `orgNodeCountByWorkspace`, `orgNodeCountByParent` and `orgNodeCountByType`
  in the Convex dashboard (Data, component picker). Nothing read them any more.
  Deleted December 28, 2026.
- [x] After the release where folders replace stacks: `orgTreeIntegrity:stacksToFolders '{}'`,
  then again with each cursor it returns until it reports `done`. The release after it
  can delete `convex/workStacks.ts`, `orgNodes.stackId` and its index.
  Ran December 23, 2026: production had no stacks.
- [x] Blob mover drain: every file under the size limit is in R2.
- [x] Notion webhook verified.
- [ ] After the release where the Library is ordered by the last edit:
  `orgTreeIntegrity:settleImports '{}'`. Once is enough, it continues by itself.
  Works brought in and never edited stand undated, after what the person worked
  on, and every row gets its size. Safe to repeat: a second run changes nothing.

These predate production's database and are safe to repeat if unsure:
`bridgeSync:purgeNonOfficeResources`, `lessons:retireAllLessonRows`,
`syncPolicy:adoptEffectiveTiming`, and the model-token repair in
`convex/metering.ts`.
