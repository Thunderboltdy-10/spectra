import { spectraLookCatalogue } from "../../../lenses/spectra-document-looks";
import type { ArtifactTypeKey } from "../../../artifacts/types";
import { agentFromSpec, agentOutline, agentProblems, applyAgentEdits, type AgentEditOp, type AgentFields } from "./agent";
import { applyCodeEdits, codeFromSpec, codeOutline, codeReadback, type CodeEditOp, type CodeSpec } from "./code";
import {
  applyDocumentEdits,
  documentChunks,
  documentFromMarkdown,
  documentReadback,
  documentSectionMarkdown,
  documentForReading,
  documentToMarkdown,
  type DocumentEditOp,
} from "./document";
import {
  applyListEdits,
  applyPlannerTaskEdits,
  isListType,
  listFromSpec,
  listOutline,
  listProblems,
  listReadback,
  plannerTaskFromSpec,
  plannerTaskOutline,
  plannerTaskProblems,
  type ListEditOp,
  type PlannerTaskOp,
} from "./items";
import { KEEP_MARKER } from "./markdown";
import {
  applyPresentationEdits,
  presentationFromSpec,
  presentationOutline,
  presentationProblems,
  presentationReadback,
  type PresentationEditOp,
  type PresentationSpec,
} from "./presentation";
import { AuthoringError, type IdFactory, defaultIdFactory, isPlaceholder, list, record, truncate } from "./shared";
import { applySheetsEdits, sheetRangeText, sheetsFromSpec, sheetsProblems, sheetsReadback, type SheetsEditOp, type SheetsSpec } from "./sheets";
import {
  applyWhiteboardEdits,
  whiteboardFromSpec,
  whiteboardOutline,
  whiteboardProblems,
  whiteboardReadback,
  type WhiteboardEditOp,
  type WhiteboardSpec,
} from "./whiteboard";

/*
 * One entry point per verb for every artifact type: build content from a
 * spec, apply edit operations, read a range, and describe the result. The
 * tools call only these; each type's authoring format lives in its module.
 */

export { AuthoringError, idsOfCall } from "./shared";

export const AUTHORED_TYPES = [
  "document",
  "presentation",
  "sheets",
  "whiteboard",
  "flashcard_deck",
  "quiz",
  "planner_task",
  "code",
  "agent",
  "timetable",
] as const satisfies readonly ArtifactTypeKey[];

export type AuthoredType = (typeof AUTHORED_TYPES)[number];

export function isAuthoredType(type: unknown): type is AuthoredType {
  return typeof type === "string" && (AUTHORED_TYPES as readonly string[]).includes(type);
}

export type AuthoringContext = { timeZone: string; ids?: IdFactory };

export type AuthoredContent = {
  content: Record<string, unknown>;
  /** What the model reads back: shape, problems, the changed parts. */
  readback: string;
  /** Empty or placeholder content, overflow, broken formulas. */
  problems: string[];
  /** For the user: "6 slides", "Added 2 cards". Never an id. */
  summary: string;
  /** Edits that could not be applied, while the others were. */
  failures?: string[];
  /** How many operations an edit was given. */
  attempted?: number;
};

function plural(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function documentProblems(content: unknown) {
  const chunks = documentChunks(content);
  const problems: string[] = [];
  chunks.forEach((chunk, index) => {
    if (KEEP_MARKER.test(chunk.markdown)) return;
    const bare = chunk.markdown.replace(/^#+\s*|^[-*>]\s*|\[[ x]\]\s*/gm, "").trim();
    if (chunk.node.type === "horizontalRule" || chunk.node.type === "visual" || chunk.node.type === "chart") return;
    if (!bare && !(index === 0 && chunks.length === 1)) problems.push(`block ${index + 1} (${chunk.node.type}) is empty`);
    else if (bare && isPlaceholder(bare)) problems.push(`block ${index + 1} holds placeholder text "${bare}"`);
  });
  if (!chunks.some((chunk) => chunk.markdown.trim())) problems.push("the document is empty");
  return problems;
}

/** A count that describes the artifact's size, for summaries. */
function measure(type: AuthoredType, content: unknown): { count: number; noun: string } | null {
  const value = record(content);
  switch (type) {
    case "document":
      return { count: documentForReading(content).replace(/```(?:visual|chart)[\s\S]*?\n```/g, "").split(/\s+/).filter(Boolean).length, noun: "word" };
    case "presentation":
      return { count: list(value.slides).length, noun: "slide" };
    case "sheets":
      return { count: list(value.sheets).length, noun: "sheet" };
    case "whiteboard":
      return { count: list(value.nodes).length, noun: "node" };
    case "flashcard_deck":
      return { count: list(value.cards).length, noun: "card" };
    case "quiz":
      return { count: list(value.questions).length, noun: "question" };
    case "timetable":
      return { count: list(value.events).length, noun: "event" };
    case "planner_task":
      return { count: list(value.subtasks).length, noun: "subtask" };
    case "code":
      return { count: list(value.files).length, noun: "file" };
    default:
      return null;
  }
}

function summarise(type: AuthoredType, content: unknown, before?: unknown) {
  const now = measure(type, content);
  if (!before) {
    if (!now || (type === "planner_task" && !now.count)) return "Created";
    return type === "document" ? `About ${plural(now.count, now.noun)}` : plural(now.count, now.noun);
  }
  const then = measure(type, before);
  if (!now || !then || type === "document" || now.count === then.count) return "Edited";
  const delta = now.count - then.count;
  return delta > 0 ? `Added ${plural(delta, now.noun)}` : `Removed ${plural(-delta, now.noun)}`;
}

function problemsOf(type: AuthoredType, content: unknown): string[] {
  switch (type) {
    case "document":
      return documentProblems(content);
    case "presentation":
      return presentationProblems(content);
    case "sheets":
      return sheetsProblems(content);
    case "whiteboard":
      return whiteboardProblems(content);
    case "planner_task":
      return plannerTaskProblems(content);
    case "agent":
      return agentProblems(content);
    default:
      return isListType(type) ? listProblems(type, content) : [];
  }
}

function withProblems(readback: string, problems: string[], alreadyListed: boolean) {
  if (!problems.length || alreadyListed) return readback;
  return `${readback}\nProblems: ${problems.join("; ")}.`;
}

function asArray<T>(value: unknown, field: string): T[] {
  if (!Array.isArray(value) || !value.length) throw new AuthoringError(`${field} must be a non-empty list.`);
  return value as T[];
}

/** Builds new content from the type's creation spec. */
export function authorNew(type: AuthoredType, spec: unknown, context: AuthoringContext): AuthoredContent {
  const ids = context.ids ?? defaultIdFactory();
  const input = record(spec);
  let content: Record<string, unknown>;
  let readback: string;
  let listed = true;
  switch (type) {
    case "document": {
      const markdown = typeof input.markdown === "string" ? input.markdown : "";
      if (!markdown.trim()) throw new AuthoringError("markdown is required: the whole document in Markdown.");
      const styles = input.look === undefined ? undefined : spectraLookCatalogue(input.look);
      if (input.look !== undefined && !styles) throw new AuthoringError('look must be "essay", "notes" or "worksheet".');
      content = documentFromMarkdown(markdown, undefined, ids, styles);
      if (styles) content = { ...content, styles };
      readback = documentReadback(content);
      listed = false;
      break;
    }
    case "presentation":
      content = presentationFromSpec(
        {
          slides: asArray(input.slides, "slides"),
          theme: input.theme as PresentationSpec["theme"],
          design: input.design as PresentationSpec["design"],
        },
        ids,
      );
      readback = presentationReadback(content);
      break;
    case "sheets":
      content = sheetsFromSpec({ sheets: asArray(input.sheets, "sheets") } as SheetsSpec, ids).content as unknown as Record<string, unknown>;
      readback = sheetsReadback(content);
      break;
    case "whiteboard":
      content = whiteboardFromSpec(
        { nodes: asArray(input.nodes, "nodes"), edges: input.edges as WhiteboardSpec["edges"], layout: input.layout as WhiteboardSpec["layout"] },
        ids,
      );
      readback = whiteboardReadback(content);
      break;
    case "flashcard_deck":
    case "quiz":
    case "timetable":
      content = listFromSpec(
        type,
        { items: asArray(input.items, "items"), settings: input.settings as Record<string, unknown> | undefined },
        ids,
      );
      readback = listReadback(type, content);
      break;
    case "planner_task":
      content = plannerTaskFromSpec(input as Parameters<typeof plannerTaskFromSpec>[0], context.timeZone, ids);
      readback = plannerTaskOutline(content);
      listed = false;
      break;
    case "code":
      content = codeFromSpec(input as CodeSpec, ids) as unknown as Record<string, unknown>;
      readback = codeReadback(content);
      listed = false;
      break;
    case "agent":
      content = agentFromSpec(input as AgentFields, ids) as unknown as Record<string, unknown>;
      readback = agentOutline(content);
      listed = false;
      break;
  }
  const problems = problemsOf(type, content);
  return { content, readback: withProblems(readback, problems, listed), problems, summary: summarise(type, content) };
}

/** Whatever each type's edits carry from one operation to the next. */
function editor(type: AuthoredType, before: unknown, context: AuthoringContext, ids: IdFactory) {
  type Ops<T> = T[];
  if (type === "document") {
    let markdown = documentToMarkdown(before);
    return {
      apply: (op: unknown) => {
        markdown = applyDocumentEdits(markdown, [op] as Ops<DocumentEditOp>);
      },
      finish: () => {
        const content = documentFromMarkdown(markdown, before, ids);
        return { content, readback: documentReadback(content, before), listed: false };
      },
    };
  }
  if (type === "sheets") {
    let content: unknown = before;
    const touched: NonNullable<Parameters<typeof sheetsReadback>[1]> = new Map();
    return {
      apply: (op: unknown) => {
        const result = applySheetsEdits(content, [op] as Ops<SheetsEditOp>, ids);
        content = result.content;
        for (const [sheet, ranges] of result.touched) touched.set(sheet, [...(touched.get(sheet) ?? []), ...ranges]);
      },
      finish: () => ({ content: content as Record<string, unknown>, readback: sheetsReadback(content, touched), listed: true }),
    };
  }
  let content: Record<string, unknown> =
    type === "planner_task" ? { timezone: context.timeZone, ...record(before) } : (before as Record<string, unknown>);
  const whiteboardSession: { pageId?: string } = {};
  const step: (op: unknown) => unknown = (op) => {
    switch (type) {
      case "presentation":
        return applyPresentationEdits(content, [op] as Ops<PresentationEditOp>, ids);
      case "whiteboard":
        return applyWhiteboardEdits(content, [op] as Ops<WhiteboardEditOp>, ids, whiteboardSession);
      case "flashcard_deck":
      case "quiz":
      case "timetable":
        return applyListEdits(type, content, [op] as Ops<ListEditOp>, ids);
      case "planner_task":
        return applyPlannerTaskEdits(content, [op] as Ops<PlannerTaskOp>, ids);
      case "code":
        return applyCodeEdits(content, [op] as Ops<CodeEditOp>, ids);
      case "agent":
        return applyAgentEdits(content, [op] as Ops<AgentEditOp>, ids);
    }
  };
  return {
    apply: (op: unknown) => {
      content = step(op) as Record<string, unknown>;
    },
    finish: () => {
      switch (type) {
        case "presentation":
          return { content, readback: presentationReadback(content, before), listed: true };
        case "whiteboard":
          return { content, readback: whiteboardReadback(content, before), listed: true };
        case "planner_task":
          return { content, readback: plannerTaskOutline(content), listed: false };
        case "code":
          return { content, readback: codeReadback(content, before), listed: false };
        case "agent":
          return { content, readback: agentOutline(content), listed: false };
        default:
          return { content, readback: listReadback(type as ListType, content, before), listed: true };
      }
    },
  };
}

type ListType = Parameters<typeof listReadback>[0];

/**
 * Applies edit operations to a copy, each on the result of the last. An
 * operation that fails is set aside and named while the rest still apply, so
 * the model repairs that one instead of writing them all again. Only when
 * every operation fails does this throw.
 */
export function authorEdit(type: AuthoredType, before: unknown, ops: unknown, context: AuthoringContext): AuthoredContent {
  const ids = context.ids ?? defaultIdFactory();
  const operations = asArray<Record<string, unknown>>(ops, "operations");
  const edit = editor(type, before, context, ids);
  const failures: string[] = [];
  let removedBoardContent = false;
  operations.forEach((op, index) => {
    try {
      edit.apply(op);
      if (type === "whiteboard" && (op.op === "delete_nodes" || op.op === "delete_page")) removedBoardContent = true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(message.replace(/^Edit 1\b/, `Edit ${index + 1}`));
    }
  });
  if (failures.length === operations.length)
    throw new AuthoringError(`${failures.join("\n")}${operations.length > 1 ? "\nNone of the edits applied." : ""}`);
  if (removedBoardContent && failures.length)
    throw new AuthoringError(`${failures.join("\n")}\nNothing was saved. Correct and send the whole set of edits again so the removal and replacement happen together.`);
  const { content, readback, listed } = edit.finish();
  const problems = problemsOf(type, content);
  return {
    content,
    readback: withProblems(readback, problems, listed),
    problems,
    summary: summarise(type, content, before),
    ...(failures.length ? { failures, attempted: operations.length } : {}),
  };
}

export type ReadRange = {
  /** Document heading; its section is returned. */
  section?: string;
  /** Slide, card, question or line numbers (1-based, inclusive). */
  from?: number;
  to?: number;
  /** Sheets: the sheet name and an A1 range. */
  sheet?: string;
  range?: string;
  /** Code: the file path. */
  file?: string;
  /** Code: the lines with this text, or matching this /regex/. */
  find?: string;
};

const READ_LIMIT = 16_000;

/** The artifact in its authoring format, or the requested part of it. */
export function readAuthored(type: AuthoredType, content: unknown, range: ReadRange = {}): string {
  switch (type) {
    case "document": {
      const markdown = documentToMarkdown(content);
      if (range.section) return documentSectionMarkdown(markdown, range.section);
      const whole = documentForReading(content);
      if (whole.length <= READ_LIMIT) return whole || "(empty document)";
      return `${whole.slice(0, READ_LIMIT)}\n… The document continues. Read a section by its heading to see more.`;
    }
    case "presentation":
      return presentationOutline(content, {
        max: READ_LIMIT,
        ...(range.from ? { slides: [range.from, range.to ?? range.from] as [number, number] } : {}),
      });
    case "sheets": {
      const book = record(content);
      const names = list(book.sheets).map((sheet) => String(record(sheet).name));
      if (range.sheet || range.range) return sheetRangeText(content, { sheet: range.sheet, range: range.range, maxRows: 60, maxColumns: 16 });
      return names.map((name) => sheetRangeText(content, { sheet: name, maxRows: 40, maxColumns: 12 })).join("\n\n");
    }
    case "whiteboard":
      return whiteboardOutline(content, READ_LIMIT);
    case "flashcard_deck":
    case "quiz":
    case "timetable":
      return listOutline(type, content, { from: range.from, to: range.to, max: READ_LIMIT });
    case "planner_task":
      return plannerTaskOutline(content);
    case "code":
      return codeOutline(content, { file: range.file, find: range.find, from: range.from, to: range.to, max: READ_LIMIT });
    case "agent":
      return agentOutline(content);
  }
}

/** A short shape line for listings and the environment block. */
export function authoredShape(type: AuthoredType, content: unknown) {
  const size = measure(type, content);
  return size ? (type === "document" ? `about ${plural(size.count, size.noun)}` : plural(size.count, size.noun)) : "";
}

export function authoredProblems(type: AuthoredType, content: unknown) {
  return problemsOf(type, content);
}

export { truncate };
