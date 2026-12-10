import { describe, expect, it } from "vitest";

import { emailBodyHtml } from "@/features/spectra/ai/harness/tools/app";
import { findWhen } from "@/features/spectra/mail/find-when";
import { addRecipients, fromDomain, isAddress, readRecipients, replyRecipients, schoolDomain } from "@/features/spectra/mail/recipients";
import { readLanes, sortable, sortPrompt, SORT_BACKLOG } from "@/features/spectra/mail/sorting";
import { mondayMorning, sendLabel, tomorrowMorning } from "@/features/spectra/mail/when-words";
import { actionHref } from "@/features/spectra/sync/needs-you";
import { base64Url, emailHtml, graphRecipients, mimeMessage, plainText, replySubject, withQuote } from "@/lib/connectors/mail-format";

// Tuesday 1 December 2026, 10:00 local.
const NOW = new Date(2026, 11, 1, 10, 0).getTime();
const at = (month: number, day: number, hours = 0, minutes = 0, year = 2026) => new Date(year, month, day, hours, minutes).getTime();

describe("findWhen", () => {
  it("reads a weekday with a time after it", () => {
    expect(findWhen("Can we meet on Friday at 3pm?", NOW)).toEqual({ at: at(11, 4, 15), allDay: false, words: "on Friday at 3pm" });
  });

  it("reads tomorrow as a whole day when no time follows", () => {
    expect(findWhen("The trip is tomorrow, bring lunch.", NOW)).toMatchObject({ at: at(11, 2), allDay: true });
  });

  it("reads a date and a 24-hour time", () => {
    expect(findWhen("Exam: 12 January, 14:30 in the hall", NOW)).toMatchObject({ at: at(0, 12, 14, 30, 2027), allDay: false });
  });

  it("puts a month already past in next year", () => {
    expect(findWhen("Due March 3rd", NOW)?.at).toBe(at(2, 3, 0, 0, 2027));
  });

  it("does not take a bare number for a time", () => {
    expect(findWhen("Friday 12 students", NOW)).toMatchObject({ allDay: true });
  });

  it("finds nothing when no day is named", () => {
    expect(findWhen("Thanks for the notes!", NOW)).toBeNull();
  });
});

describe("recipients", () => {
  it("reads pasted addresses and keeps what isn't one", () => {
    expect(readRecipients('Ana Ruiz <ana@school.org>, bo@x.com; "Cy" <mailto:cy@x.com>\nnot an address')).toEqual({
      found: [{ address: "ana@school.org", name: "Ana Ruiz" }, { address: "bo@x.com" }, { address: "cy@x.com", name: "Cy" }],
      rest: ["not an address"],
    });
    expect(isAddress("a@b")).toBe(false);
    expect(isAddress(" a@b.co ")).toBe(true);
  });

  it("keeps one of an address whatever its capitals", () => {
    expect(addRecipients([{ address: "Ana@School.org" }], [{ address: "ana@school.org" }, { address: "bo@x.com" }])).toEqual([
      { address: "Ana@School.org" },
      { address: "bo@x.com" },
    ]);
  });

  it("replies to the sender, and Reply all leaves the person out", () => {
    const message = {
      from: { address: "teacher@school.org" },
      to: [{ address: "me@school.org" }, { address: "friend@school.org" }],
      cc: [{ address: "ME@school.org" }, { address: "parent@x.com" }, { address: "friend@school.org" }],
    };
    expect(replyRecipients(message, "me@school.org", "reply")).toEqual({ to: [{ address: "teacher@school.org" }], cc: [] });
    expect(replyRecipients(message, "me@school.org", "replyAll")).toEqual({
      to: [{ address: "teacher@school.org" }, { address: "friend@school.org" }],
      cc: [{ address: "parent@x.com" }],
    });
    expect(replyRecipients(message, "me@school.org", "forward")).toEqual({ to: [], cc: [] });
  });

  it("replies to the first other person on one's own sent email", () => {
    const sent = { from: { address: "me@school.org" }, to: [{ address: "ana@school.org" }], cc: [] };
    expect(replyRecipients(sent, "me@school.org", "reply").to).toEqual([{ address: "ana@school.org" }]);
  });

  it("knows a school's domain from a personal one", () => {
    expect(schoolDomain("me@Lincoln.edu")).toBe("lincoln.edu");
    expect(schoolDomain("me@gmail.com")).toBeNull();
    expect(fromDomain("office@mail.lincoln.edu", new Set(["lincoln.edu"]))).toBe(true);
    expect(fromDomain("office@notlincoln.edu", new Set(["lincoln.edu"]))).toBe(false);
    expect(fromDomain(undefined, new Set(["lincoln.edu"]))).toBe(false);
  });
});

describe("when words", () => {
  it("names when a scheduled email goes", () => {
    expect(sendLabel(at(11, 1, 17, 30), NOW)).toMatch(/^today at /);
    expect(sendLabel(tomorrowMorning(NOW), NOW)).toMatch(/^tomorrow at /);
    expect(tomorrowMorning(NOW)).toBe(at(11, 2, 8));
  });

  it("finds the coming Monday, and next week's on a Monday", () => {
    expect(mondayMorning(NOW)).toBe(at(11, 7, 8));
    expect(mondayMorning(at(11, 7, 9))).toBe(at(11, 14, 8));
  });
});

describe("inbox sorting", () => {
  it("takes what arrived since it was switched on and only the newest of the rest", () => {
    const since = 1_000_000;
    const old = Array.from({ length: 25 }, (_, n) => ({ id: `old${n}`, receivedAt: since - (n + 1) * 1000 }));
    const fresh = [{ id: "new", receivedAt: since + 5 }];
    const taken = sortable([...old].reverse().concat(fresh), since);
    expect(taken.map((item) => item.id)).toEqual(["new", ...old.slice(0, SORT_BACKLOG).map((item) => item.id)]);
    expect(sortable(old, since, 0)).toEqual([]);
  });

  it("sends only the start of each email", () => {
    const [, user] = sortPrompt([{ id: "1", from: "a@b.co", subject: "Hi", snippet: "x".repeat(500), receivedAt: 0 }]);
    expect(user.content).toContain(`"start":"${"x".repeat(200)}"`);
    expect(user.content).not.toContain("x".repeat(201));
  });

  it("reads lanes, and anything unreadable is other", () => {
    expect(readLanes('Sure: {"lanes": ["needs_you", "maybe"]}', 3)).toEqual(["needs_you", "other", "other"]);
    expect(readLanes("no idea", 2)).toEqual(["other", "other"]);
  });
});

describe("mail format", () => {
  it("never doubles Re: or Fwd:", () => {
    expect(replySubject("Re: RE: Lab report", "reply")).toBe("Re: Lab report");
    expect(replySubject("Fwd: Lab report", "forward")).toBe("Fwd: Lab report");
  });

  it("keeps link addresses in the plain-text copy", () => {
    expect(plainText('<p>See <a href="https://x.com/a">the notes</a></p><ul><li>One</li><li>Two &amp; three</li></ul>')).toBe(
      "See the notes (https://x.com/a)\n• One\n• Two & three",
    );
  });

  it("makes Spectra's links whole, drops scripts and lists artifacts as links", () => {
    const html = emailHtml(
      {
        bodyHtml: '<p onclick="x()" data-id="1">Hi <a href="/library/w1">notes</a></p><script>alert(1)</script>',
        attachments: [{ workId: "w 2", title: "<Essay>" }],
      },
      "https://spectra.ink/",
    );
    expect(html).toContain('href="https://spectra.ink/library/w1"');
    expect(html).toContain('href="https://spectra.ink/library/w%202">&lt;Essay&gt;</a>');
    expect(html).not.toMatch(/script|onclick|data-id/);
  });

  it("quotes the original under a reply", () => {
    const html = withQuote("<p>Yes</p>", { messageId: "m", mode: "reply", subject: "Q", from: "Ana", quoteHtml: "<p>Coming?</p>" });
    expect(html).toContain("Ana wrote:");
    expect(html).toContain("<blockquote");
    expect(withQuote("<p>Yes</p>", undefined)).toBe("<p>Yes</p>");
  });

  it("builds a MIME message with encoded headers and both parts", () => {
    const message = mimeMessage(
      {
        from: "me@x.com",
        to: [{ address: "ana@x.com", name: "Ana" }],
        cc: [],
        bcc: [{ address: "b@x.com" }],
        subject: "Café\nplans",
        bodyHtml: "",
        attachments: [],
      },
      "<p>Hola</p>",
      "B",
    );
    expect(message).toContain('To: "Ana" <ana@x.com>');
    expect(message).toContain("Bcc: b@x.com");
    expect(message).toContain(`Subject: =?UTF-8?B?${Buffer.from("Café plans").toString("base64")}?=`);
    expect(message).not.toContain("Cc:");
    expect(message).toContain("Content-Type: text/plain; charset=UTF-8");
    expect(message.trimEnd().endsWith("--B--")).toBe(true);
    expect(base64Url("??>")).toBe("Pz8-");
    expect(graphRecipients([{ address: "a@x.com" }])).toEqual([{ emailAddress: { address: "a@x.com" } }]);
  });
});

describe("the AI's email words", () => {
  it("makes paragraphs and line breaks, escaped", () => {
    expect(emailBodyHtml("Hi Ana,\r\n\r\nSee you <soon>\nBo\n\n\n")).toBe("<p>Hi Ana,</p><p>See you &lt;soon&gt;<br>Bo</p>");
  });
});

describe("Needs you", () => {
  it("opens the email that didn't send", () => {
    expect(actionHref({ to: "mail", label: "Edit" } as never, { emailId: "e1" })).toBe("/mail?email=e1");
    expect(actionHref({ to: "mail", label: "Edit" } as never, {})).toBe("/mail");
  });
});

describe("findWhen, around clock changes and ranges", () => {
  it("keeps tomorrow on the next calendar day on the night the clocks go back", () => {
    const sent = new Date(2026, 9, 24, 21, 0).getTime();
    expect(findWhen("See you tomorrow at 9:00", sent)?.at).toBe(at(9, 25, 9));
  });

  it("reads the time range an email gives", () => {
    expect(findWhen("Rehearsal on Friday from 14:00 to 16:00.", NOW)).toMatchObject({ at: at(11, 4, 14), end: at(11, 4, 16) });
    expect(findWhen("Meeting on Friday at 3-5pm.", NOW)).toMatchObject({ at: at(11, 4, 15), end: at(11, 4, 17) });
    expect(findWhen("Can we meet on Friday at 3pm?", NOW)?.end).toBeUndefined();
  });
});
