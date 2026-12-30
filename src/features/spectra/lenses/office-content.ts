import { lineWay } from "../presentation/lines";
import { tableArrangement } from "../presentation/table";
import { storedFidelityMap } from "../../../../shared/fidelity-map-storage";
import { nativePresentationParagraph, presentationObjectText, presentationParagraphsAreNative, type PresentationContent, type PresentationObject, type PresentationParagraph } from "../presentation/model";
import {
  parseRange,
  rangeAddresses,
  type SheetCellFormat,
  type SheetConditionalFormat,
  type SheetValidation,
  type SheetsContent,
} from "../sheets/model";
import {
  decodeSheetsContentFromStorage,
  encodeArtifactContentForStorage,
  sheetCellEntries,
} from "../../../../shared/sheet-cells";
import { convertSizes, excelWidthToPixels, pixelsToExcelWidth, pixelsToPoints, pointsToPixels, sizesToExcel } from "../sheets/excel-units";
import { dateToSerial } from "../sheets/excel-serial";
import * as z from "zod";
import {
  PPTX_READING,
  XLSX_READING,
  pptxProjectionSchema,
  pptxTransitionSchema,
  pptxImageAssetSchema,
  presentationObjectProjectionSchema,
  xlsxProjectionSchema,
  type PptxOperation,
  type PptxProjection,
  type XlsxOperation,
  type XlsxProjection,
} from "./projection-contracts";
import { formulaIdentity, plainFormula } from "../sheets/formula-text";
import { xlsxFormulaSupport } from "./xlsx-formula-support";
import { coordinateToAddress, parseAddress, columnName } from "../sheets/model";
import { quoteSheetPrefix } from "../sheets/formula-refs";
import { normalizeNativeFontFamily } from "../office-fonts";
import { nativeColor, sameAuthored, sameMeaning, slideChart } from "./pptx-authored";
import { normalizePptxProjectionForReadback, pptxTitleFromObjects, pptxTextFromObjects } from "./pptx-readback";

function codedOfficeContentError(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function normalizedNumberFormat(value: unknown) {
  const native = record(value);
  const code =
    typeof value === "string"
      ? value
      : typeof native.code === "string"
        ? native.code
        : "General";
  if (/[%]/.test(code)) return "percent" as const;
  if (/[$€£¥]|\[\$/.test(code)) return "currency" as const;
  if (/[dmyhs]/i.test(code.replace(/\[[^[\]]*]/g, ""))) return "date" as const;
  if (code.toLowerCase() === "general") return "general" as const;
  return "number" as const;
}

function decimalPlaces(value: unknown) {
  const native = record(value);
  const code =
    typeof value === "string"
      ? value
      : typeof native.code === "string"
        ? native.code
        : "";
  const match = code.match(/\.(0+|#+)/);
  return match ? Math.min(match[1]!.length, 12) : undefined;
}

/**
 * The Office reader returns a rich native style object. The Sheets editor has
 * a deliberately smaller semantic style contract, so only equivalent fields
 * cross this boundary. The complete native style remains in preserved carry
 * and is reused by materialization; copying it into the Sheets model would
 * make the collaborative Yjs document fail its own schema validation.
 */
function normalizedColor(value: unknown) {
  if (typeof value !== "string") return undefined;
  const hex = value.replace(/^#/, "");
  return `#${hex.length === 8 ? hex.slice(2) : hex}`;
}

function normalizedFontFamily(value: unknown) {
  if (typeof value !== "string") return undefined;
  if (/consolas|courier|mono/i.test(value)) return "mono" as const;
  if (/cambria|times|georgia|serif/i.test(value)) return "serif" as const;
  return "sans" as const;
}

export function normalizedCellFormat(
  format: Record<string, unknown> | undefined,
): SheetCellFormat | undefined {
  if (!format) return undefined;
  const font = record(format.font);
  const alignment = record(format.alignment);
  const fill = record(format.fill);
  const nativeBorders = record(format.border);
  const horizontal = alignment.horizontal;
  const vertical = alignment.vertical;
  const decimals = decimalPlaces(format.numberFormat);
  const underline = font.underline;
  const numberFormatRecord = record(format.numberFormat);
  const nativeCode =
    typeof numberFormatRecord.code === "string"
      ? numberFormatRecord.code
      : undefined;
  const borders = Object.fromEntries(
    (["top", "right", "bottom", "left"] as const).flatMap((edge) => {
      const native = record(nativeBorders[edge]);
      if (typeof native.style !== "string") return [];
      return [
        [
          edge,
          {
            style: native.style,
            ...(normalizedColor(native.color)
              ? { color: normalizedColor(native.color) }
              : {}),
          },
        ],
      ];
    }),
  );
  const rotation =
    typeof alignment.textRotation === "number"
      ? alignment.textRotation > 90
        ? 90 - alignment.textRotation
        : alignment.textRotation
      : undefined;
  return {
    ...(typeof font.bold === "boolean" ? { bold: font.bold } : {}),
    ...(typeof font.italic === "boolean" ? { italic: font.italic } : {}),
    ...(underline !== undefined
      ? { underline: underline !== false && underline !== "none" }
      : {}),
    ...(typeof font.strike === "boolean" ? { strike: font.strike } : {}),
    ...(normalizedFontFamily(font.name)
      ? { fontFamily: normalizedFontFamily(font.name) }
      : {}),
    ...(normalizedColor(font.color)
      ? { textColor: normalizedColor(font.color) }
      : {}),
    ...(fill.pattern === "solid" && normalizedColor(fill.color)
      ? { fillColor: normalizedColor(fill.color) }
      : {}),
    ...(horizontal === "left" ||
    horizontal === "center" ||
    horizontal === "right" ||
    horizontal === "justify"
      ? { align: horizontal as "left" | "center" | "right" | "justify" }
      : {}),
    ...(vertical === "top" || vertical === "bottom"
      ? { verticalAlign: vertical }
      : vertical === "center"
        ? { verticalAlign: "middle" as const }
        : {}),
    ...(typeof alignment.wrapText === "boolean"
      ? { wrap: alignment.wrapText }
      : {}),
    ...(rotation !== undefined ? { rotation } : {}),
    ...(typeof alignment.indent === "number"
      ? { indent: alignment.indent }
      : {}),
    numberFormat: normalizedNumberFormat(format.numberFormat),
    ...(nativeCode && nativeCode !== "General"
      ? { customFormat: nativeCode }
      : {}),
    ...(decimals !== undefined ? { decimals } : {}),
    ...(typeof font.size === "number" && font.size >= 6 && font.size <= 72
      ? { fontSize: font.size }
      : {}),
    ...(Object.keys(borders).length ? { borders } : {}),
  };
}

function canonicalColor(value: unknown) {
  if (typeof value !== "string") return null;
  const hex = value.replace(/^#/, "").toUpperCase();
  if (hex.length === 8) return `#${hex.slice(2)}`;
  if (hex.length === 6) return `#${hex}`;
  return value;
}

/**
 * The Sheets editor stores every default (false bold, 11pt, bottom align).
 * The native projection omits those defaults. Stringifying the two objects
 * makes every visible cell look like a format write, then the Bridge
 * region-id cap refuses a one-cell edit on a real workbook.
 */
function canonicalSheetFormat(value: unknown) {
  const format = record(value);
  const align =
    format.align === "left" ||
    format.align === "center" ||
    format.align === "right" ||
    format.align === "justify"
      ? format.align
      : "general";
  const verticalAlign =
    format.verticalAlign === "top" ||
    format.verticalAlign === "middle" ||
    format.verticalAlign === "bottom"
      ? format.verticalAlign
      : "bottom";
  return {
    bold: format.bold === true,
    italic: format.italic === true,
    underline: format.underline === true,
    strike: format.strike === true,
    wrap: format.wrap === true,
    rotation: typeof format.rotation === "number" ? format.rotation : 0,
    indent: typeof format.indent === "number" ? format.indent : 0,
    fontSize: typeof format.fontSize === "number" ? format.fontSize : 11,
    fontFamily: typeof format.fontFamily === "string" ? format.fontFamily : "sans",
    numberFormat:
      typeof format.numberFormat === "string" ? format.numberFormat : "general",
    align,
    verticalAlign,
    textColor: canonicalColor(format.textColor),
    fillColor: canonicalColor(format.fillColor),
    customFormat:
      typeof format.customFormat === "string" ? format.customFormat : null,
    currency: typeof format.currency === "string" ? format.currency : null,
    decimals: typeof format.decimals === "number" ? format.decimals : null,
    thousands: format.thousands !== false,
    borders: format.borders ?? null,
  };
}

export function sheetFormatsEquivalent(left: unknown, right: unknown) {
  return (
    JSON.stringify(canonicalSheetFormat(left)) ===
    JSON.stringify(canonicalSheetFormat(right))
  );
}

type NativeRule = Record<string, unknown>;

function nativeBool(value: unknown) {
  return value === true || value === "1" || value === "true";
}

function nativeNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}

function nativeRanges(value: unknown) {
  if (typeof value !== "string") return [];
  return value.split(/\s+/).flatMap((candidate) => {
    const range = parseRange(candidate.replace(/^.*!/, ""));
    return range ? [range] : [];
  });
}

function nativeFormulaNumber(value: unknown) {
  if (typeof value !== "string") return undefined;
  const number = Number(value.replace(/^=/, "").trim());
  return Number.isFinite(number) ? number : undefined;
}

function nativeRuleMetadata(rule: NativeRule) {
  const errorStyle = rule.errorStyle === "warning" || rule.errorStyle === "information"
    ? rule.errorStyle
    : rule.errorStyle === "stop"
      ? "stop"
      : undefined;
  return {
    ...(nativeBool(rule.allowBlank) ? { allowBlank: true } : {}),
    ...(rule.showDropDown !== undefined ? { showDropDown: nativeBool(rule.showDropDown) } : {}),
    ...(rule.showInputMessage !== undefined ? { showInputMessage: nativeBool(rule.showInputMessage) } : {}),
    ...(rule.showErrorMessage !== undefined ? { showErrorMessage: nativeBool(rule.showErrorMessage) } : {}),
    ...(errorStyle ? { errorStyle } : {}),
    ...(typeof rule.errorTitle === "string" ? { errorTitle: rule.errorTitle } : {}),
    ...(typeof rule.error === "string" ? { errorMessage: rule.error } : {}),
    ...(typeof rule.promptTitle === "string" ? { promptTitle: rule.promptTitle } : {}),
    ...(typeof rule.prompt === "string" ? { promptMessage: rule.prompt } : {}),
  };
}

function listOptionsFromNative(
  formula: string | undefined,
  projection: XlsxProjection,
  defaultSheet: string,
) {
  if (!formula) return [];
  const value = formula.replace(/^=/, "").trim();
  if (value.startsWith('"') && value.endsWith('"'))
    return value.slice(1, -1).split(",").map((item) => item.trim()).filter(Boolean);
  const bang = value.lastIndexOf("!");
  const sheetName = bang >= 0 ? value.slice(0, bang).replace(/^'|'$/g, "").replaceAll("''", "'") : defaultSheet;
  const range = parseRange((bang >= 0 ? value.slice(bang + 1) : value).replaceAll("$", ""));
  const source = projection.sheets.find((candidate) => candidate.name === sheetName || candidate.name.toLowerCase() === sheetName.toLowerCase());
  if (!range || !source) return [];
  try {
    const cells = new Map(source.cells.map((cell) => [cell.ref, cell]));
    return rangeAddresses(range).flatMap((address) => {
      const cell = cells.get(address);
      return cell && cell.value !== null && cell.value !== undefined ? [String(cell.value)] : [];
    });
  } catch {
    return [];
  }
}

function nativeValidationToEditor(rule: NativeRule, projection: XlsxProjection, defaultSheet: string): SheetValidation | undefined {
  const type = typeof rule.type === "string" ? rule.type : "";
  const formula1 = typeof rule.formula1 === "string" ? rule.formula1 : undefined;
  const formula2 = typeof rule.formula2 === "string" ? rule.formula2 : undefined;
  const metadata = nativeRuleMetadata(rule);
  const rejectInvalid = rule.errorStyle !== "warning" && rule.errorStyle !== "information" && rule.showErrorMessage !== "0" && rule.showErrorMessage !== false;
  if (type === "list") {
    return {
      kind: "list",
      options: listOptionsFromNative(formula1, projection, defaultSheet),
      ...(formula1 ? { source: formula1 } : {}),
      rejectInvalid,
      ...metadata,
    } as SheetValidation;
  }
  if (type !== "whole" && type !== "decimal" && type !== "date" && type !== "time") return undefined;
  const kind = type === "date" ? "date" : "number";
  const operator = typeof rule.operator === "string" && [
    "between", "notBetween", "equal", "notEqual", "greaterThan", "lessThan",
    "greaterThanOrEqual", "lessThanOrEqual",
  ].includes(rule.operator)
    ? rule.operator as "between" | "notBetween" | "equal" | "notEqual" | "greaterThan" | "lessThan" | "greaterThanOrEqual" | "lessThanOrEqual"
    : undefined;
  return {
    kind,
    ...(nativeFormulaNumber(formula1) !== undefined ? { minimum: nativeFormulaNumber(formula1) } : {}),
    ...(nativeFormulaNumber(formula2) !== undefined ? { maximum: nativeFormulaNumber(formula2) } : {}),
    ...(formula1 ? { formula1 } : {}),
    ...(formula2 ? { formula2 } : {}),
    ...(operator ? { operator } : {}),
    rejectInvalid,
    ...metadata,
  } as SheetValidation;
}

function validationMapFromProjection(projection: XlsxProjection, sheet: XlsxProjection["sheets"][number]) {
  const result = new Map<string, SheetValidation>();
  for (const rule of sheet.validations ?? []) {
    const validation = nativeValidationToEditor(rule, projection, sheet.name);
    if (!validation) continue;
    for (const range of nativeRanges(rule.sqref)) {
      try {
        for (const address of rangeAddresses(range)) result.set(address, validation);
      } catch {
        // Whole-column/whole-row rules remain in the native carry when they are
        // too large to materialize into the sparse editor cell model.
      }
    }
  }
  return result;
}

/** The editor rule id for one range of a native rule that covers several. */
function conditionalRangeId(ruleId: string, rangeIndex: number) {
  return rangeIndex ? `${ruleId}:range-${rangeIndex + 1}` : ruleId;
}

function nativeConditionalRuleId(editorId: string) {
  return editorId.replace(/:range-\d+$/, "");
}

/**
 * Excel's conditional formats as the editor's rules, one per range of each
 * native rule. Colours arrive resolved (`#RRGGBB`, theme and tint applied) by
 * the importer. Data bars are shown but not authored here: the workbook keeps
 * Excel's own rule.
 */
function editorConditionalFormatsFromProjection(sheet: XlsxProjection["sheets"][number]) {
  const result: SheetConditionalFormat[] = [];
  for (const group of sheet.conditionalFormats ?? []) {
    const ranges = typeof group.sqref === "string" ? group.sqref.split(/\s+/).filter(Boolean) : [];
    if (!ranges.length || !Array.isArray(group.rules)) continue;
    for (const raw of group.rules) {
      const rule = raw as NativeRule;
      const priority = nativeNumber(rule.priority);
      const stopIfTrue = rule.stopIfTrue !== undefined ? nativeBool(rule.stopIfTrue) : undefined;
      const ruleId = typeof rule.id === "string" ? rule.id : `conditional-${result.length + 1}`;
      const common = (rangeIndex: number) => ({
        id: conditionalRangeId(ruleId, rangeIndex),
        range: ranges[rangeIndex]!,
        ...(priority !== undefined ? { priority } : {}),
        ...(stopIfTrue !== undefined ? { stopIfTrue } : {}),
      });
      const type = rule.type;
      const formulas = Array.isArray(rule.formulas) ? rule.formulas.filter((value): value is string => typeof value === "string") : [];
      const colorScale = rule.colorScale as NativeRule | undefined;
      const colors = Array.isArray(colorScale?.colors) ? colorScale.colors.filter((value): value is string => typeof value === "string") : [];
      const fillColor = typeof rule.fillColor === "string" ? rule.fillColor : typeof rule.textColor === "string" ? "transparent" : "#DDF4EA";
      const paint = { fillColor, ...(typeof rule.textColor === "string" ? { textColor: rule.textColor } : {}) };
      let make: ((rangeIndex: number) => SheetConditionalFormat) | undefined;
      if (type === "colorScale" && (colors.length === 2 || colors.length === 3)) {
        make = (rangeIndex) => ({
          ...common(rangeIndex),
          kind: "color_scale",
          minimumColor: colors[0]!,
          ...(colors.length === 3 ? { midpointColor: colors[1]! } : {}),
          maximumColor: colors.at(-1)!,
        });
      } else if (type === "dataBar") {
        const bar = rule.dataBar as NativeRule | undefined;
        const color = typeof bar?.color === "string" ? bar.color : "#638EC6";
        make = (rangeIndex) => ({ ...common(rangeIndex), kind: "data_bar", color });
      } else if (type === "cellIs" && typeof rule.operator === "string") {
        const mapped = ({
          greaterThan: "greater_than",
          lessThan: "less_than",
          equal: "equal_to",
          notEqual: "not_equal_to",
          greaterThanOrEqual: "greater_equal",
          lessThanOrEqual: "less_equal",
          between: "between",
        } as const)[rule.operator as "greaterThan"];
        const value = nativeFormulaNumber(formulas[0]);
        const secondValue = nativeFormulaNumber(formulas[1]);
        if (mapped && value !== undefined)
          make = (rangeIndex) => ({
            ...common(rangeIndex),
            kind: "cell_is",
            operator: mapped,
            value,
            ...(secondValue !== undefined ? { secondValue } : {}),
            ...paint,
          });
      } else if (type === "containsText" && typeof rule.text === "string" && rule.text) {
        const text = rule.text;
        make = (rangeIndex) => ({ ...common(rangeIndex), kind: "text_contains", text, ...paint });
      }
      if (make) for (let index = 0; index < ranges.length; index += 1) result.push(make(index));
    }
  }
  return result;
}

function editorValidationRules(contentSheet: Record<string, unknown>) {
  const grouped = new Map<string, { validation: SheetValidation; addresses: string[] }>();
  const cells = record(contentSheet.cells);
  for (const [address, rawCell] of Object.entries(cells)) {
    const validation = record(rawCell).validation as SheetValidation | undefined;
    if (!validation || typeof validation.kind !== "string") continue;
    const key = JSON.stringify(validation);
    const existing = grouped.get(key);
    if (existing) existing.addresses.push(address.toUpperCase());
    else grouped.set(key, { validation, addresses: [address.toUpperCase()] });
  }
  return [...grouped.values()].map(({ validation, addresses }, index) => ({
    id: `xlsx:validation:editor:${index + 1}`,
    sqref: addresses.join(" "),
    type: validation.kind === "list" ? "list" : validation.kind === "date" ? "date" : validation.kind === "checkbox" ? "list" : "decimal",
    ...(validation.kind === "list"
      ? { formula1: validation.source ?? `"${validation.options.join(",")}"` }
      : validation.kind === "checkbox"
        ? { formula1: '"TRUE,FALSE"' }
        : {
            ...(validation.operator ? { operator: validation.operator } : { operator: "between" }),
            ...(validation.formula1 ?? validation.minimum !== undefined ? { formula1: validation.formula1 ?? String(validation.minimum) } : {}),
            ...(validation.formula2 ?? validation.maximum !== undefined ? { formula2: validation.formula2 ?? String(validation.maximum) } : {}),
          }),
    ...(validation.allowBlank ? { allowBlank: "1" } : {}),
    ...(validation.showDropDown !== undefined ? { showDropDown: validation.showDropDown ? "1" : "0" } : {}),
    ...(validation.showInputMessage !== undefined ? { showInputMessage: validation.showInputMessage ? "1" : "0" } : {}),
    ...(validation.showErrorMessage !== undefined ? { showErrorMessage: validation.showErrorMessage ? "1" : "0" } : {}),
    ...(validation.errorStyle ? { errorStyle: validation.errorStyle } : {}),
    ...(validation.errorTitle ? { errorTitle: validation.errorTitle } : {}),
    ...(validation.errorMessage ? { error: validation.errorMessage } : {}),
    ...(validation.promptTitle ? { promptTitle: validation.promptTitle } : {}),
    ...(validation.promptMessage ? { prompt: validation.promptMessage } : {}),
  }));
}

function editorConditionalRules(contentSheet: Record<string, unknown>, baseRules: ReadonlyMap<string, NativeRule> = new Map()) {
  const rules = Array.isArray(contentSheet.conditionalFormats) ? contentSheet.conditionalFormats : [];
  return rules.flatMap((candidate, index) => {
    const rule = candidate as Record<string, unknown>;
    // Data bars are Excel's own rules, kept in the workbook as they are.
    if (typeof rule.range !== "string" || typeof rule.kind !== "string" || rule.kind === "data_bar") return [];
    const colors = rule.kind === "color_scale"
      ? [String(rule.minimumColor), ...(typeof rule.midpointColor === "string" ? [rule.midpointColor] : []), String(rule.maximumColor)]
      : [];
    // A scale keeps the thresholds Excel gave it (a number, a percentile)
    // when it still has as many colours; a new scale runs low to high.
    const baseScale = record(baseRules.get(nativeConditionalRuleId(String(rule.id ?? "")))?.colorScale);
    const cfvo = Array.isArray(baseScale.cfvo) && baseScale.cfvo.length === colors.length
      ? baseScale.cfvo
      : colors.length === 3
        ? [{ type: "min" }, { type: "percentile", value: "50" }, { type: "max" }]
        : [{ type: "min" }, { type: "max" }];
    const native: NativeRule = {
      id: typeof rule.id === "string" ? rule.id : `conditional:editor:${index + 1}`,
      type: rule.kind === "color_scale" ? "colorScale" : rule.kind === "text_contains" ? "containsText" : "cellIs",
      ...(typeof rule.priority === "number" ? { priority: String(rule.priority) } : {}),
      ...(typeof rule.stopIfTrue === "boolean" ? { stopIfTrue: rule.stopIfTrue ? "1" : "0" } : {}),
      ...(rule.kind === "color_scale" ? {
        colorScale: { cfvo, colors },
      } : rule.kind === "text_contains" ? {
        text: String(rule.text),
        formulas: [`NOT(ISERROR(SEARCH("${String(rule.text).replaceAll('"', '""')}",A1)))`],
      } : {
        operator: ({ greater_than: "greaterThan", less_than: "lessThan", equal_to: "equal", not_equal_to: "notEqual", greater_equal: "greaterThanOrEqual", less_equal: "lessThanOrEqual", between: "between" } as Record<string, string>)[String(rule.operator)] ?? "equal",
        formulas: [String(rule.value), ...(typeof rule.secondValue === "number" ? [String(rule.secondValue)] : [])],
        fillColor: typeof rule.fillColor === "string" ? rule.fillColor : undefined,
        textColor: typeof rule.textColor === "string" ? rule.textColor : undefined,
      }),
    };
    return [{ id: typeof rule.id === "string" ? rule.id : native.id, sqref: rule.range, rules: [native] }];
  });
}

export function xlsxArtifactContent(projection: XlsxProjection): SheetsContent {
  const date1904 = projection.nativeBinding.date1904 === true;
  return {
    workbook: {
      calculationMode: projection.calculationMode ?? "automatic",
      locale: "en-US",
      namedRanges: Object.fromEntries(
        projection.definedNames.map((item) => [item.name, item.ref]),
      ),
      calculationVersion: 1,
      ...(date1904 ? { date1904: true } : {}),
    },
    sheets: projection.sheets.map((sheet) => {
      const validationByCell = validationMapFromProjection(projection, sheet);
      const cells = Object.fromEntries(
        sheet.cells.map((cell) => {
          const value =
            cell.value instanceof Date
              ? dateToSerial(cell.value, date1904)
              : cell.value;
          return [
            cell.ref,
            {
              ...(value !== undefined ? { value } : {}),
              ...(cell.formula
                ? {
                    formula: `=${cell.formula}`,
                    nativeFormulaSupport: cell.formulaSupport,
                  }
                : {}),
              ...((cell.format ??
              (cell.style ? normalizedCellFormat(cell.style) : undefined))
                ? { format: cell.format ?? normalizedCellFormat(cell.style) }
                : {}),
              ...(validationByCell.has(cell.ref)
                ? { validation: validationByCell.get(cell.ref) }
                : {}),
            },
          ];
        }),
      );
      for (const [address, validation] of validationByCell) {
        if (cells[address]) continue;
        cells[address] = { value: null, validation };
      }
      const conditionalFormats = editorConditionalFormatsFromProjection(sheet);
      return {
      id: sheet.id,
      name: sheet.name,
      cells,
      tables: (sheet.tables ?? []).map((table) => ({
        id: table.id,
        name: table.name,
        range: table.range,
        ...(tableLook(table.style) ? { style: tableLook(table.style) } : {}),
        ...(table.totalsRow ? { totalsRow: true } : {}),
        filters: (table.filters ?? []).map((filter) => ({
          column: filter.column,
          allowedValues: filter.allowedValues.filter(
            (value): value is string | number | boolean | null =>
              typeof value === "string" ||
              typeof value === "number" ||
              typeof value === "boolean" ||
              value === null,
          ),
        })),
        ...(table.sort ? { sort: table.sort } : {}),
      })),
      charts: (sheet.charts ?? []).map((chart) => ({
        id: chart.id,
        type: chart.type,
        sourceRange: canonicalChartRange(chart.sourceRange, sheet.name),
        title: chart.title,
        ...(chart.xTitle ? { xTitle: chart.xTitle } : {}),
        ...(chart.yTitle ? { yTitle: chart.yTitle } : {}),
        ...(chart.trendline ? { trendline: true } : {}),
        ...(chart.errorBars ? { errorBars: chart.errorBars } : {}),
        ...(chart.showLegend === false ? { showLegend: false } : {}),
        position: chart.position,
        ...(chart.series?.length ? { series: contentChartSeries(chart.series) } : {}),
      })),
      mergedRanges: [...sheet.merges],
      frozenRows: sheet.frozenRows,
      frozenColumns: sheet.frozenColumns,
      rowCount: sheet.rowCount,
      columnCount: sheet.columnCount,
      hiddenRows: sheet.hiddenRows ?? [],
      hiddenColumns: sheet.hiddenColumns ?? [],
      // The editor draws pixels; Excel stores characters and points.
      columnWidths: convertSizes(sheet.columnWidths, excelWidthToPixels),
      rowHeights: convertSizes(sheet.rowHeights, pointsToPixels),
      ...(sheet.hidden ? { hidden: true } : {}),
      ...(sheet.showGridlines !== undefined ? { showGridlines: sheet.showGridlines } : {}),
      ...(sheet.showHeadings !== undefined ? { showHeadings: sheet.showHeadings } : {}),
      ...(sheet.tabColor ? { tabColor: sheet.tabColor } : {}),
      conditionalFormats: conditionalFormats as unknown as SheetsContent["sheets"][number]["conditionalFormats"],
      };
    }),
    activeSheetId: projection.activeSheetId ?? projection.sheets[0]?.id ?? "",
    nativeBinding: projection.nativeBinding,
  };
}

/** Convex documents and mutation arguments cap near 1 MiB. A 200k-cell
 * workbook's full projection cannot live on `spectraArtifacts.content`; the
 * native payload in storage is the durable source, and open returns the live
 * projection to the editor over HTTP. */
export const CONVEX_ARTIFACT_CONTENT_BUDGET_BYTES = 700_000;

function jsonBytes(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

function sheetActivationShell(content: unknown) {
  const source = record(content);
  const workbook = record(source.workbook);
  const sheets = Array.isArray(source.sheets) ? source.sheets : [];
  const namedRanges = Object.fromEntries(
    Object.entries(record(workbook.namedRanges)).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
  return {
    source,
    workbook: {
      calculationMode:
        workbook.calculationMode === "manual" ? "manual" : "automatic",
      locale: typeof workbook.locale === "string" ? workbook.locale : "en-US",
      namedRanges,
      calculationVersion:
        typeof workbook.calculationVersion === "number"
          ? workbook.calculationVersion
          : 1,
      ...(workbook.date1904 === true ? { date1904: true } : {}),
    },
    sheets,
    activeSheetId:
      typeof source.activeSheetId === "string"
        ? source.activeSheetId
        : typeof record(sheets[0]).id === "string"
          ? String(record(sheets[0]).id)
          : "",
  };
}

function stripSheetCellsForActivation(content: unknown) {
  const shell = sheetActivationShell(content);
  return {
    ...shell.source,
    workbook: shell.workbook,
    sheets: shell.sheets.map((sheet, index) => {
      const row = record(sheet);
      return {
        id: typeof row.id === "string" ? row.id : `sheet-${index + 1}`,
        name: typeof row.name === "string" ? row.name : `Sheet ${index + 1}`,
        cells: {},
        tables: Array.isArray(row.tables) ? row.tables : [],
        charts: Array.isArray(row.charts) ? row.charts : [],
        mergedRanges: Array.isArray(row.mergedRanges)
          ? row.mergedRanges.filter(
              (range): range is string => typeof range === "string",
            )
          : [],
        frozenRows:
          typeof row.frozenRows === "number" ? row.frozenRows : undefined,
        frozenColumns:
          typeof row.frozenColumns === "number" ? row.frozenColumns : undefined,
      };
    }),
    activeSheetId: shell.activeSheetId,
    nativeBinding: shell.source.nativeBinding,
  };
}

/**
 * Keep as many occupied cells as fit under the Convex hot-row budget.
 * Wiping every cell made Library 200k imports look like an Empty sheet and
 * failed hollow-content guards on complete — the native package remains the
 * lossless source; the hot row only needs a durable nonempty head.
 */
function boundSheetCellsForActivation(content: unknown, budgetBytes: number) {
  const shell = sheetActivationShell(content);
  const sheetEntries = shell.sheets.map((sheet, index) => {
    const row = record(sheet);
    return {
      id: typeof row.id === "string" ? row.id : `sheet-${index + 1}`,
      name: typeof row.name === "string" ? row.name : `Sheet ${index + 1}`,
      // Prefer sheetCellEntries so Convex chunked storage still yields a
      // nonempty activation head (Object.entries on {encoding,chunks} is hollow).
      entries: sheetCellEntries(row.cells),
      tables: Array.isArray(row.tables) ? row.tables : [],
      charts: Array.isArray(row.charts) ? row.charts : [],
      mergedRanges: Array.isArray(row.mergedRanges)
        ? row.mergedRanges.filter(
            (range): range is string => typeof range === "string",
          )
        : [],
      frozenRows: typeof row.frozenRows === "number" ? row.frozenRows : undefined,
      frozenColumns:
        typeof row.frozenColumns === "number" ? row.frozenColumns : undefined,
    };
  });
  let keep = sheetEntries.map((sheet) => sheet.entries.length);
  const build = (counts: number[]) => {
    const next = {
      ...shell.source,
      workbook: shell.workbook,
      sheets: sheetEntries.map((sheet, index) => ({
        id: sheet.id,
        name: sheet.name,
        cells: Object.fromEntries(sheet.entries.slice(0, counts[index] ?? 0)),
        tables: sheet.tables,
        charts: sheet.charts,
        mergedRanges: sheet.mergedRanges,
        frozenRows: sheet.frozenRows,
        frozenColumns: sheet.frozenColumns,
      })),
      activeSheetId: shell.activeSheetId,
      nativeBinding: shell.source.nativeBinding,
    };
    return encodeArtifactContentForStorage("sheets", next);
  };
  let candidate = build(keep);
  if (jsonBytes(candidate) <= budgetBytes) return candidate;
  while (jsonBytes(candidate) > budgetBytes && keep.some((count) => count > 0)) {
    keep = keep.map((count) => Math.floor(count / 2));
    candidate = build(keep);
  }
  return candidate;
}

function stripPresentationObjectsForActivation(content: unknown) {
  const source = record(content);
  const slides = Array.isArray(source.slides) ? source.slides : [];
  return {
    ...source,
    slides: slides.map((slide, index) => {
      const row = record(slide);
      const objects = Array.isArray(row.objects) ? row.objects : [];
      const title =
        typeof row.title === "string" && row.title.trim()
          ? row.title
          : `Slide ${index + 1}`;
      return {
        ...row,
        title,
        objects: objects.slice(0, 1).map((object) => {
          const item = record(object);
          return {
            ...item,
            content:
              typeof item.content === "string"
                ? item.content.slice(0, 240)
                : item.content,
          };
        }),
        speakerNotes:
          typeof row.speakerNotes === "string"
            ? row.speakerNotes.slice(0, 240)
            : "",
      };
    }),
  };
}

/**
 * Activation writes identity and sheet/slide lists into Convex. Occupied cells
 * and dense slide objects stay in the native payload and the HTTP open
 * response so a 200k-cell book or 120-slide deck cannot blow the document cap.
 */
export function convexSafeFidelityMap(map: unknown) {
  const stored = storedFidelityMap(map);
  if (jsonBytes(stored) <= 80_000) return stored;
  // A shape the compact form does not know (a bare list, say) still never overflows.
  return {
    truncated: true,
    message:
      "Native features Spectra cannot edit remain in the original package.",
  };
}

export function convexSafeOfficeActivationContent(
  typeKey: "sheets" | "presentation",
  content: unknown,
): unknown {
  const encoded = encodeArtifactContentForStorage(typeKey, content);
  if (jsonBytes(encoded) <= CONVEX_ARTIFACT_CONTENT_BUDGET_BYTES)
    return encoded;
  if (typeKey === "sheets") {
    const bounded = boundSheetCellsForActivation(
      content,
      CONVEX_ARTIFACT_CONTENT_BUDGET_BYTES,
    );
    if (jsonBytes(bounded) <= CONVEX_ARTIFACT_CONTENT_BUDGET_BYTES)
      return bounded;
  }
  const compact =
    typeKey === "sheets"
      ? stripSheetCellsForActivation(content)
      : stripPresentationObjectsForActivation(content);
  const next = encodeArtifactContentForStorage(typeKey, compact);
  if (jsonBytes(next) <= CONVEX_ARTIFACT_CONTENT_BUDGET_BYTES) return next;
  return encodeArtifactContentForStorage(
    typeKey,
    typeKey === "sheets"
      ? {
          ...stripSheetCellsForActivation(content),
          workbook: {
            calculationMode: "automatic" as const,
            locale: "en-US",
            namedRanges: {},
            calculationVersion: 1,
          },
        }
      : {
          ...record(content),
          slides: [],
        },
  );
}

export function bindPptxProjectionSource(
  projection: PptxProjection,
  artifactId: string,
  payloadHash: string,
): PptxProjection {
  return pptxProjectionSchema.parse({
    ...projection,
    nativeBinding: {
      ...projection.nativeBinding,
      sourceArtifactId: artifactId,
      sourcePayloadHash: payloadHash,
    },
  });
}

export function pptxNativeMediaUrl(
  binding: unknown,
  partName: string,
) {
  const source = record(binding);
  const artifactId =
    typeof source.sourceArtifactId === "string" ? source.sourceArtifactId : "";
  const payloadHash =
    typeof source.sourcePayloadHash === "string"
      ? source.sourcePayloadHash
      : "";
  if (
    !artifactId ||
    !/^[a-f0-9]{64}$/.test(payloadHash) ||
    !/^\/ppt\/media\/[^/\\\u0000-\u001f]{1,400}$/u.test(partName)
  )
    return "";
  const query = new URLSearchParams({
    artifactId,
    payloadHash,
    partName,
  });
  return `/api/spectra/lenses/office/media?${query.toString()}`;
}

export function pptxArtifactContent(
  projection: PptxProjection,
): PresentationContent {
  return {
    theme: {
      id: "native-pptx",
      name: "PowerPoint theme",
      ...(projection.nativeBinding.themeFonts
        ? { fonts: projection.nativeBinding.themeFonts }
        : {}),
    },
    settings: {
      aspectRatio:
        projection.nativeBinding.canvasWidthEmu &&
        projection.nativeBinding.canvasHeightEmu &&
        projection.nativeBinding.canvasWidthEmu /
          projection.nativeBinding.canvasHeightEmu <
          1.55
          ? "4:3"
          : "16:9",
      // A PowerPoint slide shows its number only where the deck puts one.
      showSlideNumbers: false,
    },
    slides: projection.slides.map((slide) => {
      return {
        id: slide.id,
        title: slide.title,
        ...(slide.layoutPartName ? { layoutId: slide.layoutPartName } : {}),
        ...(slide.hidden ? { hidden: true } : {}),
        ...(slide.background ? { background: slide.background } : {}),
        // The lens reads the file's notes pages, so the studio has to receive
        // them. Dropping them here made an opened deck look as though it had no
        // speaker notes at all, and then saving could only ever write them back
        // as empty.
        ...(slide.speakerNotes ? { speakerNotes: slide.speakerNotes } : {}),
        // Editor content is authored independently of the base projection it is
        // later diffed against; sharing object records let an edit rewrite the base.
        objects: structuredClone(slide.objects),
        ...(slide.transition && slide.transition.kind !== "none" ? { transition: slide.transition } : {}),
        ...((slide.hasTransition && !slide.transition) || slide.hasTiming
          ? {
              nativeCompatibility: {
                ...(slide.hasTransition && !slide.transition
                  ? { transition: "preserved" as const }
                  : {}),
                ...(slide.hasTiming
                  ? { animations: "preserved" as const }
                  : {}),
              },
            }
          : {}),
      };
    }),
    nativeBinding: projection.nativeBinding,
  };
}

const xlsxEditorContentSchema = z
  .object({
    sheets: z.array(
      z
        .object({
          id: z.string(),
          cells: z.record(
            z.string(),
            z
              .object({
                value: z.unknown().optional(),
                formula: z.string().optional(),
                format: z.record(z.string(), z.unknown()).optional(),
              })
              .passthrough(),
          ),
          mergedRanges: z.array(z.string()).optional(),
          frozenRows: z.number().int().nonnegative().optional(),
          frozenColumns: z.number().int().nonnegative().optional(),
          rowCount: z.number().int().positive().optional(),
          columnCount: z.number().int().positive().optional(),
        })
        .passthrough(),
    ),
  })
  .passthrough();

function isEditableNativeValidation(rule: NativeRule) {
  return ["list", "whole", "decimal", "date", "time"].includes(String(rule.type));
}

function isEditableNativeConditional(rule: NativeRule) {
  if (rule.type === "cellIs") return rule.operator !== "notBetween";
  if (rule.type === "containsText") return true;
  if (rule.type !== "colorScale") return false;
  const scale = record(rule.colorScale);
  return Array.isArray(scale.colors) && (scale.colors.length === 2 || scale.colors.length === 3);
}

function validationMapSignature(map: Map<string, SheetValidation>) {
  return JSON.stringify([...map.entries()].sort(([left], [right]) => left.localeCompare(right)));
}

function conditionalModelSignature(value: unknown) {
  // Key order is not meaning: the editor's normalizer and the importer build
  // the same rule in different orders.
  return JSON.stringify(
    (Array.isArray(value) ? value : [])
      .map((candidate) => candidate as Record<string, unknown>)
      .sort((left, right) => String(left.id ?? "").localeCompare(String(right.id ?? "")))
      .map((rule) => Object.fromEntries(Object.entries(rule).filter(([, entry]) => entry !== undefined).sort(([left], [right]) => left.localeCompare(right)))),
  );
}

function nativeValidationsForContent(
  contentSheet: Record<string, unknown>,
  baseProjection: XlsxProjection,
  baseSheet: XlsxProjection["sheets"][number],
) {
  const incoming = editorValidationRules(contentSheet);
  const baseMap = validationMapFromProjection(baseProjection, baseSheet);
  const nextMap = new Map<string, SheetValidation>();
  for (const rule of incoming) {
    const validation = nativeValidationToEditor(rule, baseProjection, baseSheet.name);
    if (!validation) continue;
    for (const range of nativeRanges(rule.sqref)) {
      try {
        for (const address of rangeAddresses(range)) nextMap.set(address, validation);
      } catch {
        // Retain the native rule below when a whole-column range is too large
        // for the collaborative sparse-cell model.
      }
    }
  }
  if (validationMapSignature(baseMap) === validationMapSignature(nextMap)) return baseSheet.validations ?? [];
  return [
    ...(baseSheet.validations ?? []).filter((rule) => !isEditableNativeValidation(rule)),
    ...incoming,
  ];
}

function nativeConditionalFormatsForContent(
  contentSheet: Record<string, unknown>,
  baseSheet: XlsxProjection["sheets"][number],
) {
  const incoming = Array.isArray(contentSheet.conditionalFormats) ? contentSheet.conditionalFormats : [];
  const baseModel = editorConditionalFormatsFromProjection(baseSheet);
  if (conditionalModelSignature(baseModel) === conditionalModelSignature(incoming)) return baseSheet.conditionalFormats ?? [];
  return [
    ...(baseSheet.conditionalFormats ?? []).map((group) => ({
      ...group,
      rules: Array.isArray(group.rules) ? group.rules.filter((rule) => !isEditableNativeConditional(rule as NativeRule)) : [],
    })).filter((group) => Array.isArray(group.rules) && group.rules.length),
    ...editorConditionalRules(
      contentSheet,
      new Map((baseSheet.conditionalFormats ?? []).flatMap((group) =>
        (Array.isArray(group.rules) ? group.rules : []).flatMap((rule) => {
          const native = rule as NativeRule;
          return typeof native.id === "string" ? [[native.id, native] as const] : [];
        }),
      )),
    ),
  ];
}

/** The one Sheets editor-model -> XLSX projection transform. */
export function xlsxProjectionFromContent(
  content: unknown,
  base: XlsxProjection,
): XlsxProjection {
  if (content == null) return base;
  const raw = xlsxEditorContentSchema.parse(
    decodeSheetsContentFromStorage(content),
  );
  const byId = new Map(raw.sheets.map((sheet) => [sheet.id, sheet]));
  const older = hasOlderXlsxReading(content);
  const projection = xlsxProjectionSchema.parse({
    ...base,
    sheets: base.sheets.map((sheet) => {
      const next = byId.get(sheet.id);
      if (!next) return sheet;
      const nextRecord = next as Record<string, unknown>;
      const previousByRef = new Map(
        sheet.cells.map((cell) => [cell.ref, cell]),
      );
      let rowCount = next.rowCount ?? sheet.rowCount;
      let columnCount = next.columnCount ?? sheet.columnCount;
      const cellCoordinates = new Map<string, { row: number; column: number }>();
      const cells = Object.entries(next.cells).map(([rawRef, value]) => {
        const ref = rawRef.toUpperCase();
        const coordinate = parseAddress(ref);
        if (coordinate) {
          cellCoordinates.set(ref, coordinate);
          if (rowCount !== undefined) rowCount = Math.max(rowCount, coordinate.row + 1);
          if (columnCount !== undefined) columnCount = Math.max(columnCount, coordinate.column + 1);
        }
        const previous = previousByRef.get(ref);
        // The file follows the page: a cell without a formula there has none
        // here, and one without either is empty.
        const written =
          typeof value.formula === "string" && value.formula
            ? plainFormula(value.formula.replace(/^=/, ""))
            : undefined;
        // Two spellings of one formula are no edit: the file keeps its own.
        const nextFormula =
          written && previous?.formula && formulaIdentity(written) === formulaIdentity(previous.formula)
            ? previous.formula
            : written;
        const nextValue =
          value.value === undefined ? (nextFormula ? (previous?.value ?? null) : null) : value.value;
        const format =
          "format" in value
            ? Object.keys(record(value.format)).length
              ? value.format
              : sheet.defaultCellFormat
            : previous?.format ?? sheet.defaultCellFormat;
        const { formula: _formula, formulaSupport: _support, formulaCache: _cache, ...held } = previous ?? {
          id: `xlsx:${sheet.id.replace(/^xlsx:sheet:/, "")}:${ref}`,
          ref,
          value: null,
        };
        return {
          ...held,
          value: nextValue,
          ...(format ? { format } : {}),
          ...(nextFormula
            ? {
                formula: nextFormula,
                formulaSupport: xlsxFormulaSupport(nextFormula),
                formulaCache:
                  nextFormula === previous?.formula
                    ? previous?.formulaCache
                    : "absent" as const,
              }
            : {}),
        };
      });
      const tables = Array.isArray(nextRecord.tables)
        ? nextRecord.tables.flatMap((candidate) => {
            const table = record(candidate);
            if (typeof table.name !== "string" || typeof table.range !== "string") return [];
            const previous = (sheet.tables ?? []).find((item) => item.id === table.id || item.name === table.name);
            const headed = table.headerRow !== false;
            const names = headed ? tableHeaderNames(cells, table.range) : [];
            // Excel names a table's columns by their header cells and calls the file damaged when the two disagree.
            const renamed = headed && (!previous || !sameData(names, tableHeaderNames(sheet.cells, previous.range)));
            if (renamed) writeTableHeaders(cells, table.range, names, sheet.id);
            return [{
              id: typeof table.id === "string" ? table.id : previous?.id ?? `xlsx:table:${sheet.id}:${table.name}`,
              name: table.name,
              range: table.range,
              columns: renamed ? names.map((name) => name.replace(/\r?\n/g, "_x000a_")) : previous?.columns ?? [],
              headerRow: table.headerRow !== false,
              totalsRow: table.totalsRow === true,
              ...(Object.prototype.hasOwnProperty.call(table, "style")
                ? { style: previous?.style && table.style === tableLook(previous.style) ? previous.style : table.style === null || table.style === "plain" ? null : typeof table.style === "string" && table.style.startsWith("TableStyle") ? table.style : table.style === "striped" ? "TableStyleMedium2" : table.style === "accent" ? "TableStyleMedium4" : previous?.style ?? null }
                : previous?.style ? { style: previous.style } : {}),
              filters: Array.isArray(table.filters) ? table.filters : previous?.filters ?? [],
              ...(table.sort ? { sort: table.sort as NonNullable<typeof previous>["sort"] } : {}),
              ...(previous?.partName ? { partName: previous.partName } : {}),
            }];
          })
        : sheet.tables ?? [];
      // Yjs preserves insertion order, while native XLSX readback is ordered by
      // worksheet coordinate. Canonicalize the projection so semantic digests
      // do not depend on when a distant cell was inserted into the editor map.
      cells.sort((left, right) => {
        const leftCoordinate = (cellCoordinates.get(left.ref) ?? parseAddress(left.ref));
        const rightCoordinate = (cellCoordinates.get(right.ref) ?? parseAddress(right.ref));
        if (!leftCoordinate || !rightCoordinate) return left.ref.localeCompare(right.ref);
        return leftCoordinate.row - rightCoordinate.row || leftCoordinate.column - rightCoordinate.column;
      });
      const nextCharts = Array.isArray(nextRecord.charts) ? nextRecord.charts : [];
      const heldCharts = new Set(nextCharts.map((candidate) => record(candidate).id));
      // A range that names no sheet is this one's, by the name it has now.
      const ownName = typeof nextRecord.name === "string" ? nextRecord.name : sheet.name;
      const charts = Array.isArray(nextRecord.charts)
        ? nextCharts.flatMap((candidate, chartIndex) => {
            const chart = record(candidate);
            if (typeof chart.sourceRange !== "string") return [];
            // A chart made here gets its name in the file only once saved, so
            // until then its place tells which one it is.
            const placed = (sheet.charts ?? [])[chartIndex];
            const previous = (sheet.charts ?? []).find((item) => item.id === chart.id)
              ?? (placed && !heldCharts.has(placed.id) ? placed : undefined);
            const position = record(chart.position);
            const sourceRange = canonicalChartRange(chart.sourceRange, ownName);
            const { xTitle: _xTitle, yTitle: _yTitle, trendline: _trendline, errorBars: _errorBars, series: heldSeries, ...kept } = previous ?? {
              id: typeof chart.id === "string" ? chart.id : `xlsx:chart:${sheet.id}:new`, type: "line" as const, sourceRange, title: "Chart", position: { x: 0, y: 0, width: 760, height: 320 },
            } as NonNullable<typeof previous>;
            // Pointed at other cells, a chart no longer reads the series it had.
            const repointed = previous?.sourceRange !== sourceRange &&
              (!Array.isArray(chart.series) || sameData(chart.series, contentChartSeries(heldSeries)));
            const asked = repointed ? undefined : Array.isArray(chart.series) ? chartSeriesFromContent(chart.series) : heldSeries;
            const type = chartTypeInFile(typeof chart.type === "string" ? chart.type : kept.type, asked?.length ?? rangeWidth(sourceRange) - 1);
            const series = asked && seriesAsType(asked, type, heldSeries);
            return [{
              ...kept,
              type,
              sourceRange,
              ...(typeof chart.title === "string" ? { title: chart.title } : {}),
              ...chartDetailsFromContent(chart, ownName),
              ...(typeof chart.showLegend === "boolean" ? { showLegend: chart.showLegend } : {}),
              ...(Object.keys(position).length ? { position: { x: Number(position.x) || 0, y: Number(position.y) || 0, width: Number(position.width) || 760, height: Number(position.height) || 320 } } : {}),
              ...(series?.length ? { series } : {}),
            }];
          }).concat(older ? (sheet.charts ?? []).filter((chart) => !heldCharts.has(chart.id)) : []) // Never seen on the page, so nobody took them away.
        : sheet.charts ?? [];
      const validations = nativeValidationsForContent(nextRecord, base, sheet);
      const conditionalFormats = Object.prototype.hasOwnProperty.call(nextRecord, "conditionalFormats")
        ? nativeConditionalFormatsForContent(nextRecord, sheet)
        : sheet.conditionalFormats ?? [];
      return {
        ...sheet,
        name: typeof nextRecord.name === "string" ? nextRecord.name : sheet.name,
        cells,
        // Editors can add a valid cell beyond the imported worksheet's <dimension>.
        // Keep the semantic extent in step with those cells so native readback
        // verifies the same range that the user's edit created.
        // An omitted extent is not an authored dimension change. Native cell
        // writes maintain their own bounds; never invent zero for an empty sheet.
        ...(rowCount !== undefined ? { rowCount } : {}),
        ...(columnCount !== undefined ? { columnCount } : {}),
        merges: next.mergedRanges ?? sheet.merges,
        frozenRows: next.frozenRows ?? sheet.frozenRows,
        frozenColumns: next.frozenColumns ?? sheet.frozenColumns,
        ...(Array.isArray(nextRecord.hiddenRows) ? { hiddenRows: nextRecord.hiddenRows.filter((entry): entry is number => typeof entry === "number") } : {}),
        ...(Array.isArray(nextRecord.hiddenColumns) ? { hiddenColumns: nextRecord.hiddenColumns.filter((entry): entry is number => typeof entry === "number") } : {}),
        ...(nextRecord.columnWidths && typeof nextRecord.columnWidths === "object" ? { columnWidths: sizesToExcel(record(nextRecord.columnWidths) as Record<string, number>, sheet.columnWidths, excelWidthToPixels, pixelsToExcelWidth) } : {}),
        ...(nextRecord.rowHeights && typeof nextRecord.rowHeights === "object" ? { rowHeights: sizesToExcel(record(nextRecord.rowHeights) as Record<string, number>, sheet.rowHeights, pointsToPixels, pixelsToPoints) } : {}),
        ...(Object.prototype.hasOwnProperty.call(nextRecord, "hidden")
          ? (typeof nextRecord.hidden === "boolean" ? { hidden: nextRecord.hidden } : { hidden: undefined })
          : {}),
        ...(typeof nextRecord.showGridlines === "boolean" ? { showGridlines: nextRecord.showGridlines } : {}),
        ...(typeof nextRecord.showHeadings === "boolean" ? { showHeadings: nextRecord.showHeadings } : {}),
        ...(Object.prototype.hasOwnProperty.call(nextRecord, "tabColor")
          ? (typeof nextRecord.tabColor === "string" ? { tabColor: nextRecord.tabColor } : { tabColor: undefined })
          : {}),
        tables,
        charts,
        validations,
        conditionalFormats,
      };
    }),
  });
  const projectedById = new Map(projection.sheets.map((sheet) => [sheet.id, sheet]));
  const orderedSheets = raw.sheets.map((next, index) => {
    const existing = projectedById.get(next.id);
    if (existing) return existing;
    const nextRecord = next as Record<string, unknown>;
    const cells = Object.entries(next.cells).map(([rawRef, value]) => {
      const ref = rawRef.toUpperCase();
      const formula = typeof value.formula === "string" && value.formula ? value.formula.replace(/^=/, "") : undefined;
      return {
        id: `xlsx:new:${next.id}:${ref}`,
        ref,
        value: value.value === undefined ? null : value.value,
        ...(formula ? { formula, formulaSupport: xlsxFormulaSupport(formula), formulaCache: "absent" as const } : {}),
        ...(value.format ? { format: value.format } : {}),
      };
    });
    return {
      id: next.id,
      name: typeof nextRecord.name === "string" ? nextRecord.name : `Sheet ${index + 1}`,
      cells,
      merges: next.mergedRanges ?? [],
      frozenRows: next.frozenRows ?? 0,
      frozenColumns: next.frozenColumns ?? 0,
      ...(typeof nextRecord.rowCount === "number" ? { rowCount: nextRecord.rowCount } : {}),
      ...(typeof nextRecord.columnCount === "number" ? { columnCount: nextRecord.columnCount } : {}),
      tables: Array.isArray(nextRecord.tables) ? nextRecord.tables.flatMap((candidate) => {
        const table = record(candidate);
        if (typeof table.name !== "string" || typeof table.range !== "string") return [];
        return [{ id: typeof table.id === "string" ? table.id : `xlsx:table:${next.id}:${table.name}`, name: table.name, range: table.range, columns: Array.isArray(table.columns) ? table.columns.filter((entry): entry is string => typeof entry === "string") : [], headerRow: table.headerRow !== false, totalsRow: table.totalsRow === true, ...(table.style === "striped" ? { style: "TableStyleMedium2" } : table.style === "accent" ? { style: "TableStyleMedium4" } : {}), filters: Array.isArray(table.filters) ? table.filters : [], ...(table.sort ? { sort: table.sort as { column: number; direction: "asc" | "desc" } } : {}) }];
      }) : [],
      charts: Array.isArray(nextRecord.charts) ? nextRecord.charts.flatMap((candidate) => {
        const chart = record(candidate);
        if (typeof chart.sourceRange !== "string") return [];
        const position = record(chart.position);
        return [{ id: typeof chart.id === "string" ? chart.id : `xlsx:chart:${next.id}:new`, type: typeof chart.type === "string" ? chart.type : "line", sourceRange: canonicalChartRange(chart.sourceRange, typeof nextRecord.name === "string" ? nextRecord.name : `Sheet ${index + 1}`), title: typeof chart.title === "string" ? chart.title : "Chart", ...chartDetailsFromContent(chart, typeof nextRecord.name === "string" ? nextRecord.name : `Sheet ${index + 1}`), ...(typeof chart.showLegend === "boolean" ? { showLegend: chart.showLegend } : {}), position: { x: Number(position.x) || 0, y: Number(position.y) || 0, width: Number(position.width) || 760, height: Number(position.height) || 320 }, ...(Array.isArray(chart.series) ? { series: chartSeriesFromContent(chart.series) } : {}) }];
      }) : [],
      validations: editorValidationRules(nextRecord),
      conditionalFormats: editorConditionalRules(nextRecord),
    };
  });
  const rawRecord = raw as unknown as Record<string, unknown>;
  const rawWorkbook = record(rawRecord.workbook);
  return xlsxProjectionSchema.parse({
    ...projection,
    sheets: orderedSheets,
    ...(rawWorkbook.calculationMode === "manual" ? { calculationMode: "manual" as const } : {}),
    ...(typeof rawRecord.activeSheetId === "string" ? { activeSheetId: rawRecord.activeSheetId } : {}),
  });
}

function canonicalChartRange(value: string, defaultSheet: string) {
  const bang = value.lastIndexOf("!");
  const rawSheet = bang >= 0
    ? value.slice(0, bang).replace(/^'|'$/g, "").replaceAll("''", "'")
    : defaultSheet;
  const local = bang >= 0 ? value.slice(bang + 1) : value;
  const absoluteLocal = local.split(":").map((part) => part.replace(/^\$?([A-Z]{1,3})\$?([1-9][0-9]*)$/i, (_match, column: string, row: string) => `$${column.toUpperCase()}$${row}`)).join(":");
  return `${quoteSheetPrefix(rawSheet)}${absoluteLocal}`;
}

/** How the page shows one of Excel's sixty table styles; the file keeps its own until the page asks for another. */
function tableLook(style: string | null | undefined) {
  return style && /^TableStyle/i.test(style) ? (/Medium|Light|Dark/i.test(style) ? "striped" as const : "plain" as const) : undefined;
}

type ProjectedCells = Array<{ ref: string; value: unknown; id?: string }>;

function headerRefs(range: string) {
  const area = parseRange(range.replaceAll("$", ""));
  if (!area) return [];
  const row = Math.min(area.start.row, area.end.row);
  const first = Math.min(area.start.column, area.end.column);
  return Array.from({ length: Math.abs(area.end.column - area.start.column) + 1 }, (_, index) => coordinateToAddress({ row, column: first + index }));
}

/** What Excel would call a table's columns: their header cells, with an empty one numbered and a repeated one told apart. */
function tableHeaderNames(cells: ProjectedCells, range: string) {
  const refs = headerRefs(range);
  const wanted = new Set(refs);
  const texts = new Map(cells.filter((cell) => wanted.has(cell.ref)).map((cell) => [cell.ref, cell.value === null || cell.value === undefined ? "" : String(cell.value)]));
  const used = new Set<string>();
  return refs.map((ref, index) => {
    const base = texts.get(ref)?.trim() ? texts.get(ref)! : `Column${index + 1}`;
    let name = base;
    for (let suffix = 2; used.has(name.toLowerCase()); suffix += 1) name = `${base}${suffix}`;
    used.add(name.toLowerCase());
    return name;
  });
}

function writeTableHeaders(cells: ProjectedCells, range: string, names: string[], sheetId: string) {
  headerRefs(range).forEach((ref, index) => {
    const at = cells.findIndex((cell) => cell.ref === ref);
    if (at >= 0 && cells[at]!.value === names[index]) return;
    const { formula: _formula, formulaSupport: _support, formulaCache: _cache, ...held } = (at >= 0 ? cells[at]! : { id: `xlsx:${sheetId.replace(/^xlsx:sheet:/, "")}:${ref}`, ref }) as Record<string, unknown>;
    const next = { ...held, value: names[index] } as ProjectedCells[number];
    if (at >= 0) cells[at] = next;
    else cells.push(next);
  });
}

function contentChartSeries(series: NonNullable<XlsxProjection["sheets"][number]["charts"]>[number]["series"]) {
  return series?.map((entry) => ({
    ...(entry.name !== undefined ? { name: entry.name } : {}),
    ...(entry.categories !== undefined ? { categories: entry.categories } : {}),
    ...(entry.values !== undefined ? { values: entry.values } : {}),
    ...(entry.chartType !== undefined ? { chartType: entry.chartType } : {}),
    ...(entry.axis !== undefined ? { axis: entry.axis } : {}),
  }));
}

function chartSeriesFromContent(series: unknown[]) {
  return series.map((candidate) => {
    const entry = record(candidate);
    return {
      ...(typeof entry.name === "string" ? { name: entry.name } : {}),
      ...(typeof entry.categories === "string" ? { categories: entry.categories } : {}),
      ...(typeof entry.values === "string" ? { values: entry.values } : {}),
      ...(typeof entry.chartType === "string" ? { chartType: entry.chartType } : {}),
      ...(typeof entry.axis === "string" ? { axis: entry.axis } : {}),
    };
  });
}

function rangeWidth(value: string) {
  const range = parseRange(value.split("!").at(-1)?.replaceAll("$", "") ?? "");
  return range ? Math.abs(range.end.column - range.start.column) + 1 : 1;
}

/** Columns with lines over them take two series; with one, the file has a column chart. */
function chartTypeInFile(type: string, seriesCount: number) {
  return type === "combo" && seriesCount < 2 ? "column" : type;
}

type ChartSeries = { chartType?: unknown; axis?: unknown };

/** Series name the kind of plot they are drawn as, so they follow when the chart becomes another kind. */
function seriesAsType(series: ChartSeries[], type: string, inFile: ChartSeries[] | undefined) {
  if (type === "combo") {
    const lines = series.filter((entry) => entry.chartType === "line").length;
    return lines && lines < series.length ? series : series.map((entry, index) => ({ ...entry, chartType: index ? "line" : "column" }));
  }
  return series.map(({ chartType: _chartType, axis: _axis, ...entry }, index) => ({
    ...entry,
    ...(type === "pie" ? {} : { chartType: type === "histogram" ? "column" : type }),
    ...(inFile?.[index]?.axis ? { axis: inFile[index]!.axis } : {}),
  }));
}

/** Whether two values hold the same, in whatever order their fields were written. */
function sameData(left: unknown, right: unknown) {
  const sorted = (_key: string, value: unknown) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value;
  return JSON.stringify(left, sorted) === JSON.stringify(right, sorted);
}

/** A chart's axis titles, best-fit line and error bars; one that is missing on the page is gone from the file too. */
function chartDetailsFromContent(chart: Record<string, unknown>, sheetName: string) {
  if (chart.type === "pie" || chart.type === "histogram") return {};
  return {
    ...(typeof chart.xTitle === "string" && chart.xTitle ? { xTitle: chart.xTitle } : {}),
    ...(typeof chart.yTitle === "string" && chart.yTitle ? { yTitle: chart.yTitle } : {}),
    ...(chart.trendline === true ? { trendline: true } : {}),
    ...(typeof chart.errorBars === "string" && chart.errorBars ? { errorBars: canonicalChartRange(chart.errorBars, sheetName) } : {}),
  };
}

function axisEditPoint(
  before: XlsxProjection["sheets"][number],
  after: XlsxProjection["sheets"][number],
  axis: "row" | "column",
  delta: 1 | -1,
) {
  const nextCells = new Map(after.cells.map((cell) => [cell.ref, cell]));
  const candidates: number[] = [];
  for (const cell of before.cells) {
    const coordinate = parseAddress(cell.ref);
    if (!coordinate) continue;
    const next = {
      row: coordinate.row + (axis === "row" ? delta : 0),
      column: coordinate.column + (axis === "column" ? delta : 0),
    };
    if (next.row < 0 || next.column < 0) continue;
    const ref = `${columnName(next.column)}${next.row + 1}`;
    const moved = nextCells.get(ref);
    const unchanged = nextCells.get(cell.ref);
    const sameValue = (candidate: typeof cell | undefined) =>
      candidate &&
      JSON.stringify({ value: candidate.value, formula: candidate.formula }) ===
        JSON.stringify({ value: cell.value, formula: cell.formula });
    // A larger used range can come from adding one new cell. Treat it as an
    // axis edit only when an existing cell actually moved off its old address.
    if (sameValue(moved) && !sameValue(unchanged))
      candidates.push(axis === "row" ? coordinate.row : coordinate.column);
  }
  return candidates.length ? Math.min(...candidates) : undefined;
}

export function xlsxOperationsBetween(
  before: XlsxProjection,
  after: XlsxProjection,
): XlsxOperation[] {
  const beforeSheets = new Map(before.sheets.map((sheet) => [sheet.id, sheet]));
  const operations: XlsxOperation[] = [];
  const afterIds = new Set(after.sheets.map((sheet) => sheet.id));
  for (const sheet of before.sheets)
    if (!afterIds.has(sheet.id)) operations.push({ kind: "remove-sheet", sheetId: sheet.id });
  for (const [index, sheet] of after.sheets.entries())
    if (!beforeSheets.has(sheet.id)) operations.push({ kind: "add-sheet", sheetId: sheet.id, name: sheet.name, index });
  for (const sheet of after.sheets) {
    const previous = beforeSheets.get(sheet.id);
    if (previous && previous.name !== sheet.name)
      operations.push({ kind: "rename-sheet", sheetId: sheet.id, name: sheet.name });
  }
  const beforeOrder = before.sheets.map((sheet) => sheet.id).filter((id) => afterIds.has(id));
  const afterOrder = after.sheets.map((sheet) => sheet.id);
  if (JSON.stringify(beforeOrder) !== JSON.stringify(afterOrder))
    operations.push({ kind: "reorder-sheets", order: afterOrder });
  if (before.calculationMode !== after.calculationMode || before.activeSheetId !== after.activeSheetId)
    operations.push({ kind: "set-workbook-properties", ...(after.calculationMode ? { calculationMode: after.calculationMode } : {}), ...(after.activeSheetId ? { activeSheetId: after.activeSheetId } : {}) });
  for (const sheet of after.sheets) {
    const previous = beforeSheets.get(sheet.id);
    if (!previous) {
      for (const cell of sheet.cells) {
        operations.push(cell.formula ? { kind: "set-formula", sheetId: sheet.id, ref: cell.ref, formula: cell.formula } : { kind: "set-cell", sheetId: sheet.id, ref: cell.ref, value: cell.value });
        if (cell.format) operations.push({ kind: "set-cell-format", sheetId: sheet.id, ref: cell.ref, format: { ...cell.format, __full: cell.format } });
      }
      for (const range of sheet.merges) operations.push({ kind: "merge-cells", sheetId: sheet.id, range });
      if ((sheet.frozenRows ?? 0) || (sheet.frozenColumns ?? 0)) operations.push({ kind: "set-freeze-panes", sheetId: sheet.id, rows: sheet.frozenRows ?? 0, columns: sheet.frozenColumns ?? 0 });
      const newProperties: Record<string, unknown> = {};
      for (const key of ["rowCount", "columnCount", "hiddenRows", "hiddenColumns", "columnWidths", "rowHeights", "hidden", "showGridlines", "showHeadings", "tabColor"] as const) {
        if (sheet[key] !== undefined) newProperties[key] = sheet[key];
      }
      if (Object.keys(newProperties).length) operations.push({ kind: "set-sheet-properties", sheetId: sheet.id, properties: newProperties });
      for (const table of sheet.tables ?? []) operations.push({ kind: "upsert-table", sheetId: sheet.id, table });
      for (const chart of sheet.charts ?? []) operations.push({ kind: "upsert-chart", sheetId: sheet.id, chart });
      continue;
    }
    const rowDelta = (sheet.rowCount ?? previous.rowCount ?? 100) - (previous.rowCount ?? 100);
    const columnDelta = (sheet.columnCount ?? previous.columnCount ?? 26) - (previous.columnCount ?? 26);
    if (Math.abs(rowDelta) === 1) {
      const at = axisEditPoint(previous, sheet, "row", rowDelta as 1 | -1);
      if (at !== undefined)
        operations.push({ kind: "mutate-sheet-axis", sheetId: sheet.id, axis: "row", at, delta: rowDelta as 1 | -1 });
    }
    if (Math.abs(columnDelta) === 1) {
      const at = axisEditPoint(previous, sheet, "column", columnDelta as 1 | -1);
      if (at !== undefined)
        operations.push({ kind: "mutate-sheet-axis", sheetId: sheet.id, axis: "column", at, delta: columnDelta as 1 | -1 });
    }
    const propertyKeys = ["rowCount", "columnCount", "hiddenRows", "hiddenColumns", "columnWidths", "rowHeights", "hidden", "showGridlines", "showHeadings", "tabColor"] as const;
    const properties: Record<string, unknown> = {};
    for (const key of propertyKeys) {
      if (JSON.stringify(previous[key]) === JSON.stringify(sheet[key])) continue;
      properties[key] = sheet[key] ?? (Array.isArray(previous[key]) ? [] : key === "columnWidths" || key === "rowHeights" ? {} : key === "hidden" || key === "showGridlines" || key === "showHeadings" ? false : key === "tabColor" ? null : 0);
    }
    if (Object.keys(properties).length) operations.push({ kind: "set-sheet-properties", sheetId: sheet.id, properties });
    const oldCells = new Map(previous.cells.map((cell) => [cell.ref, cell]));
    for (const cell of sheet.cells) {
      const old = oldCells.get(cell.ref);
      oldCells.delete(cell.ref);
      if (!old) {
        operations.push(
          cell.formula
            ? {
                kind: "set-formula",
                sheetId: sheet.id,
                ref: cell.ref,
                formula: cell.formula,
              }
            : {
                kind: "set-cell",
                sheetId: sheet.id,
                ref: cell.ref,
                value: cell.value,
              },
        );
        if (cell.format)
          operations.push({
            kind: "set-cell-format",
            sheetId: sheet.id,
            ref: cell.ref,
            format: { ...cell.format, __full: cell.format },
          });
        continue;
      }
      if (cell.formula && cell.formula !== old.formula) {
        operations.push({
          kind: "set-formula",
          sheetId: sheet.id,
          ref: cell.ref,
          formula: cell.formula,
        });
      } else if (
        !cell.formula &&
        (old.formula || JSON.stringify(cell.value) !== JSON.stringify(old.value))
      ) {
        operations.push({
          kind: "set-cell",
          sheetId: sheet.id,
          ref: cell.ref,
          value: cell.value,
        });
      }
      if (!sheetFormatsEquivalent(cell.format, old.format)) {
        const oldFormat = old.format ?? {};
        const nextFormat = cell.format ?? {};
        const patch = Object.fromEntries(
          [...new Set([...Object.keys(oldFormat), ...Object.keys(nextFormat)])]
            .map((key) => [
              key,
              JSON.stringify(oldFormat[key]) === JSON.stringify(nextFormat[key])
                ? undefined
                : (nextFormat[key] ?? null),
            ])
            .filter((entry) => entry[1] !== undefined),
        );
        operations.push({
          kind: "set-cell-format",
          sheetId: sheet.id,
          ref: cell.ref,
          format: Object.keys(nextFormat).length
            ? { ...patch, __full: nextFormat }
            : {},
        });
      }
    }
    for (const ref of oldCells.keys())
      operations.push({ kind: "clear-cell", sheetId: sheet.id, ref });
    const oldMerges = new Set(previous.merges);
    const newMerges = new Set(sheet.merges);
    for (const range of oldMerges) {
      if (!newMerges.has(range))
        operations.push({ kind: "unmerge-cells", sheetId: sheet.id, range });
    }
    for (const range of newMerges) {
      if (!oldMerges.has(range))
        operations.push({ kind: "merge-cells", sheetId: sheet.id, range });
    }
    const previousFrozenRows = previous.frozenRows ?? 0;
    const previousFrozenColumns = previous.frozenColumns ?? 0;
    const nextFrozenRows = sheet.frozenRows ?? 0;
    const nextFrozenColumns = sheet.frozenColumns ?? 0;
    if (
      nextFrozenRows !== previousFrozenRows ||
      nextFrozenColumns !== previousFrozenColumns
    )
      operations.push({
        kind: "set-freeze-panes",
        sheetId: sheet.id,
        rows: nextFrozenRows,
        columns: nextFrozenColumns,
      });
    const oldTables = new Map((previous.tables ?? []).map((table) => [table.id, table]));
    const newTables = new Map((sheet.tables ?? []).map((table) => [table.id, table]));
    for (const table of previous.tables ?? [])
      if (!newTables.has(table.id)) operations.push({ kind: "remove-table", sheetId: sheet.id, tableId: table.id });
    for (const table of sheet.tables ?? [])
      if (!oldTables.has(table.id) || JSON.stringify(oldTables.get(table.id)) !== JSON.stringify(table))
        operations.push({ kind: "upsert-table", sheetId: sheet.id, table });
    const oldCharts = new Map((previous.charts ?? []).map((chart) => [chart.id, chart]));
    const newCharts = new Map((sheet.charts ?? []).map((chart) => [chart.id, chart]));
    for (const chart of previous.charts ?? [])
      if (!newCharts.has(chart.id)) operations.push({ kind: "remove-chart", sheetId: sheet.id, chartId: chart.id });
    for (const chart of sheet.charts ?? [])
      if (!oldCharts.has(chart.id) || !sameData(oldCharts.get(chart.id), chart))
        operations.push({ kind: "upsert-chart", sheetId: sheet.id, chart });
    if (JSON.stringify(previous.validations ?? []) !== JSON.stringify(sheet.validations ?? []))
      operations.push({ kind: "set-validations", sheetId: sheet.id, validations: sheet.validations ?? [] });
    if (JSON.stringify(previous.conditionalFormats ?? []) !== JSON.stringify(sheet.conditionalFormats ?? []))
      operations.push({ kind: "set-conditional-formats", sheetId: sheet.id, conditionalFormats: sheet.conditionalFormats ?? [] });
  }
  if (JSON.stringify(before.definedNames) !== JSON.stringify(after.definedNames))
    operations.push({ kind: "set-defined-names", names: after.definedNames });
  return operations;
}

export function xlsxProjectionUpdateFromContent(
  content: unknown,
  base: XlsxProjection,
) {
  const projection = xlsxProjectionFromContent(content, base);
  return { projection, operations: xlsxOperationsBetween(base, projection) };
}

const pptxEditorContentSchema = z
  .object({
    nativeBinding: z.object({ reading: z.number().optional() }).passthrough().optional(),
    theme: z.object({ fonts: z.object({ heading: z.string().optional(), body: z.string().optional() }).passthrough().optional() }).passthrough().optional(),
    slides: z.array(
      z
        .object({
          id: z.string(),
          title: z.string().optional(),
          speakerNotes: z.string().optional(),
          background: z.string().optional(),
          hidden: z.boolean().optional(),
          transition: pptxTransitionSchema.optional(),
          objects: z
            .array(
              z
                .object({
                  id: z.string().optional(),
                  type: z.string(),
                  content: z.unknown().optional(),
                })
                .passthrough(),
            )
            .optional(),
        })
        .passthrough(),
    ),
  })
  .passthrough();

function editorObject(value: Record<string, unknown>, fallbackId: string) {
  return {
    type: value.type as PptxProjection["slides"][number]["objects"][number]["type"],
    x: typeof value.x === "number" ? value.x : 80,
    y: typeof value.y === "number" ? value.y : 300,
    width: typeof value.width === "number" ? value.width : 600,
    height: typeof value.height === "number" ? value.height : 80,
    rotation: typeof value.rotation === "number" ? value.rotation : 0,
    content: value.content ?? { text: "" },
    ...value,
    id: typeof value.id === "string" && value.id ? value.id : fallbackId,
  };
}

export type PptxContentProjectionOptions = {
  /** Only callers holding a complete hydrated editor model may authorize removal. */
  objectLists?: "complete";
};

/**
 * The objects of a slide from back to front, as the page draws them: by their
 * numbers, not by their place in the list. A group stands where its topmost
 * member does, its members with it.
 */
function drawnOrder(objects: PresentationObject[]): PresentationObject[] {
  const ids = new Set(objects.map((object) => object.id));
  const members = new Map<string | undefined, PresentationObject[]>();
  for (const object of objects) {
    const parent = object.parentId !== undefined && object.parentId !== object.id && ids.has(object.parentId) ? object.parentId : undefined;
    members.set(parent, [...(members.get(parent) ?? []), object]);
  }
  const heights = new Map<string, number>();
  const height = (object: PresentationObject, seen: ReadonlySet<string> = new Set()): number => {
    if (seen.has(object.id)) return 0;
    if (!heights.has(object.id)) {
      const inside = object.type === "group" ? members.get(object.id) ?? [] : [];
      heights.set(object.id, inside.length ? Math.max(...inside.map((member) => height(member, new Set([...seen, object.id])))) : object.readingOrder ?? objects.indexOf(object));
    }
    return heights.get(object.id)!;
  };
  const result: PresentationObject[] = [];
  const add = (parent: string | undefined) => {
    for (const object of [...(members.get(parent) ?? [])].sort((left, right) => height(left) - height(right))) {
      result.push(object);
      if (object.type === "group") add(object.id);
    }
  };
  add(undefined);
  return result.length === objects.length ? result : objects;
}

/**
 * A page made from an older reading of its file says nothing of what that
 * reader left out: colours the theme gives, blank lines, line breaks. Taken as
 * they stand, its first save would strip them from the file, so what the page
 * doesn't mention is filled in from the file.
 */
function withUnread(page: PptxProjection["slides"][number]["objects"][number], file: PptxProjection["slides"][number]["objects"][number]) {
  type Paragraph = PresentationParagraph;
  const words = (paragraph: Paragraph) => paragraph.runs.map((run) => run.text).join("").replaceAll("\n", "");
  const filled = (paragraph: Paragraph, from: Paragraph | undefined): Paragraph => {
    if (!from?.runs.length) return paragraph;
    const alike = paragraph.runs.length === from.runs.length;
    return {
      ...paragraph,
      runs: paragraph.runs.map((run, index) => {
        const source = alike ? from.runs[index]! : from.runs[0]!;
        return {
          ...(source.color ? { color: source.color } : {}), ...run,
          ...(run.fontFamily?.startsWith("+") && source.fontFamily ? { fontFamily: source.fontFamily } : {}),
          text: alike && source.text.replaceAll("\n", "") === run.text ? source.text : run.text,
        };
      }),
    };
  };
  const paragraphs = (mine: unknown, theirs: unknown) => {
    if (!Array.isArray(mine) || !Array.isArray(theirs)) return mine;
    const own = mine as Paragraph[], from = theirs as Paragraph[];
    const worded = from.filter(words);
    if (own.length === worded.length && own.length !== from.length) {
      let next = 0;
      return from.map((entry) => words(entry) ? filled(own[next++]!, entry) : entry);
    }
    return own.map((entry, index) => filled(entry, worded.find((candidate) => words(candidate) === words(entry)) ?? worded[index]));
  };
  const own = record(page.content), from = record(file.content);
  const cells = (rows: unknown[]) => rows.map((row, rowIndex) => Array.isArray(row) ? row.map((cell, columnIndex) => {
    const source = record((from.rows as unknown[][])[rowIndex]?.[columnIndex]);
    return record(cell).paragraphs ? { ...record(cell), paragraphs: paragraphs(record(cell).paragraphs, source.paragraphs) } : cell;
  }) : row);
  return {
    ...page, locked: file.locked,
    content: typeof page.content !== "object" || page.content === null ? page.content : {
      ...own,
      ...(own.paragraphs ? { paragraphs: paragraphs(own.paragraphs, from.paragraphs) } : {}),
      ...(Array.isArray(own.rows) && Array.isArray(from.rows) ? { rows: cells(own.rows) } : {}),
    },
  };
}

/** The one Presentation editor-model -> PPTX projection transform. */
export function pptxProjectionFromContent(
  content: unknown,
  base: PptxProjection,
  options?: PptxContentProjectionOptions,
): PptxProjection {
  if (content == null) return base;
  const raw = pptxEditorContentSchema.parse(content);
  const baseById = new Map(base.slides.map((slide) => [slide.id, slide]));
  if (!raw.slides.length) return base;
  const olderReading = raw.nativeBinding !== undefined && (raw.nativeBinding.reading ?? 1) < PPTX_READING;
  const { heading, body } = raw.theme?.fonts ?? {};
  const fonts = options?.objectLists === "complete" && base.nativeBinding.themeFonts
    ? {
        ...base.nativeBinding.themeFonts,
        ...(heading ? { heading: normalizeNativeFontFamily(heading, base.nativeBinding.themeFonts.heading ?? "Arial") } : {}),
        ...(body ? { body: normalizeNativeFontFamily(body, base.nativeBinding.themeFonts.body ?? "Arial") } : {}),
      }
    : undefined;
  const projection = pptxProjectionSchema.parse({
    ...base,
    ...(fonts ? { nativeBinding: { ...base.nativeBinding, themeFonts: fonts } } : {}),
    slides: raw.slides.map((next, index) => {
      const slide = baseById.get(next.id);
      const incomingRawObjects = (next.objects ?? []).map(
        (object) => object as Record<string, unknown>,
      );
      // Completeness is caller authority, never inferred from binding metadata.
      // Omission carries even for whole-model callers; a supplied list is strict.
      const completeObjects = options?.objectLists === "complete" && next.objects !== undefined;
      if (completeObjects) z.array(presentationObjectProjectionSchema).parse(next.objects);
      const incomingIds = new Set<string>();
      for (const incoming of incomingRawObjects) {
        if (typeof incoming.id !== "string" || !incoming.id) continue;
        if (incomingIds.has(incoming.id))
          throw codedOfficeContentError("PPTX_DUPLICATE_OBJECT_ID", "A slide contains duplicate object identities.");
        incomingIds.add(incoming.id);
      }
      const incomingObjects = (
        slide
          ? incomingRawObjects
          : incomingRawObjects.map((object, objectIndex) =>
              editorObject(object, `${next.id}:spectra:${objectIndex + 1}`),
            )
      ) as Array<PptxProjection["slides"][number]["objects"][number]>;
      const text = incomingObjects
        .filter((object) => object.type === "text")
        .map((object) => {
          const value = object.content as { text?: unknown } | string;
          return typeof value === "string"
            ? value
            : typeof value?.text === "string"
              ? value.text
              : "";
        });
      if (!slide)
        return {
          id: next.id,
          index,
          title: next.title ?? "",
          text,
          objects: drawnOrder(incomingObjects as PresentationObject[]),
          hasTransition: false,
          transition: next.transition ?? { kind: "none" },
          hasTiming: false,
          ...(next.hidden ? { hidden: true } : {}),
          ...(next.background ? { background: next.background } : {}),
          speakerNotes: next.speakerNotes ?? "",
        };
      const previousById = new Map(slide.objects.map((object) => [object.id, object]));
      const occupiedIds = new Set([...previousById.keys(), ...incomingObjects.flatMap((object) => object.id ? [object.id] : [])]);
      const resolvedObjects = incomingObjects.map((incoming, objectIndex) => {
        const previous = previousById.get(incoming.id);
        if (previous) {
          // A sparse content patch must not erase native shape/media locators.
          let content = !completeObjects && incoming.content && typeof incoming.content === "object" && !Array.isArray(incoming.content)
            ? { ...record(previous.content), ...record(incoming.content) }
            : incoming.content ?? previous.content;
          const originalContent = record(previous.content);
          if (content && typeof content === "object" && !Array.isArray(content)) {
            const authored = record(content);
            // Where the file keeps an object is the file's to say.
            const place = (value: Record<string, unknown>, isPlace: boolean) => Object.fromEntries(Object.entries(value).filter(([key]) => (key.startsWith("native") && key !== "nativeAppearance") === isPlace));
            content = { ...(originalContent.nativeAppearance && !originalContent.nativeAuthored ? { nativeAppearance: originalContent.nativeAppearance } : {}), ...place(originalContent, true), ...place(authored, false) };
          }
          const resolved = { ...previous, ...incoming, content };
          return olderReading ? withUnread(resolved, previous) : resolved;
        }
        let suffix = objectIndex + 1;
        while (occupiedIds.has(`${next.id}:spectra:${suffix}`)) suffix += 1;
        const fallbackId = `${next.id}:spectra:${suffix}`;
        occupiedIds.add(fallbackId);
        return editorObject(incoming, fallbackId);
      });
      const resolvedById = new Map(resolvedObjects.map((object) => [object.id, object]));
      const carriedObjects = completeObjects
        ? resolvedObjects
        : [
            ...slide.objects.map((object) => resolvedById.get(object.id) ?? object),
            ...resolvedObjects.filter((object) => !previousById.has(object.id)),
          ];
      const objects = completeObjects ? drawnOrder(carriedObjects as PresentationObject[]) : carriedObjects;
      if (next.transition && slide.hasTransition && !slide.transition)
        throw codedOfficeContentError("PPTX_TRANSITION_PRESERVED", "This slide's native transition is not fully modeled and cannot be replaced losslessly.");
      const transition = next.transition
        ? next.transition.kind === "none" ? { kind: "none" as const }
          : { ...slide.transition, ...next.transition }
        : completeObjects && slide.transition ? { kind: "none" as const } : slide.transition;
      return {
        ...slide,
        index,
        title: next.title ?? slide.title,
        hidden: Object.prototype.hasOwnProperty.call(next, "hidden") || completeObjects
          ? next.hidden === true || undefined
          : slide.hidden,
        background: next.background ?? (completeObjects && !olderReading && slide.ownBackground ? undefined : slide.background),
        speakerNotes: next.speakerNotes ?? slide.speakerNotes,
        // Slide.text mirrors the paragraphs PowerPoint reads, not one entry per
        // object; derive it from the objects only where the file's mirror
        // already matched them, else keep the file's own.
        text: !completeObjects && JSON.stringify(pptxTextFromObjects(slide.objects)) === JSON.stringify(slide.text)
          ? pptxTextFromObjects(objects)
          : slide.text,
        objects,
        ...(transition ? { transition } : {}),
      };
    }),
  });
  return options?.objectLists === "complete" ? normalizePptxProjectionForReadback(projection, base) : projection;
}

/** Whether a spreadsheet's page was made when its file's graphs were left out. */
export function hasOlderXlsxReading(content: unknown) {
  const binding = record(record(content).nativeBinding);
  return binding.version === 1 && Number(binding.reading ?? 1) < XLSX_READING;
}

/** The same page with the graphs its file has and an older reading left out. */
export function xlsxContentReadAgain(content: unknown, base: XlsxProjection) {
  const book = record(content);
  const read = new Map(xlsxArtifactContent(base).sheets.map((sheet) => [sheet.id, sheet.charts ?? []]));
  return {
    ...book,
    nativeBinding: { ...record(book.nativeBinding), reading: XLSX_READING },
    sheets: (Array.isArray(book.sheets) ? book.sheets : []).map((candidate) => {
      const sheet = record(candidate);
      const charts = (Array.isArray(sheet.charts) ? sheet.charts : []) as Array<{ id?: unknown }>;
      const held = new Set(charts.map((chart) => chart.id));
      return { ...sheet, charts: [...charts, ...(read.get(String(sheet.id)) ?? []).filter((chart) => !held.has(chart.id))] };
    }),
  };
}

/** Whether a page was made from its file by a reader that said less than today's. */
export function hasOlderPptxReading(content: unknown) {
  const binding = record(record(content).nativeBinding);
  return binding.version === 1 && Number(binding.reading ?? 1) < PPTX_READING;
}

/**
 * The same page with what its file says that an older reader left out: how
 * words, tables and graphs look, the colour behind a slide, blank lines. What
 * the page holds itself stays as it is.
 */
export function pptxContentReadAgain(content: unknown, base: PptxProjection, bind: (projection: PptxProjection) => PptxProjection = (projection) => projection) {
  const deck = record(content);
  const read = pptxArtifactContent(bind(pptxProjectionFromContent(content, base, { objectLists: "complete" }))) as { nativeBinding?: unknown; slides: Array<Record<string, unknown> & { id: string; objects: PresentationObject[] }> };
  const slides = new Map(read.slides.map((slide) => [slide.id, slide]));
  return {
    ...deck,
    settings: { ...record(deck.settings), showSlideNumbers: false },
    nativeBinding: read.nativeBinding,
    slides: (deck.slides as Array<Record<string, unknown> & { id: string; objects?: PresentationObject[] }>).map((slide) => {
      const fresh = slides.get(slide.id);
      const objects = new Map(fresh?.objects.map((object) => [object.id, object]));
      return {
        ...slide,
        ...(slide.background === undefined && fresh?.background ? { background: fresh.background } : {}),
        objects: (slide.objects ?? []).map((object) => {
          const now = objects.get(object.id);
          return now ? { ...object, locked: Boolean(now.locked), content: now.content } : object;
        }),
      };
    }),
  };
}

type PptxSlide = PptxProjection["slides"][number];
type PptxObject = PptxSlide["objects"][number];

/** What Spectra draws itself in a PowerPoint file. */
const DRAWN_BY_SPECTRA = new Set(["text", "shape", "table", "chart"]);

/** What the page says about an object that PowerPoint's own drawing can't say back. */
function saysMoreThanPowerPoint(object: PptxObject) {
  const content = record(object.content);
  const paragraphs = (Array.isArray(content.paragraphs) ? content.paragraphs : []) as PresentationParagraph[];
  return Object.values(object.style ?? {}).some((value) => value !== undefined) ||
    Boolean(object.componentId) || Boolean(object.animation && object.animation.kind !== "none") ||
    !presentationParagraphsAreNative(paragraphs) ||
    paragraphs.some((paragraph) => paragraph.runs?.some((run) => [run.bold, run.italic, run.underline, run.strike].includes(false))) ||
    (Array.isArray(content.rows) && content.rows.some((row) => Array.isArray(row) && row.some((cell) => Object.keys(record(record(cell).style)).some((key) => key !== "fill"))));
}

/**
 * The slide a new one was copied from: the one that shares most of its
 * objects. Two shapes on different slides can carry the same number, so
 * saying the same counts for more than being numbered the same.
 */
function copiedFrom(slide: PptxSlide, slides: readonly PptxSlide[]) {
  let best: { slide: PptxSlide; ids: Map<string, string>; score: number } | undefined;
  for (const candidate of slides) {
    const free = new Set(candidate.objects);
    const ids = new Map<string, string>();
    let score = 0;
    const take = (weight: number, alike: (object: PptxObject, other: PptxObject) => boolean) => {
      for (const object of slide.objects) {
        if ([...ids.values()].includes(object.id)) continue;
        const other = [...free].find((entry) => entry.type === object.type && alike(object, entry));
        if (!other) continue;
        free.delete(other);
        ids.set(other.id, object.id);
        score += weight;
      }
    };
    const placed = (object: PptxObject, other: PptxObject) => (["x", "y", "width", "height"] as const).every((key) => Math.abs(object[key] - other[key]) < 0.01);
    const number = (object: PptxObject) => record(object.content).nativeShapeId;
    const same = (object: PptxObject, other: PptxObject) => sameAuthored(object as PresentationObject, other as PresentationObject);
    take(4, (object, other) => object.type === "group" ? number(object) !== undefined && number(object) === number(other) : same(object, other) && placed(object, other));
    take(3, same);
    take(1, (object, other) => number(object) !== undefined && number(object) === number(other));
    if (ids.size && ids.size * 2 >= slide.objects.length && score > (best?.score ?? 0)) best = { slide: candidate, ids, score };
  }
  return best;
}

export function pptxOperationsBetween(
  before: PptxProjection,
  after: PptxProjection,
): PptxOperation[] {
  const equal = sameMeaning;
  const textOf = (object: PptxObject) => presentationObjectText(object as PresentationObject);
  const objectData = (object: PptxObject) => record(object.content);
  const paragraphsOf = (object: PptxObject) => {
    const { paragraphs } = objectData(object);
    if (!Array.isArray(paragraphs)) return undefined;
    // A box of blank lines is an empty box.
    return (paragraphs as PresentationParagraph[]).some((paragraph) => paragraph.runs.some((run) => run.text)) ? paragraphs as PresentationParagraph[] : [];
  };
  const nativeParagraph = (paragraph: PresentationParagraph) => ({ ...nativePresentationParagraph(paragraph, "bullet"), ...(paragraph.checked !== undefined ? { checked: paragraph.checked } : {}) });
  const nativeId = (object: PptxObject) => {
    const value = objectData(object).nativeShapeId;
    return typeof value === "string" ? value : undefined;
  };
  const isAuthored = (object: PptxObject) => objectData(object).nativeAuthored === true;
  const previous = new Map(before.slides.map((slide) => [slide.id, slide]));
  const operations: PptxOperation[] = [];
  // Copies are made first, from the deck as it was opened.
  const births: PptxOperation[] = [];
  const copies: PptxOperation[] = [];
  const kept = new Set(after.slides.map((slide) => slide.id));
  for (const old of before.slides)
    if (!kept.has(old.id))
      operations.push({ kind: "remove-slide", slideId: old.id });
  const layoutForNewSlideAt = (index: number) => {
    for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
      const candidate = previous.get(after.slides[cursor]!.id);
      if (candidate?.layoutPartName) return candidate.layoutPartName;
    }
    return before.slides.find((slide) => slide.layoutPartName)?.layoutPartName;
  };

  /** A new slide, as what it is copied from or as an empty one for its objects to be written on. */
  const bear = (slide: PptxSlide, index: number): PptxSlide => {
    // Made on the page from this deck's own boxes: PowerPoint makes the same ones.
    const { newSlide } = before.nativeBinding;
    const boxes = (newSlide?.objects ?? []).flatMap((box) => {
      const object = slide.objects.find((candidate) => candidate.type === "text" && !nativeId(candidate) && objectData(candidate).nativePlaceholder === box.id);
      return object ? [{ box, id: object.id }] : [];
    });
    if (newSlide && boxes.length) {
      births.push({ kind: "add-slide", slideId: slide.id, layoutPartName: newSlide.layoutPartName, ...(slide.title ? { title: slide.title } : {}), boxes: Object.fromEntries(boxes.map(({ box, id }) => [box.id, id])) });
      return { ...slide, objects: boxes.map(({ box, id }) => ({ ...box, id, content: { ...objectData(box), nativeShapeId: id } })), background: undefined, speakerNotes: "", hidden: undefined, transition: undefined };
    }
    const source = copiedFrom(slide, before.slides);
    if (!source) {
      const layoutPartName = layoutForNewSlideAt(index);
      births.push({ kind: "add-slide", slideId: slide.id, ...(layoutPartName ? { layoutPartName } : {}), ...(slide.title ? { title: slide.title } : {}), blank: true });
      return { ...slide, objects: [], speakerNotes: "", hidden: undefined, transition: undefined };
    }
    const objectIds = Object.fromEntries([...source.ids].flatMap(([from, to]) => {
      const id = nativeId(source.slide.objects.find((object) => object.id === from)!);
      return id && from !== to ? [[id, to]] : [];
    }));
    births.push({
      kind: "duplicate-slide", slideId: source.slide.id, newSlideId: slide.id,
      ...(slide.title !== source.slide.title ? { pageTitle: slide.title } : {}),
      ...(Object.keys(objectIds).length ? { objectIds } : {}),
    });
    const idOf = (id: string) => source.ids.get(id) ?? `${slide.id}:copied:${id}`;
    return {
      ...source.slide, id: slide.id, title: slide.title,
      objects: source.slide.objects.map((object) => ({
        ...object, id: idOf(object.id),
        ...(object.parentId ? { parentId: idOf(object.parentId) } : {}),
        content: object.type === "group" ? { ...objectData(object), childIds: (objectData(object).childIds as string[] | undefined)?.map(idOf) } : object.content,
      })),
    };
  };

  /** Something PowerPoint drew that the page holds a copy of. */
  const copySource = (slide: PptxSlide, object: PptxObject) => {
    const id = nativeId(object);
    if (!id || isAuthored(object) || object.type === "group" || typeof objectData(object).assetId === "string") return undefined;
    const media = (value: PptxObject) => [objectData(value).nativeMediaPart, objectData(value).nativeChartPart];
    const candidates = before.slides.flatMap((from) => from.objects
      .filter((candidate) => candidate.type === object.type && nativeId(candidate) === id && !isAuthored(candidate) && equal(media(candidate), media(object)))
      .map((candidate) => ({ from, object: candidate })));
    return candidates.find((candidate) => sameAuthored(candidate.object as PresentationObject, object as PresentationObject)) ??
      candidates.find((candidate) => candidate.from.id === slide.id) ?? candidates[0];
  };

  const imageAsset = (object: PptxObject) => {
    const value = objectData(object);
    const parsed = pptxImageAssetSchema.safeParse({ assetId: value.assetId, mediaType: value.mediaType, sha256: value.sha256, ...(value.name !== undefined ? { name: value.name } : {}) });
    return parsed.success ? parsed.data : undefined;
  };

  /** The changes that make what the file has into what the page shows. */
  const change = (slide: PptxSlide, object: PptxObject, previousObject: PptxObject, shapeId: string) => {
    const start = operations.length;
    const value = objectData(object);
    if (isAuthored(previousObject) && DRAWN_BY_SPECTRA.has(object.type) && !sameAuthored(object as PresentationObject, previousObject as PresentationObject)) {
      operations.push({ kind: "write-object", slideId: slide.id, object, shapeId });
      return;
    }
    if (object.type === "image" && typeof value.assetId === "string") {
      const prior = objectData(previousObject);
      const image = ["assetId", "sha256", "mediaType", "name"].some((key) => value[key] !== prior[key]) ? imageAsset(object) : undefined;
      if (image) operations.push({ kind: "replace-image", slideId: slide.id, shapeId, image });
    }
    if (!equal(object.hyperlink, previousObject.hyperlink))
      operations.push({ kind: "set-object-link", slideId: slide.id, shapeId, hyperlink: object.hyperlink ?? null });
    if ((object.altText ?? "") !== (previousObject.altText ?? ""))
      operations.push({ kind: "set-alt-text", slideId: slide.id, shapeId, text: object.altText ?? "" });
    // Moved means moved on the file's own grid (whole EMUs, 1/60000°):
    // anything the file would still hold differently must be written, or
    // the readback refuses the save.
    const emuPerUnit = (before.nativeBinding.canvasWidthEmu ?? 12192000) / 1000;
    const moved = (["x", "y", "width", "height"] as const).some(
      (key) => Math.round(object[key] * emuPerUnit) !== Math.round(previousObject[key] * emuPerUnit),
    ) || Math.round(object.rotation * 60000) !== Math.round(previousObject.rotation * 60000);
    const oldRows = (Array.isArray(objectData(previousObject).rows) ? objectData(previousObject).rows : []) as unknown[];
    const arranged = object.type === "table" && !isAuthored(previousObject) && Array.isArray(value.rows) ? tableArrangement(oldRows, value.rows) : undefined;
    if (arranged) operations.push({ kind: "arrange-table", slideId: slide.id, shapeId, ...arranged });
    const course = isAuthored(previousObject) ? undefined : lineWay(object as PresentationObject);
    if (moved || arranged || !equal(course, course && lineWay(previousObject as PresentationObject)))
      operations.push({ kind: "set-geometry", slideId: slide.id, shapeId, x: object.x, y: object.y, width: object.width, height: object.height, rotation: object.rotation, ...(course ? { course } : {}) });
    if (isAuthored(previousObject)) return;
    const style = object.style ?? {};
    const oldStyle = previousObject.style ?? {};
    if (object.type === "image") {
      // One the page placed, or was told how to show, is fitted to its frame again whenever either changes.
      const crop = value.crop, fitted = (candidate: PptxObject) => ({ fit: candidate.style?.fit === "cover" ? "cover" as const : "contain" as const, ...(typeof candidate.style?.focalX === "number" ? { focalX: candidate.style.focalX } : {}), ...(typeof candidate.style?.focalY === "number" ? { focalY: candidate.style.focalY } : {}), mask: typeof candidate.style?.mask === "string" ? candidate.style.mask : "none" });
      const reshaped = object.width !== previousObject.width || object.height !== previousObject.height || value.assetId !== objectData(previousObject).assetId;
      if (!equal(fitted(object), fitted(previousObject)) || (reshaped && !crop && (typeof value.assetId === "string" || object.style?.fit !== undefined)))
        operations.push({ kind: "fit-image", slideId: slide.id, shapeId, ...fitted(object) });
    }
    const restyled = (keys: readonly string[]) => keys.some((key) => !equal(style[key], oldStyle[key]));
    if (object.type === "text") {
      const nextParagraphs = paragraphsOf(object);
      if (nextParagraphs && !equal(nextParagraphs, paragraphsOf(previousObject)))
        operations.push({ kind: "format-rich-text", slideId: slide.id, shapeId, paragraphs: nextParagraphs.map(nativeParagraph) });
      else if (textOf(object) !== textOf(previousObject))
        operations.push({ kind: "set-text", slideId: slide.id, paragraphIndex: 0, shapeId, text: textOf(object) });
      if (restyled(["fontFamily", "fontSize", "fontWeight", "italic", "underline", "textDecoration", "color", "align", "lineHeight"])) {
        const said = (key: string) => style[key] !== undefined || oldStyle[key] !== undefined;
        operations.push({
          kind: "format-text",
          slideId: slide.id,
          shapeId,
          format: {
            ...(said("fontFamily") ? { fontFamily: typeof style.fontFamily === "string" ? normalizeNativeFontFamily(style.fontFamily, "Arial") : null } : {}),
            ...(said("fontSize") ? { fontSizePt: typeof style.fontSize === "number" ? style.fontSize : null } : {}),
            ...(said("fontWeight") ? { bold: typeof style.fontWeight === "number" ? style.fontWeight >= 600 : null } : {}),
            ...(said("italic") ? { italic: typeof style.italic === "boolean" ? style.italic : null } : {}),
            ...(said("underline") ? { underline: typeof style.underline === "boolean" ? style.underline : null } : {}),
            ...(said("textDecoration") ? { strike: typeof style.textDecoration === "string" ? style.textDecoration === "line-through" : null } : {}),
            ...(said("color") ? { color: typeof style.color === "string" ? style.color : null } : {}),
            ...(said("align") ? { align: style.align === "left" || style.align === "center" || style.align === "right" || style.align === "justify" ? style.align : null } : {}),
            ...(said("lineHeight") ? { lineHeight: typeof style.lineHeight === "number" ? style.lineHeight : null } : {}),
          },
        });
      }
    } else if (object.type === "chart") {
      const data = slideChart(value);
      const prior = slideChart(previousObject.content);
      if (!equal(data, prior) || !equal(object.sourceBinding, previousObject.sourceBinding)) {
        const binding = object.sourceBinding;
        operations.push({
          kind: "set-chart",
          slideId: slide.id,
          shapeId,
          ...data,
          ...(prior.title !== undefined && data.title === undefined ? { title: null } : {}),
          ...(prior.axisTitle !== undefined && data.axisTitle === undefined ? { axisTitle: null } : {}),
          ...(prior.valueAxisTitle !== undefined && data.valueAxisTitle === undefined ? { valueAxisTitle: null } : {}),
          ...(binding?.artifactId ? { sourceArtifactId: binding.artifactId } : {}),
          ...(binding ? { sourceChartId: typeof value.sourceChartId === "string" ? value.sourceChartId : typeof value.nativeChartPart === "string" ? value.nativeChartPart : undefined } : {}),
          ...(binding?.versionId ? { sourceRevision: binding.versionId } : {}),
          ...(binding?.kind ? { sourceKind: binding.kind } : {}),
          ...(binding?.range ? { sourceRange: binding.range } : {}),
          ...(binding?.live !== undefined ? { sourceLive: binding.live } : {}),
        });
      }
    } else if (object.type === "table") {
      const rows = (Array.isArray(value.rows) ? value.rows : []) as unknown[];
      const widths = (table: unknown[]) => table.map((row) => Array.isArray(row) ? row.map((cell) => [record(cell).rowSpan ?? 1, record(cell).colSpan ?? 1]) : []);
      if (!arranged && !equal(widths(rows), widths(oldRows))) {
        operations.push({ kind: "write-object", slideId: slide.id, object, shapeId });
        return;
      }
      rows.forEach((row, rowIndex) => (Array.isArray(row) ? row : []).forEach((cell, columnIndex) => {
        const nextCell = record(typeof cell === "string" ? { text: cell } : cell);
        const was = { row: arranged?.rows[rowIndex] ?? { from: rowIndex }, column: arranged?.columns[columnIndex] ?? { from: columnIndex } };
        const source = (oldRows[was.row.from] as unknown[])[was.column.from];
        const priorCell = was.row.fresh || was.column.fresh ? { text: "", style: record(source).style } : record(typeof source === "string" ? { text: source } : source);
        const cellText = (candidate: Record<string, unknown>) => typeof candidate.text === "string" ? candidate.text : String(candidate.value ?? "");
        const said = (candidate: Record<string, unknown>) => paragraphsOf({ content: candidate } as unknown as PptxObject)?.map(nativeParagraph);
        const paragraphs = said(nextCell), prior = said(priorCell) ?? [];
        if (paragraphs ? !equal(paragraphs, prior) : cellText(nextCell) !== cellText(priorCell))
          operations.push({ kind: "set-table-cell-text", slideId: slide.id, shapeId, row: rowIndex, column: columnIndex, text: cellText(nextCell), ...(paragraphs ? { paragraphs } : {}) });
        const look = record(nextCell.style), oldLook = record(priorCell.style);
        if (!equal(look, oldLook)) operations.push({ kind: "set-table-cell-format", slideId: slide.id, shapeId, row: rowIndex, column: columnIndex, format: { ...(oldLook.fill !== undefined && look.fill === undefined ? { fill: null } : {}), ...look } });
      }));
    }
    if (object.type !== "chart" && object.type !== "table" && object.type !== "group" && object.type !== "embed") {
      const changed = Object.fromEntries(["fill", "stroke", "strokeWidth", "cornerRadius", "radius", "opacity", "shadow"].filter((key) => !equal(style[key], oldStyle[key])).map((key) => [key, style[key]]));
      if (Object.keys(changed).length) operations.push({ kind: "set-shape-style", slideId: slide.id, shapeId, style: changed });
    }
    if (object.type === "image" && value.crop && !equal(value.crop, objectData(previousObject).crop)) {
      const crop = record(value.crop);
      operations.push({ kind: "set-image-crop", slideId: slide.id, shapeId, crop: { left: Number(crop.left ?? 0), top: Number(crop.top ?? 0), right: Number(crop.right ?? 0), bottom: Number(crop.bottom ?? 0) } });
    }
    const differs = operations.length > start || !sameAuthored(object as PresentationObject, previousObject as PresentationObject);
    if (differs && !sameAuthored(object as PresentationObject, previousObject as PresentationObject) && ["text", "shape", "table", "image"].includes(object.type) && (saysMoreThanPowerPoint(object) || saysMoreThanPowerPoint(previousObject)))
      operations.push({ kind: "mark-object", slideId: slide.id, shapeId, object });
  };

  after.slides.forEach((slide, slideIndex) => {
    const known = previous.get(slide.id);
    const old = known ?? bear(slide, slideIndex);
    // PowerPoint knows a slide by the words in its title box. A name that
    // isn't those words is kept beside the slide, and the box is left alone.
    const nextTitle = pptxTitleFromObjects(slide.objects);
    if (known && slide.title !== (nextTitle === pptxTitleFromObjects(old.objects) ? old.title : nextTitle))
      operations.push({ kind: "name-slide", slideId: slide.id, title: slide.title });
    if (slide.background ? nativeColor(slide.background) && !equal(slide.background, old.background) : old.ownBackground)
      operations.push({ kind: "set-background", slideId: slide.id, color: slide.background ?? null });
    if (slide.speakerNotes !== old.speakerNotes)
      operations.push({ kind: "set-notes", slideId: slide.id, text: slide.speakerNotes });
    if (slide.transition && !equal(slide.transition, old.transition ?? { kind: "none" }))
      operations.push({ kind: "set-transition", slideId: slide.id, transition: slide.transition });
    if (Boolean(slide.hidden) !== Boolean(old.hidden))
      operations.push({ kind: "set-slide-hidden", slideId: slide.id, hidden: Boolean(slide.hidden) });

    const oldObjects = new Map(old.objects.map((object) => [object.id, object]));
    const keptObjects = new Set(slide.objects.map((object) => object.id));
    const retainedOrder = old.objects.filter((candidate) => keptObjects.has(candidate.id)).map((candidate) => candidate.id);
    let ungrouped = false;
    for (const object of old.objects) {
      if (keptObjects.has(object.id)) continue;
      const id = nativeId(object);
      if (!id) continue;
      operations.push({ kind: "remove-object", slideId: slide.id, shapeId: id });
      ungrouped ||= object.type === "group";
    }
    // The title a new slide is known by in PowerPoint: the text that says it, or the largest first one.
    const title = known ? undefined : slide.objects.find((object) => object.type === "text" && textOf(object).trim() && textOf(object).trim().slice(0, 300) === slide.title.trim()) ??
      slide.objects.find((object) => object.type === "text" && textOf(object).trim() && Number(object.style?.fontSize ?? 0) >= 36);
    const added: string[] = [];
    const groups: PptxObject[] = [];
    for (const object of slide.objects) {
      const previousObject = oldObjects.get(object.id);
      if (previousObject) {
        const id = nativeId(previousObject);
        if (id) change(slide, object, previousObject, id);
        continue;
      }
      if (object.type === "group") { groups.push(object); continue; }
      const source = copySource(slide, object);
      if (source) {
        copies.push({ kind: "copy-object", slideId: slide.id, objectId: object.id, fromSlideId: source.from.id, shapeId: nativeId(source.object)! });
        change(slide, object, source.object, object.id);
      } else if (object.type === "image") {
        const image = imageAsset(object);
        if (!image) continue;
        operations.push({ kind: "insert-image", slideId: slide.id, objectId: object.id, image, x: object.x, y: object.y, width: object.width, height: object.height, rotation: object.rotation, ...(object.altText !== undefined ? { altText: object.altText } : {}), ...(object.readingOrder !== undefined ? { readingOrder: object.readingOrder } : {}) });
        change(slide, object, { ...object, style: undefined, hyperlink: undefined, componentId: undefined, animation: undefined, content: { ...objectData(object), crop: undefined } }, object.id);
        if (object.hidden || object.locked) operations.push({ kind: "set-object-state", slideId: slide.id, shapeId: object.id, ...(object.hidden ? { hidden: true } : {}), ...(object.locked ? { locked: true } : {}) });
      } else if (DRAWN_BY_SPECTRA.has(object.type))
        operations.push({ kind: "write-object", slideId: slide.id, object, ...(object === title ? { title: true } : {}) });
      else continue;
      added.push(object.id);
    }
    const within = (group: PptxObject): number => groups.reduce((depth, inner) => inner.parentId === group.id && inner !== group ? Math.max(depth, 1 + within(inner)) : depth, 0);
    for (const group of [...groups].sort((left, right) => within(left) - within(right))) {
      const childShapeIds = slide.objects.filter((candidate) => candidate.parentId === group.id && (oldObjects.has(candidate.id) || added.includes(candidate.id)))
        .map((candidate) => oldObjects.has(candidate.id) ? nativeId(oldObjects.get(candidate.id)!) ?? candidate.id : candidate.id);
      if (childShapeIds.length < 2) continue;
      operations.push({ kind: "group-objects", slideId: slide.id, groupId: group.id, childShapeIds, x: group.x, y: group.y, width: group.width, height: group.height, rotation: group.rotation, ...(group.readingOrder !== undefined ? { readingOrder: group.readingOrder } : {}) });
      added.push(group.id);
    }
    const written = slide.objects.filter((object) => oldObjects.has(object.id) || added.includes(object.id)).map((object) => object.id);
    // One order for the whole slide: a place counted object by object would count a group's members too.
    if (ungrouped || groups.length || !equal([...retainedOrder, ...added], written))
      operations.push({ kind: "order-objects", slideId: slide.id, objectIds: written.map((id) => oldObjects.has(id) ? nativeId(oldObjects.get(id)!) ?? id : id) });
    for (const object of slide.objects) {
      const previousObject = oldObjects.get(object.id);
      const id = previousObject && nativeId(previousObject);
      if (!previousObject || !id) continue;
      // The title box was held in place here before PowerPoint's own lock was read; that is not a lock to write.
      const locked = Boolean(object.locked) !== Boolean(previousObject.locked) && !isAuthored(previousObject) && objectData(object).nativeShapeKind !== "placeholder";
      if (Boolean(object.hidden) !== Boolean(previousObject.hidden) || locked || object.parentId !== previousObject.parentId)
        operations.push({ kind: "set-object-state", slideId: slide.id, shapeId: id, ...(locked ? { locked: Boolean(object.locked) } : {}), ...(Boolean(object.hidden) !== Boolean(previousObject.hidden) ? { hidden: Boolean(object.hidden) } : {}), ...(object.parentId !== undefined ? { parentId: object.parentId ?? null } : {}) });
    }
  });
  operations.unshift(...births, ...copies);
  const orderNow = before.slides
    .filter((slide) => kept.has(slide.id))
    .map((slide) => slide.id);
  const orderNext = after.slides.map((slide) => slide.id);
  if (
    orderNext.length !== orderNow.length ||
    orderNext.some((id, index) => id !== orderNow[index])
  )
    operations.push({ kind: "reorder-slides", order: orderNext });
  if (!equal(before.nativeBinding.themeFonts, after.nativeBinding.themeFonts) && after.nativeBinding.themeFonts)
    operations.push({ kind: "set-theme-fonts", ...after.nativeBinding.themeFonts });
  return operations;
}

export function pptxProjectionUpdateFromContent(
  content: unknown,
  base: PptxProjection,
  options?: PptxContentProjectionOptions,
) {
  const projection = pptxProjectionFromContent(content, base, options);
  return { projection, operations: pptxOperationsBetween(base, projection) };
}
