import { describe, expect, it } from "vitest";
import { parseEnv } from "./prod-env.mjs";
import { planFor } from "./deploy-prod.mjs";

describe("production ops", () => {
  it("reads env files with quotes and comments", () => {
    expect(parseEnv('# note\nA="one"\nB=two\n\nexport C=\'three\'\nbad line')).toEqual({ A: "one", B: "two", C: "three" });
  });

  it("deploys only the parts whose files changed", () => {
    const gateway = new Set(["scripts/collaboration-gateway.mjs", "shared/edit-clashes.mjs"]);
    expect(planFor(["convex/ops.ts"], gateway)).toMatchObject({ convex: true, web: true, workers: [], gateway: false });
    expect(planFor(["workers/blobs/src/index.ts", "docs/RUNBOOK.md"], gateway)).toMatchObject({ convex: false, web: false, workers: ["blobs"] });
    expect(planFor(["shared/edit-clashes.mjs"], gateway)).toMatchObject({ convex: true, gateway: true });
    expect(planFor(["convex/ops.test.ts", "bridge/bridge-app/src/main.rs"], gateway)).toMatchObject({ convex: false, web: false, bridge: true });
  });
});
