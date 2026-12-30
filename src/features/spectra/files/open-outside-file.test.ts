// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openOutsideFile, shownType } from "./open-outside-file";

const made: Blob[] = [];
const open = vi.fn();
beforeEach(() => {
  made.length = 0;
  open.mockReset();
  vi.stubGlobal("open", open);
  URL.createObjectURL = (blob) => `blob:${made.push(blob as Blob)}`;
  URL.revokeObjectURL = () => undefined;
});
afterEach(() => vi.unstubAllGlobals());

describe("a file from somebody else", () => {
  it.each(["text/html", "TEXT/HTML; charset=utf-8", "image/svg+xml", "application/xhtml+xml", "text/xml", "application/xml", "application/pdf+xml", "", "application/octet-stream"])(
    "never opens %s as a page of Spectra's own",
    (type) => {
      expect(openOutsideFile(new Blob(["<script>1</script>"], { type }), type)).toBe(false);
      expect(open).not.toHaveBeenCalled();
      expect(made).toHaveLength(0);
    },
  );

  it("goes by what the file really came with, not by what the message says", () => {
    expect(openOutsideFile(new Blob(["x"], { type: "text/html" }), "application/pdf")).toBe(false);
    expect(openOutsideFile(new Blob(["x"]), "text/html")).toBe(false);
  });

  it("still opens PDFs, pictures and plain text", () => {
    for (const type of ["application/pdf", "image/png", "image/JPEG", "text/plain; charset=utf-8", "video/mp4"]) {
      expect(openOutsideFile(new Blob(["x"]), type)).toBe(true);
      expect(made.at(-1)?.type).toBe(shownType(type));
    }
    expect(open).toHaveBeenCalledTimes(5);
  });
});

it("no other file both makes a page address and opens it", () => {
  const opensItself: string[] = [];
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name)) {
        const text = readFileSync(path, "utf8");
        if (/(\w+)\s*=\s*URL\.createObjectURL[\s\S]{0,1500}?(?:\.open\(\s*|\.location\.(?:href\s*=\s*|assign\(|replace\())\1\b|\.open\(\s*URL\.createObjectURL/.test(text)) opensItself.push(path.replace(/\\/g, "/"));
      }
    }
  };
  walk("src");
  expect(opensItself).toEqual(["src/features/spectra/files/open-outside-file.ts"]);
});
