// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { frameAt, thingFor, watchOwnPointer } from "../place-hands";
import type { PlaceFrame } from "../place-room";

const BOX = { left: 100, top: 200, width: 200, height: 100, right: 300, bottom: 300, x: 100, y: 200, toJSON: () => ({}) };

function page(html: string) {
  document.body.innerHTML = `<section>${html}</section>`;
  return document.querySelector("section")!;
}
const el = (id: string) => document.getElementById(id)!;

beforeEach(() => void vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(BOX as DOMRect));
afterEach(() => vi.restoreAllMocks());

describe("what is told of a pointer", () => {
  const shelf = `
    <button data-spectra-object="work:n1" data-work-source="a1"><b id="essay">Essay</b></button>
    <button data-spectra-object="work:n2" data-shared-with="nobody"><b id="diary">Diary</b></button>
    <button data-spectra-object="work:n3" data-shared-with="space"><b id="given">Given</b></button>
    <ul data-shared-with="space:s1"><li data-spectra-object="work:n4"><b id="theirs">Theirs</b></li></ul>
    <p id="empty">Nothing</p>`;

  it("is the thing's ids and where on it, never its name", () => {
    const surface = page(shelf);
    expect(frameAt(el("essay"), 150, 225, surface, "folder:f1")).toEqual({ on: ["work:n1", "a1"], x: 0.25, y: 0.25 });
    expect(frameAt(el("empty"), 150, 225, surface, "folder:f1")).toBeNull();
    expect(frameAt(document.body, 150, 225, surface, "folder:f1")).toBeNull();
  });

  it("is nothing over what someone keeps to themselves", () => {
    const surface = page(shelf);
    expect(frameAt(el("diary"), 150, 225, surface, "folder:f1")).toBeNull();
    // In a space a thing is its owner's alone until it is shared there.
    expect(frameAt(el("essay"), 150, 225, surface, "space:s1")).toBeNull();
    expect(frameAt(el("given"), 150, 225, surface, "space:s1")?.on).toEqual(["work:n3"]);
    expect(frameAt(el("theirs"), 150, 225, surface, "space:s1")?.on).toEqual(["work:n4"]);
    expect(frameAt(el("theirs"), 150, 225, surface, "space:s2")).toBeNull();
  });

  it("counts presses, and says what is dragged until it is let go", () => {
    const surface = page(shelf);
    const said: PlaceFrame[] = [];
    document.elementFromPoint = () => el("given");
    const { stop } = watchOwnPointer(surface, "folder:f1", (frame) => said.push(frame));
    const send = (type: string, x: number, buttons: number) => el("essay").dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, clientX: x, clientY: 250, buttons }), { pointerType: "mouse" }));
    send("pointermove", 150, 0);
    send("pointerdown", 150, 1);
    send("pointermove", 200, 1);
    send("pointerup", 200, 0);
    expect(said).toEqual([
      { on: ["work:n1", "a1"], x: 0.25, y: 0.5 },
      { on: ["work:n1", "a1"], x: 0.25, y: 0.5, n: 1 },
      { on: ["work:n3"], x: 0.5, y: 0.5, n: 1, d: "work:n1" },
      { on: ["work:n3"], x: 0.5, y: 0.5, n: 1 },
    ]);
    stop();
    send("pointermove", 150, 0);
    expect(said).toHaveLength(4);
  });
});

it("says when a press opened its thing beside the page, not when it opened something else", () => {
  vi.useFakeTimers();
  const surface = page(`<button data-spectra-object="work:n1" data-work-source="a1"><b id="essay">Essay</b></button>`);
  const said: PlaceFrame[] = [];
  const { stop, leaving } = watchOwnPointer(surface, "work:w1", (frame) => said.push(frame));
  const press = () => el("essay").dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 150, clientY: 225 }));
  press();
  history.replaceState(null, "", "/library?artifactId=another");
  vi.advanceTimersByTime(9_000);
  expect(said.at(-1)).not.toHaveProperty("o");
  press();
  history.replaceState(null, "", "/library?artifactId=a1");
  vi.advanceTimersByTime(400);
  expect(said.at(-1)).toMatchObject({ on: ["work:n1", "a1"], n: 2, o: 2 });
  // Gone into it before it was looked at: said on the way out.
  history.replaceState(null, "", "/library");
  press();
  history.replaceState(null, "", "/library?nodeId=n1");
  leaving();
  expect(said.at(-1)).toMatchObject({ n: 3, o: 3 });
  stop();
  history.replaceState(null, "", "/");
  vi.useRealTimers();
});

it("finds the same thing on this page by any of its ids, or nothing", () => {
  const surface = page(`<div data-spectra-object="folder:n1"></div><button data-work-source="a1"></button><header data-place-part="next"></header>`);
  expect(thingFor(["folder:n1"], surface)?.dataset.spectraObject).toBe("folder:n1");
  expect(thingFor(["n1"], surface)?.dataset.spectraObject).toBe("folder:n1");
  expect(thingFor(["work:gone", "a1"], surface)?.dataset.workSource).toBe("a1");
  expect(thingFor(["part:next"], surface)?.tagName).toBe("HEADER");
  expect(thingFor(["work:private"], surface)).toBeNull();
});
