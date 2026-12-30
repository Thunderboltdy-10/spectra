// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { controlByWords, itemIn, linkTo, objectOnPage, openList, settingControl } from "../find";

/** jsdom lays nothing out: every element is 40 by 20 unless it says otherwise. */
beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const top = Number(this.getAttribute("data-top") ?? 10);
    const width = this.hasAttribute("data-gone") ? 0 : 40;
    return { left: 10, top, right: 10 + width, bottom: top + 20, width, height: 20, x: 10, y: top, toJSON: () => ({}) } as DOMRect;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("finding what to press", () => {
  it("finds a control by its name, also when the name says its value", () => {
    document.body.innerHTML = `<button aria-label="Style: Heading 1" id="style"></button><button id="add">New  folder</button>`;
    expect(controlByWords(["Style"])?.id).toBe("style");
    expect(controlByWords(["Create", "New folder"])?.id).toBe("add");
    expect(controlByWords(["Sty"])).toBeNull();
  });

  it("takes the one in sight before one further down the page, and never its own drawing", () => {
    document.body.innerHTML = `<div class="spectra-hand"><button>Save</button></div><button id="far" data-top="9000">Save</button><button id="near">Save</button>`;
    expect(controlByWords(["Save"])?.id).toBe("near");
    document.getElementById("near")!.remove();
    expect(controlByWords(["Save"])?.id).toBe("far");
  });

  it("finds an object by any of the ways a page marks it", () => {
    document.body.innerHTML = `<a id="row" href="/library/abc"></a>`;
    expect(objectOnPage("abc")?.id).toBe("row");
    expect(objectOnPage('a"b')).toBeNull();
  });

  it("finds a setting's choice, or else what opens its choices", () => {
    document.body.innerHTML = `
      <div data-setting-row><p class="text-ui">Theme</p><button role="radio">Light</button><button role="radio" id="dark">Dark</button></div>
      <div data-setting-row><p class="text-ui">Model</p><button role="combobox" id="model">Preferred</button></div>`;
    expect(settingControl("Theme", "Dark")?.id).toBe("dark");
    expect(settingControl("Model", "Haiku")?.id).toBe("model");
    expect(settingControl("Nothing")).toBeNull();
  });

  it("reads the open menu and its items", () => {
    expect(openList()).toBeNull();
    document.body.innerHTML = `<div role="menu"><div role="menuitem" id="move">Move to…</div></div>`;
    expect(itemIn(openList()!, ["Move to"])?.id).toBe("move");
    expect(itemIn(openList()!, ["Delete"])).toBeNull();
  });

  it("goes to a page by its own link before the link of the page it is in", () => {
    document.body.innerHTML = `<a data-rail-item id="calendar" href="/calendar"></a><a id="tasks" href="/calendar/tasks"></a>`;
    expect(linkTo("/calendar/tasks?x=1")?.id).toBe("tasks");
    document.getElementById("tasks")!.remove();
    expect(linkTo("/calendar/tasks")?.id).toBe("calendar");
    document.body.insertAdjacentHTML("beforeend", `<button role="tab" id="panel-tab-calendar.tasks">Tasks</button>`);
    expect(linkTo("/calendar/tasks")?.id).toBe("panel-tab-calendar.tasks");
  });
});
