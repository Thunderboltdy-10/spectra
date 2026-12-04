import { describe, expect, it, vi } from "vitest";
import { GoogleError } from "./google/api";
import { GraphError } from "./microsoft/api";
import { mailErrorCode } from "./mail";

/* A refused send names its real cause: a setup fault never says Reconnect. */
describe("mailErrorCode", () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);

  it("says Gmail sending isn't switched on when the API is off", () => {
    expect(mailErrorCode(new GoogleError(403, "accessNotConfigured", "GOOGLE_403: Gmail API has not been used in project 123"))).toMatch(/^MAIL_SETUP:/);
    expect(mailErrorCode(new GoogleError(403, "SERVICE_DISABLED", "GOOGLE_403: disabled"))).toMatch(/^MAIL_SETUP:/);
  });

  it("asks to reconnect only for a missing permission", () => {
    expect(mailErrorCode(new GoogleError(403, "insufficientPermissions", "GOOGLE_403: Insufficient Permission"))).toBe("NO_ACCESS");
    expect(mailErrorCode(new GraphError(403, "ErrorAccessDenied", "MICROSOFT_403: Access is denied."))).toBe("NO_ACCESS");
  });

  it("keeps limits, rate limits and outages apart", () => {
    expect(mailErrorCode(new GoogleError(403, "dailyLimitExceeded", "GOOGLE_403: Daily limit exceeded"))).toMatch(/^MAIL_REFUSED: The account's sending limit/);
    expect(mailErrorCode(new GoogleError(429, "rateLimitExceeded", "GOOGLE_429: slow down"))).toBe("RATE_LIMITED:60");
    expect(mailErrorCode(new GraphError(503, "serviceUnavailable", "MICROSOFT_503: down"))).toMatch(/^MAIL_PROVIDER_DOWN:/);
    expect(mailErrorCode(new GraphError(403, "MailboxNotEnabledForRESTAPI", "MICROSOFT_403: mailbox"))).toMatch(/no Outlook mailbox/);
  });
});
