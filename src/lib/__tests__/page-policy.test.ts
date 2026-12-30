import { expect, it, vi } from "vitest";
import nextConfig from "../../../next.config";

it("keeps every page from being framed elsewhere, and its frames from leaving", async () => {
  const rules = await nextConfig.headers!();
  const policyOf = (source: string) => rules.find((rule) => rule.source === source)!.headers.find((header) => header.key === "Content-Security-Policy")!.value;
  const everywhere = policyOf("/(.*)");
  expect(everywhere).toContain("frame-ancestors 'none'");
  expect(everywhere).toContain("object-src 'none'");
  expect(everywhere).toContain("base-uri 'self'");
  const frames = /frame-src ([^;]+)/.exec(everywhere)![1]!.split(" ");
  // One open word here (*, https:, data:) and a visual's script could carry off what it shows.
  // `*.localhost` is where a local Spectra shows a running app; the browser takes every such name for this computer.
  for (const place of frames) expect(place).toMatch(/^(?:'self'|blob:|http:\/\/(?:(?:\*\.)?localhost|127\.0\.0\.1):\*|https:\/\/(?:\*\.)?[\w-]+(?:\.[\w-]+)+)$/);
  expect(policyOf("/landing/home")).toContain("frame-ancestors 'self'");
});

it("frames running apps on the site only from their own domain, and from nowhere when there is none", async () => {
  const framesWith = async (at: string) => {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SPECTRA_APPS_ORIGIN", at);
    const { default: config } = await import("../../../next.config");
    const said = (await config.headers!()).find((rule) => rule.source === "/(.*)")!.headers.find((header) => header.key === "Content-Security-Policy")!.value;
    vi.unstubAllEnvs();
    return /frame-src ([^;]+)/.exec(said)![1]!.split(" ").filter(Boolean);
  };
  expect(await framesWith("https://apps.example")).toContain("https://*.apps.example");
  for (const none of ["", "http://apps.example", "https://*", "https://a b.example", "https://apps.example/x"])
    expect((await framesWith(none)).filter((place) => place.includes("*") && !/^http:\/\/(localhost|127\.0\.0\.1):\*$/.test(place))).toEqual(["https://*.clerk.accounts.dev"]);
});
