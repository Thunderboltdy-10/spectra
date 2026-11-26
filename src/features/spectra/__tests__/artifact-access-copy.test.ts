import { describe, expect, it } from "vitest";
import {
  ACCESS_INSPECT,
  artifactAccessBanner,
  sharedSessionIsReadOnly,
} from "../components/artifact-access-copy";

describe("shared session access chrome", () => {
  it("keeps an owner editable when the live room briefly reports read", () => {
    expect(
      sharedSessionIsReadOnly({
        ownership: "owned",
        durableReadOnly: false,
        liveLevel: "read",
      }),
    ).toBe(false);
  });

  it("treats a live read token as inspect-only for a shared collaborator", () => {
    expect(
      sharedSessionIsReadOnly({
        ownership: "shared",
        durableReadOnly: false,
        liveLevel: "read",
      }),
    ).toBe(true);
  });

  it("says read only after a live downgrade even if the Library snapshot still says modify", () => {
    const banner = artifactAccessBanner({
      ownership: "shared",
      accessLevel: "modify",
      accessReason: "direct_share",
      liveLevel: "read",
    });
    expect(banner?.text).toContain(ACCESS_INSPECT);
  });

  it("says nothing when the work can be changed", () => {
    expect(
      artifactAccessBanner({ ownership: "shared", accessLevel: "modify", accessReason: "direct_share", liveLevel: "modify" }),
    ).toBeNull();
  });

  it("names inspect-only once durable access is already read", () => {
    const banner = artifactAccessBanner({
      ownership: "shared",
      accessLevel: "read",
      accessReason: "direct_share",
      liveLevel: "modify",
    });
    expect(banner?.text).toContain(ACCESS_INSPECT);
  });
});
