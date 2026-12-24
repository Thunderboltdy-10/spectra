import { FUNCTION_ALIASES, SCIENCE_FUNCTIONS } from "../sheets/science-functions";

/**
 * The functions Spectra works out exactly as Excel does, so their cells follow
 * an edit at once. Checked against another spreadsheet program's answers in
 * `__tests__/sheet-functions.test.ts`; TEXT and anything not here keeps the
 * file's own last result until Excel opens it.
 */
export const XLSX_RECOGNIZED_FORMULAS = new Set([
  ...Object.keys(SCIENCE_FUNCTIONS), ...Object.keys(FUNCTION_ALIASES),
  "SUM", "AVERAGE", "MIN", "MAX", "COUNT", "COUNTA", "COUNTBLANK", "COUNTIF", "COUNTIFS", "SUMIF", "SUMIFS", "AVERAGEIF",
  "PRODUCT", "SUMPRODUCT", "MEDIAN", "STDEV", "STDEV.S", "VAR", "VAR.S", "LARGE", "SMALL", "RANK", "RANK.EQ",
  "ABS", "SIGN", "INT", "TRUNC", "ROUND", "ROUNDUP", "ROUNDDOWN", "CEILING", "FLOOR", "MOD", "POWER", "SQRT", "EXP", "LN", "LOG", "PI", "SIN", "COS", "TAN",
  "IF", "IFS", "IFERROR", "IFNA", "SWITCH", "AND", "OR", "NOT", "ISBLANK", "ISERROR", "ISERR", "ISNA", "NA",
  "INDEX", "MATCH", "VLOOKUP", "HLOOKUP", "XLOOKUP",
  "CONCAT", "CONCATENATE", "TEXTJOIN", "LEFT", "RIGHT", "MID", "LEN", "LOWER", "UPPER", "TRIM", "SUBSTITUTE", "FIND", "SEARCH", "REPT", "PROPER",
  "DATE", "YEAR", "MONTH", "DAY", "WEEKDAY", "DAYS", "HOUR", "MINUTE", "SECOND",
]);

export function xlsxFormulaSupport(formula: string) {
  const outsideText = formula.replace(/"(?:[^"]|"")*"/g, '""');
  // Table columns, other files, arrays written out and spilled ranges are Excel's to work out.
  if (/[[{#@]/.test(outsideText.replace(/'(?:[^']|'')*'!/g, "").replace(/#(?:REF!|N\/A|DIV\/0!|VALUE!|NUM!|NAME\?|NULL!)/g, ""))) return "cached-only" as const;
  const functions = [
    ...outsideText.matchAll(
      /(?:^|[^A-Z0-9_.])(?:_xlfn\.)?([A-Z][A-Z0-9_.]*)\s*\(/gi,
    ),
  ].map((match) => match[1]!.toUpperCase());
  return functions.every((name) => XLSX_RECOGNIZED_FORMULAS.has(name))
    ? ("recognized" as const)
    : ("cached-only" as const);
}
