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

  it("leaves an outline an outline, and a fill said anywhere as it is", () => {
    const { svg } = plainFigure('<svg viewBox="0 0 10 10"><circle stroke="#123456" r="3"/><g fill="#ff0000"><rect stroke="#123456" width="2"/></g><path class="a" stroke="#123456"/><path style="fill:#00ff00" stroke="#123456"/><circle r="1"/></svg>');
    expect(svg.match(/fill="none"/g)).toHaveLength(1);
    expect(svg).toContain('<circle fill="none" stroke="#123456" r="3"/>');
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

  it("gives up on a drawing made to never end, and this process goes on meanwhile", async () => {
    const { drawFigure } = await import("../figure-picture-server");
    const heavy = `<svg viewBox="0 0 800 800"><filter id="f" x="-100" y="-100" width="300" height="300"><feTurbulence baseFrequency="0.9" numOctaves="200"/>${'<feGaussianBlur stdDeviation="90"/><feMorphology operator="dilate" radius="90"/>'.repeat(20)}</filter><rect width="800" height="800" filter="url(#f)"/></svg>`;
    let turns = 0;
    const beat = setInterval(() => (turns += 1), 50);
    const started = performance.now();
    await expect(drawFigure(heavy, 2_000)).rejects.toThrow(/too long/);
    clearInterval(beat);
    expect(performance.now() - started).toBeLessThan(15_000);
    expect(turns).toBeGreaterThan(10);
  }, 30_000);

  it("opens no file and asks no address while drawing", async () => {
    const { drawFigure } = await import("../figure-picture-server");
    const { createServer } = await import("node:http");
    let asked = 0;
    const server = createServer((_request, response) => { asked += 1; response.end(); });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = `http://127.0.0.1:${(server.address() as { port: number }).port}/a.png`;
    const blank = await drawFigure('<svg viewBox="0 0 40 40"></svg>');
    for (const href of [address, `file:///${process.cwd().replaceAll("\\", "/")}/public/icon.svg`]) {
      const drawn = await drawFigure(`<svg viewBox="0 0 40 40"><image href="${href}" width="40" height="40"/></svg>`);
      expect(drawn.bytes.equals(blank.bytes), href).toBe(true);
    }
    server.close();
    expect(asked).toBe(0);
  }, 30_000);

  it("reads a drawing in time with its length, and stops at names that grow", () => {
    const started = performance.now();
    plainFigure(`<svg viewBox="0 0 9 9">${"-".repeat(55_000)}</svg>`);
    expect(() => plainFigure("<!--".repeat(14_000))).toThrow();
    expect(performance.now() - started).toBeLessThan(2_000);
    const grown = "abcdefgh".split("").map((name, index, all) => `--${name}:${`var(--${all[index + 1] ?? "z"})`.repeat(20)}`).join(";");
    expect(() => plainFigure(`<svg viewBox="0 0 9 9"><style>g{${grown}}</style><g fill="var(--a)"/></svg>`)).toThrow(/too many times/);
    expect(() => plainFigure(`<svg viewBox="0 0 9 9">${" ".repeat(60_000)}</svg>`)).toThrow(/limit/);
  });
});
