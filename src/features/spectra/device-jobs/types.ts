import type { DeviceJobKind, JobRead } from "../../../../shared/device-jobs";
import type { Ran } from "../../../../shared/ran";

/** What a tool asks the person's device to do. */
export type DeviceAsk = {
  kind: DeviceJobKind;
  /** What it is, for the person: "Graph of titration results". */
  title: string;
  /** What the kind's handler on the page reads (device-jobs/kinds.ts). */
  input: unknown;
  /** Files that go along. Artifacts the page can open itself are named in `input` instead. */
  files?: Array<{ name: string; mediaType: string; bytes: Uint8Array }>;
  /** What it reads, for the line that shows what ran. */
  reads?: JobRead[];
  /** The code it runs, for that line. */
  code?: { text: string; language: string };
  /** What came out, in words, for that line. A failure says itself. */
  said?: (answer: Extract<DeviceAnswer, { ok: true }>) => string;
  /** Why what came back is a failure all the same (a program that stopped with an error), for that line. */
  failed?: (answer: Extract<DeviceAnswer, { ok: true }>) => string | undefined;
  /** A device has begun with it. */
  onTaken?: (where: string) => void;
};

/**
 * What came of it, with `ran` to put in the tool's outcome so its line in the trace opens. `answer` and `files` were made on the person's device: a tool checks them before use.
 * `later`: this worker's time is up and the next one goes on waiting (return `{ later: true }` from the tool).
 */
export type DeviceAnswer =
  | { ok: true; answer: unknown; files: Array<{ name: string; mediaType: string; bytes: Buffer }>; where?: string; ms: number; ran?: Ran }
  | { ok: false; why: "nobody" | "failed" | "later"; message: string; where?: string; ms?: number; ran?: Ran };
