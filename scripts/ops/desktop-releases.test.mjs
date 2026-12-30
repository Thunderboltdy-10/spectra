import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { signingKey } from "./desktop-releases-setup.mjs";

const root = resolve(import.meta.dirname, "../..");
const read = (path) => readFileSync(join(root, path), "utf8");
const publicText = read("bridge/releases-repo/release.yml");
const open = parse(publicText);
const own = parse(read(".github/workflows/bridge-release.yml"));
const steps = Object.values(open.jobs).flatMap((job) => job.steps);
const folder = mkdtempSync(join(tmpdir(), "spectra-quiet-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe("the desktop release, built in the public repository", () => {
  it("starts only from a dispatch, which takes write access", () => {
    expect(open.on).toEqual({ repository_dispatch: { types: ["desktop-release"] } });
  });

  it("leaves nothing behind that anyone can download, and prints no build output", () => {
    expect(steps.filter((step) => /cache|upload-artifact/.test(step.uses ?? ""))).toEqual([]);
    const build = steps.find((step) => step.uses?.startsWith("tauri-apps/tauri-action"));
    expect(build.with.tauriScript).toContain("quiet-tauri.py");
    expect(steps.find((step) => step.uses?.startsWith("actions/checkout")).with["persist-credentials"]).toBe(false);
    expect(open.jobs.publish.steps[0].run).toContain('endswith(".log")');
  });

  it("never puts what the dispatch says into a script as text", () => {
    for (const step of steps) expect(step.run ?? "").not.toContain("client_payload");
  });

  it("gives the signing key to the build step alone", () => {
    const given = (step) => JSON.stringify(step).replaceAll("secrets.TAURI_SIGNING_PRIVATE_KEY != ''", "").includes("secrets.TAURI");
    expect(steps.filter(given).map((step) => step.uses)).toEqual(["tauri-apps/tauri-action@v0"]);
    for (const job of Object.values(open.jobs)) expect(JSON.stringify(job.env ?? {})).not.toContain("secrets.");
  });

  it("is asked for by a tag or by hand, and by hand only once the Bridge's tests pass", () => {
    expect(own.on.push).toEqual({ tags: ["desktop-v*"] });
    expect(Object.keys(own.on)).toEqual(["push", "workflow_dispatch"]);
    expect(own.jobs.start.needs).toEqual(["version", "test"]);
    expect(own.jobs.start.if).toContain("needs.test.result == 'success' || github.event_name == 'push'");
    expect(own.jobs.test.strategy.matrix.platform).toEqual(["windows-latest", "macos-latest", "ubuntu-latest"]);
    const [type] = open.on.repository_dispatch.types;
    expect(own.jobs.start.steps.at(-1).run).toContain(`event_type=${type}`);
  });

  it("puts nothing a person types into a script as text", () => {
    const all = [own, parse(read(".github/workflows/deploy-production.yml"))].flatMap((workflow) => Object.values(workflow.jobs).flatMap((job) => job.steps));
    for (const step of all) expect(step.run ?? "").not.toMatch(/\$\{\{\s*(inputs|github\.event)/);
  });

  it("uses scripts that are in the source", () => {
    for (const path of publicText.match(/(?:\.github|bridge)\/scripts\/[\w-]+\.(?:py|sh)/g)) expect(existsSync(join(root, path))).toBe(true);
  });
});

describe("quiet-tauri.py", () => {
  const run = (code, name) => {
    const log = join(folder, name);
    const result = spawnSync("python", [join(root, ".github/scripts/quiet-tauri.py"), "-c", code], {
      encoding: "utf8",
      env: { ...process.env, SPECTRA_BUILD_LOG: log, SPECTRA_BUILD_COMMAND: "python", SPECTRA_BUILD_SAY_EVERY: "0.2" },
    });
    return { ...result, log: readFileSync(log, "utf8") };
  };

  it("keeps the output in the file and passes the result on", () => {
    const failed = run("import sys,time; print('fn secret_source()', flush=True); time.sleep(0.5); sys.exit(3)", "failed.log");
    expect(failed.status).toBe(3);
    expect(failed.log).toContain("secret_source");
    expect(failed.stdout + failed.stderr).not.toContain("secret_source");
    expect(failed.stdout).toContain("Building,");
    expect(run("print('ok')", "built.log").status).toBe(0);
  });
});

describe("desktop-releases-setup.mjs", () => {
  const encoded = (comment) => Buffer.from(`untrusted comment: ${comment}\nbWFkZSB1cA==\n`).toString("base64");

  it("takes the updater's private key and nothing else", () => {
    const key = encoded("rsign encrypted secret key");
    expect(signingKey(`${key}\n`)).toBe(key);
    expect(() => signingKey(encoded("minisign public key: 1234"))).toThrow("not the updater's private signing key");
    expect(() => signingKey("-----BEGIN OPENSSH")).toThrow("not the updater's private signing key");
  });

  it("changes nothing without --apply", () => {
    const said = execFileSync("node", [join(root, "scripts/ops/desktop-releases-setup.mjs")], { encoding: "utf8" });
    expect(said).toContain("Nothing was changed");
  });
});
