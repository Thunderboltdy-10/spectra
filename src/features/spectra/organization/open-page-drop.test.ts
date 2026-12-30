// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { openPageDropAt, showOpenPageDrop } from "./open-page-drop";

afterEach(() => document.body.replaceChildren());

/** A page 1000 by 1000 with something in it to point at. */
function page(attributes: Record<string, string>) {
  const host = document.createElement("div");
  for (const [name, value] of Object.entries(attributes)) host.setAttribute(name, value);
  const inner = host.appendChild(document.createElement("p"));
  host.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 1000, width: 1000, height: 1000, x: 0, y: 0, toJSON: () => null });
  document.body.append(host);
  return { host, inner };
}

describe("artifacts let go on the page open beside the Library", () => {
  const both = { "data-embed-host": "doc", "data-snap-host": "doc" };

  it("go into the page, or beside it when let go near an edge", () => {
    const { inner } = page(both);
    expect(openPageDropAt(inner, 500, 500, ["sheet"])).toEqual({ type: "embed", hostId: "doc" });
    expect(openPageDropAt(inner, 960, 500, ["sheet"])).toEqual({ type: "beside", hostId: "doc", side: "right" });
  });

  it("always go beside a page that can't show them, and into one that can't stand beside anything", () => {
    expect(openPageDropAt(page({ "data-snap-host": "quiz" }).inner, 480, 100, ["sheet"])).toEqual({ type: "beside", hostId: "quiz", side: "top" });
    expect(openPageDropAt(page({ "data-embed-host": "doc" }).inner, 990, 500, ["sheet"])).toEqual({ type: "embed", hostId: "doc" });
  });

  it("do nothing on themselves, off a page, or when nothing carried is an artifact", () => {
    const { inner } = page(both);
    expect(openPageDropAt(inner, 500, 500, ["doc"])).toBeNull();
    expect(openPageDropAt(document.body, 500, 500, ["sheet"])).toBeNull();
    expect(openPageDropAt(inner, 500, 500, [])).toBeNull();
  });

  it("shows one preview at a time and takes it away", () => {
    const { host } = page(both);
    showOpenPageDrop({ type: "embed", hostId: "doc" });
    expect(host.dataset.snapPreview).toBe("into");
    showOpenPageDrop(null);
    expect(host.dataset.snapPreview).toBeUndefined();
  });
});
