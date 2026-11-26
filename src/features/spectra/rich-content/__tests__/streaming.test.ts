import { describe, expect, it } from "vitest";
import { IncrementalRichContentParser, parseSpectraRichContent, richContentToPlainText } from "..";

const REPLY = `## Rates

The **rate law** is *first order*, so \`k\` is in s⁻¹ and $5 buys nothing. See [the notes](https://example.com/a) and [[cite:book:p3|Book]].

\\[
\\ln [A] = \\ln [A]_0 - kt
\\]

Here \\(k\\) is the **constant** and $t$ is ~~hours~~ seconds.

| Order | Units | Half-life |
| --- | :-: | --- |
| First | s⁻¹ | $\\ln 2 / k$ |
| Second | M⁻¹s⁻¹ | depends |

> [!tip] Remember
> **Plot** it.

- First **point**
- Second with \`code\`
  - Nested
1. One
2. Two

\`\`\`python
x = 1  # [not](a link
\`\`\`

$$
E = mc^2
$$

Done.
`;

describe("a reply while it is written", () => {
  it("never shows a construct as something it stops being", () => {
    const parser = new IncrementalRichContentParser();
    const types: string[] = [];
    for (let length = 1; length <= REPLY.length; length += 1) {
      const ast = parser.replace(REPLY.slice(0, length), { streaming: length < REPLY.length });
      ast.blocks.forEach((block, index) => {
        types[index] ??= block.type;
        expect(`${index}:${block.type}`, REPLY.slice(0, length).slice(-60)).toBe(`${index}:${types[index]}`);
      });
      const outsideCode = ast.blocks.filter((block) => block.type !== "code_block");
      const text = richContentToPlainText({ ...ast, blocks: outsideCode });
      expect(text, REPLY.slice(0, length).slice(-60)).not.toMatch(/\*\*|\\\[|\\\(|\[\[|\]\(|~~|\||`/);
    }
  });

  it("ends as the whole reply reads", () => {
    const parser = new IncrementalRichContentParser();
    for (let length = 1; length <= REPLY.length; length += 3) parser.replace(REPLY.slice(0, length), { streaming: true });
    expect(parser.replace(REPLY).blocks.map((block) => [block.type, block.raw])).toEqual(
      parseSpectraRichContent(REPLY).blocks.map((block) => [block.type, block.raw]),
    );
  });

  it("leaves what is already settled alone", () => {
    const parser = new IncrementalRichContentParser();
    const first = parser.replace("One.\n\nTwo.\n\nThr", { streaming: true }).blocks[0];
    expect(parser.replace("One.\n\nTwo.\n\nThree.\n\nFour", { streaming: true }).blocks[0]).toBe(first);
  });
});
