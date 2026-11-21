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

## Still open

| Where | Follow-up | Why | Screenshot |
| --- | --- | --- | --- |
| Whiteboard text controls in the side panel | Position the floating format bar within the canvas, choosing the side with space when a text box is near an edge. | Wrapping helps narrow panels, but the toolbar's position still follows the text box. | `qa-fast-after.png` |
| Whiteboard pen and highlighter | Render completed ink against the paper under each stroke. Add a freehand lasso with clear add and subtract gestures. | A drawing can group strokes from both the white printout and the dark board. A single colour choice for the drawing can make one of those strokes hard to see. | `continuation-maths-1920-dark.png` |
| Side panel and page rail | Restore the last workspace layout and rail state at the same viewport size. Give the phone layout its own defaults. | Reloading can change how much canvas is visible. | `qa-spectra-390-light.png` |
| Page and work-card previews | Keep printouts in the thumbnail sample when a page contains many objects. | Evenly sampling everything can drop a printout while keeping the ink written on it. | `qa-native-thumbnails-1440-dark.png` |
| Native files and recordings | Design how to open attachments and recordings, including an action to open the source OneNote page when the bytes are unavailable. | The Bridge read seven attachments in a real read-only family and received names without file bytes. | `continuation-attachment-1920.png` |
| Local drafts | Show draft excerpts with the board's formatting, without picture placeholders, and let several drafts be reviewed and removed together. | Markdown and image markers make a draft harder to identify. | `qa-fast-after.png` |
| Empty board | Give an empty board a short invitation to add a note, paste or draw. | A blank canvas says nothing about where to start. | `paste1.png` |
| Highlighter swatches | Show the editor's highlight as the same soft wash the stored text uses. | While editing, the highlight is full strength; after editing, it is a 45% wash. | `rt7.png` |
| Board composer in the side panel | Decide how opening another board and returning to this one should restore the corresponding thread. | The library and the open board share a composer. Its current target is hard to read while moving between them. | `continuation-ai-approval-1920.png` |
