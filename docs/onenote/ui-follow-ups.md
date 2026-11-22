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
- Dark pen strokes lighten on the dark canvas and in thumbnails, keeping their hue. Ink on printouts keeps its source colours. See `run2-ai-water-ink-dark.png`.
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
- An AI edit preserves the board's existing stacking order. If a batch removes a drawing or page and another edit in the batch fails, Spectra keeps the original board.
- The AI's animation no longer feeds the whiteboard's draft save. See `run8-ai-shared-diagram-canvas.png` and `run9-ai-shared-diagram-canvas.png` for the same scenario before and after the fix.
- A pressure-emulated pen stroke overlapped the AI's drawing in the same browser frame. The two tabs, a reload, and OneNote kept the pen stroke and all eight AI strokes. The AI samples either side of a sharp turn so the ink keeps the corner after native sync. See `run15-ai-pen-during-1920.png` and `run15-ai-crisp-canvas.png`.
- Approval for removing a page includes pages just added in the live board. Denying approval preserves the page. See `run8-live-page-approval-question.png` and `run8-live-page-approval-denied.png`.
- Attachments without a download show **Open in OneNote** when the paired Bridge can open the source page. Older Bridges keep the attachment label. See `run2-attachment-before-open.png`.
- Text highlights use the same 45% wash in a field and on the saved board. See `run15-highlight-edit-before.png` and `run15-highlight-edit-after.png`.

## Still open

| Where | Follow-up | Why | Screenshot |
| --- | --- | --- | --- |
| Side panel and page rail | Restore the last workspace layout and rail state at the same viewport size. Give the phone layout its own defaults. | A deliberately collapsed page rail reopened after reload at 1920 × 1080. | `run15-rail-collapsed-1920.png`, `run15-rail-reloaded-1920.png`, `run15-workspace-390.png` |
| Native files and recordings | Design how attachments and recordings with available bytes are previewed and played in the board. | A native recording card opened the exact source page. Its export carried a reference without audio bytes, so the card needs **Open in OneNote** in that case. | `run15-audio-card-1920.png` |
| Local drafts | Let several drafts be reviewed and removed together. | Reviewing drafts one at a time is slow. | `qa-fast-after.png` |
| Board composer in the side panel | Decide how opening another board and returning to this one should restore the corresponding thread. | The library and the open board share a composer. Its current target is hard to read while moving between them. | `continuation-ai-approval-1920.png` |
| AI lessons and floating replies | Reserve room for the composer when fitting newly written content. Keep enough space for users to read the reply and see the full diagram. | The reply can cover an arrow or a display equation on the board. | `run2-ai-fractions-verified.png`, `run2-ai-water-native.png` |
| Physical pen | Compare pressure, stroke ends, palm rejection, and the pen eraser with OneNote on Windows pen hardware. | Windows reported no ready digitizer. Browser emulation verified the input and collaboration paths. | `run15-ai-pen-during-1920.png` |
| Object rotation | Add a rotation control and define how rotated objects should be represented in OneNote. | The board renders stored rotations. The selection bar offers no way to rotate a picture. | `run2-rotation-controls.png` |
