# OneNote whiteboard follow-ups

Screenshot filenames refer to the local captures in `.spectra-local/onenote-private/`.

| Where | Follow-up | Why | Screenshot |
| --- | --- | --- | --- |
| Whiteboard text controls in the side panel | Position the floating format bar within the canvas, choosing the side with space when a text box is near an edge. | Wrapping helps narrow panels, but the toolbar's position still follows the text box. OneNote keeps its formatting controls reachable when a note is near an edge. | `qa-fast-after.png`, `qa-onenote-before.png` |
| Board overview and canvas | Give the overview a collapse control and keep it clear of objects the user is manipulating. | The fixed corner can cover a note or a resize handle. | `qa-spectra-1440-light.png` |
| Whiteboard pen and highlighter | Render completed ink against the paper under each stroke. Add a freehand lasso with clear add and subtract gestures. | A drawing can group strokes from both the white printout and the dark board. A single colour adjustment for its entire bounding box can make one of those strokes hard to see. | `qa-spectra-1440-dark.png`, `qa-onenote-before.png` |
| Side panel and page rail | Restore the last workspace layout and rail state at the same viewport size. Give the phone layout its own defaults. | Reloading can change the amount of canvas visible. Restoring a desktop-width panel on a phone would take space away from the page. | `qa-spectra-1440-light.png`, `qa-spectra-390-light.png` |
| Page and work-card previews | Keep printouts in the thumbnail sample when a page contains many objects. | Evenly sampling everything can drop a printout while keeping the ink written on it. | `qa-native-thumbnails-1440-dark.png` shows a printout-heavy rail. |
| Local drafts | Make excerpts use the board’s text formatting, omit picture placeholder text, and offer a way to review and remove several retained drafts together. | Markdown and image markers make a draft harder to identify. Reviewing related drafts together would help people decide which ones to keep. | `qa-fast-after.png` shows the board text to compare against. |
