import type { DeviceJobKind, JobRead } from "./device-jobs";

/*
 * What Spectra ran by itself, as a person can look it up: the line in a thread
 * that opens, and the list in Settings (convex/ran.ts).
 */

export type RanKind = DeviceJobKind | "command" | "background" | "look";

export type Ran = {
  kind: RanKind;
  title: string;
  ok: boolean;
  /** The device or place it ran on: "Chrome on Windows". */
  where?: string;
  code?: string;
  /** The language of `code`, for its colours. */
  language?: string;
  read?: JobRead[];
  /** What came out, in words. */
  out?: string;
  /** The pictures the AI looked at, kept with the run's files for as long as those are (runAttachmentSweep.ts). */
  pictures?: Array<{ title: string; id: string }>;
  /** Why it didn't work. */
  error?: string;
  ms?: number;
};

export type RanRow = Ran & { id: string; at: number; threadId?: string };

/** What a line keeps of a long program or output. The rest is in the thread. */
export const RAN_CODE_CHARS = 20_000;
export const RAN_OUT_CHARS = 6_000;
export const RAN_KEPT_MS = 30 * 86_400_000;

const cut = (text: string | undefined, limit: number) => (text && text.length > limit ? `${text.slice(0, limit)}\n…` : text);

/** As it is kept: whole where it fits, and never without saying that something is left out. */
export function keptRan(ran: Ran): Ran {
  const { code, out, error, read, pictures } = ran;
  return JSON.parse(JSON.stringify({
    ...ran,
    title: ran.title.slice(0, 200),
    where: ran.where?.slice(0, 80),
    code: cut(code, RAN_CODE_CHARS),
    out: cut(out, RAN_OUT_CHARS),
    error: cut(error, RAN_OUT_CHARS),
    read: read?.slice(0, 24).map(({ title, id }) => ({ title: title.slice(0, 200), ...(id ? { id } : {}) })),
    pictures: pictures?.slice(0, 8).map(({ title, id }) => ({ title: title.slice(0, 200), id })),
  })) as Ran;
}
