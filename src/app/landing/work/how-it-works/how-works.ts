import type { SpectraArtifact } from "@/features/spectra/data/api";
import type { WorkUnitRead } from "@/features/spectra/work-units/work-unit-model";
import { dayAt } from "../../world/story";
import { schoolDay } from "../../world/school";
import { CLASSES, type ClassKey } from "../../world/works";

/*
 * What this page's student has besides the shared world's work: the yeast lab,
 * a piece of work the page follows from its first file to its page.
 */

const text = (id: string, type: string, words: string, attrs?: Record<string, unknown>) => ({ id, type, text: words, ...(attrs ? { attrs } : {}) });

function own(id: string, title: string, classKey: ClassKey, summary: string, updatedAt: number, blocks: unknown[], extra: Partial<SpectraArtifact> = {}): SpectraArtifact {
  const place = CLASSES[classKey];
  return {
    _id: id,
    blueprintKey: "document",
    title,
    content: { blocks },
    summary,
    tags: [],
    status: "active",
    createdAt: updatedAt - 3_600_000,
    updatedAt,
    placements: [{ workspaceId: place.workspaceId, workspaceTitle: place.title, nodeId: `node-${id}` }],
    placementStatus: "workspace",
    ownership: "owned",
    accessLevel: "modify",
    capabilities: ["read", "modify", "share", "delete", "use", "comment"],
    ...extra,
  };
}

/** A Word file from the student's own laptop. */
export const LAB_METHOD = own("how-lab-method", "Yeast lab method", "biology", "How we measured the carbon dioxide yeast makes at five temperatures.", dayAt(-3, 12), [
  text("m-title", "heading", "Yeast lab: method", { level: 1 }),
  text("m-a", "paragraph", "Mix 5 g of dried yeast with 100 ml of warm water and 2 g of sugar. Pour 20 ml into each of five tubes."),
  text("m-b", "paragraph", "Put a balloon over each tube and stand the tubes in water at 15, 25, 35, 45 and 55 °C for ten minutes."),
  text("m-c", "paragraph", "Measure how far round each balloon is. The bigger it is, the more carbon dioxide the yeast made."),
]);

export const LAB_REPORT = own("how-lab-report", "Yeast lab report", "biology", "How temperature changes how fast yeast respires.", dayAt(-1, 18), [
  text("r-title", "heading", "How does temperature change how fast yeast respires?", { level: 1 }),
  text("r-a", "heading", "Results", { level: 2 }),
  text("r-a1", "paragraph", "The yeast made the most carbon dioxide at 35 °C: 17.5 cm³ in ten minutes. At 15 °C it made only 4.2 cm³."),
  text("r-a2", "paragraph", "Above 35 °C the amount fell quickly. At 55 °C there was almost no gas in the balloon."),
  text("r-b", "heading", "Conclusion", { level: 2 }),
  text("r-b1", "paragraph", "Yeast respires faster when it is warmer, up to about 35 °C. After that its enzymes start to lose their shape."),
]);

export const LAB_CRITERIA = own("how-lab-criteria", "Lab report criteria", "biology", "What the report is marked on.", dayAt(-4, 9), [
  text("c-title", "heading", "Lab report: what it is marked on", { level: 1 }),
  text("c-a", "list", "Method someone else could follow\nA results table with units\nA conclusion that uses your numbers\nOne thing you would do better next time"),
]);

type Role = WorkUnitRead["links"][number]["role"];
export const linkOf = (work: SpectraArtifact, role: Role) =>
  ({
    artifactId: work._id,
    title: work.title,
    type: work.blueprintKey,
    canEdit: true,
    updatedAt: work.updatedAt,
    role,
    ...(work._id === LAB_METHOD._id ? { nativeFormat: "docx" } : {}),
  }) as unknown as WorkUnitRead["links"][number];

const dayKey = (at: number) => {
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
/** The school day the lab report is due. */
export const LAB_DUE = schoolDay(4);

export function unitOf(id: string, title: string, dueIn: number, more: Partial<WorkUnitRead>): WorkUnitRead {
  return {
    workUnitId: id,
    revision: 1,
    title,
    goal: title,
    cardMessage: "",
    told: false,
    criteria: [],
    decisions: [],
    openQuestions: [],
    options: [],
    links: [],
    dueDay: dayKey(dayAt(dueIn, 12)),
    status: "active",
    fixture: false,
    notFor: [],
    createdAt: dayAt(-6, 17),
    updatedAt: dayAt(-1, 18),
    ...more,
  } as unknown as WorkUnitRead;
}
