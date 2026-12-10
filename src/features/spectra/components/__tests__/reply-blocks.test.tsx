// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("convex/react", () => ({ useMutation: () => vi.fn() }));

import { cleanFigure, fenceBareFigures, finishedPart } from "../reply-blocks";
import { SpectraRichContent } from "../spectra-rich-content";

afterEach(cleanup);

it("draws only the finished elements of a figure that is still streaming", () => {
  const partial = '<svg viewBox="0 0 10 10"><rect x="1" y="1" width="2" height="2"/><circle cx="5" cy="5" r="2"></circle><text x="1" y="9">Hal';
  expect(finishedPart(partial, false)).toBe('<svg viewBox="0 0 10 10"><rect x="1" y="1" width="2" height="2"/><circle cx="5" cy="5" r="2"></circle>');
  expect(finishedPart('<svg viewBox="0 0 10 10"><path d="M0 0 L', false)).toBe("");
  const svg = cleanFigure(finishedPart(partial, false));
  expect(svg?.querySelectorAll("rect, circle")).toHaveLength(2);
  expect(svg?.querySelector("text")).toBeNull();
});

it("keeps shapes, text, gradients, markers, motion and web pictures, and strips anything that runs or links", () => {
  const svg = cleanFigure(`<svg width="200" height="100" onload="alert(1)">
    <defs><linearGradient id="g"><stop offset="0" stop-color="var(--blue)"/></linearGradient><marker id="m"><path d="M0 0L5 5"/></marker></defs>
    <script>alert(1)</script>
    <foreignObject><div>hi</div></foreignObject>
    <a href="https://example.com"><text>link</text></a>
    <image href="https://pictures.test/x.png"/>
    <image href="http://example.com/plain.png"/>
    <image href="data:image/png;base64,AAAA"/>
    <use href="https://example.com/s.svg#x"/>
    <rect fill="url(#g)" style="fill:url(https://example.com/x)" onclick="steal()"/>
    <path marker-end="url(#m)" d="M0 0L10 10"><animate attributeName="href" to="javascript:alert(1)"/></path>
    <circle r="3"><animate attributeName="r" values="3;5;3" dur="2s" repeatCount="indefinite"/></circle>
    <text x="4" y="20" fill="var(--ink)">Label</text>
  </svg>`)!;
  expect(svg).not.toBeNull();
  const markup = svg.outerHTML;
  expect(markup).not.toMatch(/script|foreignObject|<a |<use|onload|onclick|example\.com|javascript|data:/i);
  // A picture from the web over https is drawn; any other address is dropped.
  expect([...svg.querySelectorAll("image")].map((image) => image.getAttribute("href"))).toEqual(["https://pictures.test/x.png", null, null]);
  expect(svg.getAttribute("viewBox")).toBe("0 0 200 100");
  expect(svg.hasAttribute("width")).toBe(false);
  expect(svg.querySelector("rect")?.getAttribute("fill")).toBe("url(#g)");
  expect(svg.querySelector("rect")?.hasAttribute("style")).toBe(false);
  expect(svg.querySelector(":scope > path")?.getAttribute("marker-end")).toBe("url(#m)");
  expect(svg.querySelector("circle animate")?.getAttribute("attributeName")).toBe("r");
  expect(svg.querySelector(":scope > path animate")?.hasAttribute("attributeName")).toBe(false);
  // A forbidden link keeps its words as plain text.
  expect([...svg.querySelectorAll("text")].map((text) => text.textContent)).toEqual(["link", "Label"]);
});

it("draws a reply's figure and idea blocks, and leaves them as code elsewhere", () => {
  const content = [
    "Here is the idea.",
    "```svg",
    '<svg viewBox="0 0 10 10"><title>Cell</title><circle cx="5" cy="5" r="4"/></svg>',
    "```",
    "```pills",
    "Mitosis: one cell becomes two identical cells.",
    "Meiosis: four cells, each with half the chromosomes.",
    "```",
    "```steps",
    "Prophase: chromosomes condense",
    "Metaphase: they line up",
    "```",
    "```key",
    "Mitosis copies; meiosis mixes.",
    "```",
  ].join("\n");
  const { container, unmount } = render(<SpectraRichContent reply content={content} />);
  expect(container.querySelector(".reply-figure-canvas svg circle")).not.toBeNull();
  expect(screen.getByRole("img", { name: "Cell" })).toBeTruthy();
  const pill = screen.getByRole("button", { name: "Mitosis" });
  fireEvent.click(pill);
  expect(pill.getAttribute("aria-expanded")).toBe("true");
  expect(container.querySelector(".reply-pills-detail")?.textContent).toContain("one cell becomes two");
  expect(container.querySelectorAll(".reply-steps > li")).toHaveLength(2);
  expect(container.querySelector(".reply-key")?.textContent).toContain("Mitosis copies");
  unmount();

  const elsewhere = render(<SpectraRichContent content={content} />);
  expect(elsewhere.container.querySelector(".reply-figure")).toBeNull();
  expect(elsewhere.container.querySelector("code.language-svg")).not.toBeNull();
});

it("draws a figure written without its fence, and leaves code blocks alone", () => {
  const bare = ["Here it is.", "", '<svg viewBox="0 0 10 10">', '  <circle r="2"/>', "</svg>", "", "After."].join("\n");
  expect(fenceBareFigures(bare)).toBe(
    ["Here it is.", "", "```svg", '<svg viewBox="0 0 10 10">', '  <circle r="2"/>', "</svg>", "```", "", "After."].join("\n"),
  );
  // Still streaming: the fence stays open, so what has arrived draws.
  expect(fenceBareFigures(['<svg viewBox="0 0 10 10">', '<rect width="2" height="2"/>'].join("\n"))).toBe(
    ["```svg", '<svg viewBox="0 0 10 10">', '<rect width="2" height="2"/>'].join("\n"),
  );
  const code = ["```html", "<svg></svg>", "```"].join("\n");
  expect(fenceBareFigures(code)).toBe(code);
  const { container } = render(<SpectraRichContent reply content={bare} />);
  expect(container.querySelector(".reply-figure-canvas svg circle")).not.toBeNull();
  expect(container.textContent).not.toContain("<circle");
});

it("marks only the elements that arrive while a reply streams, so the rest stay still", () => {
  const head = '```svg\n<svg viewBox="0 0 10 10"><rect width="2" height="2"/>';
  const { container, rerender } = render(<SpectraRichContent reply streaming content={head} />);
  const rect = container.querySelector(".reply-figure-canvas rect")!;
  expect(rect.hasAttribute("data-new")).toBe(true);
  rect.removeAttribute("data-new");
  rerender(<SpectraRichContent reply streaming content={`${head}<circle r="2"/>`} />);
  expect(container.querySelector(".reply-figure-canvas rect")).toBe(rect);
  expect(rect.hasAttribute("data-new")).toBe(false);
  expect(container.querySelector(".reply-figure-canvas circle")?.hasAttribute("data-new")).toBe(true);

  const stored = render(<SpectraRichContent reply content={`${head}</svg>\n\`\`\``} />);
  expect(stored.container.querySelector(".reply-figure-canvas [data-new]")).toBeNull();
});
