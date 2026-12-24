/** Rewrites what stands outside "text in quotes" and leaves the quotes alone. */
function outsideQuotes(formula: string, rewrite: (part: string) => string) {
  return formula.split(/("(?:[^"]|"")*"?)/).map((part, index) => (index % 2 ? part : rewrite(part))).join("");
}

/** A formula as people write it. Excel files mark newer functions with `_xlfn.`, which Excel itself never shows. */
export function plainFormula(formula: string) {
  return /_xl/i.test(formula) ? outsideQuotes(formula, (part) => part.replace(/_xl(?:fn|ws|pm)\./gi, "")) : formula;
}

/**
 * A typed formula as Excel would take it: semicolons between arguments (how
 * Excel is typed in much of Europe) become commas, and brackets left open at
 * the end are closed.
 */
export function typedFormula(formula: string) {
  let open = 0;
  let inArray = 0;
  const text = outsideQuotes(formula.trim(), (part) => part.replace(/[(){};]/g, (sign) => {
    if (sign === "(") open += 1;
    if (sign === ")") open -= 1;
    if (sign === "{") inArray += 1;
    if (sign === "}") inArray -= 1;
    return sign === ";" && !inArray ? "," : sign;
  }));
  return open > 0 ? text + ")".repeat(open) : text;
}

/** The same for two spellings of one formula: spaces, capitals, `0.10` or `.1`, and a sheet's name with or without quotes. */
export function formulaIdentity(formula: string) {
  return outsideQuotes(plainFormula(formula).replace(/^=/, ""), (part) => part
    .replace(/'([A-Za-z_][A-Za-z0-9_.]*)'!/g, "$1!")
    .replace(/\s+/g, "").toUpperCase()
    .replace(/(?<![A-Z0-9_.$])(?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?(?![A-Z0-9_(!:.])/g, (number) => String(Number(number))));
}
