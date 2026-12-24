import { describe, expect, it } from "vitest";
import { authorEdit, authorNew } from "../../ai/harness/authoring";
import { settleLabels } from "../figure-labels";

const svg = (inside: string, view = "0 0 640 300") => `<svg viewBox="${view}">${inside}</svg>`;
const moved = (html: string, words: string) => {
  const tag = html.slice(0, html.indexOf(words)).match(/<text[^>]*>$/)?.[0] ?? "";
  const [x = 0, y = 0] = (/transform="translate\(([^)]*)\)/.exec(tag)?.[1] ?? "").split(" ").filter(Boolean).map(Number);
  return { x, y };
};

describe("a figure's labels", () => {
  it("stay as they were written where nothing is in the way", () => {
    const clear = svg('<rect x="20" y="20" width="200" height="80" fill="var(--wash-blue)" stroke="var(--blue)"/><text x="120" y="65" text-anchor="middle" font-size="16">Chloroplast</text><path d="M230 60H300" stroke="var(--line)"/><text x="310" y="65" font-size="14">Glucose</text>');
    expect(settleLabels(clear)).toBe(clear);
  });

  it("leave the line, outline or arrow they were written on, for the nearest clear place", () => {
    const drawn = settleLabels(svg('<path d="M100 40V200" stroke="var(--line)" fill="none"/><text x="70" y="120" font-size="14">nitrification</text><text x="400" y="100" font-size="14">Plants</text>'));
    const { x, y } = moved(drawn, "nitrification");
    expect(Math.hypot(x, y)).toBeGreaterThan(0);
    // Clear of the line on one side of it, and level with where it was.
    expect(y).toBe(0);
    expect(70 + x > 100 || 70 + x + 75 < 100).toBe(true);
    expect(moved(drawn, "Plants")).toEqual({ x: 0, y: 0 });
    // Settled once, they are settled.
    expect(settleLabels(drawn)).toBe(drawn);
  });

  it("keep out of a shape they were not in, and off each other", () => {
    const drawn = settleLabels(svg('<rect x="100" y="60" width="300" height="160" fill="var(--wash-green)" stroke="var(--green)"/><text x="60" y="140" font-size="14">Water bath</text><text x="200" y="140" font-size="14">Test tube</text><text x="215" y="144" font-size="14">Bulb</text>'));
    expect(60 + moved(drawn, "Water bath").x + 60).toBeLessThan(100);
    const [tube, bulb] = [moved(drawn, "Test tube"), moved(drawn, "Bulb")];
    expect(Math.abs(140 + tube.y - (144 + bulb.y)) > 12 || Math.abs(tube.x - bulb.x) > 30).toBe(true);
  });

  it("see no line that a solid shape under the words has covered", () => {
    const covered = svg('<path d="M20 100H600" stroke="var(--line)"/><rect x="200" y="70" width="180" height="60" fill="var(--wash-blue)" stroke="var(--blue)"/><text x="290" y="105" text-anchor="middle" font-size="16">Resistor</text>');
    expect(settleLabels(covered)).toBe(covered);
  });

  it("come out from behind a shape drawn after them", () => {
    const drawn = settleLabels(svg('<rect x="60" y="60" width="500" height="200" fill="var(--wash-blue)" stroke="var(--blue)"/><text x="280" y="140" font-size="14">Water</text><rect x="260" y="40" width="80" height="140" fill="var(--wash-violet)" stroke="var(--violet)"/>'));
    const { x, y } = moved(drawn, "Water");
    expect(280 + x + 40 < 260 || 280 + x > 340 || 140 + y - 10 > 180).toBe(true);
  });

  it("move in the units of the group they are drawn in", () => {
    const drawn = settleLabels(svg('<g transform="translate(40 20) scale(2)"><line x1="50" y1="10" x2="50" y2="90" stroke="var(--line)"/><text x="40" y="50" font-size="10">Demand</text></g>'));
    const { x, y } = moved(drawn, "Demand");
    expect(40 + x > 50 || 40 + x + 38 < 50 || Math.abs(y) > 40).toBe(true);
  });

  it("are all in the picture: the frame opens for what runs over it", () => {
    const drawn = settleLabels(svg('<path d="M200 100V340" stroke="var(--line)"/><text x="212" y="345" font-size="14">weight, mg</text>'));
    const height = Number(/viewBox="0 0 640 (\d+)"/.exec(drawn)?.[1]);
    expect(height).toBeGreaterThan(347);
    expect(height).toBeLessThan(370);
  });

  it("follow arcs, curves and relative paths, and leave alone what runs or is clipped", () => {
    const curve = settleLabels(svg('<path d="m100 200c0-80 200-80 200 0" fill="none" stroke="var(--line)"/><text x="170" y="145" font-size="14">denitrification</text>'));
    expect(moved(curve, "denitrification")).not.toEqual({ x: 0, y: 0 });
    const arc = settleLabels(svg('<path d="M100 200A100 100 0 0 1 300 200" fill="none" stroke="var(--line)"/><text x="185" y="104" font-size="14">orbit</text>'));
    expect(moved(arc, "orbit")).not.toEqual({ x: 0, y: 0 });
    const live = svg('<path d="M100 40V200" stroke="var(--line)"/><text x="70" y="120" font-size="14">speed</text><script>go()</script>');
    expect(settleLabels(live)).toBe(live);
    expect(settleLabels("<div>Just words</div>")).toBe("<div>Just words</div>");
  });

  it("show a symbol, not the marks round it, and leave prices alone", () => {
    expect(settleLabels(svg('<text x="20" y="40" font-size="14">weight, $mg$</text>'))).toContain('weight, <tspan font-style="italic">mg</tspan>');
    expect(settleLabels(svg('<text x="20" y="40" font-size="14">from $5 to $6</text>'))).toContain("from $5 to $6");
  });
});

describe("where the assistant writes a figure", () => {
  const figure = svg('<path d="M100 40V200" stroke="var(--line)"/><text x="70" y="120" font-size="14">uptake</text>');
  const drawnIn = (content: unknown) => JSON.stringify(content);

  it("settles one it writes into a document, and never touches one it didn't", () => {
    const created = authorNew("document", { markdown: `# Cycle\n\n\`\`\`visual Uptake\n${figure}\n\`\`\`` }, { timeZone: "UTC" });
    expect(drawnIn(created.content)).toContain("translate(");
    const theirs = JSON.parse(drawnIn(created.content).replace(/ transform=\\"translate\([^)]*\)\\"/g, "")) as Record<string, unknown>;
    const edited = authorEdit("document", theirs, [{ op: "replace", find: "Cycle", replace: "The cycle" }], { timeZone: "UTC" });
    expect(drawnIn(edited.content)).toContain("The cycle");
    expect(drawnIn(edited.content)).not.toContain("translate(");
  });

  it("settles a slide's diagram", () => {
    const deck = authorNew("presentation", { slides: [{ title: "Uptake", visual: { type: "diagram", code: figure } }] }, { timeZone: "UTC" });
    expect(drawnIn(deck.content)).toContain("translate(");
  });
});
