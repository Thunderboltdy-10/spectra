import { describe, expect, it, vi } from "vitest";
import { plainFigure } from "../figure";

vi.mock("server-only", () => ({}));

describe("a figure as a still drawing", () => {
  it("writes the theme's colours out for white paper", () => {
    const { svg, width, height } = plainFigure('<svg viewBox="0 0 640 170" width="100%"><rect fill="var(--wash-blue)" stroke="var(--blue)"/><text fill="var(--ink)">A</text><path stroke="var(--nothing, #123456)"/><g fill="color-mix(in oklab, var(--red) 50%, white)"/></svg>');
    expect([width, height]).toEqual([640, 170]);
    expect(svg).not.toMatch(/var\(|color-mix/);
    expect(svg).toContain('stroke="#4f9fe6"');
    expect(svg).toContain('stroke="#123456"');
    expect(svg).toMatch(/<svg viewBox="0 0 640 170" xmlns="http:\/\/www.w3.org\/2000\/svg" width="640" height="170"/);
  });

  it("sets small figures itself, in words only", () => {
    const { svg } = plainFigure('<svg viewBox="0 0 10 10"><title>CO₂</title><text>CO₂ and Cu²⁺<tspan>SO₄²⁻</tspan></text></svg>');
    expect(svg).toContain("<title>CO₂</title>");
    expect(svg).toContain('CO<tspan baseline-shift="sub" font-size="70%">2</tspan> and Cu<tspan baseline-shift="super" font-size="70%">2+</tspan>');
    expect(svg).toContain('<tspan baseline-shift="super" font-size="70%">2−</tspan>');
  });

  it("keeps its own styles and drops what moves", () => {
    const { svg } = plainFigure('<style>:root{--mine:#ff0000}.a{fill:var(--mine)}</style><svg viewBox="0 0 10 10"><circle class="a" r="3"><animate attributeName="r" to="4"/></circle></svg>');
    expect(svg).toContain(".a{fill:#ff0000}");
    expect(svg).not.toContain("animate");
  });

  it("is a PNG with its words in it, three pixels to each of its own", async () => {
    const { drawFigure } = await import("../figure-picture-server");
    const blank = await drawFigure('<svg viewBox="0 0 200 60"><rect width="5" height="5"/></svg>');
    const worded = await drawFigure('<svg viewBox="0 0 200 60"><rect width="5" height="5"/><text x="10" y="40" font-size="20">Substrate ⇌ product</text></svg>');
    expect([worded.width, worded.height, worded.shownWidth]).toEqual([600, 180, 200]);
    expect(worded.bytes.subarray(1, 4).toString()).toBe("PNG");
    expect(worded.bytes.length).toBeGreaterThan(blank.bytes.length * 2);
    await expect(drawFigure('<svg viewBox="0 0 10 10"><text>open</svg>')).rejects.toThrow(/closed/);
  });
});
