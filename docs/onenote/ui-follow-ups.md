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
- Copied OneNote pictures use the family's existing bytes and get their own OneNote object. Tested on a scratch page alongside a separate pasted picture in `continuation-scratch-tools-light.png`.
- Clearing the last explicitly tracked text colour clears it in OneNote. Text from older boards that omitted run colours keeps its formatting until styled text is read into the board.
- Rich-text paste uses the rendered block height and accounts for the box border. Pan and zoom are remembered per browser tab for each board.
- A new OneNote subpage stays open as the Bridge assigns its native ID. See `continuation-subpage-1920.png` and `continuation-viewport-1920.png`.
- Dark pen strokes use RGB inversion on the dark canvas and in thumbnails. Ink on printouts keeps its source colours. See `continuation-scratch-tools-dark.png`.
- Native file cards show the attachment name and its OneNote status. See `continuation-attachment-1920.png`.
- Lasso select (L, or the Lasso tool; works on read-only boards). Ink is picked stroke by stroke and the picked strokes become their own drawing, so a few handwritten words can be moved out of a larger drawing. Several selected objects (lasso, marquee or Shift) move, delete and resize together from a group frame; clicking one member of a selection without moving selects it alone.
- Pen: the live stroke draws imperatively with coalesced and predicted points, pen strokes with pressure render as filled pressure outlines, touch pans once a pen has been seen (palm rejection), and the pen's eraser end erases.
- Ink is coloured against the paper under each stroke: strokes on a printout keep their colours in dark mode, the rest adapt.
- The format bar flips below a text box when there is no room above it.
- An empty board invites writing, drawing or a note.
- Page thumbnails keep printouts when sampling many objects.
- Draft excerpts read as plain words, without Markdown or picture markers.
- Moving and resizing re-render only the objects that changed.
- The assistant sizes text to its longest word, keeps adding to a page it just added, and makes boards more visual with handwriting.

## Still open

| Where | Follow-up | Why | Screenshot |
| --- | --- | --- | --- |
| Side panel and page rail | Restore the last workspace layout and rail state at the same viewport size. Give the phone layout its own defaults. | Reloading can change how much canvas is visible. | `qa-spectra-390-light.png` |
| Native files and recordings | Design how to open attachments and recordings, including an action to open the source OneNote page when the bytes are unavailable. | The Bridge read seven attachments in a real read-only family and received names without file bytes. | `continuation-attachment-1920.png` |
| Local drafts | Let several drafts be reviewed and removed together. | Reviewing drafts one at a time is slow. | `qa-fast-after.png` |
| Highlighter swatches | Show the editor's highlight as the same soft wash the stored text uses. | While editing, the highlight is full strength; after editing, it is a 45% wash. | `rt7.png` |
| Board composer in the side panel | Decide how opening another board and returning to this one should restore the corresponding thread. | The library and the open board share a composer. Its current target is hard to read while moving between them. | `continuation-ai-approval-1920.png` |
