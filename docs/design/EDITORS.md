# Editors and artifacts

## The workbar

The workbar is the command bar inside each artifact editor.

- **When space allows,** the workbar shows every command inline. It changes form only when there is not enough room.
- **It runs on the shared AdaptiveBar engine** (see [LANGUAGE.md](LANGUAGE.md#adaptive-commands-across-the-whole-app)),
  but each editor's collapse plan is written by a person, tab by tab. It is not derived from generic priority tiers
  (today's `workbar-overflow` drops labels uniformly, which is the problem).
- **Undo and redo come first.** They are icons only and never collapse.
- **Universal symbols are never labelled.**
- **Some commands depend on their words** (Insert citation, Speaker notes, Freeze panes). They keep their label
  longest. When they must give way, the whole group moves into a dropdown (icon plus caret, or the group name), so the
  command is never shrunk to an ambiguous icon.
- **Groups give way as units,** the way the Office ribbon does. Typically:
  1. secondary groups move into dropdowns first;
  2. then labels go from commands whose icons are unmistakable;
  3. the most-used group keeps its full form longest.
- **Tabs and contextual tabs.**
  - Tabs follow the Office-style structure (Home, Insert, and so on).
  - Contextual tabs (Table, Image, Chart, Shape) appear while their object is selected.
- **Users can reorder.**
  - In a customise mode, the user can drag commands and groups into a different order.
  - The order is saved per user and per editor.
  - Users cannot change which commands collapse or how. The plan follows each command by id wherever it has been
    moved.
- **On a phone** the workbar stands at the foot of the screen, over the keyboard while writing (`PhoneWorkbarSlot`):
  - the current tab is a menu at its start, and that tab's commands slide in one row beside it;
  - nothing collapses there, since the row slides;
  - the header keeps Back, the work's name, sharing, comments, the status control and the menu;
  - what lists the work's parts (slides, cards, questions, files) opens as a sheet from the picker (`PhoneContents`).
- **Each plan is reviewed** with screenshots at the editor widths that really occur:
  - fullscreen with the companion open and closed;
  - in the Side at its default and minimum widths.

## The status control

Every artifact shows its state in one control in its header, so a glance tells the user whether their work is safe
and where it is.

**Where it sits.**

- The control sits at the right end of the artifact header, before the workbar's More.
- It is **pinned**: AdaptiveBar never collapses it, whatever the width.

**What it shows.** Its glyph comes from the status set (see [ICONS.md](ICONS.md#status)). While something is
happening, a short word or two appears beside it:

| State | Glyph | Words while it happens |
| --- | --- | --- |
| Saved, nothing pending | The saved glyph, quiet in ink | None |
| Saving | Saving (the cloud fills), after 3.5 seconds | "Saving", after 10 seconds |
| Saved in Spectra, its file on a computer that is off | The saved glyph, quiet in ink; the sentence says the file catches up when that computer is back | None |
| Offline, kept on this device | Offline | "Offline" (it stays while offline) |
| Sending to or from the desktop file | Syncing (arrows turn), after 3.5 seconds | "Syncing to Word" or "Syncing from Word", after 10 seconds |
| Waiting for Office to release the file | Waiting for Office, in the needs-you hue | "Open in Word" |
| Read only | Read only | "Read only" |
| Two versions | Two versions, in the problem hue | "Two versions" |
| Saved in Spectra, but Word can't take a change | Problem, in the needs-you hue | "Not in Word yet" |
| Problem | Problem | One plain line, for example "Couldn't save. Retrying" |

An ordinary save never says anything: words push the buttons beside them, and typing should not move the header.

- **Hover** shows a sentence in a tooltip: "Saved 2 min ago, and on your laptop in *Documents › Biology*."
- **Click** opens a small popover with the details and the actions that state allows:
  - the last save;
  - the desktop file and which device holds it;
  - who has it locked in Office;
  - Open in Word;
  - Show in folder;
  - Keep this version;
  - Compare.

**Movement.** Changes animate inside the glyph (see [MOTION.md](MOTION.md#artifact-status)), and the words slide out
of it and back.

**Words.** Nothing technical: no file system paths beyond a friendly folder trail, and no lock or replica jargon.

## About, Comments and History

Everything around an artifact that is not its content opens in one pane (`components/studio-pane.tsx`): **About**,
**Comments** and **History**, as words along its top. It never opens by itself. The bar has the same buttons in the same
order wherever the artifact is, full screen or beside something: Share, About, Comments. They step into More, the last
one first, only when the name needs the room.

About (`components/about-artifact.tsx`), from the top:

1. **What is suggested for it:** where it would go, a clearer name, the work it could start, with Accept and Decline
   ([PROPOSALS.md](../product/PROPOSALS.md)). While one waits, About has a dot.
2. **What it is about,** in the person's words, and its tags.
3. **A line for each thing around it,** with the one thing to do about it at the end: where it is kept (Move), who has it
   (Share), what it syncs with, how it is stored (Change).
4. **Goes with** (`goes-with.tsx`): what is in the page and what is linked to it. Add offers the closest four and finds the
   rest. A press puts one in the page where the person is; the link beside it only links.
5. **Threads** about it, the latest three, and Ask Spectra.
6. One quiet line of facts: kind, length, when it was made and changed.

No dividers, no table of facts, no boxes. More holds only what is done now and then: favorites, copies, export and
files, history and drafts, archive, in groups.

**Share is one dialog** (`components/share/share-anywhere.tsx`), opened with `openShare` from the bar, About, a right
click on an artifact in the Library, on Home, in a work or in the page, and a space's menu.

## Shared rich content

Text looks and behaves the same in every artifact type:

- documents;
- slide text boxes;
- whiteboard notes;
- quiz questions and answers;
- flashcards;
- plans and tasks;
- comments;
- AI replies.

**One model and one renderer.** `src/features/spectra/rich-content/` and `spectra-rich-content.tsx` provide the
primitives:

- paragraph, headings, lists and checklists;
- callout, quote, code, math;
- citation, link and embed.

**One set of tokens.** Spacing, type scale and colours come from the same tokens in every editor.

**One subset of formatting commands** appears wherever text is edited.

**No editor may restyle these primitives locally.** A text box in a slide must not look like a different product from
a paragraph in a document.

## Long documents

- While the live room is on its way, a document of 160 blocks or more draws its first 60 (`editor/first-screen.ts`). They stand in for it: nothing can be typed in them and they are never saved. After 900 ms without a room, the whole saved document is drawn.
- The editor is built again when the room arrives. The reader stays at the same words (`editor/keep-place.ts`), and a click made meanwhile puts the caret where it landed.
- `DocumentStudio` is memoised: hand it functions that stay the same across renders. A plugin added to an editor that is already up starts every other one again, so the format bar is part of it from the start.
- Typing redraws nothing around the page at once. The bars and the count follow a few times a second, proofing and page breaks wait for a pause, and reading the document back for the rest of the app waits in proportion to how long it took.

## Embeds

Embedding one artifact inside another must be easy, and the embed must be useful where it sits:

- **One picker** (`inline-reference-picker.tsx`, `embed-show-chooser.tsx`): a small search where the hand is, recent and related work first, then what of it to show beside a live picture of it: a slide, a graph, a sheet or a range of cells, a card, a question, a section, a PDF's page. Enter twice shows it whole; one with nothing to choose goes straight in. Nothing else on screen moves, dims or blurs.
- **Ways in,** all through that picker: `/` → Reference, "@" at the start of a word, a pasted link to the artifact, a drag from the Library onto the open page (in the middle it goes in, near an edge it opens beside: `organization/open-page-drop.ts`), and "Show in another artifact" from the artifact's own menu. In a chat, "@" or a pasted link adds the artifact to the message.
- **Every kind of artifact with words takes "@"** (`use-embeds-into-page.ts`, `embed-host.ts`). In a document, a quiz's question or explanation, a card's face and a task's description it stands among the words, so it is stored in them (`shared/text-embeds.ts`), and taking those words out lets go of its record until an undo brings them back. From a slide's text it goes on the slide where there is room, from a board's note beside the note. An empty field says so in its placeholder ("@ for an artifact"), only where it works. Left without choosing, what was typed stays, at the caret. Not in spreadsheets, code, or one-line answers; in a comment "@" names people.
- **The search knows the whole Library** (`use-findable-artifacts.ts`): what the page has at hand, the device's index by name, and the meaning search. One whose name has the words typed is first and stays there while the rest arrive.
- **It keeps its own type:** set in large or centred words (a card, a question), what is shown reads as it does in its own page.
- **Documents, slides and boards** all hold embeds, and show the thing itself: never a text box that names it. Its size is dragged; on a slide or a board it is an object like any other, used in place after a double-click.
- **A graph follows its sheet,** also one that came in an Excel file. An Excel file read before Spectra kept its graphs is read again when it is next opened (`lenses/use-office-reading.ts`).
- **A copy is its own** (`use-copied-embeds.ts`): duplicating or pasting makes a new record, so changing or removing one leaves the other. Undoing a delete puts the same record back. The same holds for a question or a card that is duplicated, or deleted and brought back. A copy keeps an older version only for someone who can open where it was put, or who was sent that content (`carriedEmbed`, `convex/embedCopies.ts`).
- **Both ways:** the embed opens its source at the part shown, and the source's "Shown in" lists where it stands and jumps there (`goes-with.tsx`).
- **Kept on a computer:** where its contents can't be reached, the embed says whose computer it is on and how to see it (`kept-on-words.ts`), never a blank. Someone else is told only whose it is.
- **Not shared with the reader:** the embed says so without naming the artifact, and the page never keeps its name in its own content (`EMBEDDED`, `presentation/embed-object.ts`): readers get that content too. A public link gives only the place it stands in (`withoutEmbedded`, `shared/text-embeds.ts`). "Request access" is right there, in the text, on a slide or a board, and during a quiz.
- **Never as code:** titles, previews, search, the calendar and notices hold the words alone (`components/preview-text.ts`).
- **The frame:** the app's rounded corners and one quiet border. A bar holds the kind's icon and the artifact's name; under it is the artifact itself, as tall as what it shows. Nothing inside draws a second border: a flashcard, a slide or a question lies as paper on the kind's ground, and a sheet runs to the frame's edges. It looks the same in a reply and inside another artifact.
- **In a reply:** an embed stands where the reply put it, between its paragraphs (`show_work`, `displayPreferences.textAt`). Only one placed before that was kept follows the reply.
- **The face is the work, nothing else:** flashcards show the cards (turn and step), a quiz shows its questions to answer (a published quiz keeps answers as a private practice attempt and checks them at the end), a presentation shows its real slides, a visualisation runs. No editing tools or summaries on the face.
- **Options:** everything about the embed itself (open, edit here, show more or less, keep this version or follow the live work, remove) sits in one three-dots menu at the end of the bar.
- **Opening:** a click on the face opens the work in the Side. A double-click edits it inline where the type allows.
- **Stacking:** several works can share one card, a tab each (no folder here; that is the Library overview's). "Add another work here" in the menu opens the picker beside the card, and a reference dragged by its grip onto another joins it. "Give it a card of its own" splits one out again. The others ride in the node's `stack` attribute with their placement ids, so each is as placed, saved and seen by Spectra as any reference (`reference-stack.ts`).

## Exports and printing

What is exported or printed looks as it does in Spectra, in every format, and nothing is lost without a word.

- **One list everywhere** (`organization/export-dialog.tsx`): the artifact's menu, the Library, several chosen things and the tray. It offers only what makes sense for the type, best first (`files/export-plan.ts`). Print, Mod+P and a studio's own export entries make the same files at once (`files/export-now.ts`).
- **One renderer** (`files/paper.tsx`): the real components, drawn off screen in the light look, on pages of the artifact's own size. PDF, print and pictures all come from these pages. There is no second layout; a new block or type is drawn once. `/dev/exports` shows a small set of works holding everything, in every format (closed in production).
- **Read whole first** (`files/paper-load.ts`): content as it stands on the open page, pictures, embeds and what is inside them, and a still of whatever runs. What an embed shows, and its size, is read only through `embedPart` (`files/embed-part.ts`).
- **An embed becomes the thing itself** where the format has it: a sheet's range is a table, its graph a chart, an equation an equation, code styled text. Otherwise it is a sharp picture. In Anki, Moodle and QTI files it is a picture in the question or card; CSV, Quizlet and Kahoot hold only words, so it is left out and the note says how many. An SVG goes beside the PNG only when it holds no words, because Office sets words in the fonts of the computer it is opened on.
- **Fonts:** a PDF holds its own look. Word and PowerPoint files use Calibri, Georgia and Consolas in place of Spectra's fonts; a PowerPoint export says so.
- **What a file can't hold** is said in one plain line after the export, by name and number (`files/export-notes.ts`). A failure says why and what to do.
- **All on the person's device.** For Google Drive and OneDrive the server only asks the service for an address; the browser puts the file there itself.
- **The AI** exports and prints with `export_artifact`, a job on the person's open page. The reply holds a card that makes the file again from the artifact as it is when Save is pressed.

## Per-artifact notes

**Planner task.**

- A task is one thing by default: a title, an optional due time, notes, and done.
- Subtasks are optional. They are added only when they are meaningful.
- The AI must not explode a single task into a checklist.

**Calendar.** See [SHELL.md](SHELL.md#per-page-defaults).

**Agents (user-built).** Testing and training get a proper bench (later wave):

- run an agent against sample prompts;
- compare the outputs;
- adjust its instructions;
- save the cases as tests.

**All editors.**

- Empty, loading and problem states come from the kit.
- AI writing shows as AI light (see [MOTION.md](MOTION.md#spectra-writing-ai-light)).
- The field never covers content (see [LIFE.md](LIFE.md#in-editors)):
  - elements condense and dissolve;
  - drags leave wakes;
  - the margins come alive.
- Elements the user creates, moves or deletes behave as physical things:
  - a slide shape lifts when picked up and settles when dropped;
  - a deleted board node dissolves.
