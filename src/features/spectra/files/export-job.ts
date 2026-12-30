import type { DeviceJobHandler } from "../device-jobs/kinds";
import { readExportRequest, type ExportAnswer } from "../../../../shared/exported-file";
import { EXPORT_FORMATS, type ExportFormat } from "./export-plan";
import { exportWorks } from "./export-works";

/*
 * An export or a print the AI asked for, made on an open page of the person's.
 * The file stays here: the AI is told its name, its size and what it leaves
 * out, and the card in the reply gives it to the person.
 */

/** The page answers the run first: the print window holds everything else up while it is open. */
const PRINT_AFTER_MS = 2_500;

export const runExportJob: DeviceJobHandler = async ({ input, signal }) => {
  const asked = readExportRequest(input);
  if (!asked || !Object.hasOwn(EXPORT_FORMATS, asked.format)) throw new Error("That isn't something Spectra can export.");
  let print: (() => Promise<void>) | undefined;
  const made = await exportWorks(asked.works, { format: asked.format as ExportFormat, packing: asked.packing, name: asked.name, signal, holdPrint: (open) => { print = open; } });
  if (print) window.setTimeout(() => void print!().catch(() => undefined), PRINT_AFTER_MS);
  if (asked.offer && made.blob) {
    const { blob, name } = made;
    const [{ toast }, { downloadDocumentBlob }] = await Promise.all([import("@/components/ui/toast"), import("../components/artifact-studio-file-utils")]);
    toast.success(`${name} is ready`, { duration: Infinity, closeButton: true, action: { label: "Save", onClick: () => void downloadDocumentBlob(name, blob) } });
  }
  return { answer: { name: made.name, bytes: made.blob?.size ?? 0, count: made.count, notes: made.notes, ...(made.printed ? { printed: true } : {}), ...(made.opened ? { opened: made.opened } : {}) } satisfies ExportAnswer };
};
