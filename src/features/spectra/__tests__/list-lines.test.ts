// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { TaskItem } from "@tiptap/extension-task-item";
import { TaskList } from "@tiptap/extension-task-list";
import { afterEach, describe, expect, it } from "vitest";
import { listItemAt, moveListItem, stepListItem } from "../editor/list-lines";

let editor: Editor;
const open = (content: string) => (editor = new Editor({ extensions: [StarterKit, TaskList, TaskItem.configure({ nested: true })], content }));
afterEach(() => editor?.destroy());

/** The start of the block or item whose own text this is. */
function place(text: string, item = true) {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found < 0 && node.type.name === "paragraph" && node.textContent === text) found = pos;
  });
  return item ? listItemAt(editor.state.doc, found + 1) ?? found : found;
}
const move = (text: string, beside: string, side: "before" | "after") => {
  const tr = editor.state.tr;
  const done = moveListItem(tr, place(text), { pos: place(beside), side });
  if (done) editor.view.dispatch(tr);
  return done;
};
const step = (text: string, direction: -1 | 1) => {
  const tr = editor.state.tr;
  const done = stepListItem(tr, place(text), direction);
  if (done) editor.view.dispatch(tr);
  editor.state.doc.check();
  return done;
};
const html = () => editor.getHTML().replace(/<\/?p>/g, "").replace(/ rel="[^"]*"/g, "");
const LIST = "<p>Top</p><ul><li><p>a</p></li><li><p>b</p></li><li><p>c</p></li></ul><p>End</p>";

describe("moving one line of a list", () => {
  it("moves among its own items", () => {
    open(LIST);
    expect(move("c", "a", "before")).toBe(true);
    expect(html()).toBe("Top<ul><li>c</li><li>a</li><li>b</li></ul>End");
    expect(editor.state.selection.$from.parent.textContent).toBe("c");
  });

  it("changes nothing where it already is", () => {
    open(LIST);
    expect(move("b", "a", "after")).toBe(false);
    expect(move("b", "c", "before")).toBe(false);
  });

  it("starts a list of its own between blocks, and leaves no empty list behind", () => {
    open("<p>Top</p><ol start=\"4\"><li><p>a</p></li></ol><p>End</p><p>Last</p>");
    expect(move("a", "End", "after")).toBe(true);
    expect(html()).toBe("TopEnd<ol><li>a</li></ol>Last");
    expect(editor.state.selection.$from.parent.textContent).toBe("a");
  });

  it("becomes an item of the list it lands in", () => {
    open('<ul><li><p>a</p></li><li><p>b</p></li></ul><ul data-type="taskList"><li data-type="taskItem"><p>t</p></li></ul>');
    expect(move("a", "t", "after")).toBe(true);
    const tasks = editor.state.doc.child(1);
    expect(tasks.type.name).toBe("taskList");
    expect(tasks.childCount).toBe(2);
    expect(tasks.lastChild!.type.name).toBe("taskItem");
    expect(tasks.lastChild!.textContent).toBe("a");
  });

  it("takes what is nested under it, and never goes inside itself", () => {
    open("<ul><li><p>a</p><ul><li><p>a1</p></li></ul></li><li><p>b</p></li></ul>");
    expect(move("a", "a1", "after")).toBe(false);
    expect(move("a", "b", "after")).toBe(true);
    expect(html()).toBe("<ul><li>b</li><li>a<ul><li>a1</li></ul></li></ul>");
  });

  it("lands first among the items nested under the line it is let go below", () => {
    open("<ul><li><p>a</p><ul><li><p>a1</p></li></ul></li><li><p>b</p></li></ul>");
    expect(move("b", "a", "after")).toBe(true);
    expect(html()).toBe("<ul><li>a<ul><li>b</li><li>a1</li></ul></li></ul>");
  });

  it("steps past its neighbour, then out of the list", () => {
    open(LIST);
    expect(step("b", -1)).toBe(true);
    expect(html()).toBe("Top<ul><li>b</li><li>a</li><li>c</li></ul>End");
    expect(step("b", -1)).toBe(true);
    expect(html()).toBe("<ul><li>b</li></ul>Top<ul><li>a</li><li>c</li></ul>End");
    expect(step("c", 1)).toBe(true);
    expect(html()).toBe("<ul><li>b</li></ul>Top<ul><li>a</li></ul>End<ul><li>c</li></ul>");
    expect(editor.state.selection.$from.parent.textContent).toBe("c");
    expect(step("b", 1)).toBe(true);
    expect(html()).toBe("Top<ul><li>b</li><li>a</li></ul>End<ul><li>c</li></ul>");
  });

  it("steps out of a nested list beside the item it was under", () => {
    open("<ul><li><p>a</p><ul><li><p>a1</p></li><li><p>a2</p></li></ul></li><li><p>b</p></li></ul>");
    expect(step("a2", 1)).toBe(true);
    expect(html()).toBe("<ul><li>a<ul><li>a1</li></ul></li><li>a2</li><li>b</li></ul>");
    expect(step("a1", -1)).toBe(true);
    expect(html()).toBe("<ul><li>a1</li><li>a</li><li>a2</li><li>b</li></ul>");
  });

  it("stays at the ends of the document", () => {
    open("<ul><li><p>a</p></li></ul>");
    expect(step("a", -1)).toBe(false);
    expect(step("a", 1)).toBe(false);
  });
});
