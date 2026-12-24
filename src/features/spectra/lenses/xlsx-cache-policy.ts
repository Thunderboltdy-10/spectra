import { Workbook } from "@ariadng/office/xlsx";
import { XmlElement, XmlText } from "@ariadng/office/xml";
import { dateToSerial } from "../sheets/excel-serial";
import { affectedFormulaCells } from "../sheets/formula-dependencies";
import { plainFormula } from "../sheets/formula-text";
import { sheetsCalculation, type SheetCell, type SheetsContent } from "../sheets/model";
import { xlsxFormulaSupport } from "./xlsx-formula-support";

const SML = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const WORKBOOK_CHILD_ORDER = [
  "fileVersion",
  "fileSharing",
  "workbookPr",
  "workbookProtection",
  "bookViews",
  "sheets",
  "functionGroups",
  "externalReferences",
  "definedNames",
  "calcPr",
  "oleSize",
  "customWorkbookViews",
  "pivotCaches",
  "smartTags",
  "extLst",
];

function descendants(root: XmlElement): XmlElement[] {
  const result: XmlElement[] = [];
  const pending = [...root.elements()].reverse();
  while (pending.length) {
    const child = pending.pop()!;
    result.push(child);
    const nested = child.elements();
    for (let index = nested.length - 1; index >= 0; index -= 1)
      pending.push(nested[index]!);
  }
  return result;
}

/**
 * Invalidate all retained formula caches after an input edit. This keeps the
 * native formula text (including functions Spectra cannot evaluate) and marks
 * the workbook for a real Excel recalculation on open. It is intentionally a
 * formula-cell walk at save time, not a whole-cell hash on every edit.
 */
export async function invalidateXlsxFormulaCaches(workbook: Workbook) {
  let invalidated = 0;
  let formulaCells = 0;
  for (const sheet of workbook.sheets()) {
    const document = await workbook.office.xml(sheet.partName);
    let dirty = false;
    for (const cell of descendants(document.root).filter(
      (candidate) =>
        candidate.namespaceUri() === SML && candidate.localName === "c",
    )) {
      if (!cell.find(SML, "f")) continue;
      formulaCells += 1;
      for (const child of [...cell.elements()]) {
        if (
          child.namespaceUri() === SML &&
          (child.localName === "v" || child.localName === "is")
        ) {
          cell.removeChild(child);
          invalidated += 1;
          dirty = true;
        }
      }
      // A formula without a cached result must not retain a cached-value type
      // such as `str` or `e` from the previous package.
      if (cell.getAttribute("t") !== undefined) {
        cell.removeAttribute("t");
        dirty = true;
      }
    }
    if (dirty) workbook.office.markDirty(sheet.partName);
  }
  if (!formulaCells) return 0;

  workbook._dropCalcChain();
  const workbookDocument = await workbook.office.xml(
    workbook.office.mainPart.name,
  );
  let calcPr = workbookDocument.root.find(SML, "calcPr");
  if (!calcPr) {
    calcPr = new XmlElement("calcPr", workbookDocument.root.prefix);
    const calcPrIndex = WORKBOOK_CHILD_ORDER.indexOf("calcPr");
    const reference = workbookDocument.root.elements().find((candidate) => {
      const index = WORKBOOK_CHILD_ORDER.indexOf(candidate.localName);
      return index >= 0 && index > calcPrIndex;
    });
    workbookDocument.root.insertBefore(calcPr, reference ?? null);
  }
  // Cache invalidation must not change the author's calculation preference.
  if (!calcPr.getAttribute("calcMode")) calcPr.setAttribute("calcMode", "auto");
  calcPr.setAttribute("fullCalcOnLoad", "1");
  calcPr.setAttribute("forceFullCalc", "1");
  workbook.office.markDirty(workbook.office.mainPart.name);
  return invalidated;
}

/** Working out a very large workbook may not hold a save up; what is left over Excel fills in on opening. */
const RESULTS_WITHIN_MS = 1_500;

/**
 * Clears every stored result and writes in the ones Spectra can work out: the
 * numbers the page shows. Without them a preview, a phone, or Excel's
 * Protected View (how a file somebody sends you opens) shows empty cells,
 * because none of those work formulas out. Formulas Spectra can't work out,
 * and all that rests on them, stay empty for Excel, which still recalculates
 * the whole workbook on opening.
 */
export async function refreshXlsxFormulaResults(workbook: Workbook) {
  await invalidateXlsxFormulaCaches(workbook);
  const date1904 = workbook._date1904();
  const unknown = new Map<string, Set<string>>();
  const formulas: Array<{ partName: string; key: string; address: string; sheetId: string; cell: XmlElement }> = [];
  const sheets: SheetsContent["sheets"] = [];
  for (const sheet of workbook.sheets()) {
    const sheetId = String(sheet.sheetId);
    const cells: Record<string, SheetCell> = {};
    const document = await workbook.office.xml(sheet.partName);
    for (const cell of descendants(document.root)) {
      const address = cell.localName === "c" && cell.namespaceUri() === SML ? cell.getAttribute("r")?.toUpperCase() : undefined;
      if (!address) continue;
      const formula = cell.find(SML, "f") ? plainFormula(sheet.getFormula(address) ?? "") : "";
      if (formula) {
        cells[address] = { formula: `=${formula}` };
        formulas.push({ partName: sheet.partName, key: `${sheetId}:${address}`, address, sheetId, cell });
        if (xlsxFormulaSupport(formula) === "cached-only") unknown.set(sheetId, (unknown.get(sheetId) ?? new Set()).add(address));
        continue;
      }
      const value = sheet.getCell(address);
      cells[address] = { value: value instanceof Date ? dateToSerial(value, date1904) : (value ?? null) };
    }
    sheets.push({ id: sheetId, name: sheet.name, cells } as SheetsContent["sheets"][number]);
  }
  if (!formulas.length) return;
  const content = {
    sheets,
    activeSheetId: sheets[0]!.id,
    workbook: { calculationMode: "automatic", locale: "en-US", calculationVersion: 1, date1904, namedRanges: Object.fromEntries(workbook.definedNames().map((name) => [name.name, name.ref])) },
  } as unknown as SheetsContent;
  const beyond = unknown.size ? affectedFormulaCells(content, unknown) : unknown;
  const results = sheetsCalculation(content);
  const until = Date.now() + RESULTS_WITHIN_MS;
  const written = new Set<string>();
  for (const { partName, key, address, sheetId, cell } of formulas) {
    if (Date.now() > until) break;
    if (beyond.get(sheetId)?.has(address)) continue;
    const { value, error } = results.get(key) ?? { value: null };
    // Errors that say something about the numbers are results too; the rest may be Spectra's own limits.
    const shown = error ? (error === "#DIV/0!" || error === "#N/A" ? error : null) : value;
    if (shown === null || (typeof shown === "number" && !Number.isFinite(shown))) continue;
    if (typeof shown !== "number") cell.setAttribute("t", error ? "e" : typeof shown === "boolean" ? "b" : "str");
    const node = new XmlElement("v", cell.prefix);
    node.appendChild(new XmlText(typeof shown === "boolean" ? (shown ? "1" : "0") : String(shown)));
    const formula = cell.find(SML, "f")!;
    const after = cell.elements();
    cell.insertBefore(node, after[after.indexOf(formula) + 1] ?? null);
    written.add(partName);
  }
  for (const partName of written) workbook.office.markDirty(partName);
}
