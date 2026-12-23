import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { expect, it } from "vitest";
import { PYTHON_VERSION, pythonFiles } from "@/features/spectra/code/python-files";
import { GET } from "./route";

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
