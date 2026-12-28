// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import { EditorState } from "@codemirror/state";
import { describe, expect, it, vi } from "vitest";
import { changeTo, Words } from "../code-editor";
import { rowsOf } from "../file-tree";
import type { Place } from "../place";
import { opens, Timeline } from "../timeline";

describe("the editor", () => {
  it("changes only the stretch that differs", () => {
    const state = EditorState.create({ doc: "one\ntwo\nthree" });
    const spec = changeTo(state.doc, "one\n2\nthree");
    expect(spec.changes).toMatchObject({ from: 4, to: 7 });
    for (const next of ["", "one\ntwo\nthree", "one\none\ntwo\nthree\n", "x"]) expect(state.update(changeTo(state.doc, next)).state.doc.toString()).toBe(next);
  });

  it("keeps odd line ends, and takes new words without calling them edits", () => {
    const edited = vi.fn();
    const place = { edited, file: () => ({ text: "a\rb\n" }) } as unknown as Place;
    const words = new Words(place, "notes.txt", "a\rb\n");
    expect(words.text()).toBe("a\rb\n");
    words.take("a\rc\n");
    expect(words.text()).toBe("a\rc\n");
    expect(edited).not.toHaveBeenCalled();
  });
});

describe("paths in a thread", () => {
  it("open only from inside the project", () => {
    for (const path of ["a.ts", "src/a b.ts", ".env.example", "src/.hidden"]) expect(opens(path)).toBe(true);
    for (const path of [undefined, "", "/etc/passwd", "C:/x", "c:x", "../x", "a/../../x", "a\\b", "src/", "~/.ssh/id", "**/*.ts", "a\nb"]) expect(opens(path)).toBe(false);
  });

  it("are pressed apart from the step's own details", async () => {
    const onOpen = vi.fn();
    render(
      <Timeline
        items={[{ id: "i", kind: "step", state: "done", at: 1, order: 1, tool: "edit", title: "src/a.ts", files: [{ path: "src/a.ts", diff: "@@ -1 +1 @@\n-a\n+b" }] }]}
        more={false} onEarlier={async () => undefined} agent="claude" threadId="t" onOpen={onOpen}
      />,
    );
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "src/a.ts" })));
    expect(onOpen).toHaveBeenCalledWith("src/a.ts");
    expect(screen.getByRole("button", { name: "Changed" }).getAttribute("aria-expanded")).toBe("false");
  });
});

it("a folder's files show only while every folder above is open", () => {
  const folder = (...names: string[]) => ({ entries: names.map((name) => ({ name, folder: !name.includes("."), ignored: false, away: false })), leftOut: 0, stamp: "" });
  const folders = { "": folder("src", "a.md"), src: folder("deep"), "src/deep": folder("b.ts") };
  const paths = (...spread: string[]) => rowsOf({ folders, spread: new Set(["", ...spread]) }).map((row) => row.path);
  expect(paths()).toEqual(["src", "a.md"]);
  expect(paths("src/deep")).toEqual(["src", "a.md"]);
  expect(paths("src", "src/deep")).toEqual(["src", "src/deep", "src/deep/b.ts", "a.md"]);
});
