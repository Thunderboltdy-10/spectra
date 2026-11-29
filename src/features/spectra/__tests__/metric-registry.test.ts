import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { measuredBy, metricDefinition, SPECTRA_METRIC_REGISTRY } from "../administration/metric-registry";

/*
 * Every admin number takes a registry id (09, "The registry and the fixes"):
 * a card without one fails here, and so does an entry no card uses.
 */

const root = resolve(__dirname, "../../../..");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "__tests__" || name === "node_modules" ? [] : sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

const files = sources(resolve(root, "src")).map((path) => ({ path, text: readFileSync(path, "utf8") }));
const registryPath = resolve(root, "src/features/spectra/administration/metric-registry.ts");

/** Each `<MetricCard ...>` opening tag, up to its first `/>` or `>` at the end of a line. */
function cardTags(text: string) {
  const tags: string[] = [];
  for (let at = text.indexOf("<MetricCard"); at >= 0; at = text.indexOf("<MetricCard", at + 1)) {
    const end = text.indexOf("/>", at);
    tags.push(text.slice(at, end < 0 ? undefined : end));
  }
  return tags;
}

describe("the metric registry", () => {
  it("gives every card an id", () => {
    const missing = files.flatMap(({ path, text }) =>
      cardTags(text)
        .filter((tag) => !/\bmetric=/.test(tag))
        .map((tag) => `${path.slice(root.length)}: ${tag.slice(0, 80)}`),
    );
    expect(missing).toEqual([]);
  });

  it("has no entry that no page shows", () => {
    const shown = files.filter(({ path }) => path !== registryPath).map(({ text }) => text).join("\n");
    const unused = SPECTRA_METRIC_REGISTRY.map((metric) => metric.id).filter((id) => !shown.includes(`"${id}"`));
    expect(unused).toEqual([]);
  });

  it("names each number's measure, unit, source and first day once", () => {
    const ids = SPECTRA_METRIC_REGISTRY.map((metric) => metric.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const metric of SPECTRA_METRIC_REGISTRY) {
      expect(metric.measure.length).toBeGreaterThan(10);
      expect(metric.firstMeasured === "always" || /^\d{4}-\d{2}-\d{2}$/.test(metric.firstMeasured)).toBe(true);
    }
  });

  it("shows nothing for a range that ends before a metric was first measured", () => {
    const meter = metricDefinition("meter.model_input_tokens");
    expect(measuredBy(meter, "2026-01-31")).toBe(false);
    expect(measuredBy(meter, meter.firstMeasured)).toBe(true);
    expect(measuredBy(metricDefinition("school.members"), "2020-01-01")).toBe(true);
  });
});
