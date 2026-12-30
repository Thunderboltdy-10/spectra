# Launch runbook

How Spectra goes from the local stack to the cloud. Every step here is one Pablo starts; nothing in the repository
deploys on its own. Order matters: each tier needs the addresses and keys of the one before it.

## What runs where

| Tier | Host | What it is |
| --- | --- | --- |
| Backend | Convex (cloud, production deployment) | Database, functions, scheduled runs, file storage, vector and text search |
| Web app | Vercel | Next.js: pages, the AI run route, the Clerk webhook (`/api/webhooks/clerk`) |
| Collaboration | Fly.io, one machine (`deploy/collaboration-gateway/fly.toml`) | The live editing gateway (Y.js rooms in memory) |
| Bridge | The user's computer | Tauri app, released by tag through `.github/workflows/bridge-release.yml` |
| Auth | Clerk (production instance) | Sign-in; Convex trusts its JWT issuer |
| Models | OpenRouter | Every Spectra turn and the embeddings |

## Before you start

- A Convex production deployment, a Vercel project, a Fly app (`spectra-collaboration-gateway`), a Clerk production
  instance with your domain, an OpenRouter key with credit, and a Resend key with a verified sender.
- Fresh random secrets of 32 or more characters, one per name, never reused between names:
  `SPECTRA_MASTER_ENCRYPTION_KEY`, `SPECTRA_SECRET_BRIDGE_KEY`, `SPECTRA_COLLAB_BRIDGE_KEY`,
  `SPECTRA_COLLAB_TOKEN_SECRET`, `SPECTRA_CONNECTOR_BRIDGE_KEY`, and optionally `SPECTRA_AGENT_EVAL_BRIDGE_KEY`,
  `SPECTRA_MANAGEBAC_WORKER_HTTP_KEY`. Keep them in a password manager. Never commit them.

## 1. Convex

1. Deploy the functions: `npx convex deploy` (production). This also checks the schema; the schema never reads the
   environment (`convex/schema-imports.test.ts`).
2. Set the environment on the deployment (`npx convex env set NAME value --prod`):
   - **Required:** `CLERK_JWT_ISSUER_DOMAIN`, `SPECTRA_APP_URL` (the https web origin), `SUPER_ADMIN_EMAILS`,
     `OPENROUTER_API_KEY`, `SPECTRA_SECRET_BRIDGE_KEY`, `SPECTRA_COLLAB_BRIDGE_KEY`, `SPECTRA_CONNECTOR_BRIDGE_KEY`
     (the three keys identical to Vercel's).
   - **Search:** `SPECTRA_EMBEDDING_MODEL` (an OpenRouter embedding model returning 256 dimensions) and optionally
     `SPECTRA_EMBEDDING_PROVIDER`. Unset, search runs on exact words only and says so.
   - **Optional:** `SPECTRA_AGENT_EVAL_BRIDGE_KEY`.
   - **Must be absent:** `SPECTRA_LOCAL_SELF_HOSTED`, `SPECTRA_ALLOW_LOCAL_MANAGEBAC_FIXTURE`, and every
     `SPECTRA_*_EVIDENCE` flag.
3. Fill the search index once embeddings are set: `npx convex run semanticIndex:startBackfill --prod` and
   `npx convex run memory:backfillEmbeddings '{"limit":200}' --prod` (repeat until it reports nothing left).
4. Complete the catalog summaries: `npx convex run spectraArtifacts:backfillSummaries '{"cursor":null,"limit":10}' --prod`,
   then pass each returned cursor until it reports `done` (agent and artifact catalogs need the whole traversal).
5. Start school usage ceilings from real totals: `npx convex run metering:backfillSchoolUsageTotals '{}' --prod`, once.
6. Turn stacks into folders: `npx convex run orgTreeIntegrity:stacksToFolders '{}' --prod`, then pass each returned cursor
   until it reports `done`. After that, `orgNodes.stackId` and its index can leave the schema.
7. Run `npx convex codegen` and confirm `convex/_generated/api.d.ts` has no diff.

## 2. Collaboration gateway (Fly)

1. Secrets: `fly secrets set -a spectra-collaboration-gateway CONVEX_URL=<convex url> SPECTRA_COLLAB_TOKEN_SECRET=… SPECTRA_COLLAB_BRIDGE_KEY=…`.
2. From the repository root:
   `fly deploy . -c deploy/collaboration-gateway/fly.toml --ha=false`.
3. Keep exactly one machine (`fly scale count 1 -a spectra-collaboration-gateway`); scale the VM up, never out. Its `wss://` address is
   `NEXT_PUBLIC_SPECTRA_COLLAB_URL` below.
4. Check `https://spectra-collaboration-gateway.fly.dev/_spectra/health`: both the overall `status` and
   `dependencies.convex.status` must be `ready`. HTTP 200 alone does not prove readiness.

The production gateway uses Paris (`cdg`), because Fly no longer accepts new machines in Madrid (`mad`).
Its public WebSocket URL is `wss://spectra-collaboration-gateway.fly.dev`.

## 3. Web app (Vercel)

1. Environment (Production), from `.env.example`:
   - Convex: `CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_CONVEX_SITE_URL`.
   - Origins: `NEXT_PUBLIC_APP_URL`, `SPECTRA_APP_URL`, `SPECTRA_APP_ORIGIN` (all the https domain).
   - Clerk: `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` (production `pk_live`/`sk_live`),
     `CLERK_JWT_ISSUER_DOMAIN`, `CLERK_WEBHOOK_SECRET`.
   - Secrets: the keys listed under "Before you start", plus `NEXT_PUBLIC_SPECTRA_COLLAB_URL`.
   - Codex and Claude Code through the Bridge: `SPECTRA_AGENT_HUB_URL`, on Vercel and Convex, the collaboration
     gateway's `wss://` address ending in `/_spectra/agent-hub`.
   - A project's running app on its person's other devices: `SPECTRA_APPS_ORIGIN`, on Vercel and the gateway. It needs a
     domain that isn't under Spectra's (an app is somebody's code, and there it could reach Spectra's cookies), DNS for
     `*.<domain>` to the gateway, and on Fly `fly certs add "*.<domain>"`. The gateway refuses one on Spectra's site.
   - Models: `ANTHROPIC_API_KEY` (optional: Spectra AI's answers; set a monthly limit on its workspace and leave
     auto-reload off, see the runbook), `OPENROUTER_API_KEY`, `SPECTRA_MODEL_ID`, `SPECTRA_REASONING_PROFILE`, `SPECTRA_MODEL_PROVIDER`, and the
     optional fallback and judge settings. `OPENROUTER_APP_NAME`, `OPENROUTER_SITE_URL`.
   - Email: `RESEND_API_KEY`, `INVITE_FROM_EMAIL`. `SUPER_ADMIN_EMAILS`, `LOG_LEVEL`.
   - **Must be absent:** `MANAGEBAC_API_KEY` and every development-only name in `scripts/check-deploy-env.mjs`.
2. Deploy. `prebuild` runs `check:deploy-env`, which fails a production build on a missing model setting, a localhost
   URL, a development Clerk key or a short secret.
3. In Clerk, add the webhook `https://<domain>/api/webhooks/clerk` and copy its signing secret into
   `CLERK_WEBHOOK_SECRET`.
4. Check the run route's duration limit against the Vercel plan (P2-OPS-PERFORMANCE, "Run route duration").

- `npm run deploy:prod` starts the web app's build right after Convex, and puts out the Workers and the gateway while it runs. Until the gateway is up, pushing to GitHub fails: an older one refuses the line the key goes over.
- Convex and the web app belong together. Convex takes some functions only from our own server (`shared/from-server.ts`), and a web app from before
  that list has no mark to show, so until the new one is up nobody can start or answer an AI run.

## 4. Clerk

1. In the production instance, JWT templates → `convex`: set the token lifetime to **600 seconds**. Shorter lifetimes
   make Convex re-authenticate constantly; longer ones keep a revoked session alive.
2. Sign-up stays open in Clerk, but Spectra is by invitation: `identity:registerSelf` refuses an email with no live
   invitation (`IDENTITY_NOT_INVITED`), except the operators in `SUPER_ADMIN_EMAILS`. Set that name identically on
   Convex and Vercel.
3. For ChatGPT and Claude, turn on **Native applications → Native API**. A connected assistant keeps working when the
   person is signed in nowhere: the server signs in as them, once, and checks their connection on every use
   ([`scheduled-callback.ts`](../src/lib/scheduled-callback.ts)). Without it, a connection stops when their last
   sign-in ends.

4. Make the JWT template `convex-read`, which the open view of a connection that only reads signs in with:
   `node scripts/ops/with-prod.mjs node scripts/ops/clerk-read-template.mjs --live`. It copies `convex` and adds the mark
   that Convex refuses writes for. Deploy Convex first. Without the template, that view can't open.

5. "[Confirm it's you](workspace/12-code.md#confirm-its-you)", before the desktop app is signed in, an assistant is connected
   or a computer first gets the person's GitHub key, uses Clerk's reverification. Its documentation names no switch for it, and calls the server's check a public beta: try it once
   after the launch, with a password and with Google. Optional: turn on **email code** as a way to sign in; then people
   without a password get a code instead of having to sign in again. A thief who can read
   their connected mailbox could then read that code too, so leave it off unless signing in again proves too much.

## 5. Spectra for desktop releases

Spectra for desktop is the Tauri app in `bridge/bridge-app`: a window on the web app plus the Bridge that syncs local
files. Its updater, `/desktop/download/<platform>` and `/desktop/latest` read the latest release of the public repository
`Thunderboltdy-10/spectra-desktop` (renamed from `spectra-bridge`; GitHub forwards the old name, and the updater and the
download route try the old name second). Release tags are `desktop-v<version>`, and the tag alone sets the version:
the workflow stamps it into the app (`bridge/scripts/set-version.py`), so nothing is bumped in the repository. `/desktop/latest` reads old `bridge-v*`
tags too.

The installers are built **in that public repository**, where GitHub's standard machines are free; the source stays
private. The tag starts `.github/workflows/bridge-release.yml` here, one short job that names the tag and the commit to
`spectra-desktop`. The workflow there ([`bridge/releases-repo/release.yml`](../bridge/releases-repo/release.yml)) reads
this repository with a read-only deploy key and publishes the release. Its logs are public, so the compiler's output goes to a file; a
failed build's file is on the draft release, which only people with write access see. Never make this repository public
for a build: its whole history could be copied, and a fork stays public after it is private again.

1. Rename the repository `Thunderboltdy-10/spectra-bridge` to `spectra-desktop` on GitHub (Settings → General → Repository
   name). Public, with a README so it has a default branch. Nothing goes in it but the release workflow.
2. Make a fine-grained token with **Contents: read and write** on that repository only.
3. In **this** repository, Settings → Secrets and variables → Actions:
   - Variables: `SPECTRA_CONVEX_URL` (production Convex URL), `SPECTRA_ORIGINS` (the https web origin, comma-separated
     if several), `BRIDGE_RELEASES_REPO` = `Thunderboltdy-10/spectra-desktop`.
   - Secret: `BRIDGE_RELEASES_TOKEN` (the token).
   - `gh auth login -s workflow`, then `node scripts/ops/desktop-releases-setup.mjs --apply --key .tmp-n3-updater.key` sets `spectra-desktop` up: the
     deploy key, the variables, the workflow, and the updater signing key (the one whose public half is `pubkey` in
     `tauri.conf.json`). Without `--apply` it only says what it would do. Run it again after changing `release.yml`.
   - That key is `.tmp-n3-updater.key` in the project folder, ignored by git and without a password, so anyone who has the
     file can sign an update. Keep a copy in a password manager: GitHub never shows a secret again, and without the key installed copies can
     never update.
   - Vercel: `SPECTRA_DESKTOP_RELEASES_REPO` = `Thunderboltdy-10/spectra-desktop` (optional; that is the default).
4. Release: run "Spectra for desktop release" on GitHub's Actions page with the version (`RUNBOOK.md`, "Releasing from anywhere"), or tag the commit and push the tag, such as
   `git tag desktop-v0.2.0 && git push origin desktop-v0.2.0`. The signed installers and
   `latest.json` are built and published in `spectra-desktop`; follow it under Actions there.
5. Check `https://github.com/Thunderboltdy-10/spectra-desktop/releases/latest/download/latest.json` opens, then
   `https://<domain>/desktop/download/windows` downloads the installer.
6. Every later release: push the next `desktop-v<version>` tag, higher than the last. Installed copies (the old tray-only Bridge included, which keeps the same identifier) check a
   minute after starting and then every 30 minutes, also when the window gains focus or the computer wakes, and install
   when idle. The window's content is the web app, so web changes reach it without a release.

## 6. Syllabi

Course references live in `shared/syllabus/subjects/<id>.md` (copy `_template.md`). After adding or changing one:

1. `npm run syllabus:bundle` (rebuilds `shared/syllabus/bundle.generated.ts` and `catalog.generated.ts`), then
   `npm run check:syllabus` and `npx vitest run shared/syllabus`.
2. Commit, then deploy both sides: `npx convex deploy` and the Vercel deploy.
3. Bring existing classes up to date: `npx convex run workspaceSyllabus:refreshAll --prod`. A class whose name is
   ambiguous (plain "Mathematics", "English A") is left alone; the student picks its course when creating a space.

## 7. First hour

Sign in as the super admin, create the school, invite a teacher and a student, connect ManageBac with the school's own
key, and make one of each artifact. Then run the live verification prompts in
`docs/spectra-launch-audit/LIVE-VERIFICATION-PROMPTS.md` journey by journey, fixing as you go.

## Not in this launch

- The Bridge cloud relay (controlling a Bridge on another computer): designed in
  `docs/spectra-launch-audit/reports/R-L4-LEFTOVERS.md`, deferred by decision.
- A collaboration gateway with more than one machine.
