"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useConvexAuth, useQuery } from "convex/react";
import { Icon } from "@/components/icons";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/segmented";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../convex/_generated/api";
import { downloadDocumentBlob } from "../components/artifact-studio-file-utils";
import { openConnectSheet } from "../connections/connect-sheet-store";
import { EXPORT_FORMATS, exportFormats, exportPlan, type ExportFormat, type ExportPacking, type ExportWork } from "../files/export-plan";
import { FORMAT_ICON } from "../files/format-icons";

/*
 * Export (10-sequence, Phase 7 "Writing"): one list of everything these works
 * can become, best first, the same from a work's menu, the Library, a set of
 * chosen items and the tray. Pressing a row makes it; what the file couldn't
 * hold is said once it is there.
 */

const CLOUD = { google: { provider: "google", name: "Google Drive", home: "https://drive.google.com/drive/recent" }, onedrive: { provider: "microsoft", name: "OneDrive", home: "https://onedrive.live.com" } } as const;

type Choice = { key: string; format: ExportFormat; label: string; detail: string; connectionId?: string; connect?: true };

export function ExportDialog({ works, name, onClose }: { works: readonly ExportWork[]; name: string; onClose: () => void }) {
  // Somebody reading a shared link has no accounts to send to.
  const { isAuthenticated } = useConvexAuth();
  const connections = useQuery(api.cloudConnections.mine, isAuthenticated ? {} : "skip");
  const [packing, setPacking] = useState<ExportPacking>("one");
  const [running, setRunning] = useState<{ key: string; done: number; total: number } | null>(null);
  const stopper = useRef<AbortController | null>(null);
  useEffect(() => () => stopper.current?.abort(), []);

  const choices = useMemo(() => exportFormats(works).flatMap((format): Choice[] => {
    const { label, detail } = EXPORT_FORMATS[format];
    if (format !== "google" && format !== "onedrive") return [{ key: format, format, label, detail }];
    const accounts = connections?.filter((connection) => connection.provider === CLOUD[format].provider);
    if (accounts && !accounts.length) return [{ key: format, format, label, detail: "Not connected yet", connect: true }];
    if (!accounts || accounts.length === 1) return [{ key: format, format, label, detail, connectionId: accounts?.[0]?._id }];
    return accounts.map((account) => ({ key: `${format}-${account._id}`, format, label: `${label}, ${account.nickname}`, detail, connectionId: account._id }));
  }), [works, connections]);
  const joins = works.length > 1 && choices.some(({ format }) => { const plan = exportPlan(works, format); return plan.ready.length > 1 && plan.canBeOne && format !== "print"; });

  const run = async (choice: Choice) => {
    if (running) return;
    const { format } = choice;
    if (choice.connect && (format === "google" || format === "onedrive")) {
      openConnectSheet({ provider: CLOUD[format].provider, ticked: ["files"] });
      return onClose();
    }
    const plan = exportPlan(works, format);
    const stop = (stopper.current = new AbortController());
    setRunning({ key: choice.key, done: 0, total: plan.ready.length });
    try {
      const { exportWorks } = await import("../files/export-works");
      const result = await exportWorks(works, {
        format, packing: plan.canBeOne ? packing : "zip", name, connectionId: choice.connectionId, signal: stop.signal,
        onProgress: (done, total) => { if (!stop.signal.aborted) setRunning({ key: choice.key, done, total }); },
      });
      // Closing the browser's "Save as" leaves the list open; nothing was exported.
      if (result.blob && !(await downloadDocumentBlob(result.name, result.blob))) return setRunning(null);
      const description = result.notes.length ? result.notes.join(" ") : undefined;
      if (result.opened && (format === "google" || format === "onedrive")) {
        const url = result.opened.length === 1 ? result.opened[0]!.url : CLOUD[format].home;
        toast.success(`${result.opened.length === 1 ? `“${result.opened[0]!.title}” is` : `${result.opened.length} files are`} in ${CLOUD[format].name}`, { description, action: { label: "Open", onClick: () => void window.open(url, "_blank", "noopener") } });
      } else if (result.blob) (description ? toast.warning : toast.success)(result.count === 1 ? `Exported ${result.name}` : `Exported ${result.count} items`, { description });
      // The print window said the rest; only what the paper lacks is left to say.
      else if (description) toast.warning("Sent to the printer", { description });
      onClose();
    } catch (error) {
      setRunning(null);
      if (stop.signal.aborted) return;
      toast.error(error instanceof Error && error.message ? error.message : "The export didn’t finish. Try again.");
    }
  };
  const halt = () => { stopper.current?.abort(); setRunning(null); };

  return (
    <Dialog open onOpenChange={(next) => { if (!next) { stopper.current?.abort(); onClose(); } }}>
      <DialogContent className="export-dialog max-w-[440px] gap-0 p-0">
        <header className="share-head">
          <DialogTitle className="share-head-title">{works.length === 1 ? `Export “${works[0]!.title || "Untitled"}”` : `Export ${works.length} items`}</DialogTitle>
          <DialogDescription className="sr-only">Choose what it becomes.</DialogDescription>
        </header>
        {joins ? <Segmented className="export-packing" size="compact" label="Files" value={packing} onChange={setPacking} disabled={running !== null} options={[{ value: "one", label: "One file" }, { value: "zip", label: "One each, in a zip" }]} /> : null}
        <ul className="export-list">
          {choices.map((choice) => {
            const at = running?.key === choice.key ? running : null;
            return (
              <li key={choice.key} className="export-row" data-running={at ? "" : undefined} style={at ? ({ "--export-fill": at.done / Math.max(1, at.total) } as CSSProperties) : undefined}>
                <button type="button" data-icon-host disabled={running !== null} aria-busy={at ? true : undefined} onClick={() => void run(choice)}>
                  <Icon name={at ? "working" : FORMAT_ICON[choice.format]} size={20} />
                  <span className="export-row-words">
                    <span className="export-row-label">{choice.label}</span>
                    <span className="export-row-detail" role={at ? "status" : undefined}>{at ? (at.total > 1 ? `Making ${Math.min(at.done + 1, at.total)} of ${at.total}` : "Making it now") : choice.detail}</span>
                  </span>
                  {choice.connect ? <span className="export-row-connect">Connect</span> : null}
                </button>
                {at ? <button type="button" className="export-row-stop" onClick={halt}>Stop</button> : null}
              </li>
            );
          })}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
