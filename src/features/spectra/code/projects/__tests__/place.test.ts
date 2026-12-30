import { describe, expect, it, vi } from "vitest";
import { Place, plainLines, type Held } from "../place";
import type { askCode, CodeOpened } from "../protocol";

const text = (words: string, version: string): CodeOpened => ({ is: "text", text: words, version, stamp: `s${version}` });
const settle = () => new Promise((resolve) => setTimeout(resolve));

function setup(disk: { now: CodeOpened | null }) {
  const saves: Array<{ version: string | null; text: string }> = [];
  const shown = vi.fn();
  const ask = async (what: string, input: { version: string | null; text: string }) => {
    if (what === "open") {
      if (!disk.now) throw new Error("That isn't there any more.");
      return disk.now;
    }
    if (what === "list") return { entries: [], leftOut: 0, stamp: "f" };
    saves.push({ version: input.version, text: input.text });
    if (!disk.now) return input.version ? { is: "gone" } : ((disk.now = text(input.text, "new")), { is: "done", version: "new", stamp: "snew" });
    const at = disk.now.is === "text" ? disk.now.version : "";
    if (at !== input.version) return { is: "changed", now: disk.now };
    disk.now = text(input.text, `${at}+`);
    return { is: "done", version: `${at}+`, stamp: `s${at}+` };
  };
  const place = new Place({ project: "p" }, { ask: ask as unknown as typeof askCode, show: shown });
  let words = "";
  const held: Held = { text: () => words, take: (next) => (words = next) };
  const type = (next: string) => {
    words = next;
    place.edited("a.ts", next !== place.file("a.ts")!.text);
  };
  const open = async () => {
    place.open("a.ts");
    await settle();
    words = place.file("a.ts")!.text;
    place.hold("a.ts", held);
  };
  const disturb = async (now: CodeOpened | null) => {
    disk.now = now;
    place.moved({ "a.ts": now?.stamp ?? "gone" });
    await settle();
  };
  return { place, saves, shown, type, open, disturb, words: () => words, file: () => place.file("a.ts")! };
}

describe("an open file", () => {
  it("takes new words by itself while nothing was typed in it", async () => {
    const it = setup({ now: text("one", "1") });
    await it.open();
    await it.disturb(text("two", "2"));
    expect(it.words()).toBe("two");
    expect(it.file()).toMatchObject({ dirty: false, clash: null, version: "2" });
  });

  it("is never written over: the person sees the other version and chooses", async () => {
    const it = setup({ now: text("one", "1") });
    await it.open();
    it.type("mine");
    await it.disturb(text("theirs", "2"));
    expect(it.words()).toBe("mine");
    expect(it.file().clash?.text).toBe("theirs");
    await it.place.save("a.ts");
    expect(it.saves).toEqual([]);
    await it.place.keepMine("a.ts");
    expect(it.saves).toEqual([{ version: "2", text: "mine" }]);
    expect(it.file()).toMatchObject({ dirty: false, clash: null, text: "mine" });
  });

  it("finds the other version when it saves, also when nobody told it", async () => {
    const disk = { now: text("one", "1") as CodeOpened | null };
    const it = setup(disk);
    await it.open();
    it.type("mine");
    disk.now = text("theirs", "2");
    await it.place.save("a.ts");
    expect(it.file()).toMatchObject({ dirty: true, saving: false });
    expect(it.file().clash?.text).toBe("theirs");
    it.place.takeTheirs("a.ts");
    expect(it.words()).toBe("theirs");
    expect(it.file()).toMatchObject({ dirty: false, clash: null, version: "2" });
  });

  it("keeps edits to a file that was deleted, and can save it again", async () => {
    const it = setup({ now: text("one", "1") });
    await it.open();
    it.type("mine");
    await it.disturb(null);
    expect(it.file().clash).toMatchObject({ gone: true });
    await it.place.keepMine("a.ts");
    expect(it.saves).toEqual([{ version: null, text: "mine" }]);
    expect(it.file()).toMatchObject({ dirty: false, clash: null });
  });

  it("has nothing left to say when both wrote the same", async () => {
    const it = setup({ now: text("one", "1") });
    await it.open();
    it.type("same");
    await it.disturb(text("same", "2"));
    expect(it.file()).toMatchObject({ dirty: false, clash: null, version: "2" });
  });

  it("goes back to the computer with the line ends it came with", async () => {
    expect(plainLines("a\r\nb\r\n")).toEqual({ text: "a\nb\n", crlf: true });
    for (const mixed of ["a\r\nb\n", "a\nb", "a\r\nb\rc", "\na\r\n"]) expect(plainLines(mixed)).toEqual({ text: mixed, crlf: false });
    const it = setup({ now: text("a\r\nb\r\n", "1") });
    await it.open();
    it.type("a\nc\n");
    await it.place.save("a.ts");
    expect(it.saves[0]!.text).toBe("a\r\nc\r\n");
  });

  it("is watched, with the tree beside it, only while its place is in front", async () => {
    const it = setup({ now: text("one", "1") });
    await it.open();
    expect(it.shown).not.toHaveBeenCalled();
    it.place.setFront(true);
    expect(it.shown).toHaveBeenLastCalledWith({ at: { project: "p" }, known: { "": "f", "a.ts": "s1" } });
    it.place.setFront(false);
    expect(it.shown).toHaveBeenLastCalledWith(null);
  });
});
