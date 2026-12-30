import { deviceFileName } from "../../../../../../shared/device-jobs";
import type { Ran } from "../../../../../../shared/ran";
import type { HarnessBackend } from "../backend";

/*
 * Pictures a step showed the AI: they never stand in the reply, and the step's
 * line in the trace opens them. They are kept with the run's files.
 */

const DATA = /^data:(image\/(?:png|jpeg));base64,(.+)$/;

/** `ran` for the step's outcome, with its pictures. When none could be kept the step goes on as it would without. */
export async function lookedAt(backend: HarnessBackend, title: string, pictures: Array<{ title: string; url: string }>, ran?: Ran): Promise<{ ran?: Ran }> {
  const files = pictures.flatMap(({ title: name, url }) => {
    const [, mediaType, data] = DATA.exec(url) ?? [];
    return mediaType && data ? [{ title: name, name: `${deviceFileName(name)}.${mediaType === "image/png" ? "png" : "jpg"}`, mediaType, bytes: new Uint8Array(Buffer.from(data, "base64")) }] : [];
  });
  const ids = files.length && backend.keepMade ? await backend.keepMade(files.map(({ name, mediaType, bytes }) => ({ name, mediaType, bytes }))).catch(() => []) : [];
  const kept = files.flatMap(({ title: name }, index) => (ids[index] ? [{ title: name, id: ids[index] }] : []));
  if (!kept.length) return ran ? { ran } : {};
  return { ran: { ...(ran ?? { kind: "look", title, ok: true }), pictures: kept } };
}
