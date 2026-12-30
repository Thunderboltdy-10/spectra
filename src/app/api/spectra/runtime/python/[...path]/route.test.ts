import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { PYTHON_VERSION, pythonFiles } from "@/features/spectra/code/python-files";
import { GET } from "./route";

afterEach(() => vi.unstubAllGlobals());

const ask = (...path: string[]) =>
  GET(new NextRequest(`https://example.test/api/spectra/runtime/python/${path.join("/")}`), { params: Promise.resolve({ path }) });

it("keeps the address's version the same as the installed Python", () => {
  const installed = JSON.parse(readFileSync("node_modules/pyodide/package.json", "utf8")) as { version: string };
  expect(PYTHON_VERSION).toBe(installed.version);
  expect(pythonFiles.address).toContain(`/${installed.version}/`);
});

it("serves the files with and without a version, and nothing else", async () => {
  for (const path of [[PYTHON_VERSION, "pyodide.mjs"], ["pyodide.mjs"]]) {
    const response = await ask(...path);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("immutable");
  }
  expect((await ask(PYTHON_VERSION, "package.json")).status).not.toBe(200);
  expect((await ask("..", PYTHON_VERSION, "pyodide.mjs")).status).not.toBe(200);
});

it("passes on a package from Pyodide's own list, and only when its bytes are the listed ones", async () => {
  const { packages } = JSON.parse(readFileSync("node_modules/pyodide/pyodide-lock.json", "utf8")) as { packages: Record<string, { file_name: string }> };
  const name = packages.numpy!.file_name;
  const outside = vi.fn(async (_address: string) => new Response("something else"));
  vi.stubGlobal("fetch", outside);
  expect((await ask(PYTHON_VERSION, name)).status).not.toBe(200);
  expect(outside.mock.calls[0]![0]).toBe(`https://cdn.jsdelivr.net/pyodide/v${PYTHON_VERSION}/full/${encodeURIComponent(name)}`);
  // A name that isn't on the list never leaves the server.
  expect((await ask(PYTHON_VERSION, "numpy-0.0.1.whl")).status).not.toBe(200);
  expect(outside).toHaveBeenCalledTimes(1);
});
