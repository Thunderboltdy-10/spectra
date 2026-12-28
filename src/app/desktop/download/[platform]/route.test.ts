import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

/* The asset names tauri-action gives a release, as the Bridge workflow publishes it. */
const RELEASE = {
  assets: [
    { name: "Spectra.Bridge_0.1.1_x64-setup.exe", browser_download_url: "https://example.test/win-setup.exe" },
    { name: "Spectra.Bridge_0.1.1_x64-setup.exe.sig", browser_download_url: "https://example.test/win-setup.exe.sig" },
    { name: "Spectra.Bridge_0.1.1_aarch64.dmg", browser_download_url: "https://example.test/mac-arm.dmg" },
    { name: "Spectra.Bridge_0.1.1_x64.dmg", browser_download_url: "https://example.test/mac-x64.dmg" },
    { name: "latest.json", browser_download_url: "https://example.test/latest.json" },
  ],
};

async function download(platform: string, query = "", release: unknown = RELEASE, ok = true) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(release), { status: ok ? 200 : 404 })));
  const response = await GET(new Request(`http://localhost:3000/desktop/download/${platform}${query}`), { params: Promise.resolve({ platform }) });
  return { status: response.status, location: response.headers.get("location") };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Spectra for desktop download", () => {
  it("sends each computer to its own installer from the latest release", async () => {
    expect(await download("windows")).toEqual({ status: 307, location: "https://example.test/win-setup.exe" });
    expect((await download("macos")).location).toBe("https://example.test/mac-arm.dmg");
    expect((await download("macos", "?arch=x64")).location).toBe("https://example.test/mac-x64.dmg");
  });

  it("falls back to the release page when there is no release or no matching file", async () => {
    expect((await download("windows", "", {}, false)).location).toMatch(/\/releases\/latest$/);
    expect((await download("windows", "", { assets: [] })).location).toMatch(/\/releases\/latest$/);
    expect((await download("linux")).location).toMatch(/\/releases\/latest$/);
  });

  it("sends the installer built here only to Spectra opened on this computer", async () => {
    const folder = await mkdtemp(path.join(tmpdir(), "spectra-installer-"));
    const file = path.join(folder, "Spectra Dev_0.1.3_x64-setup.exe");
    await writeFile(file, "the installer");
    vi.stubEnv("SPECTRA_DESKTOP_LOCAL_INSTALLER", file);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(RELEASE), { status: 200 })));
    const from = (origin: string) => GET(new Request(`${origin}/desktop/download/windows`), { params: Promise.resolve({ platform: "windows" }) });
    const here = await from("http://localhost:3180");
    expect(here.headers.get("content-disposition")).toContain("Spectra Dev_0.1.3_x64-setup.exe");
    expect(await here.text()).toBe("the installer");
    expect((await from("https://spectra.ink")).headers.get("location")).toBe("https://example.test/win-setup.exe");
    vi.stubEnv("SPECTRA_DESKTOP_LOCAL_INSTALLER", path.join(folder, "gone.exe"));
    expect((await from("http://localhost:3180")).headers.get("location")).toBe("https://example.test/win-setup.exe");
    await rm(folder, { recursive: true });
  });

  it("tries the old releases repository when the new one has no release yet", async () => {
    const fetch = vi.fn(async (url: string) =>
      url.includes("spectra-bridge")
        ? new Response(JSON.stringify(RELEASE), { status: 200 })
        : new Response("{}", { status: 404 }));
    vi.stubGlobal("fetch", fetch);
    const response = await GET(new Request("http://localhost:3000/desktop/download/windows"), { params: Promise.resolve({ platform: "windows" }) });
    expect(response.headers.get("location")).toBe("https://example.test/win-setup.exe");
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "https://api.github.com/repos/Thunderboltdy-10/spectra-desktop/releases/latest",
      "https://api.github.com/repos/Thunderboltdy-10/spectra-bridge/releases/latest",
    ]);
  });
});
