import { describe, expect, it } from "vitest";
import { SYLLABUS_CATALOG } from "../../../../shared/syllabus/catalog.generated";
import { motifOfName } from "../../../../shared/workspace-motifs";

const EXPECTED: Record<string, string | null> = {
  "Maths AA HL": "maths",
  "2527PhysHL1": "physics",
  "IB DP 2-MAA-HL-2": "maths",
  "Theory of Knowledge": "ideas",
  TOK: "ideas",
  CAS: "society",
  EE: "essay",
  "Extended Essay": "essay",
  "Global Politics": "politics",
  "Environmental Systems": "nature",
  "Sports Science": "sport",
  "Business Management": "business",
  "Visual Arts": "arts",
  "Computer Science": "computing",
  Psychology: "mind",
  Dance: "theatre",
  "French ab initio": "language",
  "English literature": "language",
  // In the school's own language too.
  "Matemáticas II": "maths",
  "Física y Química": "physics",
  "Historia de España": "history",
  "Lengua castellana": "language",
  "Physics lab": "physics",
  "Robotics club": "engineering",
  "Uni apps": null,
  "Ski trip": "travel",
  // A short word has to be the whole word.
  "Article reviews": null,
  General: null,
  "Mum's birthday": null,
};

describe("the engraving a name asks for", () => {
  it.each(Object.entries(EXPECTED))("%s", (name, motif) => {
    expect(motifOfName(name)).toBe(motif);
  });

  it("knows every course Spectra has a syllabus for", () => {
    expect(SYLLABUS_CATALOG.filter((course) => !motifOfName(course.title)).map((course) => course.title)).toEqual([]);
  });
});
