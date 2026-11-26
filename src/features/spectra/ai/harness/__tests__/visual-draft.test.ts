import { describe, expect, it } from "vitest";
import { parsePartialJson, visualDraftOf, visualDrafts } from "../visual-draft";

describe("a visual being written", () => {
  it("reads JSON cut off at every point without failing", () => {
    const whole = JSON.stringify({ title: 'A "q" é\n', n: 12, list: [true, { a: "b" }], html: "<p>\\x</p>" });
    for (let end = 0; end <= whole.length; end += 1) expect(() => parsePartialJson(whole.slice(0, end))).not.toThrow();
    expect(parsePartialJson(whole)).toEqual(JSON.parse(whole));
    expect(parsePartialJson('{"title":"Wav')).toEqual({ title: "Wav" });
    expect(parsePartialJson('{"title":"a\\u00')).toEqual({ title: "a" });
    expect(parsePartialJson('{"n":1')).toEqual({});
  });

  it("knows a widget, a new program and a rewritten file", () => {
    expect(visualDraftOf("show_widget", '{"title":"T","html":"<svg')).toEqual({ kind: "widget", title: "T", files: [{ path: "index.html", text: "<svg" }] });
    expect(visualDraftOf("create_artifact", '{"type":"document","content":{"files":[{"path":"a","source":"b"}]}}')).toBeNull();
    expect(visualDraftOf("create_artifact", '{"type":"code","title":"P","content":{"files":[{"path":"index.html","source":"<h1>')).toEqual({
      kind: "code",
      title: "P",
      files: [{ path: "index.html", text: "<h1>" }],
    });
    expect(visualDraftOf("edit_artifact", '{"id":"w","operations":[{"op":"replace","find":"a"},{"op":"write_file","path":"a.css","source":"b')).toEqual({
      kind: "code",
      workId: "w",
      files: [{ path: "a.css", text: "b" }],
    });
  });

  it("sends only what is new, a few times a second, and withdraws on a retry", () => {
    let now = 1_000;
    const drafts = visualDrafts(() => now);
    const call = (html: string) => drafts.read({ id: "c", name: "show_widget", arguments: `{"title":"T","html":"${html}` });
    expect(call("<p>a")).toMatchObject([{ from: 0, text: "<p>a" }]);
    expect(call("<p>ab")).toEqual([]);
    now += 300;
    expect(call("<p>abc")).toMatchObject([{ id: "c", path: "index.html", from: 4, text: "bc" }]);
    expect(drafts.withdraw()).toEqual(["c"]);
  });
});
