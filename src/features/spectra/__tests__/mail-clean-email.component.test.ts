// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { cleanEmail, emailDocument } from "@/features/spectra/mail/clean-email";

describe("cleanEmail", () => {
  it("drops scripts, forms and frames", () => {
    const { html } = cleanEmail(
      '<p>Hi</p><script>alert(1)</script><form><input></form><iframe src="x"></iframe><img src="x" onerror="alert(1)">',
      { showImages: true },
    );
    expect(html).toContain("<p>Hi</p>");
    expect(html).not.toMatch(/script|<form|<input|iframe|onerror/);
  });

  it("holds back remote pictures until asked, and drops tracking pixels", () => {
    const source =
      '<img src="https://x.com/a.png"><img src="https://t.co/p.gif" width="1" height="1"><div style="background:url(https://x.com/b.png)">b</div>';
    const held = cleanEmail(source, { showImages: false });
    expect(held.blocked).toBe(2);
    expect(held.html).not.toContain("https://x.com");
    expect(held.html).not.toContain("t.co");
    const shown = cleanEmail(source, { showImages: true });
    expect(shown.blocked).toBe(0);
    expect(shown.html).toContain("https://x.com/a.png");
    expect(shown.html).not.toContain("t.co");
  });

  it("swaps inline pictures for their data", () => {
    const { html } = cleanEmail('<img src="cid:logo@1"><img src="cid:gone">', {
      showImages: false,
      inline: { "logo@1": "data:image/png;base64,AA" },
    });
    expect(html).toContain('src="data:image/png;base64,AA"');
    expect(html.match(/src=/g)).toHaveLength(1);
  });

  it("marks a link whose words name another address", () => {
    const { html, misleading } = cleanEmail(
      '<a href="https://evil.example/login">bank.com</a><a href="https://www.bank.com/x">bank.com</a><a href="javascript:alert(1)">x</a>',
      { showImages: false },
    );
    expect(misleading).toBe(1);
    expect(html).toContain("This link goes to evil.example, not bank.com");
    expect(html).toContain('rel="noopener noreferrer nofollow"');
    expect(html).not.toContain("javascript:");
  });

  it("frames the email under a policy that blocks remote pictures", () => {
    expect(emailDocument("<p>x</p>", false)).toContain("img-src data:;");
    expect(emailDocument("<p>x</p>", true)).toContain("img-src data: https: http:;");
  });
});
