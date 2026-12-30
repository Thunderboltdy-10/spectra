import { afterEach, describe, expect, it, vi } from "vitest";
import { OBJECT_MENUS } from "../pages";
import { menuBlocks, objectMenu } from "../index";

describe("Object menus", () => {
  it("every item has an id unique within its menu", () => {
    for (const menu of OBJECT_MENUS) {
      const ids = menu.items.map((item) => item.id);
      expect(new Set(ids).size, menu.type).toBe(ids.length);
    }
  });

  it("binds items in the map's order and leaves out the ones that don't apply", () => {
    const blocks = menuBlocks("folder", (item) => (item.id === "colour" || item.id === "also-show-in" ? null : item.label));
    const ids = blocks.flat().map(({ item }) => item.id);
    expect(ids).not.toContain("colour");
    expect(ids).not.toContain("also-show-in");
    expect(ids[0]).toBe("open");
    expect(ids.at(-1)).toBe("delete");
  });

  it("groups into blocks, dropping a block with nothing left in it", () => {
    const onlyDanger = menuBlocks("trashed", (item) => (item.danger ? item.label : null));
    expect(onlyDanger).toHaveLength(1);
    expect(onlyDanger[0]![0]!.item.id).toBe("delete-forever");
    const all = menuBlocks("artifact", (item) => item.label);
    expect(all.length).toBeGreaterThan(1);
    expect(all.at(-1)!.every(({ item }) => item.danger)).toBe(true);
  });

  it("opens with a handful of likely actions; the rest wait behind More", () => {
    for (const type of ["artifact", "folder", "synced-folder"] as const) {
      const items = objectMenu(type)!.items.filter((item) => !item.danger);
      expect(items.filter((item) => !item.more).length, type).toBeLessThanOrEqual(6);
      expect(items.some((item) => item.more), type).toBe(true);
    }
  });

  it("a synced folder offers its Sync settings; a plain folder doesn't", () => {
    expect(objectMenu("synced-folder")?.items.some((item) => item.id === "sync-settings")).toBe(true);
    expect(objectMenu("folder")?.items.some((item) => item.id === "sync-settings")).toBe(false);
  });
});

describe("Turn into a code project", () => {
  afterEach(() => {
    vi.doUnmock("../../code/projects/available");
    vi.resetModules();
  });

  it.each([true, false])("is in the map only where Code is (%s)", async (here) => {
    vi.resetModules();
    vi.doMock("../../code/projects/available", () => ({ CODE_AVAILABLE: here }));
    const map = await import("../index");
    expect(map.objectMenu("artifact")!.items.some((item) => item.id === "into-project")).toBe(here);
  });
});
