# The Library

The Library is everything the user has made, filed where they put it. It is one place with one loop: the top,
spaces, folders inside them and the work in each. Everything opens inside it and Back returns the way the reader
came. There is no separate space page.

## Spaces are places

- A space is a special folder in the Library. Opening one keeps the reader in the Library: the URL is
  `/library?workspaceId=<id>` (and `&nodeId=<folder>` inside it), and the old `/workspace/<id>` redirects there.
- Nothing stands over the contents: no title and no description. The path in the bar and the tab already say where
  this is, so a place opens straight onto what is in it, as a file explorer does. Screen readers still get a heading.
- What only this place offers sits in the bar (`pages/library-place.tsx`): the people in a space beside its path,
  and the rest first in the bar's menu (Threads, space settings, export, delete, or Open in School for a class).
- What is already there becomes a space in one gesture (`organization/make-workspace.ts`): dragged onto "New
  space" (in the strip of places that rises during a drag, or among the spaces' covers), or with "Make it a
  space" in its menu. One folder turns into it where it is; artifacts, several things or a synced folder go inside
  a new one. The notice offers Undo.
- Syncing is said on the folder it is about, never on a line over the contents.
- The tab names the place it shows. Moving to another place retargets the tab rather than opening a new one, unless
  that place is already open in another tab, which is then brought forward.
- Folders never change the view. A space opened from the list opens as a list, and from Cards as cards.

## One page, two ways to draw it

The Library works like a file explorer. Everything stays where it is when the view changes: the same bar, the same
sidebar, the same sections in the same order. Only how things are drawn changes, and the choice is remembered on this
device (`spectra.library.view`).

- **The bar** sits on top, in line with the row of the panel beside it: back, forward, the path, search, Cards or List,
  New, Add and one menu. The contents start right under it. When it gets narrow the path keeps its room: search folds to
  its icon first (a press opens it), then Cards or List moves into the menu, then New and Add drop their words. On a
  phone the bar holds the place's name, search, one + for both New and Add, and the menu.
- **The side** has its own section below.
- **The menu** (`SurfaceMoreMenu`) holds the rest: card size, what to show, where it is from, Pick several, and the
  order in the list. An order of the reader's own puts a dot on it.
- **A filter that is on stands in the bar** (`SurfaceFilter`): which kinds are shown or which source, its choices behind its
  name, and a cross that takes it off in one press. It stays however narrow the bar is, as its sign and its cross
  under 600px. Without a filter there is no button.
  Tasks start out of sight, which is no filter. Code projects and Visuals are two kinds here, though both are kept as code.
- **The sections** (`list-sections.ts` for the list, `library-shelf.tsx` for Cards) at the top are In progress,
  Spaces, Folders, then artifacts under headings a person would say out loud (Today, Yesterday, Earlier this week,
  then month names). Inside a place: its works, its folders, its artifacts. More arrives as the reader scrolls.
- Recent, Favorites, Shared and search results follow the chosen view. New from one of them starts at the top of
  where the reader is; in Works it starts a work, and in Spaces a space.

**Search** understands what is typed (`library-index/understand.ts`), the same way in the Library's box and in Ctrl+K:

- **Kinds** ("slides", "pdf", "quiz"), **days** ("yesterday", "last week", "May", "12 May", "3 days ago"), **spaces and works by name**,
  and all of it together: "physics slides last week". Several kinds, or several days, are any of them; a kind, days and a
  place are all of them at once. A month or weekday is the latest that has begun. Days go by when a thing was last edited.
- **What it understood turns into small labels in the box** once the phrase is finished: a space after it, or a pause. A press takes
  a label out. Backspace in front of the words gives the last one back as words, and then it stays words. The rest is
  searched as words. Ctrl+K, which also takes requests, leaves the text alone and says it over the results.
- **A thing simply called what was typed is always found**, whatever the words were taken to mean: "quiz prep" finds that document, and "May"
  shows "May exams" before what was edited in May. A kind that is hidden shows once it is asked for by name.
- A work that is named stands above the artifacts in it, with Open the work.
- It reads every language Spectra checks writing in, all at once, with no accents needed (`search-words.ts`). It runs on the device over the Library
  index as someone types; a device without the whole index asks for names and recent things and keeps those that fit.

**Cards** show things as they look, and no two kinds look alike. Small, Medium and Large set their size.

- **An artifact** is a sheet of paper with its own face (`WorkCardBody`).
- **A folder** is a pocket with the tops of up to two artifacts showing. Every folder is the same colour; one a person
  chose shows on its small icon.
- **A work** is a sleeve tinted by what it holds, with two tops showing ([WORK.md](../product/WORK.md)).
- **A space** is a small cover, all of it in the space's colour, with its subject engraved on it
  (`workspace-motif.tsx`: sine curves for Maths, supply and demand for Economics). The name's own words choose it first
  (`shared/workspace-motifs.ts`), then what the name means, compared once with what each engraving is for
  (`convex/workspaceMotifs.ts`), already picked when making or editing it, and any other can be picked instead. A name that says nothing gets
  a rosette of its own. Its foot counts what is inside by kind; the contents themselves never show.
- **A proposal** is the same card with a dashed edge and "Suggested" on it, among the rest ([PROPOSALS.md](../product/PROPOSALS.md)).

One top takes the whole width; two share it.

**Order.** Last edited first, or by name or size. Last edited means someone changed what it says: opening something,
filling in its ids or bringing it in is not an edit (`shared/work-edit.ts`). What was brought in keeps its file's own
date, and stands last when that isn't known. Size is kept on the row (`convex/nodeSize.ts`).

**Where a folder comes from** is on its From mark, by the path. What syncs it, how far it got and what was left out open
from there; nothing about it stands above the list or pushes it down. The bar with the counts is always at the foot of
the page, however few things there are.

**The list** is for scanning and arranging: rows of 42 px with Name, Location, From, Type and Changed. It can be sorted,
filtered, dragged, renamed in place and picked from. Resting on a row lifts its card beside it (`row-peek.tsx`): 450 ms
for the first, at once for the next, and gone with any scroll, press, key or drag.

A folder, a space and a work are different things. The **?** beside the path says how, with a picture of each
(`onboarding/kinds.tsx`), and so does Setup.

## Folders

Folders are the only way to group things (`folder-cards.tsx`, `new-folder.ts`), and they look and work as they always
have: a kraft folder with the tops of its newest things over its edge, named, and its own name on the front. A press goes into it.
Resting on it lays its contents beside it, a list the pointer can move onto to open any of them. There is no second
look and nothing on a shelf is gathered into a folder on its own: works show as works wherever they are listed.

- **Making one:** drop a card on another, which says "New folder". The folder is made where the card dropped on lives,
  both move into it, its suggested name (`shared/folder-name.ts`: the words the names share) is ready to type over, and
  the toast has Undo (`orgTree.folderOf`, `undoFolderOf`). Dropping never makes a work, and letting go on nothing does
  nothing.
- **From the computer:** files and whole folders dropped on the Library come in where they land. A folder keeps its own
  folders and names, and hidden system files are left out (`file-drop.ts`).

Folders replaced stacks, which only grouped how works showed. `orgTreeIntegrity:stacksToFolders` turned each one into a
folder where its newest item lived; items from elsewhere stayed there and show in it as references.

## The tray

Picking comes before deciding (`tray/`). Ctrl or Shift, a box dragged over empty shelf, **Add to tray**, a drag onto the
tray, **Pick all** in the finder and the assistant all add to it.

- It stays through folders, search, Home and a reload. Only taking things out or clearing it empties it.
- It offers Open side by side, Make a work, Move and Share, then **More**. Each covers everything picked. One that a
  picked item can't take is dimmed and says which item and why (`tray-model.ts`).
- While something is dragged, the tray lights up as a place to drop. Holding it over a folder opens the folder. An
  artifact let go on the page open beside the Library is shown in it ([EDITORS.md](EDITORS.md#embeds)), and near that
  page's edge opens beside it, from the list and from the cards alike.
- A right click shows a handful of likely actions, then **More** (`more` in the App Map).

## A class

A ManageBac class's space has a page of its own (`class-shelf.tsx`): its To do first, then its works and artifacts, then
Shared in this class (`docs/workspace/11-sharing.md`). It wears the class's ink.

## The path

- The path starts with a home icon (the Library), then each place on the way down. The one you are in is underlined.
- Every step is a way back and a place to drop things.
- Recent and Trash appear as a last, unclickable step.
- The path runs through a space like any folder; stepping above it leaves the space.

## The side

One sidebar beside whatever the Library shows: a folder, a work, or an artifact on its own (`library-side.tsx`).

- On top: Library, Recent, Favorites, Shared, Works and Spaces, dragged into any order (kept in the person's
  preferences). Then the places, each opening onto its folders and artifacts, and Trash at the foot.
- It is drawn once and stays. The page only tells it where the person is, so going from one place to another reads
  nothing again. Its button is always first in the row of tabs, and its folds, its width and how far it is scrolled are
  the same everywhere.
- Only the person unfolds a place; opening something unfolds nothing. What is unfolded is kept on the device. A place
  folded away is marked on the closest folder in sight that holds it.
- An artifact pressed opens beside the page. With one already open in full, it takes that one's place, in full.
- On a page too narrow for both, it is drawn over the page, only when asked for.
- It needs 720px beside a page and 900px beside an open artifact. Beside a chat in ChatGPT or Claude it starts closed,
  unless the person keeps it open.

## Costs

The Library can hold thousands of items. Lists are virtualised, children are read a page at a time, and card faces
are read only when a card comes near the screen, a few at a time, and kept while the work is unchanged.
