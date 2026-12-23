// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { spotIn, tileHosts } from "../tile-drop";

const place = (html: string) => {
  document.body.innerHTML = html;
  for (const element of document.querySelectorAll<HTMLElement>("[data-box]")) {
    const [left, top, width, height] = element.dataset.box!.split(",").map(Number);
    element.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => null });
  }
};
afterEach(() => (document.body.innerHTML = ""));

describe("a tab dragged onto the page", () => {
  it("lands beside the artifact in front, on the half nearest the pointer", () => {
    place(`<div data-studio-mode="tab" data-artifact-id="a" data-box="0,40,1000,800"></div>`);
    const hosts = tileHosts("b");
    expect(hosts.map((host) => host.id)).toEqual(["a"]);
    expect(spotIn(hosts, 900, 400)?.side).toBe("right");
    expect(spotIn(hosts, 500, 60)?.side).toBe("top");
    expect(spotIn(hosts, 500, 20)).toBeNull();
  });

  it("joins works already side by side beside the one under the pointer", () => {
    place(`<div data-tile-id="a" data-box="0,0,500,800"><div data-studio-mode="tab" data-artifact-id="a" data-box="0,0,500,800"></div></div><div data-tile-id="c" data-box="500,0,500,800"></div>`);
    expect(spotIn(tileHosts("b"), 960, 400)).toMatchObject({ host: { id: "c" }, side: "right" });
  });

  it("does nothing over itself, in the Side, or with no artifact in front", () => {
    place(`<div data-studio-mode="tab" data-artifact-id="a" data-box="0,0,500,800"></div>`);
    expect(tileHosts("a")).toEqual([]);
    place(`<div data-pane="side"><div data-studio-mode="tab" data-artifact-id="a" data-box="0,0,500,800"></div></div>`);
    expect(tileHosts("b")).toEqual([]);
  });
});
