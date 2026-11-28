# Foundation review · 28 November 2026

The review covers the local work from upstream `4d50428c` through `c7059611` and the follow-up fixes. The reference was [Foundation](../FOUNDATION.md), especially completing schoolwork in the browser, keeping data safe through a sync, making Passport reversible, and controlling background cost. Live work ran on instance 8.

## Verified on instance 8

- Desktop Chromium at 1440 × 900 opened Library, Devices, and all three Profile tabs. The old Analytics URL redirected to the new tab. The pass recorded no page errors or horizontal document overflow.
- Passport's prompt disclosure, unrecognised-text warning, formatted paste, and project-handover switch worked. The export form rejected malformed JSON and accepted a selectable synthetic conversation from a ChatGPT export. A separate Memory note was added, forgotten, and restored using Undo. The instance API confirmed the original text and attribution after Undo. The temporary note was removed.
- An authenticated browser obtained a relay ticket and reached the paired Bridge store through the actual gateway. A disposable device-stored document opened and saved directly. With browser loopback blocked, it opened, edited, and reopened through the relay. Native store readback confirmed both edits. With both paths blocked, the existing unavailable screen appeared and no replacement content was created. The temporary documents were archived.
- The Notion and Google entry points rendered and returned their provider-specific unavailable states without app credentials. Provider consent, picking, writes, readback, revocation, and hosted webhooks still need a provider pass. The Passport fixture stopped at the form, before the model-backed import.
- The paired Spectra Dev release binary was running. The Windows NSIS rehearsal built an installer with a separate local binary name because the existing executable was in use. Updater signing requires a release key. Signed update delivery and install-while-idle still need a release-candidate pass.

Playwright screenshots are local under `.spectra-local/foundation-review/`. Start with `relay-reloaded.png`, `relay-both-paths-unavailable.png`, `passport-paste-desktop.png`, `passport-export-desktop.png`, `connections-desktop.png`, `analytics-desktop.png`, and `devices-desktop.png`. The captures contain existing development account data.

The CPU smoke pass measured visible headings at 1× and 6× Chromium CPU throttle. Library rose from 2.1 s to 16.2 s, Profile from 2.0 s to 10.7 s, and Devices from 2.0 s to 11.4 s. This was Next development mode without network shaping while the test suite ran. Use the screenshots to find loading states worth profiling. Establish the release baseline separately on a production build and a school-class device.

## Fixed in the follow-up

| Area | Change |
| --- | --- |
| Browser Bridge relay | The open-editor gate can now admit a device document over the relay. Ticket and handshake waits are bounded, and ticket responses from a prior account are discarded. Library rows stay passive. |
| Local and online document heads | Connector commits reject stale heads, including a roomless work edited or moved after the connector read it. The device path rechecks after its checkpoint. The connector can re-read and retry. |
| Provider merge safety | Google Docs, Sheets, and Slides merge the provider snapshot used to construct the write. Notion creates replacements and table rows before removing originals and preserves parents of provider-only or unread children. |
| Queue recovery | Sync now brings waiting or parked links forward through the normal claim and budget. Open can wake a link parked during a long device outage. The gateway validates the change before storing its base blob. |
| Workspace selection and OAuth | Explicit destinations bypass name-based reuse. Name matching handles Unicode and avoids choosing between duplicate exact matches. OAuth return paths reject control characters stripped by URL parsing. |

Two regression cases cover the roomless head guard and account switching during ticket fetch. The existing Notion fixtures cover write order and unread children. Vitest passed 6,919 tests with one skipped, and the focused Notion checks were rerun after the final guard. Node tests, the Rust workspace suite, ESLint, the web and Convex typechecks, and the repository guards also passed. The optimized instance 8 build completed with existing `::highlight` parser warnings.

## Engineering handoff

| Priority | Finding | Release evidence to require |
| --- | --- | --- |
| P1 | Both provider link routes create the imported Spectra work before securing the unique binding and seeding it. A retry or concurrent submit can create a duplicate or leave an unbound work. An export whose seed fails can leave a linked but empty remote file. [Google link](../../src/app/api/spectra/connectors/google/link/route.ts), [Notion link](../../src/app/api/spectra/connectors/notion/link/route.ts) | A resumable link operation reconciles the work, binding, base, and remote object after duplicate requests and partial failure. |
| P1 | A provider can change after the fresh read. The multi-step Docs and Slides writers can acquire a newer revision for a later step while keeping the earlier target. Sheets and Notion lack an equivalent end-to-end revision guard in these paths. [Docs writer](../../src/lib/connectors/google/docs.ts), [Slides writer](../../src/lib/connectors/google/slides.ts), [Sheets writer](../../src/lib/connectors/google/sheets.ts), [Notion writer](../../src/lib/connectors/notion/write.ts) | Edit at each provider between steps. Preserve the intervening edit or surface a recoverable conflict. Verify unsupported and depth-limited Notion subtrees survive live. |
| P1 | Drive records the advanced cursor in each chunk. A failure after the first chunk can lose the remaining changes. Reading twenty pages can leave work waiting for another ping. The daily renewal takes 200 rows before filtering for eligible connections, which can starve renewals. The cloud worker path also lacks the Bridge's platform background stop and account-level cost counters. [Drive jobs](../../src/lib/connectors/google/jobs.ts), [Cloud scheduler](../../convex/cloudSync.ts) | Checkpoint the cursor only after the covered changes are durable, continue bounded scans, and lease refresh and renewal per connection. Verify that an emergency stop and cost accounting cover provider jobs. |
| P1 | Passport hands the source to Memory on Send. The agent can write as it reads, and sensitive-field filtering is a prompt instruction. Foundation calls for a deterministic draft the student can review before any memory write, plus a single import receipt and Undo. The project instructions currently prohibit workspace creation. Reverse export and structured profile context remain part of the handoff. [Passport form](../../src/features/spectra/profile/passport-import.tsx), [Memory instructions](../../shared/agents/builtin.ts), [Foundation Passport](../FOUNDATION.md#2-spectra-passport) | With synthetic fixtures, verify pre-write approval, source attribution, minimal data kept, exact undo, project placement, and reverse export. |
| P2 | The one-note Undo restores the old text after a read/delete pair. Another editor can recreate the same slug before Undo, which lets the restore overwrite newer text. [Profile Memory actions](../../src/features/spectra/profile/profile-shell.tsx) | Restoring uses a conditional write or offers recovery as a separate note when there is a newer edit. |
| P2 | Passport's archive reader decodes and parses on the UI thread before applying the later text budget. The export form says only selections are sent, while the payload also includes some unticked titles and dates. [Archive reader and payload](../../shared/passport/exports.ts), [Export form](../../src/features/spectra/profile/passport-import.tsx) | Prove large imports stay responsive within an explicit input budget. Show exactly what will leave the device before sending. |
| P2 | Update deferral is held in process memory. Restarting the app forgets a version the person just put off. [Bridge updater](../../bridge/bridge-app/src/main.rs#L5061) | A signed release candidate respects the deferral across restart and waits for active work before installing. |
| P2 | The body-wide ghost observer and identity-gated shell are still present. The slower-device pass captured the Profile ghost and Library reveal in progress. [Ghost field](../../src/features/spectra/life/life-field.tsx), [App shell](../../src/components/layout/app-shell.tsx) | Profile the Foundation 300 ms delay, the light-tier skeleton, and shell-before-identity on a release build. Validate Chromium on a Chromebook and Safari on an iPad without the desktop app. |

## UI handoff

| Surface | Observed issue |
| --- | --- |
| Analytics | “Awaiting meter” and a chart chip are clipped on desktop. See `analytics-desktop.png`. |
| Profile and Library landmarks | Both pages expose two main landmarks. Preserve the existing layout and give each page one primary landmark. |
| Passport | The floating composer can overlap the import content when the lower controls are brought into view. Check keyboard scroll and focus when adjusting that layout. See `passport-paste-desktop.png` and `passport-export-desktop.png`. |
| Devices and relay | Devices says everything is up to date while another computer and folder are offline, and offers a production update to the local dev edition. With relay working, the editor can still show a local desktop warning about folders. Make the status specific to the device, release channel, and operation. See `devices-desktop.png` and `relay-reloaded.png`. |

## Instance 8 connection setup

Add the credentials below to the existing ignored `.spectra-local/instances/8/env.local`. The instance already has its encryption key and scheduler settings. Restart instance 8 and open `http://localhost:3000/profile?tab=connections` to grant access with each provider.

| Provider | Development app settings | Instance 8 variables |
| --- | --- | --- |
| Notion | OAuth integration scoped to the test workspace, with Read, Update, and Insert content. Callback `http://localhost:3000/api/spectra/connectors/notion/callback`. [Notion authorization](https://developers.notion.com/guides/authorization/overview) | `NOTION_CLIENT_ID`, `NOTION_CLIENT_SECRET` |
| Google | Web application client with origin `http://localhost:3000` and callback `http://localhost:3000/api/spectra/connectors/google/callback`. Enable Drive, Docs, Sheets, Slides, and Picker. Add the Google account as a test user if using External testing. The Picker key and numeric project number come from the same project as the OAuth client. [Google server OAuth](https://developers.google.com/identity/protocols/oauth2/web-server), [Google Picker setup](https://developers.google.com/workspace/drive/picker/guides/web-picker) | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `NEXT_PUBLIC_GOOGLE_PICKER_KEY`, `NEXT_PUBLIC_GOOGLE_APP_ID` |

Start with a disposable page or document. Use **Sync now** for local two-way checks. Automatic provider notifications are a separate test against a reachable HTTPS development endpoint.
