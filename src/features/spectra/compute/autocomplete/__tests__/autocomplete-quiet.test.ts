// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";
import { quietAt, typingFast } from "../tiptap-autocomplete-extension";

describe("when autocomplete stays out of the way", () => {
  const editors: Editor[] = [];
  afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));
  const at = (content: string) => {
    const editor = new Editor({ extensions: [StarterKit], content });
    editors.push(editor);
    editor.commands.focus("end");
    return quietAt(editor.state);
  };

  it("offers in a plain paragraph", () => {
    expect(at("<p>The experiment shows that</p>")).toBe(false);
  });

  it("offers in lists, and stays quiet in code", () => {
    expect(at("<ul><li><p>eggs and</p></li></ul>")).toBe(false);
    expect(at("<pre><code>const x = </code></pre>")).toBe(true);
    expect(at("<p>run <code>npm i</code></p>")).toBe(true);
  });

  it("reads quick keys as someone who is not waiting", () => {
    expect(typingFast([0, 90, 180, 260])).toBe(true);
    expect(typingFast([0, 300, 650, 1000])).toBe(false);
    expect(typingFast([0, 90])).toBe(false);
  });
});
