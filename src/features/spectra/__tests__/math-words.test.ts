import { describe, expect, it } from "vitest";
import { wordsAsText } from "../editor/math-words";

describe("wordsAsText", () => {
  it("puts prose in \\text and keeps the spaces", () => {
    expect(wordsAsText("v = d / t where d is distance")).toBe("v = d / t \\text{ where } d \\text{ is distance}");
    expect(wordsAsText("\\frac{distance}{time}")).toBe("\\frac{\\text{distance}}{\\text{time}}");
  });
  it("leaves maths, commands and names alone", () => {
    for (const latex of ["ab + cd", "\\sin x + \\cosh y", "\\begin{aligned} x &= 1 \\end{aligned}", "\\textcolor{blue}{x}", "\\text{already words}", "ABCD", "sinh x", "\\mathrm{mass}"])
      expect(wordsAsText(latex)).toBe(latex);
  });
});
