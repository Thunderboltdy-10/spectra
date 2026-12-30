import "server-only";

import { createHash } from "crypto";
import { MOST_INPUT_CHARS } from "../../../../shared/device-jobs";
import type { DeviceAnswer, DeviceAsk } from "../device-jobs/types";
import { buildProgramHere, checkCodeHere } from "./build-server";
import type { CodeCheck } from "./check";
import { normalizeCodeContent, type CodeContent } from "./model";
import { readProgramBuild, type ProgramResult } from "./program-build";
import type { BuildIssue } from "./build-tools";

/*
 * What a run needs built: a check after it wrote code, and the program it
 * publishes. The person's own device does it (device-jobs/, kind "build");
 * the server only when none of theirs is there, or that one couldn't.
 */

export type AskBuild = (ask: DeviceAsk, key: string) => Promise<DeviceAnswer>;

const titleOf = (content: Pick<CodeContent, "files">) => (content.files.length === 1 ? content.files[0]!.path : `${content.files.length} files`);

async function onTheirs(what: "check" | "publish", content: CodeContent, ask: AskBuild | undefined) {
  if (!ask) return null;
  const program = { runtime: content.runtime, entryFileId: content.entryFileId, files: content.files.map(({ id, path, language, source }) => ({ id, path, language, source })), assets: content.assets };
  const text = JSON.stringify(program);
  const large = text.length > MOST_INPUT_CHARS - 1_000;
  const key = `build:${what}:${createHash("sha256").update(text).digest("base64url").slice(0, 22)}`;
  const answer = await ask({
    kind: "build",
    title: what === "check" ? `Checked that code builds (${titleOf(content)})` : `Built code to publish (${titleOf(content)})`,
    input: large ? { what } : { what, content: program },
    ...(large ? { files: [{ name: "project.json", mediaType: "application/json", bytes: Buffer.from(text) }] } : {}),
  }, key).catch(() => null);
  return answer?.ok ? answer : null;
}

const words = (value: unknown, most: number) => (typeof value === "string" ? value.slice(0, most) : "");
const issues = (value: unknown): BuildIssue[] =>
  (Array.isArray(value) ? value : []).slice(0, 40).map((issue: Partial<BuildIssue> | null) => ({
    message: words(issue?.message, 1_600) || "It doesn't build.",
    ...(typeof issue?.file === "string" ? { file: issue.file.slice(0, 300) } : {}),
    ...(typeof issue?.line === "number" ? { line: issue.line } : {}),
    ...(typeof issue?.column === "number" ? { column: issue.column } : {}),
  }));

/** What building shows. Null for code that isn't built. */
export async function checkCodeForRun(value: unknown, ask?: AskBuild): Promise<CodeCheck | null> {
  const content = normalizeCodeContent(value);
  if (content.runtime !== "browser" && content.runtime !== "react") return null;
  const said = (await onTheirs("check", content, ask))?.answer as Partial<CodeCheck> | null | undefined;
  if (typeof said?.ok === "boolean" && Array.isArray(said.problems)) return { ok: said.ok, problems: said.problems.slice(0, 20).map((problem) => words(problem, 600)).filter(Boolean) };
  return checkCodeHere(content);
}

export async function programForRun(content: CodeContent, ask?: AskBuild): Promise<ProgramResult> {
  const made = await onTheirs("publish", content, ask);
  const said = made?.answer as { ok?: unknown; message?: unknown; issues?: unknown; warnings?: unknown } | null | undefined;
  if (said?.ok === false) return { ok: false, message: words(said.message, 1_600) || "It doesn't build.", issues: issues(said.issues), warnings: issues(said.warnings) };
  if (said?.ok === true) {
    const file = made!.files.find(({ name }) => name === "program.json");
    let build = null;
    try {
      build = file ? readProgramBuild(JSON.parse(file.bytes.toString("utf8"))) : null;
    } catch {
      // Not a program: it is built here instead.
    }
    if (build) return { ok: true, build };
  }
  return buildProgramHere(content);
}
