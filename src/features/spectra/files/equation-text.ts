import { latexToEquation, type EquationNode } from "../lenses/equation-interchange";
import { richContentFromStored } from "../rich-content/adapters";
import { richContentToPlainText } from "../rich-content/serialize";

/*
 * Equations written in a line of plain letters, for the places that take only
 * words: Quizlet, Kahoot. "\frac{\Delta V}{\Delta t}" reads ΔV/Δt.
 */

const RAISED: Record<string, string> = { 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹", "+": "⁺", "-": "⁻", "−": "⁻", n: "ⁿ", i: "ⁱ" };
const LOWERED: Record<string, string> = { 0: "₀", 1: "₁", 2: "₂", 3: "₃", 4: "₄", 5: "₅", 6: "₆", 7: "₇", 8: "₈", 9: "₉", "+": "₊", "-": "₋", "−": "₋" };

/** Held together where a line would let it be read as more than one thing. */
const held = (words: string) => (/^[\p{L}\p{M}\p{N}.,⁰¹²³⁴⁵⁶⁷⁸⁹₀₁₂₃₄₅₆₇₈₉]*$/u.test(words) || /^\([^()]*\)$/.test(words) ? words : `(${words})`);
const dressed = (words: string, letters: Record<string, string>, mark: string) => {
  const plain = words.replace(/\s/g, "");
  return plain && [...plain].every((letter) => letters[letter]) ? [...plain].map((letter) => letters[letter]).join("") : `${mark}${held(words)}`;
};

function read(node: EquationNode): string {
  const scripts = (part: { sub?: EquationNode; sup?: EquationNode }) => `${part.sub ? dressed(read(part.sub), LOWERED, "_") : ""}${part.sup ? dressed(read(part.sup), RAISED, "^") : ""}`;
  switch (node.kind) {
    case "text": return node.value;
    case "styled": return read(node.body);
    case "sequence": return node.children.map(read).join("");
    case "fraction": return node.bar === false ? `(${read(node.numerator)} over ${read(node.denominator)})` : `${held(read(node.numerator))}/${held(read(node.denominator))}`;
    case "root": return `${node.degree ? dressed(read(node.degree), RAISED, "") : ""}√${held(read(node.body))}`;
    case "script": return `${read(node.base)}${scripts(node)}`;
    case "operator": return `${node.value}${scripts(node)} ${node.body ? read(node.body) : ""}`.trimEnd();
    case "function": return `${node.name}${scripts(node)}${node.argument ? ` ${read(node.argument)}` : ""}`;
    case "delimiter": return `${node.left === "." ? "" : node.left}${read(node.body)}${node.right === "." ? "" : node.right}`;
    case "matrix": return `${node.delimiter?.left ?? ""}${node.rows.map((row) => row.map(read).join(node.aligned ? " " : ", ")).join("; ")}${node.delimiter?.right ?? ""}`;
    case "accent": return `${read(node.base)}${node.char}`;
    case "group": case "bar": return read(node.base);
    case "box": return read(node.body);
    case "raw": return node.latex;
  }
}

/** One it can't read stays as its code. */
export function equationText(latex: string): string {
  const { ast, supported } = latexToEquation(latex, "inline");
  return supported ? read(ast).replace(/\s*([=≈≠<>≤≥∝→⇌])\s*/g, " $1 ").replace(/ +/g, " ").trim() : latex;
}

/** Stored words with nothing but letters left in them. */
export function plainWords(value: string): string {
  const spelled = (part: unknown): unknown => {
    if (Array.isArray(part)) return part.map(spelled);
    if (!part || typeof part !== "object") return part;
    return Object.fromEntries(Object.entries(part).map(([key, inside]) => [key, key === "math" && typeof inside === "string" ? equationText(inside) : spelled(inside)]));
  };
  return richContentToPlainText(spelled(richContentFromStored(value)) as ReturnType<typeof richContentFromStored>);
}
