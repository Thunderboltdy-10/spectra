import { comparePackageVerdicts } from "./package-verdicts";
import { docxOperationsBetween } from "./document-projection";
import {
  DocxLensError,
  docxLens,
  docxProjectionReadbackDigest,
  docxProjectionSemanticDigest,
  docxReadbackLoss,
  type DocxProjection,
  type DocxWriteOptions,
} from "./docx-lens";
import { assertNativePreservationKept } from "./preservation-proof";
import type { DocxOperation } from "./projection-contracts";

type Opened = Awaited<ReturnType<typeof docxLens.open>>;
type Block = DocxProjection["blocks"][number];

/** A part of a save Word can't hold: it stays in Spectra while the rest is written. */
export type UnwrittenRegion = { regionId: string; text: string; reason: string };

const ATTEMPTS = 24;
const PROBED_REGIONS = 48;

/** The header and footer are set aside like a block when Word has one laid out in a way the new words don't fit. */
const CHROME = { "page:header": "header", "page:footer": "footer" } as const;
const chromeIds = Object.keys(CHROME) as Array<keyof typeof CHROME>;
const chromeText = (projection: DocxProjection, id: keyof typeof CHROME) => projection.pageSetup?.[CHROME[id]] ?? "";

/** `projection` with the header and footer that `ids` name as `source` has them. */
function chromeFrom(source: DocxProjection, projection: DocxProjection, ids: ReadonlySet<string>): DocxProjection["pageSetup"] {
  if (!projection.pageSetup) return projection.pageSetup;
  return { ...projection.pageSetup, ...Object.fromEntries(chromeIds.filter((id) => ids.has(id)).map((id) => [CHROME[id], chromeText(source, id)])) };
}

function changedBlocks(base: DocxProjection, requested: DocxProjection) {
  const before = new Map(base.blocks.map((block) => [block.id, block]));
  const changed: string[] = requested.pageSetup ? chromeIds.filter((id) => chromeText(base, id) !== chromeText(requested, id)) : [];
  for (const block of requested.blocks) {
    const old = before.get(block.id);
    before.delete(block.id);
    if (!old || JSON.stringify(old) !== JSON.stringify(block)) changed.push(block.id);
  }
  return [...changed, ...before.keys()];
}

/** Puts `block` back among `blocks`, after the nearest one before it in `order` that is there. */
function placeAfterNeighbour(blocks: Block[], order: readonly Block[], index: number) {
  let at = 0;
  for (let prior = index - 1; prior >= 0 && !at; prior--)
    at = blocks.findIndex((candidate) => candidate.id === order[prior]!.id) + 1;
  blocks.splice(at, 0, order[index]!);
}

/** `requested`, with each set-aside block as `base` has it. */
function settingAside(base: DocxProjection, requested: DocxProjection, aside: ReadonlySet<string>): DocxProjection {
  if (!aside.size) return requested;
  const before = new Map(base.blocks.map((block) => [block.id, block]));
  const blocks = requested.blocks.flatMap((block) => {
    if (!aside.has(block.id)) return [block];
    const old = before.get(block.id);
    return old ? [old] : [];
  });
  const kept = new Set(blocks.map((block) => block.id));
  base.blocks.forEach((block, index) => {
    if (!aside.has(block.id) || kept.has(block.id)) return;
    placeAfterNeighbour(blocks, base.blocks, index);
    kept.add(block.id);
  });
  return { ...requested, blocks, ...(requested.pageSetup ? { pageSetup: chromeFrom(base, requested, aside) } : {}) };
}

/** What Word now holds, with the parts it couldn't take put back as asked for. */
export function withUnwritten(written: DocxProjection, requested: DocxProjection, unwritten: readonly UnwrittenRegion[]): DocxProjection {
  if (!unwritten.length) return written;
  const aside = new Set(unwritten.map((region) => region.regionId));
  const asked = new Map(requested.blocks.map((block) => [block.id, block]));
  const blocks: Block[] = written.blocks.flatMap((block) =>
    aside.has(block.id) ? (asked.has(block.id) ? [asked.get(block.id)!] : []) : [block]);
  const present = new Set(blocks.map((block) => block.id));
  requested.blocks.forEach((block, index) => {
    if (!aside.has(block.id) || present.has(block.id)) return;
    placeAfterNeighbour(blocks, requested.blocks, index);
    present.add(block.id);
  });
  return { ...written, blocks, ...(written.pageSetup ? { pageSetup: chromeFrom(requested, written, aside) } : {}) };
}

/**
 * Writes a save into a Word file and proves it. Every word, equation, picture
 * and table cell has to be there when the file is read back, and nothing the
 * save left alone may have moved; how a run or a spacing reopens is Word's to
 * settle. A block Word can't hold is left out and named, so one odd paragraph
 * never holds the rest of the document back.
 */
export async function writeDocx(input: {
  payload: Uint8Array;
  opened: Opened;
  projection: DocxProjection;
  operations: readonly DocxOperation[];
  insertLike?: Parameters<typeof docxOperationsBetween>[2];
  options?: DocxWriteOptions;
}) {
  const { payload, opened, projection: requested } = input;
  const base = opened.projection;
  const aside = new Map<string, string>();
  const attempt = async (target: DocxProjection, operations: readonly DocxOperation[], left: ReadonlySet<string>) => {
    const output = operations.length
      ? await docxLens.mutate(opened.preservedCarry, { kind: "ai-edit", operations: [...operations] }, input.options)
      : payload;
    const [next, comparison] = await Promise.all([docxLens.open(output, "strict-native"), comparePackageVerdicts(payload, output)]);
    const exact = await docxProjectionReadbackDigest(next.projection, target) === await docxProjectionSemanticDigest(target);
    const loss = exact ? null : docxReadbackLoss(next.projection, target, left);
    if (loss) {
      const error = new DocxLensError("DOCX_READBACK_MISMATCH", `${loss.message}.`);
      throw Object.assign(error, { regionId: loss.regionId ?? loss.readbackId });
    }
    await assertNativePreservationKept({ entries: opened.fidelityMap.entries, parts: comparison.parts,
      before: opened.preservedCarry.safePayload ?? payload, after: next.preservedCarry.safePayload ?? output,
      intent: { format: "docx", projection: base, operations: [...operations] },
    });
    return { output, next, comparison };
  };
  const operationsFor = (target: DocxProjection) => docxOperationsBetween(base, target, input.insertLike);

  let candidates: string[] | undefined;
  for (let tries = 0; ; tries++) {
    const left = new Set(aside.keys());
    const target = settingAside(base, requested, left);
    try {
      const written = await attempt(target, aside.size ? operationsFor(target) : input.operations, left);
      const texts = new Map<string, string>([...base.blocks, ...requested.blocks].map((block) => [block.id, block.text]));
      for (const id of chromeIds) texts.set(id, chromeText(requested, id));
      return { ...written, unwritten: [...aside].map(([regionId, reason]): UnwrittenRegion =>
        ({ regionId, reason, text: (texts.get(regionId) ?? "").replace(/\s+/g, " ").trim().slice(0, 80) })) };
    } catch (error) {
      // A file that can't be read, or that identifies nothing stably, is not one block's fault.
      if (tries >= ATTEMPTS || (error instanceof DocxLensError &&
        ["DOCX_PASSWORD_PROTECTED", "DOCX_CORRUPT", "DOCX_IDENTITY_UNSTABLE"].includes(error.code))) throw error;
      const reason = error instanceof Error ? error.message : String(error);
      candidates ??= changedBlocks(base, requested);
      const named = (error as { regionId?: unknown } | null)?.regionId;
      if (typeof named === "string" && candidates.includes(named) && !aside.has(named)) {
        aside.set(named, reason);
        continue;
      }
      // Nothing names the block: try each change on its own.
      const open = candidates.filter((id) => !aside.has(id));
      if (!open.length || open.length > PROBED_REGIONS) throw error;
      let found = false;
      for (const id of open) {
        const others = new Set(candidates.filter((candidate) => candidate !== id));
        const alone = settingAside(base, requested, others);
        try {
          await attempt(alone, operationsFor(alone), others);
        } catch (failure) {
          aside.set(id, failure instanceof Error ? failure.message : String(failure));
          found = true;
        }
      }
      if (!found) throw error;
    }
  }
}
