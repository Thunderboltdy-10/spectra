import { describe, expect, it } from "vitest";
import { APP_PAGES, FOLLOW_KEYS, OBJECT_MENUS } from "..";
import { HAND_PLACES, handPlace, hasHandPlace, SETTING_PLACES, settingOf } from "../hand-places";
import { COMMAND_CATALOG } from "../../commands/ai-reach";
import { SETTING_ROWS } from "../../settings/settings-sections";
import { handStep } from "../../ai/harness/hand-step";

const reached = COMMAND_CATALOG.filter((command) => command.reach.kind === "tool");

describe("every action of Spectra's has a place", () => {
  it("gives each command it can run a control to press, or says why there is none", () => {
    expect(reached.map((command) => command.id).filter((id) => !hasHandPlace(id))).toEqual([]);
  });

  it("names only commands there are, on pages there are", () => {
    const ids = new Set(COMMAND_CATALOG.map((command) => command.id));
    expect(Object.keys(HAND_PLACES).filter((id) => !ids.has(id))).toEqual([]);
    const pages = new Set([...FOLLOW_KEYS, "artifact"]);
    for (const command of reached) {
      const place = handPlace({ command: command.id, target: "x" });
      if (place) expect(pages.has(place.page), `${command.id} is on ${place.page}`).toBe(true);
    }
  });

  it("presses only menu items and sections the App Map has", () => {
    const items = new Set(OBJECT_MENUS.flatMap((menu) => menu.items.map((item) => item.id as string)));
    const sections = new Set(APP_PAGES.flatMap((page) => (page.sections ?? []).map((section) => section.id as string)));
    for (const place of Object.values(HAND_PLACES)) {
      if ("behind" in place) {
        expect(place.behind.length).toBeGreaterThan(10);
        continue;
      }
      for (const press of place.press) {
        if (press.on === "menu") expect(items.has(press.item), press.item).toBe(true);
        if (press.on === "section") expect(sections.has(press.id), press.id).toBe(true);
      }
    }
  });

  it("points at settings by the words Settings has", () => {
    const rows = new Set(SETTING_ROWS.map((row) => row.label));
    expect(Object.values(SETTING_PLACES).map((place) => place.row).filter((row) => !rows.has(row))).toEqual([]);
    expect(settingOf({ appearance: { theme: "dark" } })).toEqual({ setting: "Theme", choice: "Dark" });
    expect(settingOf({ ai: { models: { helpers: "claude:sonnet" } } })).toEqual({ setting: "Helpers" });
  });
});

describe("a tool call as a step for the cursor", () => {
  it("names the command, what it acts on and where that goes", () => {
    expect(handStep("organize_library", { action: "move", targetIds: ["a", "b"], destinationId: "f" })).toMatchObject({ command: "library.organize", target: "a", to: "f", way: "move" });
    expect(handStep("change_settings", { patch: { appearance: { theme: "dark" } } })).toEqual({ command: "settings.change", setting: "Theme", choice: "Dark" });
    expect(handStep("no_such_tool", {})).toBeUndefined();
  });
});
