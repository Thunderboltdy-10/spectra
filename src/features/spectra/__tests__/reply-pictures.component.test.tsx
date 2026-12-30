// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => vi.fn(), useConvex: () => ({}) }));

import { pictureSize, SpectraRichContent } from "../components/spectra-rich-content";

const reply = (content: string, pictures: string[] = ["https://a.test/1.jpg", "https://a.test/2.jpg"]) =>
  render(<SpectraRichContent reply content={content} sources={pictures.map((picture, index) => ({ id: `s${index}`, url: `https://a.test/${index}`, picture }))} />);

describe("pictures in a reply", () => {
  afterEach(cleanup);

  it("reads the size from the words after the address, and nothing else", () => {
    expect(["wide", "Small", "beside the text", "widest", "Etna in 2002", undefined].map(pictureSize)).toEqual(["wide", "small", "beside", undefined, undefined, undefined]);
    const { container } = reply('![Etna](https://a.test/1.jpg "beside")\n\nIt erupts.');
    expect(container.querySelector("figure")!.dataset.size).toBe("beside");
  });

  it("names each of several on one line", () => {
    const { container } = reply("![Aa lava](https://a.test/1.jpg) ![Pahoehoe](https://a.test/2.jpg)");
    expect([...container.querySelectorAll(".reply-picture-words")].map((node) => node.textContent)).toEqual(["Aa lava", "Pahoehoe"]);
  });

  it("says when one didn't load, with the way to it", () => {
    const { container } = reply("![Etna](https://a.test/1.jpg)");
    fireEvent.error(container.querySelector("img")!);
    expect(container.textContent).toContain("This picture didn’t load.");
    expect(screen.getByRole("link").getAttribute("href")).toBe("https://a.test/1.jpg");
  });

  it("asks before loading an address no search gave", () => {
    const { container } = reply("![x](https://evil.test/?q=secret)");
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByRole("button").textContent).toContain("evil.test");
  });
});
