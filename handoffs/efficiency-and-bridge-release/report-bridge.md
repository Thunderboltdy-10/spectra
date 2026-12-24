# Bridge area, pass 2026-12-23: report

Numbers marked (test) come from a test that simulates the case; (derived) are worked out from the code's own delays; (production) are the figures in the brief. Nothing was measured on a running Bridge.

## 1. What changed

**Cloud refusing or down** (`bridge-core/src/cloud_gate.rs` new, `sync.rs`, `bridge-app/src/main.rs`)
- Cause of the 1,400 to 2,800 failed calls a day (production): `run_work_signal` woke the sync worker about every 30 s whenever the live signal could not be had, whatever the worker's own back-off: up to 2,880 passes a day of 4 or more calls (derived).
- Every cloud call now asks one gate first. 402, 403, 429 and "deployment disabled" close it at once (30 s doubling to 30 min); network errors and 5xx after 3 in a row (5 s doubling to 15 min). Up to 20 % jitter, Retry-After honoured up to 1 h, one probe per window, the rest answered locally. All day refused: 40 to 60 calls (test). All day down: 80 to 115 (test).
- It opens at the first answer, when the network returns, or when a person acts (Sync now, retry, resume from the tray or Devices, opening Spectra). What waited then goes at once. Outages never count as a try against a change.
- The signal's own reconnect: 30 s to 15 min with jitter, fewer than 110 a day (test). It no longer wakes the worker when it never stood. `/version` is asked only while the signal is down (was every 30 s).

**Fewer calls on normal days**
- `bridgeSync:claimWork` answers the four claims in one call. The four stay for older Bridges. On an older backend the new Bridge falls back to the four and remembers for 6 h.
- Claims are skipped while the live signal says nothing waits; a safety net asks once an hour and once after a start.
- A save Spectra wrote to disk is noted once Spectra acknowledges it (`remember_written`), so the watcher no longer reports it back: one `reportChanges` less per save from Spectra.
- Health call counts are put back when a report fails.

**Imports** (`run_sync`, `journal.rs`)
- A first import or weekly check cut short carries on after what it already sent, also after a restart (table `pass_reported`). Before, a failing page sent every page again: 30,000 files = 300 calls per try, up to 96 tries a day, 28,800 calls (derived).
- One file Spectra refuses is found by halving and set aside as "unsupported" (at most 16 calls for a page of 100, test). A cloud that refuses everything ends the pass after 3 files in a row.
- A file changed while its folder is being sent goes ahead as its own change. Passes run beside the watcher, so current saves go before the bulk.
- Matching files to known records uses indexes (was every record for every file). Unchanged files are written in one transaction.
- A folder with a file that can never be read: 96 passes a day before, about 19 the first day and 4 a day after (derived; under 50 a week, test).

**Uploads** (`uploads.rs`, `sync.rs`, `convex/bridgeSync.ts`)
- Files turned away for the day's budget or full storage wait by content hash, are not read or sent meanwhile, and go on Sync now or when there is room. An upload that arrived but whose commit failed is committed without sending the bytes again.
- No download when the file on disk already holds the bytes.
- First copies no longer count toward the 2 GB a day per computer. See Limits.

**Watcher** (`main.rs`, `watch_pace.rs` new): wakes on events, with a 2 s idle step (was 250 ms: 345,600 wake-ups a day to 43,200, derived). A file saved constantly gets 8 free sends, then one per 15 s up to 2 min; from 10 MB, 4 free, then up to 30 min. It resets after 10 calm minutes. A folder that comes and goes every 10 s for ten hours is told at most 8 times (test).

**Hub and updater** (`agent_relay.rs`, `main.rs`)
- Hub ticket is reused for 8 of its 10 minutes; dialling backs off to 5 min (was 60 s), asking for a ticket to 15 min. Hub down all day: under 300 dials (test), about 130 tickets (derived), was about 1,440. 90 s of silence now ends a dead connection, as after sleep.
- A version that fails to download or install is tried again after 30 min, 2 h, 8 h, then daily: 7 to 11 full downloads in a week (test), was up to 48 a day. A person asking skips the wait.

**Backend** (`bridgeSync.ts`, `bridgeFolders.ts`, `bridgeStructure.ts`, `bridge.ts`)
- Work claimed 10 times without an answer stops and says so. Moves waiting for a locked file wait up to 1 h (was 1 min) and are woken by the unlock or Sync now.
- `setMountAvailability`: no write and no pass when nothing changed, one pass at a time.
- `workSignal` gained `askedAt`, so Sync now lifts the holds a Bridge keeps itself.
- `schema.ts`, optional fields only: `bridgeDailyCalls.newFileBytes`, `bridgeMounts.filesPass` and `filesPassAt`, `bridgeWriteRequests.failedTries` and `unansweredClaims`, `bridgeFsRequests.unansweredClaims`.

**Other**: OneNote has a per-notebook back-off and no pass while the cloud is away. Work backup and moves (`work_keeper.rs`): one bad work no longer blocks the others.

**Limits**: the only new one is 200 GB of first copies a day per computer, with a plain message.

## 2. Bugs fixed
1. A change refused for budget or storage was dropped for good; it now waits.
2. A file deleted, put back and deleted again: the second delete was never reported.
3. "The folder is back" was told once, and never again if that call failed.
4. One invalid path made `reportChanges` refuse the whole batch.
5. Tries while Office held a file counted as failures, so one hiccup after a long lock stopped the save.
6. A folder re-registration blocked the worker until every folder was scanned.
7. OneNote pages turned away for now were recorded as sent.
8. An answer Spectra keeps refusing was retried forever; dropped after 20 refusals, never for an outage.
9. Journal clean-up only ran after 6 h of uptime, and failed operations were never removed (now 30 days after the finished ones).

## 3. What repeats

Cloud calls per day per computer unless said otherwise; derived, except (test) and (production).

| Name | Starts | Stops or slows | Worst before | Worst after |
|---|---|---|---|---|
| Sync worker, cloud refusing or down | signal, timer, change | gate | 1,400 to 2,800 failed calls (production) | 40 to 60 refused, 80 to 115 down (test) |
| Claims, idle | hourly pass | signal says nothing waits | 24 x 4 = 96 | about 24 |
| Work signal reconnect | connection lost | 30 s to 15 min | about 2,880 | under 110 (test) |
| `/version` | signal down | signal stands | 2,880 requests | 0 while connected |
| Health report | 15 min, or on change | nothing changed: no write | 96 + changes | the same |
| Folder pass, unreadable file | repair timer | 5 s to 15 min, then to 6 h | 96 passes | about 19, then 4 |
| Import, failing page | repair timer | resumes, sets the file aside | 28,800 calls (30,000 files) | the 300 pages once, plus the failing page per retry |
| Weekly full check | 7 days | done | files / 100 calls | the same, resumable |
| File saved every second | watcher | pacing | a send per settled save | about 720 sends; about 50 from 10 MB |
| Drive that comes and goes | watcher | settling time to 15 min | a call per change | 8 in ten hours (test) |
| Hub tickets | consent on | reuse, back-off | about 1,440 | about 130 |
| Hub, none configured | consent on | 10 min | 144 | the same |
| Update check (GitHub) | 30 min | none | 48 checks, up to 48 downloads | 48 checks, 7 to 11 failed downloads a week (test) |
| Queued changes and answers | journal | back-off to 15 min | forever, each | outage: the gate; refused answers end after 20 |
| Claimed work never answered | signal | 10 claims | forever | 10, then stopped |
| Backup of works | 3 h | 20 min to 12 h after failures | 8 rounds | the same |

## 4. Checked
- Fine: links are not followed in scans; OneDrive placeholders are not downloaded; copies made by cloud drives are held back; a conflict is one row and never a new file; the hub keeps several computers of one account side by side; clocks set back are handled in the queue, repairs and updates; crash restarts stop after 3 in 15 min.
- Left alone: `secretBridge.ts`, health interval, rooms ping, tray refresh (local), daily CLI updates (stop after 4 failures), the 5 s consent check (local), the 10 min ask when no hub is configured, the worker waiting for the files it is sending (detaching risks double sends).
- Not covered by a test: `run_sync` as a whole (it needs the Windows credential store); its parts are.

## 5. Tests
- `cargo test --workspace`: 110 app, 289 core (1 measurement test ignored, as before), 21 chaos, 1 granted_tree. All pass.
- `npx vitest run` on the bridge, needsYou, usageLog and related files: 10 files, 167 passed. After one more assertion, bridge-payload-integrity and bridge-gate again: 24 passed.
- `npx tsc --noEmit -p convex`: no errors.
- `cargo clippy` (not part of CI): style hints only, one from this pass, fixed.
- Release build as the workflow does it on Windows, in the scratchpad: compiled and made the installer, then stopped at the missing `TAURI_SIGNING_PRIVATE_KEY`, as expected here. `cargo tauri icon` was skipped (it rewrites a tracked file; the icons were there). The installer was not run.
- Not run: macOS build, a real Bridge against a real backend, the full suite.

## 6. Needs the main session / Pablo
- `docs/workspace/02-sync.md` line 452: "2 GB uploaded a day" to "2 GB of newer versions uploaded a day; first copies don't count". Line 460: after `bridgeDailyCalls.uploadBytes` add "(first copies in `newFileBytes`, stopped only at 200 GB a day)". `docs/workspace/06-data.md` line 362: the same wording.
- Pablo should know: first copies are no longer held by the 2 GB a day, so a large first import finishes the same day and its storage and bandwidth cost lands that day.
- The outage fix only reaches people with a new Bridge release. Installed Bridges keep the old retry until they update. No tag was made.
