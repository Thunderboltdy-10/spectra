// @vitest-environment jsdom
import { expect, it } from "vitest";
import { GLYPHS } from "@/components/icons";
import { SPECTRA_SYSTEM_PROMPT } from "../../ai/harness/prompt";
import { settleLabels } from "../../widgets/figure-labels";
import { FIGURE_ICONS } from "../figure-icon-names";
import { drawIcons, withoutOpenIcon } from "../figure-icons";
import { cleanFigure } from "../reply-blocks";

it("draws every icon the AI is told about", () => {
  for (const name of FIGURE_ICONS) {
    expect(Object.hasOwn(GLYPHS, name), name).toBe(true);
    const svg = cleanFigure(drawIcons(`<svg viewBox="0 0 40 40"><icon name="${name}" x="4" y="6" size="20" color="var(--green)"/></svg>`, "svg"));
    const group = svg?.querySelector("g[transform]");
    expect(group?.getAttribute("transform"), name).toBe("translate(4 6) scale(1)");
    expect(group?.getAttribute("color")).toBe("var(--green)");
    expect(group?.children.length, name).toBeGreaterThan(0);
  }
});

it("places icons in a figure and lays them inline in a panel, a figure inside the panel included", () => {
  const panel = drawIcons('<div><icon name="mail" size="18"></icon> Mail <svg viewBox="0 0 40 40"><icon name="flask" x="2" y="3"/></svg></div>', "html");
  expect(panel).toContain('<svg viewBox="0 0 20 20" width="18" height="18"');
  expect(panel).toContain('transform="translate(2 3) scale(1.2)"');
  expect(panel).not.toContain("<icon");
});

it("leaves out an unknown icon, and never lets a colour or a name write markup", () => {
  expect(drawIcons('<svg><icon name="nothing-like-it" x="1" y="1"/></svg>', "svg")).toBe("<svg></svg>");
  expect(drawIcons('<svg><icon name="constructor"/></svg>', "svg")).toBe("<svg></svg>");
  expect(drawIcons(`<svg><icon name="mail" color='red" onload="x'/></svg>`, "svg")).toContain('color="var(--ink)"');
  expect(withoutOpenIcon('<p>Mail</p><icon name="ma')).toBe("<p>Mail</p>");
});

it("shows the AI an example that needs no correcting", () => {
  const example = /<svg viewBox="0 0 640 236">.*?<\/svg>/.exec(SPECTRA_SYSTEM_PROMPT)?.[0];
  expect(example).toBeTruthy();
  expect(settleLabels(example!)).toBe(example);
});
