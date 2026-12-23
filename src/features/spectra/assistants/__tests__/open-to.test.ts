import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { assistantsOn, assistantsOpenTo, cameThrough } from "../open-to";

vi.mock("@/lib/auth-server", () => ({ isPlatformOperatorEmail: (email: string) => email === "operator@example.test" }));

beforeEach(() => {
  vi.stubEnv("SPECTRA_MCP_ENABLED", "1");
  vi.stubEnv("SPECTRA_MCP_ADDRESS", "https://mcp.example/mcp");
  vi.stubEnv("SPECTRA_MCP_PEOPLE", "");
});
afterEach(() => vi.unstubAllEnvs());

it("is open to anyone on a computer in development, through any of its gateways", () => {
  vi.stubEnv("SPECTRA_MCP_ADDRESS", "");
  expect(assistantsOn()).toBe(true);
  expect(assistantsOpenTo("ana@example.test")).toBe(true);
  expect(cameThrough("http://localhost:3010")).toBe(true);
  vi.stubEnv("SPECTRA_MCP_ENABLED", "");
  expect(assistantsOpenTo("operator@example.test")).toBe(false);
});

it("opens in production only through its one address, to operators and the people named", () => {
  vi.stubEnv("NODE_ENV", "production");
  expect(cameThrough("https://mcp.example")).toBe(true);
  expect(cameThrough("https://other.example")).toBe(false);
  expect(assistantsOpenTo("operator@example.test")).toBe(true);
  expect(assistantsOpenTo("ana@example.test")).toBe(false);
  vi.stubEnv("SPECTRA_MCP_PEOPLE", "luis@example.test, Ana@example.test");
  expect(assistantsOpenTo("ana@Example.test")).toBe(true);
  vi.stubEnv("SPECTRA_MCP_PEOPLE", "*");
  expect(assistantsOpenTo("anyone@example.test")).toBe(true);
  for (const address of ["", "http://mcp.example/mcp", "https://mcp.example"]) {
    vi.stubEnv("SPECTRA_MCP_ADDRESS", address);
    expect(assistantsOn(), address).toBe(false);
  }
});
