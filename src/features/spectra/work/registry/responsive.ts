import type { ArtifactTypeKey } from "../../artifacts/types";
import type { WorkResponsiveContract } from "./types";

/* How narrow each type may get, apart from its schema, so a page can lay panes out without reading every type's model. */

const responsive = {
  document: [360, 760],
  flashcard_deck: [340, 720],
  quiz: [360, 760],
  planner_task: [360, 800],
  // The Foundry's competence ledger and its authoring stream stop fitting side
  // by side at 1020px, where the stylesheet stacks them. 840 told the studio the
  // pane was comfortable while the layout had already broken, which is what lost
  // the authoring surface between 840 and 1020: the preferred size has to be the
  // width the two-column layout actually needs.
  agent: [380, 1040],
  timetable: [420, 920],
  presentation: [480, 960],
  sheets: [520, 1040],
  code: [480, 1000],
  whiteboard: [460, 980],
} satisfies Record<ArtifactTypeKey, readonly [number, number]>;

export function responsiveContract(type: ArtifactTypeKey): WorkResponsiveContract {
  const [minInlineSize, preferredInlineSize] = responsive[type];
  return {
    minInlineSize,
    preferredInlineSize,
    supportsPanel: true,
    supportsTile: true,
    supportsCompact: true,
    toolbarPriorities: ["mode", "primary", "contextual", "overflow"],
    canvasExtent: type === "presentation" ? "bounded" : "infinite",
  };
}

/** A file shown as it is (a PDF, a picture), a thread, or what is still arriving: each fits itself to its panel. */
const FITS_ITSELF = 360;

/** The narrowest a panel beside the page may get, by what is open in it. */
export const besideFloor = (type?: string) => (type && type in responsive ? responsive[type as ArtifactTypeKey][0] : FITS_ITSELF);
