import { describe, expect, it } from "vitest";
import { parseXml } from "@ariadng/office/xml";
import { latexToEquation, equationNodeToLatex } from "../lenses/equation-interchange";
import { ommlToLatex } from "../lenses/docx-lens";

/* Forms Word writes that Spectra now reads as editable equations, each surviving a trip through Word. */
const forms = [
  String.raw`Q\in{}H\backslash{}\{O\}`,
  String.raw`G\mathbin{:}=E\left({F}_{29}\right)`,
  String.raw`\left〈P\right〉=\{O,P\}`,
  String.raw`\left〈P\right〉`,
  String.raw`[a,b]`,
  String.raw`x\in[0,1)`,
  String.raw`E\,\underset{\to{}}{degree\,2}\,{E}_{1,0}`,
  String.raw`\overset{\to{}}{AB}`,
  String.raw`\operatorname{kerL}{V}=\left\{0\right\}`,
  String.raw`\operatorname{Var}{X}`,
];

const throughWord = (latex: string) => ommlToLatex(parseXml(latexToEquation(latex).xml).root);
// How the lens compares an equation it asked for with the one Word reads back.
const form = (latex: string) => throughWord(latex)
  .replace(/\\(?:mathrm|operatorname|text)\b/g, "")
  .replace(/\\[,;:!]/g, "")
  .replace(/[{}\s\u2003\u2002\u2009]+/g, "");

describe("equations as Word writes them", () => {
  it("keeps a function name apart from an argument in the next run", () => {
    const M = "http://schemas.openxmlformats.org/officeDocument/2006/math";
    const xml = `<m:oMath xmlns:m="${M}"><m:r><m:t>sin</m:t></m:r><m:r><m:t>x+log</m:t></m:r><m:r><m:t>y</m:t></m:r></m:oMath>`;
    const latex = ommlToLatex(parseXml(xml).root);
    expect(latex).toBe(String.raw`\sin{}x+\log{}y`);
    expect(latexToEquation(latex).supported).toBe(true);
  });

  it.each(forms)("reads %s as an editable equation that Word reads back the same", (latex) => {
    const equation = latexToEquation(latex);
    expect(equation.diagnostics).toEqual([]);
    const readBack = throughWord(latex);
    expect(latexToEquation(readBack).supported).toBe(true);
    expect(form(readBack)).toBe(form(latex));
    // The editor's canonical form is the same equation again.
    expect(form(equationNodeToLatex(equation.ast))).toBe(form(latex));
  });

  it("keeps what it cannot write as Word would", () => {
    expect(latexToEquation(String.raw`\underset{x\to0}{\lim}`).supported).toBe(false);
    expect(latexToEquation(String.raw`\operatorname{limsigmato0Dsigma}{x}`).supported).toBe(false);
    expect(latexToEquation(String.raw`\operatorname{limsigmatoinftyEsigma}{x}`).supported).toBe(false);
    expect(latexToEquation(String.raw`\sqrt[3]{x}`).ast).toMatchObject({ kind: "root" });
  });

  it.each([
    [String.raw`\text{Rate} = \frac{1}{\text{time taken}}`, String.raw`\text{Rate}=\frac{1}{\text{time taken}}`],
    [String.raw`v = 150\ \text{s} = 0.00667\ \text{s}^{-1}`, String.raw`v=150\,\text{s}=0.00667\,{\text{s}}^{-1}`],
    [String.raw`c = 0.10\,\mathrm{mol\,dm^{-3}}`, String.raw`c=0.10\,\mathrm{mol}\,\mathrm{d}{\mathrm{m}}^{-3}`],
    [String.raw`\mathbf{F} = m\mathbf{a}`, String.raw`\mathbf{F}=m\mathbf{a}`],
    [String.raw`x = 2 \quad \text{or} \quad x = 3`, String.raw`x=2\quad{}\text{or}\quad{}x=3`],
    [String.raw`\text{50\% \& more of A_{1}}`, String.raw`\text{50\% \& more of A\_1}`],
    [String.raw`\textbf{Total mass} = \vec F_1`, String.raw`\textbf{Total mass}={\vec{F}}_{1}`],
    [String.raw`\mathrm{C_6H_{12}O_6}`, String.raw`{\mathrm{C}}_{6}{\mathrm{H}}_{12}{\mathrm{O}}_{6}`],
    [String.raw`\int_0^1 x\,\mathrm{d}x`, String.raw`\int_{0}^{1}{x}\,\mathrm{d}x`],
    [String.raw`\sum_{i=1}^n x_i^2`, String.raw`\sum_{i=1}^{n}{{x}_{i}^{2}}`],
    [String.raw`a_1 ^2 + \sqrt x^2`, String.raw`{a}_{1}^{2}+{\sqrt{x}}^{2}`],
  ])("keeps the words, units and spaces of %s", (latex, read) => {
    expect(latexToEquation(latex).diagnostics).toEqual([]);
    expect(throughWord(latex)).toBe(read);
    // Saved again, it stays what it is.
    expect(throughWord(read)).toBe(read);
    expect(throughWord(equationNodeToLatex(latexToEquation(latex).ast))).toBe(read);
  });

  it("reads units and words Word set upright, and leaves function names and plain letters alone", () => {
    const M = "http://schemas.openxmlformats.org/officeDocument/2006/math";
    const run = (text: string, look = "") => `<m:r>${look && `<m:rPr>${look}</m:rPr>`}<m:t xml:space="preserve">${text}</m:t></m:r>`;
    const xml = `<m:oMath xmlns:m="${M}">${run("v=5 ")}${run("ms", '<m:sty m:val="p"/>')}${run("sin", '<m:sty m:val="p"/>')}${run(" where ", "<m:nor/>")}${run("=2", "<m:nor/>")}</m:oMath>`;
    expect(ommlToLatex(parseXml(xml).root)).toBe(String.raw`v=5\,\mathrm{ms}\sin{}\text{ where }=2`);
  });

  it("leaves words holding maths of their own as they are", () => {
    expect(latexToEquation(String.raw`\text{for $x>0$}`).supported).toBe(false);
  });
});
