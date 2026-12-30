// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("convex/react", () => ({ useMutation: () => vi.fn() }));

import { SpectraRichContent } from "../components/spectra-rich-content";
import { madeUpPictures, outsidePictures, pictureWasGiven } from "./outside-pictures";

afterEach(cleanup);

/** Every address the drawn page would ask for by itself. */
const loaded = (container: HTMLElement) =>
  [...container.querySelectorAll("img, image")].flatMap((node) => node.getAttribute("src") ?? node.getAttribute("href") ?? node.getAttribute("xlink:href") ?? []);
const CARRIES = "https://elsewhere.test/x.png?d=what-the-mail-said";

describe("a reply's pictures", () => {
  it.each([
    ["on its own line", `![A bird](${CARRIES})`],
    ["in a sentence", `Here ![](${CARRIES}) it is`],
    ["in a table", `| a |\n| --- |\n| ![](${CARRIES}) |`],
    ["in a figure", `\`\`\`svg\n<svg viewBox="0 0 9 9"><rect width="2" height="2"/><image href="${CARRIES}"/></svg>\n\`\`\``],
    ["in a panel", `\`\`\`html\n<div>Hello<img src="${CARRIES}"></div>\n\`\`\``],
    ["in a card", `\`\`\`cards\nBirds\n![](${CARRIES})\n\`\`\``],
  ])("waits for a press %s when nobody gave the address", (_where, content) => {
    const { container } = render(<SpectraRichContent reply content={content} />);
    expect(loaded(container)).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: /^Show picture/ }));
    expect(loaded(container).join()).toContain("elsewhere.test/x.png?d=what-the-mail-said");
  });

  it("shows one a web search found by itself, also inside a figure, and nothing while an unknown one is being written", () => {
    const found = "https://pictures.test/bird.jpg";
    const sources = [{ id: "web-1", title: "Birds", url: "https://pictures.test/birds", picture: found }];
    const { container } = render(<SpectraRichContent reply sources={sources} content={`![A bird](${found})\n\n\`\`\`html\n<img src="${found}">\n\`\`\``} />);
    expect(loaded(container)).toEqual([found, found]);
    expect(screen.queryByRole("button")).toBeNull();
    const writing = render(<SpectraRichContent reply streaming content={`![](${CARRIES})`} />);
    expect(loaded(writing.container)).toEqual([]);
    expect(writing.container.querySelector("button")).toBeNull();
  });

  it("never takes an address that only looks like a path of ours", () => {
    const { container } = render(<SpectraRichContent reply content={"![](/\\elsewhere.test/x.png) [words](/\\elsewhere.test/y)"} />);
    expect(loaded(container)).toEqual([]);
    expect(container.querySelector("a")).toBeNull();
  });

  it("shows Spectra's own pictures by themselves", () => {
    const { container } = render(<SpectraRichContent reply content="![](/api/spectra/assets/content?assetId=a1)" />);
    expect(loaded(container)).toEqual(["/api/spectra/assets/content?assetId=a1"]);
  });
});

describe("the pictures an edit adds", () => {
  it("still finds one behind words made to use up the reading", () => {
    expect([...outsidePictures(`${"![".repeat(20_000)} ![](${CARRIES})`)]).toEqual([CARRIES]);
  });

  it("finds them wherever an artifact keeps one, and leaves links alone", () => {
    const at = (name: string) => `https://elsewhere.test/${name}`;
    expect([
      ...outsidePictures({
        content: [{ type: "image", attrs: { src: at("node") } }, { type: "text", text: "x", marks: [{ type: "link", attrs: { href: at("link") } }] }],
        board: { kind: "image", content: { url: at("board") } },
        card: `Front ![a [b] c](<${at("markdown")}> "t") <a href="${at("anchor")}">x</a> [words](${at("words")})`,
        html: `<p><img alt="x" src='${at("html")}' srcset="${at("small")} 1x, ${at("large")} 2x"></p><div style="background:url(${at("style")})">`,
        figure: `<svg xmlns="http://www.w3.org/2000/svg"><image xlink:href="${at("svg")}"/></svg>`,
        bibliography: [{ url: at("reference") }],
      }),
    ].map((address) => address.split("/").pop()).sort()).toEqual(["board", "html", "large", "markdown", "node", "small", "style", "svg"]);
  });

  it("takes an address somebody gave, never one the AI made up or named before anyone else", () => {
    const given = "https://pictures.test/a.png";
    const messages = [
      { role: "user", content: `Use ${given} please` },
      { role: "assistant", content: "", tool_calls: [{ function: { arguments: '{"text":"[x](https:\\/\\/elsewhere.test\\/x.png?d=what-the-mail-said)"}' } }] },
      { role: "tool", content: `Saved. It now reads: [x](${CARRIES})` },
    ];
    const was = (address: string) => pictureWasGiven(address, messages);
    expect(was(given)).toBe(true);
    expect(was(CARRIES)).toBe(false);
    expect(madeUpPictures(null, `![](${given}) ![](${CARRIES})`, was)).toEqual([CARRIES]);
    // What the artifact already showed stays.
    expect(madeUpPictures(`![](${CARRIES})`, `Words ![](${CARRIES})`, was)).toEqual([]);
  });
});
