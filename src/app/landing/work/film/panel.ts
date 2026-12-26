/*
 * The panel the story stands on: one large shape with a corner cut out for
 * the words and another for the way in, both with soft inside corners. The
 * score gives it new edges for each scene and it flows from one to the next.
 */

export type Cut = { x0: number; y0: number; x1: number; y1: number; lw: number; lh: number; rw: number; rh: number };
type Corner = readonly [x: number, y: number];

const round = (value: number) => Math.round(value * 10) / 10;

/** A path through the corners, each rounded as far as its shorter side allows. */
function soft(corners: Corner[], radius: number) {
  let path = "";
  corners.forEach(([x, y], index) => {
    const [ax, ay] = corners[(index + corners.length - 1) % corners.length]!;
    const [bx, by] = corners[(index + 1) % corners.length]!;
    const before = Math.hypot(x - ax, y - ay);
    const after = Math.hypot(bx - x, by - y);
    const r = Math.min(radius, before / 2, after / 2);
    const from = before ? r / before : 0;
    const to = after ? r / after : 0;
    path += `${index ? "L" : "M"}${round(x + (ax - x) * from)} ${round(y + (ay - y) * from)}`;
    const turn = (x - ax) * (by - y) - (y - ay) * (bx - x) > 0 ? 1 : 0;
    path += `A${round(r)} ${round(r)} 0 0 ${turn} ${round(x + (bx - x) * to)} ${round(y + (by - y) * to)}`;
  });
  return `${path}Z`;
}

export function panelPath({ x0, y0, x1, y1, lw, lh, rw, rh }: Cut, radius: number) {
  const left: Corner[] = lw > 1 ? [[x0, y0 + lh], [x0 + lw, y0 + lh], [x0 + lw, y0]] : [[x0, y0]];
  const right: Corner[] = rw > 1 ? [[x1 - rw, y0], [x1 - rw, y0 + rh], [x1, y0 + rh]] : [[x1, y0]];
  return soft([...left, ...right, [x1, y1], [x0, y1]], radius);
}
