"use client";
import { downloadDocumentBlob } from "../components/artifact-studio-file-utils";
import { StudioExit } from "../components/studio-exit";
import { useWorkAvailability } from "../components/use-work-availability";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { loadPdfjs } from "@/lib/pdfjs";
import { useSpectraRouter as useRouter } from "@/features/spectra/hooks/use-spectra-router";
import { useConvex, useMutation } from "convex/react";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { useCalmQuery } from "../data/use-calm-query";
import { api } from "../../../../convex/_generated/api";
import { useAuthedArgs } from "../data/use-authed-args";
import { Download, ExternalLink, Eye, FileText, FolderOpen, Loader2, Settings, X } from "@/components/icons/glyph-icons";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { SpectraArtifact } from "../data/api";
import { openNativeWork } from "./open-native";
import { humanizePublicFailure } from "./humanize";
import { useSyncPresentation } from "./use-sync-presentation";
import { useBridgeHealth } from "./use-bridge";
import { DEVICES_HREF, openBridgeFile, revealBridgeFile, type BridgeFile } from "./client";
import { ReconnectAction } from "./storage-toggle-group";
import { FileStorageControls } from "./file-storage-controls";
import { readConvexError } from "../../../../shared/convex-error.mjs";
import { FileViewer, ViewerGhost, type ViewedFile } from "../files/file-viewer";
import { fileViewKind, type OfficeViewKind } from "../files/file-kind";
import { OfficeGhost } from "../files/office-ghost";
import { isDocxExtension, isOneNoteFormat, isPresentationExtension, isSpreadsheetExtension } from "../../../../shared/native-formats";

const pdfView = () => import("../files/pdf-view");
const PdfView = lazy(pdfView);
const ImageView = lazy(() => import("../files/image-view"));

const DOCUMENT_LENS = { has: isDocxExtension };
const OFFICE_LENS = { has: (format: string) => isSpreadsheetExtension(format) || isPresentationExtension(format) };
const ONENOTE_LENS = { has: isOneNoteFormat };

/** How long a PDF waits to hear where its bytes are kept before it reads them by way of the server. */
const DIRECT_WAIT_MS = 3_000;

export function ResourceSurface({
  artifact,
  onClose,
}: {
  artifact: SpectraArtifact;
  onClose: () => void;
}) {
  const router = useRouter();
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<string>();
  const [fileAction, setFileAction] = useState<
    "download" | "materialize" | null
  >(null);
  const [viewing, setViewing] = useState<ViewedFile | null>(null);
  const truth = useCalmQuery(
    api.replicas.forWork,
    useAuthedArgs({
      workId: artifact._id as never,
    }),
  );
  useWorkAvailability(artifact._id, truth);
  const applyProtectedPending = useMutation(api.replicas.applyProtectedPending);
  const forkProtectedPending = useMutation(api.replicas.forkProtectedPending);
  const discardProtectedPending = useMutation(
    api.replicas.discardProtectedPending,
  );
  const bridge = useBridgeHealth();
  const activeMounts = useQuery(api.bridge.activeMounts, useAuthedArgs({}));
  const presentation = useSyncPresentation(truth);
  const format = (
    artifact.nativeFormat ??
    artifact.title.split(".").pop() ??
    "binary"
  ).toLowerCase();
  const previewKind = ["png", "jpg", "jpeg", "gif", "webp"].includes(format)
    ? "image"
    : format === "pdf"
      ? "pdf"
      : [
            "txt",
            "md",
            "json",
            "csv",
            "ts",
            "tsx",
            "js",
            "py",
            "css",
            "html",
          ].includes(format)
        ? "text"
        : "identity";
  const convex = useConvex();
  /* A PDF reads its bytes from where they are kept: by way of the server they
     travelled twice, and nothing began until each step before it was done.
     Now the address, the viewer and pdf.js are all asked for at once. */
  const [bytesAt] = useState(() => {
    if (previewKind !== "pdf") return undefined;
    void pdfView().catch(() => undefined);
    void loadPdfjs().catch(() => undefined);
    // Without a connection the question never settles; the address below answers over plain HTTP.
    return Promise.race([
      convex.query(api.replicas.payloadForWork, { workId: artifact._id as never, prefer: "cloud", withBase: false }).then(
        (kept) => kept?.url ?? null,
        () => null,
      ),
      new Promise<null>((resolve) => window.setTimeout(resolve, DIRECT_WAIT_MS, null)),
    ]);
  });
  const nativeUrl = `/api/spectra/native?artifactId=${encodeURIComponent(artifact._id)}`;
  const hasPayload =
    truth?.replicas.some((replica) => Boolean(replica.payloadRef)) ?? false;
  // The same viewer as school files: photos, PDFs and Office files read-only,
  // from the kept copy. An Office file also opens as editable work; when the
  // lens cannot, this is still a way to read it.
  const viewKind = fileViewKind(undefined, `file.${format}`);
  const legacy = viewKind === "legacy";
  const viewable = hasPayload && viewKind && !legacy ? viewKind : null;
  const protectedPending =
    truth?.replicas.some(
      (replica) =>
        replica.kind === "local" &&
        replica.protectedOriginal &&
        Boolean(replica.pendingPayloadRef),
    ) ?? false;
  const autoOpenedRef = useRef<string | undefined>(undefined);
  const [becoming, setBecoming] = useState(false);
  const [awaitingExport, setAwaitingExport] = useState(false);
  async function protectedAction(action: "apply" | "fork" | "discard") {
    setFileAction("materialize");
    setOpenError(undefined);
    try {
      if (action === "apply")
        await applyProtectedPending({
          workId: artifact._id as never,
        });
      else if (action === "fork")
        await forkProtectedPending({ workId: artifact._id as never });
      else await discardProtectedPending({ workId: artifact._id as never });
    } catch (error) {
      setOpenError(
        readConvexError(error).message ||
          "The pending changes could not be resolved.",
      );
    } finally {
      setFileAction(null);
    }
  }
  const openInSpectra = useCallback(async () => {
    setOpening(true);
    setOpenError(undefined);
    try {
      const result = await openNativeWork(artifact._id, format);
      // A OneNote page Spectra has not read yet: the computer that has it was
      // asked, and the page opens when its content arrives.
      if (result.deferredNative) {
        setAwaitingExport(true);
        return;
      }
      setBecoming(true);
    } catch (error) {
      setOpenError(
        error instanceof Error
          ? error.message
          : `This ${format.toUpperCase()} file could not be opened safely.`,
      );
    } finally {
      setOpening(false);
    }
  }, [artifact._id, format]);

  const payloadPresent = truth?.replicas.some((replica) => Boolean(replica.payloadRef)) ?? false;
  useEffect(() => {
    if ((!DOCUMENT_LENS.has(format) && !OFFICE_LENS.has(format) && !ONENOTE_LENS.has(format)) || opening)
      return;
    if (!truth) return;
    // A OneNote page opens once to ask for its content, and again when it arrives.
    const attempt = `${artifact._id}:${payloadPresent ? "payload" : "ask"}`;
    if (autoOpenedRef.current === attempt) return;
    if (!payloadPresent && !ONENOTE_LENS.has(format)) return;
    autoOpenedRef.current = attempt;
    void openInSpectra().catch(() => {
      autoOpenedRef.current = undefined;
    });
  }, [artifact._id, format, opening, openInSpectra, truth, payloadPresent]);
  // The computer may take the request and still not send the page (OneNote was
  // busy). Ask again while the page waits, at the pace the server accepts.
  useEffect(() => {
    if (!ONENOTE_LENS.has(format) || !awaitingExport || payloadPresent) return;
    // Only while someone looks, and less often as it waits: a computer that is
    // off isn't asked every half minute all day.
    let asks = 0;
    let timer: number | undefined;
    const ask = () => {
      if (document.visibilityState === "visible") {
        asks += 1;
        void openInSpectra().catch(() => undefined);
      }
      timer = window.setTimeout(ask, asks < 10 ? 30_000 : 5 * 60_000);
    };
    timer = window.setTimeout(ask, 30_000);
    return () => window.clearTimeout(timer);
  }, [format, awaitingExport, payloadPresent, openInSpectra]);
  async function downloadCopy() {
    setFileAction("download");
    setOpenError(undefined);
    try {
      const response = await fetch(
        `/api/spectra/native?artifactId=${encodeURIComponent(artifact._id)}`,
        { cache: "no-store" },
      );
      if (!response.ok) {
        const result = (await response.json().catch(() => null)) as {
          message?: string;
        } | null;
        throw new Error(
          result?.message ?? "The original file isn't available anymore.",
        );
      }
      const blob = await response.blob();
      const disposition = response.headers.get("content-disposition") ?? "";
      const match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
      downloadDocumentBlob(match ? decodeURIComponent(match[1]!) : artifact.title, blob);
    } catch (error) {
      setOpenError(
        error instanceof Error
          ? error.message
          : "The original file isn't available anymore.",
      );
    } finally {
      setFileAction(null);
    }
  }
  const localReplica = truth?.replicas.find(
    (replica) => replica.kind === "local" && replica.deviceId === bridge.status?.deviceId && replica.relativePath,
  );
  const localMount = activeMounts?.find((mount) => mount._id === localReplica?.mountId);
  const onThisComputer: BridgeFile | null =
    bridge.reachability === "connected" && localMount?.grantId && localReplica?.relativePath
      ? { grantId: localMount.grantId, relativePath: localReplica.relativePath }
      : null;
  const lens = DOCUMENT_LENS.has(format) || OFFICE_LENS.has(format) || ONENOTE_LENS.has(format);
  const onenoteReplica = ONENOTE_LENS.has(format) ? truth?.replicas.find((replica) => replica.kind === "local") : undefined;
  // What a OneNote page waits on, in OneNote's words: its content comes only
  // from the computer that has the notebook, while OneNote is open there.
  const onenoteNote = !ONENOTE_LENS.has(format) || hasPayload
    ? undefined
    : onenoteReplica?.state === "unavailable"
      ? "OneNote is closed on the computer that has this notebook. Open it there and this page opens here."
      : "Waiting for OneNote…";
  async function onComputer(action: "open" | "reveal") {
    if (!onThisComputer) return;
    setOpenError(undefined);
    try {
      await (action === "open" ? openBridgeFile(onThisComputer) : revealBridgeFile(onThisComputer));
    } catch (error) {
      setOpenError(error instanceof Error ? error.message : String(error));
    }
  }
  // An Office file with a kept copy is on its way to being a work of its own: it
  // shows the ghost of that work, not a file page that flips a moment later.
  if (lens && !openError && (becoming || opening || truth === undefined || hasPayload || (ONENOTE_LENS.has(format) && awaitingExport))) {
    const nativeKind: OfficeViewKind | "notebook" = ONENOTE_LENS.has(format) ? "notebook" : DOCUMENT_LENS.has(format) ? "document" : isSpreadsheetExtension(format) ? "sheet" : "slides";
    return (
      <section className="resource-surface relative" aria-label={artifact.title}>
        <OfficeGhost kind={nativeKind} filename={artifact.title} note={hasPayload || becoming ? undefined : onenoteNote} />
        <StudioExit />
      </section>
    );
  }
  // A PDF or a picture opens in the viewer itself, filling the page or the Side,
  // never as a download (01-map.md). The file's actions sit in its header.
  // Until its copies are read it is taken to have one: the viewer's sheet, never another page first.
  const inlineKind = (hasPayload || truth === undefined) && !protectedPending && (previewKind === "pdf" || previewKind === "image") ? previewKind : null;
  if (inlineKind) {
    return (
      <section className="resource-surface resource-viewer" aria-label={artifact.title} data-resource-viewer={inlineKind}>
        <header className="resource-viewer-head">
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-ui font-semibold text-[var(--text-primary)]">{artifact.title}</h1>
            <button
              type="button"
              title={presentation.detail}
              className="block max-w-full truncate text-micro text-[var(--text-tertiary)]"
              onClick={presentation.action?.kind === "reconnect" ? () => router.push(DEVICES_HREF) : undefined}
            >
              {presentation.label}
            </button>
          </div>
          {presentation.action?.kind === "reconnect" ? <ReconnectAction href={DEVICES_HREF} /> : null}
          {onThisComputer ? (
            <>
              <IconButton icon="external" label="Open on this computer" tooltipSide="bottom" onClick={() => onComputer("open")} />
              <IconButton icon="folder" label="Show in folder" tooltipSide="bottom" onClick={() => onComputer("reveal")} />
            </>
          ) : null}
          <IconButton icon="download" label="Download" tooltipSide="bottom" disabled={fileAction !== null} aria-busy={fileAction === "download" || undefined} onClick={() => downloadCopy()} />
          <Popover>
            <PopoverTrigger asChild>
              <IconButton icon="settings" label="File settings" tooltipSide="bottom" />
            </PopoverTrigger>
            <PopoverContent sheet closable align="end" className="w-96 max-w-[calc(100vw-1rem)] p-0" aria-label="File settings">
              <ul className="resource-surface-facts px-4 pt-4">
                {presentation.disclosure.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <FileStorageControls artifactId={artifact._id} artifactTitle={artifact.title} embedded />
              <button type="button" className="resource-surface-link px-4 pb-4" onClick={() => router.push(DEVICES_HREF)}>
                <Settings className="size-4" aria-hidden="true" />
                Folder and sync settings are in Devices
              </button>
            </PopoverContent>
          </Popover>
          <IconButton icon="close" label="Close file" tooltipSide="bottom" onClick={onClose} />
        </header>
        {openError ? (
          <p className="resource-surface-error mx-4 mb-2" role="alert">
            {humanizePublicFailure(openError)} The file itself has not changed.
          </p>
        ) : null}
        <div className="resource-viewer-stage">
          <Suspense fallback={<ViewerGhost />}>
            {inlineKind === "pdf" ? <PdfView url={nativeUrl} direct={bytesAt} filename={artifact.title} /> : <ImageView url={nativeUrl} filename={artifact.title} />}
          </Suspense>
        </div>
      </section>
    );
  }
  return (
    <section className="resource-surface" aria-label={`${artifact.title} file`}>
      <header className="resource-surface-head">
        <div className="min-w-0">
          <h1 className="truncate font-display text-title font-semibold text-[var(--text-primary)]">{artifact.title}</h1>
          <button
            type="button"
            title={presentation.detail}
            className="mt-1 text-caption text-[var(--text-secondary)]"
            onClick={presentation.action?.kind === "reconnect" ? () => router.push(DEVICES_HREF) : undefined}
          >
            {presentation.label}
          </button>
        </div>
        <Button variant="ghost" size="icon" aria-label="Close file" onClick={onClose}>
          <X aria-hidden="true" className="size-4" />
        </Button>
      </header>
      <div className="resource-surface-body">
        <figure className="resource-surface-figure">
          {previewKind === "image" && hasPayload ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={nativeUrl} alt="" className="max-h-[360px] max-w-full rounded-control object-contain" />
          ) : (
            <span className="resource-surface-mark" aria-hidden="true">
              <FileText className="size-10" />
              <span>{format.toUpperCase()}</span>
            </span>
          )}
        </figure>
        <p className="resource-surface-lede">
          {ONENOTE_LENS.has(format)
            ? onenoteNote ?? "Open this OneNote page in Spectra to write and draw on it. Spectra syncs it with OneNote on this computer."
            : DOCUMENT_LENS.has(format)
            ? "Open it as a Spectra document to edit it. Anything Spectra cannot edit stays in the original file."
            : OFFICE_LENS.has(format)
              ? `Open it as Spectra ${isSpreadsheetExtension(format) ? "Sheets" : "Slides"} to edit it. Anything Spectra cannot edit stays in the original file.`
              : legacy
                ? "This is an older Office format. Download it to open in its own app, or save it as .docx, .pptx or .xlsx and Spectra opens it here."
                : viewable
                  ? "Spectra shows this file as it is. Open it on your computer to change it."
                  : hasPayload
                    ? "Spectra keeps this file as it is. Open it in its own app to use it."
                    : bridge.reachability === "connected"
                      ? "This file is on this computer. Open it in its own app to use it."
                      : "This file is on one of your computers. Open Spectra for desktop there to open it."}
        </p>
        <div className="resource-surface-actions">
          {lens ? (
            <Button variant="primary" disabled={opening || (!hasPayload && !ONENOTE_LENS.has(format))} onClick={() => openInSpectra()}>
              {opening ? <Loader2 className="size-4 animate-spin" /> : <FileText className="size-4" />}
              {opening ? "Opening…" : "Open in Spectra"}
            </Button>
          ) : null}
          {viewable ? (
            <Button
              variant={lens ? "ghost" : "primary"}
              onClick={() => setViewing({ key: artifact._id, filename: artifact.title, kind: viewable, url: nativeUrl })}
            >
              <Eye className="size-4" />
              View
            </Button>
          ) : null}
          {onThisComputer ? (
            <>
              <Button variant={lens || viewable ? "ghost" : "primary"} onClick={() => onComputer("open")}>
                <ExternalLink className="size-4" />
                Open on this computer
              </Button>
              <Button variant="ghost" onClick={() => onComputer("reveal")}>
                <FolderOpen className="size-4" />
                Show in folder
              </Button>
            </>
          ) : null}
          {hasPayload ? (
            <Button variant="ghost" disabled={fileAction !== null} onClick={() => downloadCopy()}>
              <Download className="size-4" />
              {fileAction === "download" ? "Preparing…" : "Download"}
            </Button>
          ) : null}
          {presentation.action?.kind === "reconnect" ? <ReconnectAction href={DEVICES_HREF} /> : null}
        </div>
        {openError ? (
          <p className="resource-surface-error" role="alert">
            {humanizePublicFailure(openError, ONENOTE_LENS.has(format) ? "OneNote" : undefined)} {ONENOTE_LENS.has(format) ? "The page in OneNote has not changed." : "The file itself has not changed."}
          </p>
        ) : null}
        {protectedPending ? (
          <div className="resource-surface-pending">
            <p className="text-ui font-medium text-[var(--text-primary)]">Changes waiting for the original</p>
            <p className="text-caption text-[var(--text-secondary)]">Spectra has changes the file on the computer does not have yet.</p>
            <div className="resource-surface-actions">
              <Button variant="primary" size="sm" disabled={fileAction !== null} onClick={() => protectedAction("apply")}>
                Save to the original
              </Button>
              <Button variant="ghost" size="sm" disabled={fileAction !== null} onClick={() => protectedAction("fork")}>
                Keep as a Spectra copy
              </Button>
              <Button variant="ghost" size="sm" disabled={fileAction !== null} onClick={() => protectedAction("discard")}>
                Discard the changes
              </Button>
            </div>
          </div>
        ) : null}
        <details className="resource-surface-more">
          <summary>File settings</summary>
          <ul className="resource-surface-facts">
            {presentation.disclosure.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <FileStorageControls artifactId={artifact._id} artifactTitle={artifact.title} embedded />
          <button type="button" className="resource-surface-link" onClick={() => router.push(DEVICES_HREF)}>
            <Settings className="size-4" aria-hidden="true" />
            Folder and sync settings are in Devices
          </button>
        </details>
      </div>
      <FileViewer file={viewing} onClose={() => setViewing(null)} />
    </section>
  );
}
