# Backend helper, Dec 23 pass (area: backend). Finished; nothing committed or deployed.

## 1. What changed (file: what, why, effect)
### Things that repeat
- `convex/executionScheduler.ts`, `cloudSync.ts`, `cloudSyncShared.ts`, `nativeOutbox.ts`: the app refusing for days (402, paused deployment) is told apart from an app that failed. Rows wait 30 s growing to 1 h without using up a try or parking. Before: parked after about 7 h with a push still owed.
- `convex/managebac.ts`, `schoolSyncShared.ts`, `school.ts`, `src/app/api/spectra/managebac/route.ts`: one wake-up per run while refused (15 min doubling to 1 h), "partial" syncs back off (5 min doubling to 6 h), refused kinds 1, 2, 4, 8, 14 days, Retry-After honoured, a pass stuck at the same place waits longer each time.
- `convex/providerChannels.ts`, `providerChannelsShared.ts`, `cloudSync.ts`: failed Drive/OneDrive scans 1/5/30 min, then only on pings; a lost change token starts afresh; accounts with no linked files scanned once a day; webhook renewal reads page by page.
- `convex/mail.ts`, `mailStore.ts`: pings can't restart a retry chain; a visit starts a read again 5 min after a failure.
- `convex/calendarLayers.ts`: stuck "syncing" recovers after 15 min, links have a 60 s deadline and a size cap while streaming, unchanged events are not rewritten.
- `convex/changeGroups.ts`: idle recovery grows to 6 h (was 30 min).
- `convex/lessons.ts`: `retireLessonRows` stops when nothing was removed.
- `convex/spectraRuns.ts`, `spectraOperations.ts`: a requeued run gets a 2-minute lease.
- `convex/ops.ts`, `costCanary.ts`: `ops:health` reads the scheduler table 1,000 rows a query (was about 3,495 of a 4,096 limit in one).
### Reads
- `calendar.overview`: `calendarStamps` table + `calendar.overviewSince` + ETag/304 on `GET /api/spectra/calendar`. No client change needed.
- `orgTreeShared.artifactCard` (summary row, no body) in school, sharing, sent copies, connection details, device works, course documents; `workUnits.linkedWorks`.
- `authority.publicProjection` takes `known` and answers "unchanged" (needs the client, below).
### Public surface
- `semantic.ts`, `workspaceMotifs.ts`: paid searches need a Spectra account, 10,000 an hour a person. `identity.ts`: avatar address https and at most 2,000 characters. Notion verification token logged only until it is set. `workers/telemetry` `/pages` body 10 KB (was 4 MB, anonymous). `workers/blobs` answers 304. Calendar links refuse private IPv6 and 100.64/10.
### Gateway (`scripts/collaboration-gateway.mjs`, `collaboration-persist.mjs`)
- Permission lease 6 min over a 5 min sweep, and it renews itself near the end. `fly.toml` unchanged: one always-on 1 GB machine is right, rooms live in memory.
- Saved batches no longer ask for permission twice extra: the append checks it in its own transaction (assistants' permissions are still asked).
### CI
- `.github/scripts/install-tauri-cli.sh` (new) in both workflows: prebuilt Tauri CLI pinned by digest, builds from source if anything is off. Concurrency on both, 120 min timeout on builds, `.gitattributes` keeps the script LF. Path filters not needed: both run only by hand or by tag.

## 2. Bugs fixed
1. Approved or retried AI runs could be failed as "stale" while waiting for their worker.
2. Account erasure never cleared six small tables (memory changes, passport drafts, sync bootstraps, desktop sign-ins, run admissions, node tallies).
3. `retireLessonRows` could reschedule itself for good.
4. Open documents could be dropped at a sweep: the lease ended as the sweep was renewing it.
5. A room that can't be compacted was read whole again on every saved edit.
6. Someone rejoining while a room was being saved lost native/file changes from the sweep; schedulers of closed rooms were never let go.
7. `workers/events` Gatherer lost pings that landed while a batch was being sent.
8. Public calendar feed answered 404 on a passing failure (now 503 + Retry-After).
9. Notion tree import: one deleted subpage stopped the whole tree; a rate limit skipped pages for good (lost in a copy) or repeated copied ones; trees over 500 waiting pages lost the rest silently (now 2,000).
10. ManageBac 5xx quarantined a route for the whole school.

## 3. What repeats: see the final message's table; audited and fine list below
memory, semanticIndex/Queue, managebacProjectionJobs, analytics, sweeper, attachments, collaborationRetention, stagedUploads, dailyBriefs, reminders, taskMoves, sourcePlaces/Deletes, durablePayloadOwnership, blobStore, deviceWorks, syncPolicy, fileCatchUp, spectraWorkspaces, orgTree, workspaceSyllabus, administration, aiCost.priceLate, orgNodeTallies, schoolRecordSummaries, replicas, accountErasure, heartbeat, crons, manualSyncs, desktopSignIn, secretStore, telemetry Attributor.

## 4. Left alone
Mail lists, sourceMounts, proposals, school.tasks, needsYou, spectraThreads.pulse, `.ics` feed (15 min cache), orgTree, assignments: cents a month. `calendarLayers.refreshLinks` reads 200 due links a run, so more than 200 hidden or idle ones could hold others back; opening the calendar fetches them anyway.

## 5. Needs the main session
- `src/features/spectra/pages/public-share-shell.tsx` `load()`: send `known: background ? tagRef.current : ""`, keep `payload.projection.tag` in `tagRef`, on `payload.unchanged` do `quietLoadsRef.current += 1` and return.
- Minor: `src/lib` Google calendar sync past 10 pages leaves no new cursor; `connections-overview.tsx:30` reruns often during a 1,000-file import; sign-out could send `Clear-Site-Data` for the private calendar copy.
- To release: Convex, the app, the Fly gateway, and the events, telemetry and blobs workers.

## 6. Needs Pablo
- dropbox_files: the school's ManageBac API key was never granted `/v2p2/classes/{class_id}/tasks/{task_id}/submissions/{student_id}` (403). Only the school's ManageBac admin can grant it.
