import { describe, expect, it } from "vitest";
import { mailText } from "./mail-text";

describe("mailText", () => {
  it("reads HTML as plain words: no styles, entities read, lines kept", () => {
    const html = "<html><head><style>p{color:red}</style></head><body><p>Hi Ana,</p><p>The trip is on <b>Friday</b> &amp; costs &pound;5&#33;</p><ul><li>Form</li><li>Money</li></ul></body></html>";
    expect(mailText(html, true)).toBe("Hi Ana,\nThe trip is on Friday & costs &pound;5!\n- Form\n- Money");
  });

  it("cuts the quoted earlier email and > lines", () => {
    const body = "Yes, Friday works for me. See you then.\n\nOn Tue, 9 Dec 2026 at 10:02, Ms Ortiz <ms.ortiz@school.example> wrote:\n> Can you come Friday?";
    expect(mailText(body, false)).toBe("Yes, Friday works for me. See you then.");
  });

  it("collapses runs of blank lines and spaces", () => {
    expect(mailText("One\r\n\r\n\r\n\r\nTwo   three", false)).toBe("One\n\nTwo three");
  });
});
