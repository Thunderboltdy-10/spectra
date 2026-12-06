import { describe, expect, it } from "vitest";
import { matchSchool } from "../landing-inbox";

const schools = [
  { schoolId: "a", name: "Riverside School" },
  { schoolId: "b", name: "Colegio Base" },
];

describe("matchSchool", () => {
  it("finds the school a person named, loosely", () => {
    expect(matchSchool("riverside school", schools as never)?.schoolId).toBe("a");
    expect(matchSchool("Colegio Base, Madrid", schools as never)?.schoolId).toBe("b");
    expect(matchSchool("", schools as never)).toBeFalsy();
    expect(matchSchool("Somewhere Else", schools as never)).toBeFalsy();
  });
});
