import type { SubjectId } from "./film/subjects";
import { AXIS, E0, E1, LINE, SELLERS } from "./film/diagram";

/*
 * The figure of each subject, drawn on the whiteboard and then set into the
 * draft. All three are built from the same marks, so the score draws them the
 * same way: what is there first, the first dot, the line that arrives, the
 * second dot, and the two areas the friends name.
 */

const at = (value: number) => value.toFixed(1);
type FigureProps = { done: boolean };
const marker = (done: boolean) => (name: string) => (done ? {} : { "data-k": `fill-${name}` });

function TaxDiagram({ done }: FigureProps) {
  const width = E1.x - AXIS.left;
  const fill = marker(done);
  return (
    <>
      <g className="wk-diagram-areas">
        <rect {...fill("first")} className="wk-area-a" x={AXIS.left} y={at(E1.y)} width={at(width)} height={at(E0.y - E1.y)} />
        <rect {...fill("second")} className="wk-area-b" data-down="" x={AXIS.left} y={at(E0.y)} width={at(width)} height={at(SELLERS - E0.y)} />
      </g>
      <g className="wk-diagram-guides" {...fill("guides")}>
        <path d={`M${AXIS.left} ${at(E1.y)} H${at(E1.x)} V${AXIS.bottom}`} />
        <path d={`M${AXIS.left} ${at(E0.y)} H${at(E0.x)}`} />
        <path d={`M${AXIS.left} ${at(SELLERS)} H${at(E1.x)}`} />
      </g>
      <path className="wk-diagram-axis" d={`M${AXIS.left} ${AXIS.top} V${AXIS.bottom} H${AXIS.right}`} />
      <path className="wk-line-blue" d={LINE.demand} />
      <path className="wk-line-green" d={LINE.supply} />
      <g {...fill("arrives")} data-how="slide">
        <path className="wk-line-red" d={LINE.taxed} />
      </g>
      <g className="wk-diagram-names" {...fill("names")}>
        <text x={LINE.ends.demand[0]} y={LINE.ends.demand[1]}>Demand</text>
        <text x={LINE.ends.supply[0]} y={LINE.ends.supply[1]}>Supply</text>
        <text x={AXIS.left} y={AXIS.top - 18} textAnchor="middle">Price</text>
        <text x={AXIS.right} y={AXIS.bottom + 40} textAnchor="end">Litres sold</text>
      </g>
      <text className="wk-ink-red" {...fill("arrived")} x={LINE.ends.taxed[0]} y={LINE.ends.taxed[1]}>Supply with the tax</text>
      <circle className="wk-dot" {...fill("dot-a")} cx={at(E0.x)} cy={at(E0.y)} r="9" />
      <circle className="wk-dot" {...fill("dot-b")} cx={at(E1.x)} cy={at(E1.y)} r="9" />
      {done ? (
        <g className="wk-diagram-said">
          <text x={130} y={(E1.y + E0.y) / 2 + 9}>Paid by buyers</text>
          <text x={130} y={(E0.y + SELLERS) / 2 + 8}>Paid by sellers</text>
        </g>
      ) : null}
    </>
  );
}

/* Rate of reaction at six temperatures: up to a peak near 40 °C, then a steep fall. */
const warm = (celsius: number) => AXIS.left + celsius * 12.4;
const rate = (value: number) => AXIS.bottom - value * 74;
const READ = [[10, 0.9], [20, 1.9], [30, 3.7], [40, 5.2], [50, 2.3], [60, 0.1]] as const;
const PEAK = warm(40);
const CURVE = `M${warm(4)} ${rate(0.5)} C${warm(14)} ${rate(1.2)} ${warm(22)} ${rate(2)} ${warm(30)} ${rate(3.7)} S${warm(37)} ${rate(5.3)} ${warm(40)} ${rate(5.2)} S${warm(47)} ${rate(3.2)} ${warm(50)} ${rate(2.3)} S${warm(56)} ${rate(0.2)} ${warm(62)} ${rate(0.05)}`;

function RateGraph({ done }: FigureProps) {
  const fill = marker(done);
  const points = (from: number, to: number) => READ.slice(from, to).map(([celsius, value]) => <circle key={celsius} cx={at(warm(celsius))} cy={at(rate(value))} r="10" />);
  return (
    <>
      <g className="wk-diagram-areas">
        <rect {...fill("first")} className="wk-area-b" x={AXIS.left} y={AXIS.top} width={at(PEAK - AXIS.left)} height={AXIS.bottom - AXIS.top} />
        <rect {...fill("second")} className="wk-area-a" x={at(PEAK)} y={AXIS.top} width={at(AXIS.right - PEAK)} height={AXIS.bottom - AXIS.top} />
      </g>
      <g className="wk-diagram-guides" {...fill("guides")}>
        <path d={`M${at(PEAK)} ${AXIS.top} V${AXIS.bottom}`} />
      </g>
      <path className="wk-diagram-axis" d={`M${AXIS.left} ${AXIS.top} V${AXIS.bottom} H${AXIS.right}`} />
      <g className="wk-diagram-names" {...fill("names")}>
        {READ.map(([celsius]) => <text key={celsius} x={at(warm(celsius))} y={AXIS.bottom + 34} textAnchor="middle">{celsius}</text>)}
        <text x={AXIS.right} y={AXIS.bottom + 34} textAnchor="end">°C</text>
        <text x={AXIS.left} y={AXIS.top - 18} textAnchor="middle">Speed</text>
      </g>
      <g {...fill("arrives")} data-how="draw">
        <path className="wk-line-green" pathLength={1} d={CURVE} />
      </g>
      <text className="wk-ink-red" {...fill("arrived")} x={at(PEAK + 14)} y={at(rate(5.2) - 14)}>Fastest at 40 °C</text>
      <g className="wk-dot" {...fill("dot-a")}>{points(0, 3)}</g>
      <g className="wk-dot" {...fill("dot-b")}>{points(3, 6)}</g>
      {done ? (
        <g className="wk-diagram-said">
          <text x={AXIS.left + 24} y={AXIS.top + 44}>Molecules move faster</text>
          <text x={at(PEAK + 122)} y={AXIS.top + 44}>It loses its shape</text>
        </g>
      ) : null}
    </>
  );
}

function Card({ x, y, tone, lines }: { x: number; y: number; tone: string; lines: [string, string?] }) {
  return (
    <g className="wk-node" data-tone={tone}>
      <rect x={x} y={y} width="272" height="96" rx="16" />
      <text x={x + 136} y={y + (lines[1] ? 42 : 57)} textAnchor="middle">
        {lines[0]}
        {lines[1] ? <tspan x={x + 136} dy="31">{lines[1]}</tspan> : null}
      </text>
    </g>
  );
}

function CauseMap({ done }: FigureProps) {
  const fill = marker(done);
  return (
    <>
      <g className="wk-diagram-areas">
        <rect {...fill("first")} className="wk-area-a" x="24" y="32" width="352" height="344" rx="26" />
        <rect {...fill("second")} className="wk-area-c" x="624" y="32" width="352" height="344" rx="26" />
      </g>
      <g {...fill("names")}>
        <Card x={64} y={112} tone="orange" lines={["The war was paid for", "with loans"]} />
        <Card x={64} y={244} tone="red" lines={["Reparations", "from 1921"]} />
      </g>
      <g className="wk-dot-group" {...fill("dot-a")}>
        <Card x={664} y={112} tone="violet" lines={["French troops", "enter the Ruhr"]} />
        <Card x={664} y={244} tone="blue" lines={["Strikers are paid", "with new money"]} />
      </g>
      <g {...fill("arrives")} data-how="draw" className="wk-links">
        <path pathLength={1} d="M200 344 C200 440 260 500 356 512" />
        <path pathLength={1} d="M340 160 C440 190 470 330 478 452" />
        <path pathLength={1} d="M800 344 C800 440 740 500 644 512" />
        <path pathLength={1} d="M660 160 C560 190 530 330 522 452" />
      </g>
      <g className="wk-links wk-links-ends" {...fill("arrived")}>
        <path d="M338 499 L360 513 L336 522" />
        <path d="M465 434 L479 456 L490 433" />
        <path d="M662 499 L640 513 L664 522" />
        <path d="M535 434 L521 456 L510 433" />
      </g>
      <g className="wk-dot-group" {...fill("dot-b")}>
        <Card x={364} y={464} tone="green" lines={["Money loses", "its value"]} />
      </g>
      <g {...fill("guides")} />
      {done ? (
        <g className="wk-diagram-said">
          <text x="64" y="84">Before 1923</text>
          <text x="664" y="84">In 1923</text>
        </g>
      ) : null}
    </>
  );
}

const FIGURES = { economics: TaxDiagram, biology: RateGraph, history: CauseMap } satisfies Record<SubjectId, unknown>;

/** The stage draws it through its `data-k` marks; `done` is the finished figure. */
export function Figure({ of, done = false }: { of: SubjectId; done?: boolean }) {
  const Drawn = FIGURES[of];
  return (
    <svg className="wk-diagram" data-done={done || undefined} data-figure={of} viewBox="0 0 1000 640" aria-hidden>
      <Drawn done={done} />
    </svg>
  );
}

/* ---- The small pictures on the papers ----------------------------------- */

const CANS = [60, 142, 224, 306, 388, 470, 552];

/** The photograph or drawing on the source. */
export function SourcePicture({ of }: { of: SubjectId }) {
  if (of === "economics")
    return (
      <svg viewBox="0 0 640 250" preserveAspectRatio="xMidYMax slice">
        <rect width="640" height="250" className="wk-photo-wall" />
        <rect y="196" width="640" height="54" className="wk-photo-shelf" />
        {CANS.map((x, index) => (
          <g key={x} transform={`translate(${x} ${index % 2 ? 62 : 48})`} data-can={index % 4}>
            <path d="M-12 0h24v26c0 10 12 14 12 32v78a12 12 0 0 1-12 12h-24a12 12 0 0 1-12-12V58c0-18 12-22 12-32z" />
            <rect x="-24" y="74" width="48" height="34" className="wk-photo-label" />
          </g>
        ))}
      </svg>
    );
  if (of === "biology")
    return (
      <svg viewBox="0 0 640 250" preserveAspectRatio="xMidYMid slice" className="wk-lockkey">
        <rect width="640" height="250" />
        <path data-part="enzyme" d="M60 128C52 64 112 40 160 48c18 3 18 28 8 40-8 10-2 24 12 24s20-14 12-24c-10-12-10-37 8-40 48-8 96 26 86 82-10 60-66 84-118 80S66 184 60 128z" />
        <path data-part="starch" d="M172 42c0-16 16-24 28-14 12 10 8 24 0 34-6 8-4 20-20 20s-14-12-20-20c-6-8-6-16 2-20z" transform="translate(0 -8)" />
        <path data-part="arrow" d="M312 128h62m-18-14 18 14-18 14" />
        <path data-part="enzyme" data-hot="" d="M412 150c-22-50 24-84 56-70 24 10 20 34 46 30 30-4 30-44 60-36 40 10 40 74 14 98-30 28-54 4-82 20s-76 10-94-42z" />
        <path data-part="starch" d="M500 34c0-16 16-24 28-14 12 10 8 24 0 34-6 8-4 20-20 20s-14-12-20-20c-6-8-6-16 2-20z" transform="translate(0 -4)" />
        <text x="172" y="236" textAnchor="middle">37 °C: it fits</text>
        <text x="506" y="236" textAnchor="middle">60 °C: it does not</text>
      </svg>
    );
  return (
    <svg viewBox="0 0 640 250" preserveAspectRatio="xMidYMax slice" className="wk-banknotes">
      <rect width="640" height="250" />
      <path data-part="floor" d="M0 204h640v46H0z" />
      {[0, 1, 2, 3, 4].map((column) =>
        Array.from({ length: [4, 7, 9, 6, 3][column]! }, (_, row) => (
          <g key={`${column}-${row}`} transform={`translate(${54 + column * 108 + ((row * 7) % 5) - 2} ${186 - row * 18}) rotate(${((row * 13 + column * 5) % 5) - 2})`}>
            <rect width="96" height="17" rx="2" data-part="note" data-tone={(row + column) % 3} />
            <path data-part="band" d="M40 0h15v17H40z" />
          </g>
        )),
      )}
    </svg>
  );
}

/** What was drawn by hand on the class notes. */
export function NotesInk({ of }: { of: SubjectId }) {
  const strokes: Record<SubjectId, string[]> = {
    economics: ["M52 22C50 110 53 190 51 262c70 4 190 1 268-2", "M128 40c18 62 34 138 58 196", "M392 88c40-26 106-22 128 8 20 30-14 62-62 62s-92-22-66-70z", "M196 214c60-26 116-60 178-82m-26-4 28 3-14 24"],
    biology: ["M60 150c-10-66 60-100 108-84 20 8 6 32 14 46 10 18 38 10 40-12 2-20-8-34 14-36 56-4 78 52 60 104-18 54-88 72-146 62-48-8-84-34-90-80z", "M196 78c-12-20 0-46 22-46s36 24 24 46", "M218 6v-2M340 150c40-6 74-6 112 0m-24-20 26 20-24 20", "M486 116c20-14 54-10 60 16 4 24-22 40-44 34-26-6-34-36-16-50z"],
    history: ["M30 150c160-6 330-4 500 0m-22-18 24 18-24 18", "M90 124v54M230 122v56M370 124v54", "M58 96c22-30 50-30 66-2M196 92c24-34 58-26 70 4M334 94c30-34 62-24 74 2", "M300 214c34-22 100-22 132 2 26 24-14 48-68 46s-92-22-64-48z"],
  };
  return (
    <svg viewBox="0 0 560 300" className="wk-notes-ink" aria-hidden>
      {strokes[of].map((d) => <path key={d} d={d} />)}
    </svg>
  );
}
