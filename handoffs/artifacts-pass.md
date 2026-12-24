# Handoff: the artifacts pass (December 24, 2026)

**State: first part finished and checked in code, not deployed, not tried in the running app since.** What Pablo asked for
and the earlier session's report are in [`artifacts-request.md`](efficiency-and-bridge-release/artifacts-request.md).
The rules for working from here are in [`efficiency-and-bridge-release.md`](efficiency-and-bridge-release.md).

## Before this reaches `main`

It changes `convex/` and `shared/` (a new table index, `orgTree:renameWork`, `artifactContent:liveRoom`), and the app calls
them. Convex must be deployed first, from Pablo's computer: `npm run deploy:prod -- --yes`.

The same changes, without the fixes below, are also uncommitted in the checkout on Pablo's computer. Take this branch
there rather than committing those a second time.

## Fixed while finishing it in the cloud

- A link to a heading added in the same save pointed at no bookmark in the Word file. The link now takes the heading's
  Word id with it (`linksAsInFile` in `document-projection.ts`).
- A document stored before in-document links were read lost those links in its Word file on the next save.
- A type error, a lint warning, the generated Convex list, the command catalog, and two tests that described the old
  behaviour (a failed read is now asked for twice; an older clash both sides now agree on closes by itself).

## Checks

Both type checks, lint, prebuild checks and the production build pass. 7,983 tests pass and 27 fail; the same 27 fail on
`main` in the cloud. 20 need the sample Office files in `fixtures/office/`, which git ignores.
**Run `docx-ai-edit-roundtrip`, `native-tolerant-save`, `pptx-import-fidelity` and `npm run test:office` on Pablo's computer
before deploying**: they cover the Word saving this changes. In the cloud, set `TZ=Europe/Madrid LANG=en_GB.UTF-8`, or 16
more tests fail on times written as "7:00 PM".

## Still to do

1. Syncing: duplicates, the Connections settings page, skipped files, and the edit that took about 47 seconds to reach its
   file while the header said "Saved" (cause unknown).
2. Real work in each remaining artifact type, and presentations with two people.
3. The outline of direction for Pablo, then the work bars, the AI cursor, and Spectra beside a chat.
4. Speed numbers for typing and scrolling, before/after screenshots, cleaning up the test files.

Most of this needs the signed-in app, which only runs on Pablo's computer.
