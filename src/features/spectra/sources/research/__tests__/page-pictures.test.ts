import { describe, expect, it } from "vitest";
import { pictureInHead } from "../page-pictures";

describe("pictureInHead", () => {
  it("reads og:image and resolves it against the page", () => {
    const html = `<head><meta property="og:title" content="Red fox"><meta content="/media/fox.jpg" property="og:image"><meta property="og:image:alt" content="A red fox in snow &amp; ice"></head>`;
    expect(pictureInHead(html, "https://example.org/wiki/Fox")).toEqual({ url: "https://example.org/media/fox.jpg", alt: "A red fox in snow & ice" });
  });
  it("falls back to twitter:image", () => {
    expect(pictureInHead(`<meta name="twitter:image" content="https://cdn.example.org/a.png">`, "https://example.org/")?.url).toBe("https://cdn.example.org/a.png");
  });
  it("skips logos, icons, svg, plain http and private hosts", () => {
    for (const image of ["https://example.org/logo.png", "https://example.org/a.svg", "http://example.org/a.jpg", "https://localhost/a.jpg", "https://10.0.0.1/a.jpg", "https://example.org/static/favicon-32.png"])
      expect(pictureInHead(`<meta property="og:image" content="${image}">`, "https://example.org/")).toBeNull();
  });
});
