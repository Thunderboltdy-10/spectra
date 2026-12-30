import { describe, expect, it } from "vitest";
import { parseEnv } from "./prod-env.mjs";
import { otherConvex, planFor, vercelSaid, workerDeploy } from "./deploy-prod.mjs";

describe("production ops", () => {
  it("reads env files with quotes and comments", () => {
    expect(parseEnv('# note\nA="one"\nB=two\n\nexport C=\'three\'\nbad line')).toEqual({ A: "one", B: "two", C: "three" });
  });

  it("deploys only the parts whose files changed", () => {
    const gateway = new Set(["scripts/collaboration-gateway.mjs", "shared/edit-clashes.mjs"]);
    expect(planFor(["convex/ops.ts"], gateway)).toMatchObject({ convex: true, web: true, workers: ["assistants"], gateway: false });
    expect(planFor(["workers/blobs/src/index.ts", "docs/RUNBOOK.md"], gateway)).toMatchObject({ convex: false, web: false, workers: ["blobs"] });
    expect(planFor(["workers/.gitignore", "workers/events/src/index.ts"], gateway)).toMatchObject({ workers: ["events"] });
    expect(planFor(["shared/edit-clashes.mjs"], gateway)).toMatchObject({ convex: true, gateway: true });
    expect(planFor(["convex/ops.test.ts", "bridge/bridge-app/src/main.rs"], gateway)).toMatchObject({ convex: false, web: false, bridge: true });
  });

  it("deploys the view ChatGPT and Claude show with any change to the app", () => {
    expect(planFor(["src/features/spectra/pages/spectra-shell.tsx"], new Set())).toMatchObject({ web: true, workers: ["assistants"] });
    expect(planFor(["workers/assistants/src/index.ts", "src/app/page.tsx"], new Set())).toMatchObject({ workers: ["assistants"] });
    expect(planFor(["docs/MCP.md", "workers/blobs/src/index.ts"], new Set())).toMatchObject({ workers: ["blobs"] });
  });

  it("deploys each worker with production's values, and skips one whose Cloudflare side isn't made", () => {
    const site = "https://example-123.convex.site";
    expect(workerDeploy("blobs", {})).toEqual({ command: "npm", args: ["run", "deploy"] });
    // wrangler.jsonc names a local instance: the events worker must be pointed at production.
    expect(workerDeploy("events", { NEXT_PUBLIC_CONVEX_SITE_URL: site })).toEqual({
      command: "npm", args: ["run", "deploy", "--", "--var", `CONVEX_SITE_URL:${site}`],
    });
    expect(workerDeploy("events", {})).toHaveProperty("error");
    expect(workerDeploy("events", { NEXT_PUBLIC_CONVEX_SITE_URL: "http://127.0.0.1:3003" })).toHaveProperty("error");
    expect(workerDeploy("telemetry", {})).toHaveProperty("skip");
  });

  it("knows a Convex key that would not reach production", () => {
    expect(["preview:team:app|k", "dev:quick-fox-1|k"].map(otherConvex)).toEqual([true, true]);
    expect(["prod:quick-fox-1|k", "quick-fox-1|k", undefined].map(otherConvex)).toEqual([false, false, false]);
  });

  it("goes by the last thing Vercel said about a commit", () => {
    expect(vercelSaid([])).toBe("not started");
    expect(vercelSaid([{ context: "Other", state: "failure" }, { context: "Vercel", state: "success" }, { context: "Vercel", state: "pending" }])).toBe("success");
  });
});
