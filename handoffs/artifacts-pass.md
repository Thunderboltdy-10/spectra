# Handoff: the artifacts pass (December 24, 2026)

**State: documents, sheets, slides, Spectra's AI, syncing, ManageBac and the Claude/ChatGPT connection worked through in the running app; nothing deployed.** What Pablo asked for
and the earlier session's report are in [`artifacts-request.md`](efficiency-and-bridge-release/artifacts-request.md).
The rules for working from here are in [`efficiency-and-bridge-release.md`](efficiency-and-bridge-release.md).

## Before this reaches `main`

It changes `convex/`, `shared/` and the blob Worker (`workers/blobs`), and the app calls them. Convex must be deployed
first, from Pablo's computer: `npm run deploy:prod -- --yes`. That command also deploys the Workers and
the gateway that changed, then pushes `main`; the blob Worker matters here, as exporting a deck whose pictures had been shown
failed without its change. One sync fix is in the Rust Bridge and reaches people only with the next Bridge.

The same changes, without the fixes below, are also uncommitted in the checkout on Pablo's computer. Take this branch
there rather than committing those a second time.

## Fixed while finishing it in the cloud

- A link to a heading added in the same save pointed at no bookmark in the Word file. The link now takes the heading's
  Word id with it (`linksAsInFile` in `document-projection.ts`).
- A document stored before in-document links were read lost those links in its Word file on the next save.
- A type error, a lint warning, the generated Convex list, the command catalog, and two tests that described the old
  behaviour (a failed read is now asked for twice; an older clash both sides now agree on closes by itself).

## Fixed with the app running in the cloud

- **The edit that took about 47 seconds to reach its file, with the header on "Saved".** The page asked for the file as
  soon as the editor had saved, while the room still held the words (it saves a person's edits every two to ten seconds).
  The server wrote the file without them, answered "unchanged", and the page never asked again; the server's own safety
  net brought them about 45 seconds later. The write now waits for the room (`artifact-native-sync.ts`). Typing without a
  pause still sends the file every ten seconds.

  | Last word typed until it is in the file | Before | After |
  | --- | --- | --- |
  | Two edits, 2.5 s apart, Word | 48.6 s | 4.1 s |
  | Typing for about 20 s, Word | 49 to 54 s | 4.1 s |
  | Two edits, Excel and PowerPoint | not measured | 5.0 s and 4.9 s |

- **The Library card of a sheet showed 0 for formulas.** A file saved from Spectra keeps formulas without their results,
  so Excel works them out again. The card now works them out too, as the open sheet does (`sheetFace`).

Tried in the synced folder and right: copying, renaming and moving a file, and a save made the way Word does it. Each shows
in the Library within about three seconds, with no duplicates.

- **Spectra writing in a Word file was a jump, not writing.** New paragraphs get the file's own names once saved, so the
  screen lost track of them: no caret, no pacing, and the hand stood over the text for four seconds. Reworded paragraphs
  went back to their old words for a moment. Now both are written word by word at the pace in `docs/design/MOTION.md`,
  the name stays beside the caret, and the "is writing below ↓" chip stands above the island instead of in the top corner.
  Someone typing in the same paragraph is never covered. (`collaboration/room-blocks.ts`, `performance.ts`.)
- **Tables.** An edit to a cell was played twice, first on a text that is nowhere on the page, and words added at the end of
  a cell or a list line were drawn at the start of the next one. Now the hand works in the cell. Tables have their id on
  the page, so comments and "Show" find them too.
- **One slow answer took the whole document down.** Hand-in state, sync policy and connected computers are asked beside the
  open work; when the server failed on one, the page said "Something went wrong". They now keep their last answer
  (`useSideQuery`). A run that breaks on the server no longer leaves the Stop button on for ever.
- **Smaller ones around it.** The island's field says the step it is on while you are in another page; step headings no
  longer show asterisks; the document's name no longer flips while Spectra works; replies no longer guess that the file
  is open in Office.

## Fixed since, by area

**Word documents**
- Pages and PDFs came out about 18% too tight; they now break where Word breaks them. Headers, footers and page numbers print.
- A Word file made from a page looks like the page: font, spacing, paper, margins, header, footer, quotes, bold table
  headings, rows kept whole. Exports used to drop all of it, and files opened in "Compatibility Mode".
  `documentCopyLook` is the one place that says what a copy carries.
- Charts are Word's own charts with their numbers; contents pages list real page numbers and keep up; captions count
  themselves; figures go in as pictures; footnotes and equations (words, units, spaces, bold) reach the file.
- The reference tools are together on the References tab.
- A document stored before the equation fix keeps its flattened equations; imported files get new attributes only on their
  next import, since docx has no reading version.

**Sheets and slides**
- Formulas, graphs and error bars for lab reports. Excel opens saved files without repairing, also ones other programs made.
- Slides look as in PowerPoint; tables and graph numbers are edited on the slide; copy, cut, paste, group, layers, align and
  arrows behave as there; undo no longer skips a step; Export to PDF and Ctrl+P give the real slides.

**Spectra's AI**
- Slides the AI lays out: the big slide has the deck's own background, as its thumbnail, PDF and file do; no patch is
  painted behind the words (the layout's note of what they sit on is `style.behind`, no longer a fill); boxes are sized
  for the lines as drawn, so nothing is cut; titles on a colour are white where that reads; cards take the deck's
  colour, and keep the same room round their words in PowerPoint.
- Requests no longer die at the start on a busy server (heavy checks are built when used, `src/lib/lazily.ts`).
- Every graph it added to a Word document used to be refused by a safety check and became a picture; it stays a graph now
  (109 s to 25 s). It changes only what was asked, and hears when a file can't hold part of an edit.
- Labels in drawings move off lines and other labels by themselves. Figure fonts now ship to the server
  (`packageFolder()`; never `require.resolve` for files opened by path).
- With the computer that keeps new work switched off, it asks to keep the work online, and a yes saves the finished text.
- Pages it writes with a table keep their history and undo.
- An artifact id the model copies a character or two wrong is read as the one it stands for (`withRealIds`), instead of
  a step that fails with "Server Error". It no longer asks to remove a slide from a deck the same reply made.

**Syncing**
- A page with a figure lost it when it became a Word file and could be marked as two versions; both fixed.
- A new page whose first save to the computer failed gets its file once the folder is shared again (`convex/firstWrite.ts`).
- A disk number the computer reuses no longer makes one file pass for another.

**ManageBac, with Pablo's real key**: a new school connects in one step, a refused key is tried again by itself, one failed
sync no longer hides deadlines, and the AI reads tasks as plain words. A second sync makes no duplicates. The key doesn't
share dropbox files.

School days, holidays and weeks are copied from ManageBac's own calendar, looked at again with the syncs (at most every
three hours, once per school; `saveSchoolDays`). The admin's School days card, with its terms, days off and corrections,
is gone. On the real school all 188 days match, and the 72 weekdays without school no longer show lessons. ManageBac shares
a period's number but not its clock time, so School admin › ManageBac keeps one short list, **Lesson times**. Until the
first sync after the deploy, every weekday counts, as before.

**Claude and ChatGPT**: signing in, reading, editing, the view and disconnecting tried with a local test host. An edit takes
4 s instead of 11.

Without a wake time set, they were told every time in UTC, so lessons read an hour early and a date they added landed an hour
late. They now use the school's time zone, and the calendar's answer names it.

**Email**: asking about it now fetches it, and says why when it can't.

**The live site's missing styles**: `e7851e5` moved the sign-in and feedback styles into new files, but Vercel's kept
Turbopack cache reused the old `globals.css`, so the landing's app window, sign-in, sign-up, invitations and the feedback
form went out unstyled. Building `e7851e5^` and then `main` over its cache gives the same broken file, byte for byte in size;
without the cache it is whole. `next.config.ts` now builds from scratch every time (about 7 s more).

## Checks

Both type checks and lint pass. In the last full run 8,226 tests pass and 26 fail: one was fixed after it, and the other 25
also fail on `main` in the cloud. 20 need the sample Office files in `fixtures/office/`, which git ignores.
**Run `docx-ai-edit-roundtrip`, `native-tolerant-save`, `pptx-import-fidelity` and `npm run test:office` on Pablo's computer
before deploying**: they cover the Word saving this changes. In the cloud, set `TZ=Europe/Madrid LANG=en_GB.UTF-8`, or 16
more tests fail on times written as "7:00 PM".

## Still to do

1. Email on spectra.ink still answers "still bringing the user's email in"; the likely fix is on this branch and needs the
   Convex deploy. Pablo said the Google, Microsoft and Notion connections need no more testing.
2. **A question for Pablo:** a new page kept on the computer (the usual home) and filed in a synced folder gets no Word file
   there unless "New files sync both ways" is on everywhere. `docs/workspace/02-sync.md` says it should be synced.
3. Syncing: the Connections settings page, and the same file changed on both sides while offline. Two things need a new
   Bridge: a folder's "Synced 3 files" only counts again on a full check or "Sync now", so it lags after files are added,
   and CSV, text, Markdown and zip files are left out without a word.
4. Presentations with two people; the AI in slides, sheets, boards, flashcards and code.
5. `window.print()` in sheets and flashcards; a document exported to PDF while it isn't open still uses the plain writer.
6. The work bars, and Spectra beside a chat.
7. Speed numbers for typing and scrolling.

The signed-in app now runs in a cloud session too, with the Bridge: "A machine with no local instance" in
[`docs/RUNBOOK.md`](../docs/RUNBOOK.md). To try AI there, put an
`OPENROUTER_API_KEY` in the instance's `env.local` (ignored by git).
