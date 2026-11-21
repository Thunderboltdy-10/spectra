/** Where a page opens: its content in frame, read from the top like paper. */

export type ViewBox = { left: number; top: number; right: number; bottom: number };
export type View = { x: number; y: number; zoom: number };

const MARGIN = 48;

/**
 * The view a page opens at. Content fits the width (never enlarged past
 * 100%, never shrunk below a readable 35%), centred across and starting at
 * its top, the way a notebook page is read. An empty page opens at the origin.
 */
export function openingView(content: ViewBox | undefined, canvas: { width: number; height: number }): View {
  if (!content) return { x: 0, y: 0, zoom: 1 };
  const width = Math.max(1, content.right - content.left);
  const fit = (canvas.width - MARGIN * 2) / width;
  const zoom = Math.min(1, Math.max(0.35, Math.round(fit * 100) / 100));
  const span = canvas.width / zoom;
  return {
    zoom,
    x: content.left - Math.max(MARGIN / zoom, (span - width) / 2),
    y: content.top - MARGIN / zoom,
  };
}

/** True when a saved view is the untouched default: nobody chose it. */
export function isDefaultView(view: View) {
  return view.x === 0 && view.y === 0 && view.zoom === 1;
}
