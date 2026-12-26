import type { ReactNode } from "react";
import { Icon } from "@/components/icons";
import { AXIS, E0, E1, LINE, SELLERS } from "./film/diagram";
import { ARTICLE, DRAFT } from "./film/script";

/*
 * The five papers of the assignment, each a real sheet with its own words, at
 * reading size. In the sleeve, in a teacher's hands and open in an editor it
 * is the same sheet, only nearer or further away.
 */

const at = (value: number) => value.toFixed(1);

/** The tax diagram. The stage moves the supply line and fills the areas; `done` is the finished figure. */
export function Diagram({ done = false }: { done?: boolean }) {
  const width = E1.x - AXIS.left;
  const fill = (name: string) => (done ? {} : { "data-k": `fill-${name}` });
  return (
    <svg className="wk-diagram" data-done={done || undefined} viewBox="0 0 1000 640" aria-hidden>
      <g className="wk-diagram-areas">
        <rect {...fill("buyers")} className="wk-area-buyers" x={AXIS.left} y={at(E1.y)} width={at(width)} height={at(E0.y - E1.y)} />
        <rect {...fill("sellers")} className="wk-area-sellers" x={AXIS.left} y={at(E0.y)} width={at(width)} height={at(SELLERS - E0.y)} />
      </g>
      <g className="wk-diagram-guides" {...fill("guides")}>
        <path d={`M${AXIS.left} ${at(E1.y)} H${at(E1.x)} V${AXIS.bottom}`} />
        <path d={`M${AXIS.left} ${at(E0.y)} H${at(E0.x)}`} />
        <path d={`M${AXIS.left} ${at(SELLERS)} H${at(E1.x)}`} />
      </g>
      <path className="wk-diagram-axis" d={`M${AXIS.left} ${AXIS.top} V${AXIS.bottom} H${AXIS.right}`} />
      <path className="wk-line-demand" d={LINE.demand} />
      <path className="wk-line-supply" d={LINE.supply} />
      <g data-k={done ? undefined : "taxed"}>
        <path className="wk-line-taxed" d={LINE.taxed} />
      </g>
      <g className="wk-diagram-names" {...fill("names")}>
        <text x={LINE.ends.demand[0]} y={LINE.ends.demand[1]}>Demand</text>
        <text x={LINE.ends.supply[0]} y={LINE.ends.supply[1]}>Supply</text>
        <text x={AXIS.left} y={AXIS.top - 18} textAnchor="middle">Price</text>
        <text x={AXIS.right} y={AXIS.bottom + 40} textAnchor="end">Litres sold</text>
      </g>
      <text className="wk-diagram-taxname" {...fill("taxname")} x={LINE.ends.taxed[0]} y={LINE.ends.taxed[1]}>Supply with the tax</text>
      <circle className="wk-dot" {...fill("dot-a")} cx={at(E0.x)} cy={at(E0.y)} r="9" />
      <circle className="wk-dot" {...fill("dot-b")} cx={at(E1.x)} cy={at(E1.y)} r="9" />
      {done ? (
        <g className="wk-diagram-said">
          <text x={130} y={(E1.y + E0.y) / 2 + 9}>Paid by buyers</text>
          <text x={130} y={(E0.y + SELLERS) / 2 + 8}>Paid by sellers</text>
        </g>
      ) : null}
    </svg>
  );
}

/** The student's commentary. The stage types into it through its `data-k` marks. */
export function Draft({ name }: { name: string }) {
  return (
    <div className="wk-words">
      <p className="wk-words-name">{name}</p>
      <h3>{DRAFT.heading}</h3>
      <p>
        <span className="wk-mine" data-k="wash">{DRAFT.opening}</span>
      </p>
      <p>
        <span className="wk-mine" data-k="wash">
          {DRAFT.before}
          <span data-k="typed" />
        </span>
        <i className="wk-caret" data-k="caret-a" />
        <mark className="wk-found" data-k="found" />
      </p>
      <p>
        <span className="wk-mine" data-k="wash">
          <span data-k="word" />
        </span>
        <i className="wk-caret" data-k="caret-b" />
      </p>
      <figure data-k="figure">
        <Diagram done />
      </figure>
    </div>
  );
}

export function Brief({ name }: { name: string }) {
  return (
    <div className="wk-words wk-brief">
      <p className="wk-words-name">Ms Gonzalez, Economics</p>
      <h3>{name}</h3>
      <p>Choose a news article from the last year. Use economics to explain what happened and who it affects.</p>
      <ul>
        <li><span>Diagram</span><b>3</b></li>
        <li><span>Terminology</span><b>2</b></li>
        <li><span>Application and analysis</span><b>3</b></li>
        <li><span>Key concept</span><b>3</b></li>
        <li><span>Evaluation</span><b>3</b></li>
      </ul>
      <p className="wk-brief-due">Hand it in by Friday.</p>
    </div>
  );
}

export function Article() {
  return (
    <div className="wk-words wk-article">
      <p className="wk-article-paper">The Harbour Post</p>
      <h3>{ARTICLE.title}</h3>
      <div className="wk-article-photo" aria-hidden>
        <svg viewBox="0 0 640 250" preserveAspectRatio="xMidYMax slice">
          <rect width="640" height="250" className="wk-photo-wall" />
          <rect y="196" width="640" height="54" className="wk-photo-shelf" />
          {[60, 142, 224, 306, 388, 470, 552].map((x, index) => (
            <g key={x} transform={`translate(${x} ${index % 2 ? 62 : 48})`} data-can={index % 4}>
              <path d="M-12 0h24v26c0 10 12 14 12 32v78a12 12 0 0 1-12 12h-24a12 12 0 0 1-12-12V58c0-18 12-22 12-32z" />
              <rect x="-24" y="74" width="48" height="34" className="wk-photo-label" />
            </g>
          ))}
        </svg>
      </div>
      <p>{ARTICLE.before}</p>
      <p>
        <mark className="wk-key" data-k="key">{ARTICLE.key}</mark>
      </p>
      <p>{ARTICLE.after}</p>
      <p>{ARTICLE.more}</p>
    </div>
  );
}

export function Notes() {
  return (
    <div className="wk-words wk-notes">
      <p className="wk-words-name">Class notes, Tuesday</p>
      <h3>Elasticity</h3>
      <ul>
        <li>How much sales change when the price changes</li>
        <li>Few other choices: sales change a little</li>
        <li>Many other choices: sales change a lot</li>
      </ul>
      <svg viewBox="0 0 560 300" className="wk-notes-ink" aria-hidden>
        <path d="M52 22C50 110 53 190 51 262c70 4 190 1 268-2" />
        <path d="M128 40c18 62 34 138 58 196" />
        <path d="M392 88c40-26 106-22 128 8 20 30-14 62-62 62s-92-22-66-70z" />
        <path d="M196 214c60-26 116-60 178-82m-26-4 28 3-14 24" />
      </svg>
      <p>A steep line means people keep buying.</p>
    </div>
  );
}

/** The board: the diagram large, with room for what the two of them write on it. */
export function Board({ children }: { children?: ReactNode }) {
  return (
    <div className="wk-board">
      <Diagram />
      {children}
    </div>
  );
}

const TOOLS = ["undo", "retry", "image", "link", "list", "checklist"] as const;

/** Spectra's own window around the page. */
export function SpectraChrome({ name }: { name: string }) {
  return (
    <div className="wk-chrome" data-app="spectra">
      <div className="wk-chrome-bar">
        <Icon name="sidebar" size={17} />
        <span className="wk-chrome-tab">
          <Icon name="document" size={15} />
          {name}
        </span>
        <span className="wk-chrome-end">
          <span className="wk-chrome-saved">
            <Icon name="saved" size={15} />
            Saved
          </span>
          <Icon name="share" size={16} />
          <Icon name="more" size={16} />
        </span>
      </div>
      <div className="wk-chrome-tools">
        <span className="wk-chrome-style">Body</span>
        <b>B</b>
        <i>I</i>
        <u>U</u>
        {TOOLS.map((tool) => (
          <Icon key={tool} name={tool} size={16} />
        ))}
      </div>
    </div>
  );
}

/** Word, around the same page. */
export function WordChrome({ name }: { name: string }) {
  return (
    <div className="wk-chrome" data-app="word">
      <div className="wk-chrome-bar">
        <span className="wk-word-badge" aria-hidden>W</span>
        <span className="wk-word-name">{name}.docx</span>
        <span className="wk-chrome-end">
          <span data-k="word-state">Saved</span>
        </span>
      </div>
      <div className="wk-word-tabs">
        <span data-on="">Home</span>
        <span>Insert</span>
        <span>Design</span>
        <span>Layout</span>
        <span>References</span>
        <span>Review</span>
        <span>View</span>
      </div>
    </div>
  );
}
