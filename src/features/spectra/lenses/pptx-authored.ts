import { canonicalSemanticValue } from "../../../../shared/canonical-json";
import type { PresentationObject } from "../presentation/model";

const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

export type AuthoredObject = Pick<PresentationObject, "type" | "content" | "style" | "sourceBinding" | "componentId" | "animation" | "locked">;

export type SlideChart = {
  chartType?: "bar" | "column" | "line" | "pie" | "area";
  title?: string | null;
  categories: string[];
  series: Array<{ id?: string; name: string; categories: string[]; values: number[] }>;
  showLegend?: boolean;
  axisTitle?: string | null;
  valueAxisTitle?: string | null;
};

/** An object's content without where the file keeps it. How PowerPoint paints a shape stays: a copy of it is drawn from that. */
export function withoutNativeKeys(content: unknown): Record<string, unknown> {
  return Object.fromEntries(Object.entries(typeof content === "string" ? { text: content } : record(content)).filter(([key]) => !key.startsWith("native") || key === "nativeAppearance"));
}

/** A graph's data, whichever way the page holds it. */
export function slideChart(content: unknown): SlideChart {
  const value = record(content);
  const categories = Array.isArray(value.categories) ? value.categories.map(String) : Array.isArray(value.labels) ? value.labels.map(String) : [];
  const numbers = (values: unknown) => Array.isArray(values) ? values.map(Number).filter(Number.isFinite) : [];
  return {
    ...(["bar", "column", "line", "pie", "area"].includes(String(value.chartType)) ? { chartType: value.chartType as SlideChart["chartType"] } : {}),
    ...(typeof value.title === "string" ? { title: value.title } : {}),
    categories,
    series: Array.isArray(value.series)
      ? value.series.flatMap((candidate, index) => {
          if (!candidate || typeof candidate !== "object") return [];
          const row = candidate as Record<string, unknown>;
          return [{
            ...(typeof row.id === "string" ? { id: row.id } : {}),
            name: typeof row.name === "string" ? row.name : `Series ${index + 1}`,
            categories: Array.isArray(row.categories) ? row.categories.map(String) : categories,
            values: numbers(row.values),
          }];
        })
      : [{ name: "Series 1", categories, values: numbers(value.values) }],
    ...(typeof value.showLegend === "boolean" ? { showLegend: value.showLegend } : {}),
    ...(typeof value.axisTitle === "string" ? { axisTitle: value.axisTitle } : {}),
    ...(typeof value.valueAxisTitle === "string" ? { valueAxisTitle: value.valueAxisTitle } : {}),
  };
}

/** The page's own account of an object, apart from its place, order, name and link, which the file always says itself. */
export function authoredObject(object: PresentationObject): AuthoredObject {
  const { type, style, sourceBinding, componentId, animation, locked } = object;
  return JSON.parse(JSON.stringify({ type, content: withoutNativeKeys(object.content), style, sourceBinding, componentId, animation, ...(locked ? { locked } : {}) })) as AuthoredObject;
}

/** The same meaning, however it is spelt: a colour's capitals, a mark that says "none", what a graph's series are called inside. */
function plain(value: unknown, key = ""): unknown {
  if (Array.isArray(value)) return value.map((entry) => plain(entry, key));
  if (typeof value === "string") return /^#[0-9a-f]{6}$/i.test(value) ? value.toUpperCase() : value;
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).flatMap(([name, entry]) =>
    (name === "bullet" && entry === "none") || (name === "alignment" && entry === "left") || (name === "id" && key === "series") || name === "nativeAppearance" ? [] : [[name, plain(entry, name)]]));
}

export function sameMeaning(left: unknown, right: unknown) {
  return JSON.stringify(canonicalSemanticValue(plain(left))) === JSON.stringify(canonicalSemanticValue(plain(right)));
}

export function sameAuthored(left: PresentationObject, right: PresentationObject) {
  return sameMeaning(authoredObject(left), authoredObject(right));
}
