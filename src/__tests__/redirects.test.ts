import { getRedirectUrl, unstable_getResponseFromNextConfig as answer } from "next/experimental/testing/server";
import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

const goes = async (path: string) => {
  const to = getRedirectUrl(await answer({ url: `https://spectra.test${path}`, nextConfig }));
  return to ? to.replace("https://spectra.test", "") : null;
};

describe("addresses that moved", () => {
  it.each([
    ["/artifacts", "/library"],
    ["/artifacts/abc", "/library/abc"],
    ["/chat?threadId=t1", "/home?threadId=t1"],
    ["/memory", "/profile"],
    ["/timetable", "/calendar?view=timetable"],
    ["/workspace", "/home"],
    ["/space/w1", "/library?workspaceId=w1"],
    ["/workspace/w1", "/library?workspaceId=w1"],
    ["/profile/connections", "/connections"],
  ])("sends %s to %s", async (from, to) => {
    expect(await goes(from)).toBe(to);
  });

  it("keeps /workspace when it names something to open", async () => {
    expect(await goes("/workspace?threadId=t1")).toBeNull();
    expect(await goes("/workspace?home=1")).toBeNull();
    expect(await goes("/library/abc")).toBeNull();
  });
});
