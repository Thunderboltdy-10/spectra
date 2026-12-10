/**
 * While something is dragged over a document, holding it near the top or
 * bottom of the page scrolls the page, faster the closer it gets to the edge.
 * The loop runs only while the pointer sits in an edge band and drag events
 * keep arriving; it stops on drop, on dragend, or when they fall silent.
 */

/** How far into (and just past) an edge the band reaches, in pixels. */
export const EDGE_BAND = 72;
const OUTSIDE_REACH = 48;
const MAX_STEP = 22;
/** Drag events arrive about every 50 ms while the pointer is held still. */
export const SILENCE_MS = 220;

/** Pixels to scroll this frame: negative up, positive down, 0 outside the bands. */
export function edgeScrollStep(pointerY: number, top: number, bottom: number) {
  if (bottom - top < EDGE_BAND * 3) return 0;
  if (pointerY < top - OUTSIDE_REACH || pointerY > bottom + OUTSIDE_REACH) return 0;
  const intoTop = top + EDGE_BAND - pointerY;
  if (intoTop > 0) return -Math.ceil(MAX_STEP * Math.min(1, intoTop / EDGE_BAND) ** 2);
  const intoBottom = pointerY - (bottom - EDGE_BAND);
  if (intoBottom > 0) return Math.ceil(MAX_STEP * Math.min(1, intoBottom / EDGE_BAND) ** 2);
  return 0;
}

export function scrollingAncestor(element: Element | null): HTMLElement | null {
  for (let node = element?.parentElement ?? null; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if ((overflow === "auto" || overflow === "scroll" || overflow === "overlay") && node.scrollHeight > node.clientHeight) return node;
  }
  const root = document.scrollingElement;
  return root instanceof HTMLElement && root.scrollHeight > root.clientHeight ? root : null;
}

type Clock = { now: () => number; frame: (run: () => void) => number; cancel: (id: number) => void };
const browserClock: Clock = {
  now: () => performance.now(),
  frame: (run) => requestAnimationFrame(run),
  cancel: (id) => cancelAnimationFrame(id),
};

/** Follows drags over `editor`'s page; returns the cleanup. */
export function followDragEdges(editor: HTMLElement, clock: Clock = browserClock) {
  const doc = editor.ownerDocument;
  let scroller: HTMLElement | null = null;
  let pointerY = 0;
  let pointerX = 0;
  let lastHeard = 0;
  let frame: number | null = null;

  const stop = () => {
    if (frame !== null) clock.cancel(frame);
    frame = null;
    scroller = null;
  };
  const tick = () => {
    frame = null;
    if (!scroller || clock.now() - lastHeard > SILENCE_MS) return stop();
    const box = scroller === doc.scrollingElement ? { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth } : scroller.getBoundingClientRect();
    if (pointerX < box.left || pointerX > box.right) return stop();
    const step = edgeScrollStep(pointerY, box.top, box.bottom);
    if (!step) return stop();
    const before = scroller.scrollTop;
    scroller.scrollTop += step;
    // At the very top or bottom there is nowhere left to go.
    if (scroller.scrollTop === before) return stop();
    frame = clock.frame(tick);
  };
  const onDragOver = (event: DragEvent) => {
    pointerY = event.clientY;
    pointerX = event.clientX;
    lastHeard = clock.now();
    if (frame !== null) return;
    scroller ??= scrollingAncestor(editor);
    if (!scroller) return;
    const box = scroller === doc.scrollingElement ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
    if (!edgeScrollStep(pointerY, box.top, box.bottom)) {
      scroller = null;
      return;
    }
    frame = clock.frame(tick);
  };
  // Only drags that reach this document's page count: over it, or held just past its edge.
  const near = (event: DragEvent) => {
    const page = scroller ?? scrollingAncestor(editor);
    if (!page) return false;
    const box = page.getBoundingClientRect();
    return event.clientX >= box.left && event.clientX <= box.right && editor.isConnected;
  };
  const listen = (event: DragEvent) => {
    if (near(event)) onDragOver(event);
  };
  doc.addEventListener("dragover", listen, true);
  doc.addEventListener("drop", stop, true);
  doc.addEventListener("dragend", stop, true);
  return () => {
    stop();
    doc.removeEventListener("dragover", listen, true);
    doc.removeEventListener("drop", stop, true);
    doc.removeEventListener("dragend", stop, true);
  };
}
