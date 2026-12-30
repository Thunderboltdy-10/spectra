import { codeAtPage, codePages } from "../../../../shared/embed-sections";
import { buildSpectraSandboxDocument } from "../embed/sandbox-protocol";
import { BrowserArtifactBuildError, compileBrowserArtifact } from "./browser-build";
import type { BuildTools } from "./build-tools";
import { normalizeCodeContent, type CodeContent } from "./model";
import { scriptTags } from "./script-tags";
import { compileReactArtifact, ReactArtifactBuildError, typecheckSource, type ReactBuildIssue } from "./react-build";

/*
 * What building a code artifact shows, for whoever wrote it: whether each of
 * its pages builds, what it refers to that is not there, and slips that only
 * show when it runs.
 */

export type CodeCheck = {
  /** It builds, every page of it. */
  ok: boolean;
  /** "main.ts:12 Cannot find name 'total'.", worst first. */
  problems: string[];
};

const MOST = 12;
/** Pages built in one check; a bigger project is told which were left. */
export const CHECKED_PAGES = 60;

const say = (issue: Pick<ReactBuildIssue, "message" | "file" | "line">) =>
  `${issue.file ? `${issue.file.replace(/#inline-\d+$/, "")}${issue.line ? `:${issue.line}` : ""} ` : ""}${issue.message.replace(/\s*\n[\s\S]*$/, "")}`;

const failure = (error: unknown): string[] =>
  error instanceof ReactArtifactBuildError || error instanceof BrowserArtifactBuildError
    ? error.issues.map(say)
    : [(error instanceof Error ? error.message : String(error)).replace(/^[A-Z_]+: /, "")];

/** Pictures, sounds and films a page shows that the project does not hold. */
function missingMedia(content: CodeContent) {
  const held = new Set([...content.files.map((file) => file.path.toLowerCase()), ...(content.assets ?? []).map((asset) => asset.path.toLowerCase())]);
  return content.files.flatMap((file) =>
    /\.html?$/i.test(file.path)
      ? [...file.source.matchAll(/<(?:img|audio|video|source)\b[^<>]{0,2000}?\bsrc\s*=\s*(["'])([^"'<>]{0,2000}?)\1/gi)].flatMap(([, , source]) =>
          !source || /^(?:data:|blob:|#)|[{}$]/.test(source) || held.has(source.replace(/^\.?\//, "").toLowerCase())
            ? []
            : [`${file.path} shows ${source}, which ${/^(?:https?:)?\/\//.test(source) ? "is on the web and cannot load here" : "is not in the project"}.`],
        )
      : [],
  );
}

/** A page's scripts as a checker reads them: inline ones keep the lines they are on. */
function scriptsOf(content: CodeContent) {
  return content.files.flatMap((file) => {
    if (/\.(?:[jt]sx?|mjs)$/i.test(file.path)) return [{ path: file.path, source: file.source }];
    if (!/\.html?$/i.test(file.path)) return [];
    return scriptTags(file.source).flatMap(({ attributes, source, sourceStart }, index) => {
      if (!source.trim() || /\bsrc\s*=/i.test(attributes) || /\btype\s*=\s*["']?(?!module|text\/(?:javascript|babel|jsx)|application\/javascript)/i.test(attributes)) return [];
      const before = file.source.slice(0, sourceStart).split("\n").length - 1;
      return [{ path: `${file.path}.inline-${index + 1}.js`, source: `${"\n".repeat(before)}${source}` }];
    });
  });
}

async function slips(content: CodeContent, tools: BuildTools) {
  const ids = new Set(content.files.flatMap((file) => [...file.source.matchAll(/\bid\s*=\s*["']([\w-]+)["']/g)].map((match) => match[1]!)));
  return (await typecheckSource(scriptsOf(content), tools))
    .filter((issue) => {
      // A page's elements are names of their own, and so is what a script puts on the window.
      const name = /Cannot find name '([^']+)'/.exec(issue.message)?.[1];
      if (name && (ids.has(name) || content.files.some((file) => new RegExp(`\\b(?:window|globalThis|self)\\.${name.replace(/\$/g, "\\$")}\\b`).test(file.source)))) return false;
      // The kind of element a query gives is not known to the checker.
      return !/on type '(?:Element|HTMLElement|EventTarget|Node|ChildNode|Event|Window|.*typeof globalThis|object|\{\}|never|unknown)/.test(issue.message) && !/does not exist on type 'Event/.test(issue.message);
    })
    .map((issue) => say({ ...issue, file: issue.file?.replace(/\.inline-\d+\.js$/, "") }));
}

async function pageProblems(content: CodeContent, tools: BuildTools): Promise<string[]> {
  if (content.runtime === "react") {
    await compileReactArtifact({ files: content.files, entryFileId: content.entryFileId, check: false }, tools);
    return [];
  }
  const { files } = await compileBrowserArtifact(content.files, content.entryFileId, tools);
  return buildSpectraSandboxDocument({ files, channel: "check", title: "Check" }).diagnostics.map((line) =>
    line.replace(/^Blocked (script|stylesheet) reference: (.+)$/, (_all, kind: string, reference: string) =>
      /^(?:https?:)?\/\//.test(reference)
        ? `The ${kind} ${reference} cannot load here: nothing comes from the web.`
        : `The ${kind} ${reference} is not in the project.`,
    ),
  );
}

export async function checkCode(value: unknown, tools: BuildTools): Promise<CodeCheck | null> {
  const content = normalizeCodeContent(value);
  if (content.runtime !== "browser" && content.runtime !== "react") return null;
  const pages = codePages(content);
  const ids = pages.length ? pages.slice(0, CHECKED_PAGES).map((page) => page.id) : [undefined];
  let ok = true;
  const problems: string[] = [];
  for (const id of ids) {
    try {
      problems.push(...(await pageProblems(codeAtPage(content, id), tools)));
    } catch (error) {
      ok = false;
      problems.unshift(...failure(error));
    }
  }
  problems.push(...missingMedia(content));
  // A check that stopped short says so, rather than reading as all clear.
  if (pages.length > CHECKED_PAGES) problems.push(`Pages after the first ${CHECKED_PAGES} were not checked (${pages.length - CHECKED_PAGES} more).`);
  // What does not build says enough already.
  if (ok) problems.push(...(await slips(content, tools)));
  const said = [...new Set(problems)];
  return { ok, problems: said.length > MOST ? [...said.slice(0, MOST), `and ${said.length - MOST} more.`] : said };
}
