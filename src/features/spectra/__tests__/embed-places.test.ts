// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import type { SpectraArtifact } from "../data/api";

vi.mock("../../../../convex/_generated/api", () => ({ api: {} }));

import { embedHosts } from "../components/embed-elsewhere";
import { atWordStart } from "../components/use-embeds-into-page";
import { placedSize } from "../presentation/embed-object";

afterEach(() => document.body.replaceChildren());

const work = (_id: string, extra: Partial<SpectraArtifact> = {}) => ({ _id, title: _id, blueprintKey: "document", status: "active", tags: [], updatedAt: 1, ...extra }) as SpectraArtifact;

describe("where an artifact can be shown", () => {
  it("offers the documents, slides and boards the person may write in, and not itself", () => {
    const hosts = embedHosts([
      work("self"), work("doc"), work("deck", { blueprintKey: "presentation" }), work("board", { blueprintKey: "whiteboard" }),
      work("quiz", { blueprintKey: "quiz" }), work("read", { accessLevel: "read" }), work("word", { compatibilityProfile: "strict-native" }),
    ], "self", "");
    expect(hosts.map((host) => host._id).sort()).toEqual(["board", "deck", "doc"]);
  });

  it("opens the picker for an @ that starts a word, not inside one or in code", () => {
    const at = (html: string, offset: number) => {
      document.body.innerHTML = html;
      const text = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT).nextNode()!;
      return atWordStart({ anchorNode: text, anchorOffset: offset } as unknown as Selection);
    };
    expect(at("<p>See </p>", 4)).toBe(true);
    expect(at("<p>See</p>", 0)).toBe(true);
    expect(at("<p>ana</p>", 3)).toBe(false);
    expect(at("<pre>x </pre>", 2)).toBe(false);
  });
});

describe("how large an embed stands on a slide", () => {
  it("takes the shape of what it shows, or the size asked for, never past the slide", () => {
    expect(placedSize("presentation", {})).toEqual({ width: 512, height: 288 });
    expect(placedSize("sheets", { chart: "c1" })).toEqual({ width: 480, height: 300 });
    expect(placedSize("presentation", { width: 256 })).toEqual({ width: 256, height: 144 });
    expect(placedSize("presentation", { width: 4000, height: 4000 })).toMatchObject({ width: 960, height: 540 });
  });
});
