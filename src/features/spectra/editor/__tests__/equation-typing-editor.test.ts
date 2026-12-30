// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";
import { InlineEquation } from "../equation-node";

// The node view needs React; the rule is what is tested here.
const Plain = InlineEquation.extend({ addNodeView: () => null as never });

describe("maths found while typing", () => {
  let editor: Editor;
  afterEach(() => editor?.destroy());
  const type = (text: string) => {
    for (const letter of text) {
      const { from, to } = editor.state.selection;
      if (!editor.view.someProp("handleTextInput", (handle) => handle(editor.view, from, to, letter, () => editor.state.tr))) editor.view.dispatch(editor.state.tr.insertText(letter, from, to));
    }
  };
  const equations = () => {
    const found: string[] = [];
    editor.state.doc.descendants((node) => {
      if (node.type.name === "inlineEquation") found.push(node.attrs.latex);
    });
    return found;
  };
  const open = () => {
    editor = new Editor({ extensions: [StarterKit, Plain], content: "<p></p>" });
    editor.commands.focus("end");
  };

  it("turns a_n into an equation when the space is typed, and carries on", () => {
    open();
    type("so a_n grows");
    expect(equations()).toEqual(["a_n"]);
    expect(editor.getText()).toBe("so  grows");
  });

  it("opens the equation as a power is typed, so the exponent goes straight in", () => {
    open();
    type("so x^");
    expect(equations()).toEqual(["x"]);
    expect(editor.getText()).toBe("so ");
    const { selection } = editor.state;
    expect(selection instanceof NodeSelection && selection.node.type.name).toBe("inlineEquation");
  });

  it("leaves a word with a caret alone", () => {
    open();
    type("file^");
    expect(equations()).toEqual([]);
    expect(editor.getText()).toBe("file^");
  });

  it("still reads $…$, and leaves words and prices alone", () => {
    open();
    type("my_var costs $5 and $6, then $a+b$ ");
    expect(equations()).toEqual(["a+b"]);
  });

  it("leaves code alone", () => {
    open();
    editor.commands.toggleCode();
    type("x^2 ");
    expect(equations()).toEqual([]);
  });
});
