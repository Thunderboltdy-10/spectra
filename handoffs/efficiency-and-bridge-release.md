# Handoff: efficiency pass and the Bridge release (December 23 to 24, 2026)

**State: finished, on `main`, and live in production.** Nothing from this session is left uncommitted. What remains is
a short list of things to check or decide, below. For the artifacts work, see "The other session".

## Rules while working from here

1. **Commit and push after every finished step, and always before reaching a usage limit.** This replaces Pablo's older
   preference of not pushing during long runs.
2. Finished work goes to `main`, unfinished work to `wip/<topic>`. Read "Pushing `main` deploys the app" first.
3. **No co-author line and no AI attribution anywhere**: commits, tags, branch names, PR titles, bodies or comments.
   No branch may contain an AI or model name (`claude`, `codex`, `cursor`, ...). If the tool made such a branch, rename
   it before pushing; if it can only push to that name, stop and tell Pablo. Commit with his own git identity (the
   author in `git log`), and never change `user.name` or `user.email`.
4. Never commit secrets or `.env*` files.
5. Never push a `desktop-v*` tag unless Pablo asks: it releases the desktop app to everyone.

## Pushing `main` deploys the app

Vercel builds and publishes every push to `main` (`vercel.json`). It does **not** deploy Convex, the Fly gateway or the
Cloudflare workers. The safe order is Convex, workers, gateway, app, which `npm run deploy:prod -- --yes` does from
Pablo's computer, where the logins and `.env.deploy.*` files are. The cloud has none of them. So:

- A change under `convex/`, `shared/`, `workers/`, or anything the gateway's Dockerfile copies must **not** reach `main`
  from the cloud before Convex is deployed. Push it to `wip/<topic>` and tell Pablo it needs a deploy.
- Changes to the app alone, or to docs, can go to `main`.

## Goal

Pablo's words: "go through the ENTIRE Spectra project and optimise for efficiency (to minimise costs) and performance
(to improve experience)", check that everything works, and make sure nothing can loop, retry forever or be abused.
Then: release the Bridge, building its installers on GitHub's free machines.

## Pablo's preferences

- Efficiency means fewer calls, smaller reads and back-off. **No hard caps** on normal use: a big first import or one huge
  file is normal. Limits only against clear abuse. **No loading screens as an "optimisation".**
- Speed and a fluid feel count as much as cost. If something works, leave it. The simplest is often the best.
- Keep the whole product; never propose narrowing it. Before a big change of direction, send a short outline and get his
  OK. Once a plan is approved, do all of it without asking between phases, and report once at the end.
- Fix every bug noticed along the way without asking, and report it as done.
- Do things yourself instead of handing him commands. Only sign-ins are his; never type his password.
- Subagents only when he asks. He allowed two or three for the efficiency pass; none during `/feedback`.
- Plan documents decide; they hold no open questions for him.
- Don't check again what was already checked, or trivial changes.
- Big passes: keep his notes word for word in a file and re-read them after a compaction. That was `.spectra-local/`,
  which git ignores; from the cloud, keep them in `handoffs/` so they are pushed.
- Browser checks with `playwright-cli`. Never take over his screen. Local tests use the real Bridge, no mocks.
- Tests inside ChatGPT or Claude: write as a student would, never @mention or name Spectra.
- UI: no icons on tinted tiles; big views are sub-pages, side sheets only for small tasks (not eight sub-pages either).
- Reports: short, plain language, result first.

## Done

Commits `6977521c` (release setup) and `e7851e56` (everything else), deployed December 23 as `prod-20261223-2122`:
Convex, the blobs, events and assistants workers, the Fly gateway and the app.

- **App**: pages are static files, reads go from the browser straight to Convex, unchanged answers are 304s, big parts load
  once a page has settled. Code per page (brotli KB): Home 1,351 to 1,028, Library 1,450 to 1,032, Calendar 1,363 to 779.
- **Two late finds**: the Calendar downloaded about 600 KB again on every visit (618 to 7.6 KB on a repeat visit,
  measured locally), and a hidden tab made one server call a minute, all day (now none).
- **Bridge, AI, backend**: details, causes, limits and tests in the three reports in
  [`efficiency-and-bridge-release/`](efficiency-and-bridge-release/). Their "Needs the main session" items are done,
  except the small leftovers listed below.
- **Docs**: `docs/workspace/06-data.md` (rules 18 to 22 and "The second December pass"), `docs/workspace/02-sync.md`,
  `docs/ai/HARNESS.md`, `docs/LAUNCH.md` section 5, `docs/ENVIRONMENT.md`, `docs/RUNBOOK.md`.
- **Spectra for desktop 0.3.3**: published for Windows and both kinds of Mac.
- **Limits added against abuse**: 600 side AI jobs an hour, 10,000 searches an hour a person, 200,000 characters read from
  one message (60,000 while Spectra works), one run of checks per agent, 10 KB on the anonymous page-timing route,
  200 GB of first copies a day per computer (2 GB of newer versions).

**Checks on the released code**: 8,271 web tests, 421 Bridge tests, both type checks, lint, prebuild checks and the
production build passed. Signed in locally, 17 addresses opened without page errors. On spectra.ink only signed-out
pages were opened. After the release: no loops, no new kinds of errors, and two computers made 7 and 13 calls in about
half an hour.

## How the Bridge is released now

1. A `desktop-v<version>` tag here runs one job of a few seconds (`.github/workflows/bridge-release.yml`).
2. It asks the **public** repository `Thunderboltdy-10/spectra-desktop` to build. The workflow there is a copy of
   `bridge/releases-repo/release.yml`; it reads this private repository with a read-only deploy key.
3. That repository builds, signs and publishes the installers and `latest.json`. Compiler output is kept out of its public
   logs; a failed build's log sits on the draft release.

After changing `release.yml`, run `node scripts/ops/desktop-releases-setup.mjs --apply --key <key file>` again (needs `gh`
with the `workflow` scope and the signing key, so from Pablo's computer). Next version: 0.3.4 or higher.

**It is free.** GitHub's page shows the public build at list price ($1.75) and cancels it with a discount; GitHub's docs say
standard machines in public repositories don't use the free plan's $12 a month. By my sum, private builds had used
about $9.30 of December's $12.

## Pending

**For Pablo**
- **Vercel billing.** Production was down December 12 to 23 because Vercel answered `DEPLOYMENT_DISABLED: Payment
  required`. The payment method and spending limit there have not been checked; it could happen again.
- Keep a copy of `.tmp-n3-updater.key` in a password manager. It exists only on his computer (and as a GitHub secret, which
  can't be read back). Without it installed apps can never update.
- ManageBac submission files (`dropbox_files`) fail with 403 until the school's ManageBac admin grants the API key
  `/v2p2/classes/{class_id}/tasks/{task_id}/submissions/{student_id}`.
- His go-ahead to delete three unmounted Convex components (`docs/RUNBOOK.md`, "One-off jobs"). Their rows can't come back.
- Whether to pay for an AI eval: share of cached input, answer quality with the new prompt order, long silent thinking,
  a run past 260,000 tokens, whether the notes after replies are worth keeping (`report-ai.md`).

**Not proven yet**
- The savings are worked out from code and counts, not measured in production.
- The 0.3.3 installers were never installed by me, and no real Bridge was run against a real backend with this code.
- One Windows computer was still on 0.2.6 after three releases. The cause is unknown; Pablo said it's fine.

**Small leftovers, none urgent**
- Google Calendar sync past 10 pages may leave no new cursor (`src/lib/connectors/calendar.ts`; not looked into).
- `connections-overview.tsx` may re-run often during a very large import.
- Signing out doesn't clear the browser's private calendar copy (`Clear-Site-Data`).
- `calendarLayers.refreshLinks` reads 200 due links a run; more idle ones than that could hold others back.
- `workers/telemetry` isn't deployed: its D1 database was never made (`workers/telemetry/README.md`).

## Decisions and failed attempts

- **Making the repository public for a moment to get free builds: not done.** GitHub doesn't say how a switch during a run is
  billed, one user was still charged a week after going public, and even a second exposes the whole history. The public
  releases repository gives the same result.
- GitHub's per-run timing report answers 0 for every run, so it can't show minutes used. The billing report needs the
  `user` scope, which the `gh` login lacks.
- The Clerk school gate asked the server while a page was made static and broke the build; it is a client component now.
- Works waiting in the native outbox (27 parked on December 23) are not a bug: most wait for their computer, and a Bridge
  checking in sends them again.
- `ops:health` used to fail on a read limit; it is an action that reads in parts now.

**Traps**: files mix CRLF and LF, so scripted edits must keep each file's own line endings. `gh ... --json` prints nothing,
not `[]`, for an empty list. `playwright-cli run-code` has no `URL`, and an error in a page listener ends the session.
Never run plain `convex dev` in `.spectra-local/instances/<n>/project`: it breaks that instance's database.

## How to run it

Node 24. `npm ci`, then the checks from `docs/RUNBOOK.md`; the slow ones can run side by side:

```
npx tsc --noEmit -p convex
npx tsc --noEmit -p .
npm run lint
npx vitest run
npm run prebuild
cd bridge && cargo test --workspace     # when bridge/ changed
```

The local app is `node scripts/local/stack.mjs start --instance 8` (port 3000; `stop --instance 8` ends it). Instance 8, with
its school and account, lives only on Pablo's computer, and the stack has only been run there (Windows). In the cloud,
expect to rely on the checks above unless keys are supplied and a fresh instance is made (`docs/README.md`,
`docs/ENVIRONMENT.md`).

## Not in git (names only)

- `.env.local`, `.env.deploy.production`, `.env.deploy.convex.production`. Needed to run the app signed in: the Clerk keys,
  `NEXT_PUBLIC_CONVEX_URL`, `SPECTRA_MASTER_ENCRYPTION_KEY`, the `SPECTRA_*_BRIDGE_KEY` keys, `SPECTRA_COLLAB_TOKEN_SECRET`,
  `OPENROUTER_API_KEY`. Needed to deploy: `CONVEX_DEPLOY_KEY`, and `FLY_API_TOKEN`, `CLOUDFLARE_API_TOKEN` with
  `CLOUDFLARE_ACCOUNT_ID` (Pablo's computer uses its own logins instead), and `VERCEL_TOKEN` to wait for the build.
- `.tmp-n3-updater.key` and `.pub`: sign desktop updates. Never delete them. Releasing by tag works without them.
- `.playwright-cli/auth.json`: the signed-in browser state for local tests.
- `.spectra-local/`: instance 8's data and older pass notes. This session's reports are copied here.
- `.claude/skills/`: ignored by git, so copied as [`skill-bridge.md`](efficiency-and-bridge-release/skill-bridge.md) (read it
  before changing anything under `bridge/`) and [`skill-feedback.md`](efficiency-and-bridge-release/skill-feedback.md).

## The other session

"Refine artifacts, syncing and the AI cursor in Spectra" was started from this one and is **unfinished**. Its changes are not
part of this handoff. Look for its own file in `handoffs/` and its `wip/` branch. If neither is on GitHub, its code exists
only on Pablo's computer; what he asked for and its last report are in
[`artifacts-request.md`](efficiency-and-bridge-release/artifacts-request.md).

## Next steps

1. Ask Pablo about the Vercel billing check.
2. After a few days, compare calls a day with the numbers in `docs/workspace/06-data.md` (`npm run ops:health`, needs
   `CONVEX_DEPLOY_KEY`; or Superadmin, Costs).
3. Then the small leftovers above, or whatever he asks for.
