import { describe, expect, it } from "vitest";
import { plainWords, readableRegionText } from "../region-text";

describe("draft excerpts", () => {
  it("reads board Markdown as the words on the board", () => {
    const text = "# Heading\n- **One** two\n![image](asset:abc)\n<span style=\"color:red\">red</span> and *hi* [link](https://x)";
    expect(plainWords(text).replace(/\s+/g, " ").trim()).toBe("Heading One two red and hi link");
    expect(readableRegionText({ nodes: [{ content: { text: "- [ ] <u>due</u> soon" } }] })).toBe("due soon");
  });
});
