# OneNote whiteboard follow-ups

Screenshot filenames refer to the local captures in `.spectra-local/onenote-private/`.

## Done since the last list

- The overview map can be hidden from View, and the choice is remembered on this device.
- The Object details side panel is gone. Its controls are now in the selection bar: fill, border, layer, connector label and reverse, and the work an embed shows. Connector labels are typed in place on the line.
- Board text has the document's format bar: headings, colour, highlight, maths (`$…$` becomes an equation), checklists, links and code. Underline, colour and highlight are written to OneNote and read back from it.
- Pasting onto a board keeps the formatting of copied text from documents and pages. Pasted pictures are written to OneNote and adopted back on readback. A second paste at the same spot steps clear of the first. Copying a note gives other apps its words rather than its Markdown.
- A copy or duplicate of a OneNote object is a new object. It no longer shares the original's OneNote id, which would have made both write to one object.
- Moving objects: a 3 px dead zone so a click never nudges, objects lift with a shadow and the handles hide while carried, guides stay, and Alt moves freely.
- The assistant can move and resize objects (`move` with `near`, `to`, `by` and `size`), as a person does by dragging.

## Still open

| Where | Follow-up | Why | Screenshot |
| --- | --- | --- | --- |
| Whiteboard text controls in the side panel | Position the floating format bar within the canvas, choosing the side with space when a text box is near an edge. | Wrapping helps narrow panels, but the toolbar's position still follows the text box. | `qa-fast-after.png` |
| Whiteboard pen and highlighter | Render completed ink against the paper under each stroke. Add a freehand lasso with clear add and subtract gestures. | A drawing can group strokes from both the white printout and the dark board, so one colour adjustment for its whole box can make one of those strokes hard to see. | `qa-spectra-1440-dark.png` |
| Side panel and page rail | Restore the last workspace layout and rail state at the same viewport size. Give the phone layout its own defaults. | Reloading can change how much canvas is visible. | `qa-spectra-390-light.png` |
| Page and work-card previews | Keep printouts in the thumbnail sample when a page contains many objects. | Evenly sampling everything can drop a printout while keeping the ink written on it. | `qa-native-thumbnails-1440-dark.png` |
| Local drafts | Show draft excerpts with the board's formatting, without picture placeholders, and let several drafts be reviewed and removed together. | Markdown and image markers make a draft harder to identify. | `qa-fast-after.png` |
| Empty board | Give an empty board a short invitation to add a note, paste or draw. | A blank canvas says nothing about where to start. | `paste1.png` |
| Highlighter swatches | Show the editor's highlight as the same soft wash the stored text uses. | While editing, the highlight is full strength; after editing, it is a 45% wash. | `rt7.png` |
| Pasted text size | Size pasted rich text by its rendered height (headings and lists are taller than the estimate). | A pasted heading with a list can clip its last line until the note is resized. | `paste2.png` |
| Copies of OneNote pictures | Write a duplicated OneNote picture to OneNote as a new picture, using the bytes OneNote already holds. | A copy now keeps its picture in Spectra but is not written back, because it has no Spectra upload to send. | — |
| Colour removed from a paragraph | Clear OneNote's colour when the only run style in a paragraph is removed in Spectra. | Older boards stored Markdown with no run tags, so that text counts as unchanged (to avoid rewriting every paragraph) and OneNote keeps the colour. | — |
