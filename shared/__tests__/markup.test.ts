import { describe, expect, it } from "vitest";
import { mailText } from "../../src/lib/connectors/mail-text";
import { emailHtml, plainText } from "../../src/lib/connectors/mail-format";
import { plainText as chunkText } from "../semantic-chunks";
import { piecesBetween, replaceElements, withoutComments, withoutElements, withoutTags } from "../markup";
import { cleanDescription, parseIcs } from "../outside-calendar";
import { managebacLinkedText, managebacPlainText } from "../planner-provider-refresh";

describe("taking markup out", () => {
  it("reads as the usual patterns do", () => {
    for (const text of ["a <b>c</b> d", "1 < 2 and 3 > 2", "<>x<i>y", "<a<b>c", "open <b", "<p>one</p><p>two</p>", "", "<<b>>"])
      expect(withoutTags(text, "_"), text).toBe(text.replace(/<[^>]+>/g, "_"));
    for (const text of ["a<style>b{}</style>c", "<STYLE type='x'>b</Style >c", "<style>never closed", "<script>1</script>x<style>2</style>", "<script>a<style>b</script>c</style>d", "<styled>kept</styled>"])
      expect(withoutElements(text, ["style", "script"], "_"), text).toBe(text.replace(/<(style|script)(?![\w-])[\s\S]*?<\/\1\s*>/gi, "_"));
    expect(replaceElements('go <a href="/x">here <b>now</b></a>.', ["a"], (attributes, inner) => `[${inner}|${attributes.trim()}]`)).toBe('go [here <b>now</b>|href="/x"].');
    expect(withoutComments("a<!-- b -->c<!-- d")).toBe("ac");
    expect(piecesBetween("x[1]y[2]z[3", "[", "]")).toEqual(["[1]", "[2]"]);
  });

  it("says the same words of a letter, an invitation and a task as before", () => {
    expect(mailText("<head><title>t</title></head><style>p{}</style><p>Hello&nbsp;Ana,</p><ul><li>One<li class=x>Two</ul><link rel=x><p>Bye</p>", true)).toBe("Hello Ana,\n- One- TwoBye");
    expect(plainText('<p>See <a class="x" href="https://a.test/1">the <b>notes</b></a> or <a href="https://b.test">https://b.test</a>.  </p><ul><li>One</li></ul>')).toBe("See the notes (https://a.test/1) or https://b.test.\n• One");
    expect(emailHtml({ bodyHtml: '<p onclick="x()">Hi</p><script>1</script><iframe src="/x"><embed src="y">', attachments: [] }, "https://s.test")).toContain("<p>Hi</p></div>");
    expect(cleanDescription("<style>a</style>Bring <b>paper</b>  <br/>and a pen")).toBe("Bring paper\nand a pen");
    expect(managebacLinkedText('<p>Read <a href="/files/1">the <i>text</i></a></p><li>one', 200, "https://x.managebac.com")).toBe("Read [the text](https://x.managebac.com/files/1)\n- one");
    expect(chunkText("<p>One</p><script>x</script><p>Two</p>")).toBe("One\n Two");
    expect(parseIcs("BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:1\nDTSTART:20270101T100000Z\nSUMMARY:Exam\nEND:VEVENT\nEND:VCALENDAR").events).toMatchObject([{ title: "Exam" }]);
  });

  it("takes no longer with a text made to be slow", () => {
    const size = 400_000;
    const made = ["<", "<style>", "<script ", "<a href=", "<li", "<br ", "</p", " ", "\n ", "<!--", "&", "-- "].map((piece) => piece.repeat(size / piece.length));
    const started = performance.now();
    for (const text of made) {
      mailText(text, true);
      mailText(text, false);
      plainText(text);
      emailHtml({ bodyHtml: text, attachments: [] }, "https://s.test");
      cleanDescription(text);
      managebacPlainText(text, 2_000);
      managebacLinkedText(text, 2_000);
      chunkText(text);
    }
    parseIcs("BEGIN:VEVENT\n".repeat(30_000));
    expect(performance.now() - started).toBeLessThan(8_000);
  }, 60_000);
});
