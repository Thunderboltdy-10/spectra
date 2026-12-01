/*
 * Maths found while typing (10-sequence, Phase 7 "Writing"): besides `$…$`,
 * the forms people type without thinking of LaTeX become an equation when the
 * space after them is typed: a power or an index (`x^2`, `a_n`, `E=mc^2`,
 * `x^{10}`) and the common commands (`\alpha`, `\frac{1}{2}`, `\sqrt{x}`).
 * Words, names with underscores, addresses and hashtags are left alone.
 */

const COMMANDS = new Set([
  "alpha", "beta", "gamma", "delta", "epsilon", "theta", "lambda", "mu", "pi", "rho", "sigma", "tau", "phi", "omega",
  "Gamma", "Delta", "Theta", "Lambda", "Pi", "Sigma", "Phi", "Omega",
  "frac", "sqrt", "sum", "prod", "int", "lim", "infty", "pm", "times", "div", "cdot", "leq", "geq", "neq", "approx",
  "to", "rightarrow", "leftarrow", "partial", "nabla", "degree", "circ", "log", "ln", "sin", "cos", "tan",
]);

/** A power or index: a single letter, digits, or a braced group; a letter cannot follow it (so `my_var` stays a word). */
const SCRIPT = String.raw`[\^_](?:\{[^{}\s]+\}|\d+(?![A-Za-z])|[A-Za-z](?![A-Za-z]))`;
const TERM = String.raw`[A-Za-z0-9)\]]`;
const OPERATOR_TAIL = String.raw`(?:[+\-*/=<>()][A-Za-z0-9().+\-*/=<>^_{}]*)?`;
const SCRIPTED = new RegExp(String.raw`^[A-Za-z0-9().+\-*/=<>]*${TERM}(?:${SCRIPT})+(?:[A-Za-z0-9]*(?:${SCRIPT})+)*${OPERATOR_TAIL}$`);
const COMMAND = /^\\([A-Za-z]+)(?:\{[^{}]*\})*(?:[\^_](?:\{[^{}]*\}|\w))*$/;

/** The LaTeX in a typed word, or null when the word is not maths. */
export function typedMath(token: string): string | null {
  if (token.length < 3 || token.length > 80) return null;
  if (/[:@#]|\/\//.test(token)) return null;
  const command = COMMAND.exec(token);
  if (command) return COMMANDS.has(command[1]!) ? token : null;
  if (!SCRIPTED.test(token)) return null;
  // A word before the first power or index is a name (`file_2024`), not a variable.
  if ((/([A-Za-z]*)[\^_]/.exec(token)?.[1]?.length ?? 0) > 2) return null;
  // Braces must close, or the person is still typing.
  let depth = 0;
  for (const character of token) {
    depth += character === "{" ? 1 : character === "}" ? -1 : 0;
    if (depth < 0) return null;
  }
  return depth === 0 ? token : null;
}

/** The word just before a typed space, as an input rule sees it. */
export const TYPED_MATH_RULE = /(?:^|\s)(\S+)\s$/;
