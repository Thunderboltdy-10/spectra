import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

/**
 * The person's GitHub key leaves for a computer through one place only
 * (`lendKey` in github-server.ts). Whoever adds another way has to change this
 * on purpose. What hands out a session or a pass: lib/__tests__/lasting-passes.test.ts.
 */

const src = join(__dirname, "../../../..");
const files = readdirSync(src, { recursive: true, encoding: "utf8" })
  .map((file) => file.replaceAll("\\", "/"))
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\.|__tests__/.test(file))
  .map((file) => ({ file, code: readFileSync(join(src, file), "utf8") }));
const having = (what: RegExp) => files.filter(({ code }) => what.test(code)).map(({ file }) => file).sort();
const DOOR = "features/spectra/code/github-server.ts";

it("takes the key out for GitHub itself and in the one door to a computer", () => {
  expect(having(/\bgithubOf\b/)).toEqual([DOOR, "lib/connectors/github/api.ts", "lib/connectors/github/sign-in.ts"]);
  expect(having(/\.key\(\)/)).toEqual([DOOR, "lib/connectors/github/api.ts"]);
  const door = files.find(({ file }) => file === DOOR)!.code;
  expect(door.match(/\.key\(\)/g)).toHaveLength(1);
  expect(door).toMatch(/async function lendKey[^]*?computerFor\(me, press, named\)[^]*?\.key\(\) \}, PATIENT_MS, computer, true\)/);
  expect(door.match(/deviceStoreCall</g)).toHaveLength(1);
});

it("opens a project's folder to nobody but the door's own two callers", () => {
  for (const { file, code } of files) if (file !== DOOR) expect(code, file).not.toMatch(/askComputer[^;]*\bkey:/);
  expect(having(/deviceStoreCall[^;]*"code"/)).toEqual([DOOR]);
});
