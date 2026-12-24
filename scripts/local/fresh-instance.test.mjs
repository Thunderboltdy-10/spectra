import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { freshEnv } from "./fresh-instance.mjs";
import { parseEnv, validateRequiredEnv } from "./stack-config.mjs";

const example = readFileSync(resolve(import.meta.dirname, "..", "..", ".env.example"), "utf8");
const shell = {
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_test_example",
  CLERK_SECRET_KEY: "sk_test_example",
  CLERK_JWT_ISSUER_DOMAIN: "https://example.clerk.accounts.dev",
  SPECTRA_MODEL_ID: "vendor/model",
  SPECTRA_MODEL_PROVIDER: "Vendor Cloud",
  SPECTRA_REASONING_PROFILE: "high",
  HOME: "/root",
};

describe("a fresh local instance's settings", () => {
  it("are enough to start from what the shell has", () => {
    const env = parseEnv(freshEnv(example, shell));
    expect(validateRequiredEnv(env)).toEqual([]);
    expect(env.SPECTRA_MODEL_PROVIDER).toBe("Vendor Cloud");
    expect(env.HOME).toBeUndefined();
  });

  it("give each of Spectra's own keys a value of its own, and keep one already set", () => {
    const kept = "a".repeat(40);
    const env = parseEnv(freshEnv(example, { ...shell, SPECTRA_COLLAB_TOKEN_SECRET: kept }));
    const own = ["SPECTRA_MASTER_ENCRYPTION_KEY", "SPECTRA_SECRET_BRIDGE_KEY", "SPECTRA_CONNECTOR_BRIDGE_KEY", "SPECTRA_COLLAB_BRIDGE_KEY", "SPECTRA_COLLAB_TOKEN_SECRET"].map((key) => env[key]);
    expect(new Set(own).size).toBe(5);
    expect(env.SPECTRA_COLLAB_TOKEN_SECRET).toBe(kept);
  });

  it("name what is missing when the shell has no Clerk keys", () => {
    expect(validateRequiredEnv(parseEnv(freshEnv(example, {}))).join(" ")).toContain("CLERK_SECRET_KEY");
  });
});
