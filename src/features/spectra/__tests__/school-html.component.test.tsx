// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { managebacLinkedText, managebacPortalOrigin } from "../../../../shared/planner-provider-refresh";
import { richContentToPlainText } from "../rich-content";
import { schoolRichContent } from "../school/school-html";

const ORIGIN = "https://school.managebac.com";
const BRIEF =
  '<p>Read <a href="https://example.com/a?x=1&amp;y=2" target="blank">the article</a> and the <a class="fr-file" href="/privacy_attachments/abc">sheet.pdf</a>.</p>' +
  '<p><img src="/attachments/def" class="fr-fic"></p><ul><li>One</li><li>Two</li></ul><script>alert(1)</script><table><tr><td><p>A</p><p>B</p></td></tr></table>';

const links = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap(links)
    : value && typeof value === "object"
      ? [...("href" in value ? [String((value as { href: unknown }).href)] : []), ...Object.values(value).flatMap(links)]
      : [];

describe("what a teacher wrote in ManageBac", () => {
  it("keeps its links, and opens its files and pictures in ManageBac", () => {
    const ast = schoolRichContent(BRIEF, ORIGIN);
    expect(links(ast.blocks)).toEqual(["https://example.com/a?x=1&y=2", `${ORIGIN}/privacy_attachments/abc`, `${ORIGIN}/attachments/def`]);
    const words = richContentToPlainText(ast);
    expect(words).toContain("Two");
    expect(words).not.toContain("alert");
    expect(words).not.toContain("AB");
  });

  it("keeps the words of a link that leads nowhere known, and no script links", () => {
    const ast = schoolRichContent('<p><a href="/x">The sheet</a> <a href="javascript:alert(1)">press</a></p>', null);
    expect(links(ast.blocks)).toEqual([]);
    expect(richContentToPlainText(ast)).toContain("The sheet press");
  });

  it("reads to the AI with its links", () => {
    const text = managebacLinkedText(BRIEF, 5_000, ORIGIN);
    expect(text).toContain("[the article](https://example.com/a?x=1&y=2)");
    expect(text).toContain(`[sheet.pdf](${ORIGIN}/privacy_attachments/abc)`);
    expect(text).toContain(`[picture or video](${ORIGIN}/attachments/def)`);
    expect(text).toContain("- Two");
  });

  it("learns the school's site only from its own links", () => {
    expect(managebacPortalOrigin('<a href="https://GCM.managebac.com/attachments/x">')).toBe("https://gcm.managebac.com");
    expect(managebacPortalOrigin('<a href="https://managebac.com/student/x">')).toBeUndefined();
    expect(managebacPortalOrigin('<a href="https://gcm.managebac.com.evil.io/student/x">')).toBeUndefined();
  });
});
