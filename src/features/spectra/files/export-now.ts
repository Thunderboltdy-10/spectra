import { toast } from "@/components/ui/toast";
import { downloadDocumentBlob } from "../components/artifact-studio-file-utils";
import type { ExportFormat, ExportWork } from "./export-plan";

/*
 * One format at once, from an open artifact's own bar and keys (Print, Mod+P,
 * "Export PDF copy"). It is made as the Export list makes it, from what stands
 * on the page, so a file is the same wherever it was asked for.
 */

const making = new Set<string>();

export async function exportNow(work: ExportWork, format: ExportFormat) {
  // Ctrl+P held down asks once.
  const key = `${work.artifactId}:${format}`;
  if (making.has(key)) return;
  making.add(key);
  const print = format === "print";
  const stop = new AbortController();
  const waiting = toast.loading(print ? "Getting the pages ready" : "Making the file", { action: { label: "Stop", onClick: () => stop.abort() } });
  try {
    const { exportWorks } = await import("./export-works");
    const { name, blob, notes } = await exportWorks([work], { format, packing: "one", name: work.title, signal: stop.signal });
    toast.dismiss(waiting);
    if (blob && !(await downloadDocumentBlob(name, blob))) return;
    const description = notes.length ? notes.join(" ") : undefined;
    if (description) toast.warning(print ? "Sent to the printer" : `Exported ${name}`, { description });
    else if (!print) toast.success(`Exported ${name}`);
  } catch (error) {
    toast.dismiss(waiting);
    if (!stop.signal.aborted) toast.error(error instanceof Error && error.message ? error.message : "The file couldn’t be made. Try again.");
  } finally {
    making.delete(key);
  }
}
