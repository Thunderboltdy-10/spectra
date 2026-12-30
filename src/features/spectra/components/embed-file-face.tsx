"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { GhostLines } from "@/components/ui/skeleton";
import { loadPdfjs, pdfParts } from "@/lib/pdfjs";
import { embeddedFileKind } from "../files/file-kind";
import { useWorkPreview, type PreviewSource } from "../artifacts/use-work-previews";
import { Stepper } from "./artifact-embed-stepper";
import { useOwnWidth } from "./use-own-width";
import { PreviewFace } from "./work-card";

/*
 * A file from the Library where it is embedded: a picture as it is, a PDF page
 * by page, and an Office file by its opening, as the Library's card shows it.
 */

const fileUrl = (artifactId: string) => `/api/spectra/native?artifactId=${encodeURIComponent(artifactId)}`;
const GONE = "This file doesn't show here. Open it to see it.";
/** Sharp on a dense screen without holding a poster's worth of pixels. */
const MOST_WIDTH = 1800;

function Picture({ artifactId, title }: { artifactId: string; title: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <p className="work-embed-empty">{GONE}</p>;
  // The person's own file, read behind their sign-in: the image optimizer can't fetch it.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={fileUrl(artifactId)} alt={title} loading="lazy" className="work-embed-picture" onError={() => setFailed(true)} />;
}

/** One page, drawn aside and put in at once, so turning a page never shows an empty one. */
function PdfPage({ pdf, page: number, title }: { pdf: PDFDocumentProxy | null; page: number; title: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false);
  const [frame, room] = useOwnWidth();

  useEffect(() => {
    const paper = canvas.current;
    if (!pdf || !paper || !room) return;
    let gone = false;
    let stop: (() => void) | undefined;
    void (async () => {
      try {
        const page = await pdf.getPage(number);
        const own = page.getViewport({ scale: 1 }).width;
        const viewport = page.getViewport({ scale: Math.min(MOST_WIDTH, room * Math.max(2, window.devicePixelRatio || 1)) / Math.max(1, own) });
        const aside = document.createElement("canvas");
        aside.width = Math.ceil(viewport.width);
        aside.height = Math.ceil(viewport.height);
        const pen = aside.getContext("2d");
        if (gone || !pen) return;
        const drawing = page.render({ canvas: aside, canvasContext: pen, viewport });
        stop = () => drawing.cancel();
        await drawing.promise;
        if (gone) return;
        paper.width = aside.width;
        paper.height = aside.height;
        paper.getContext("2d")?.drawImage(aside, 0, 0);
        setDrawn(true);
      } catch {
        // Turned past before it was drawn.
      }
    })();
    return () => { gone = true; stop?.(); };
  }, [pdf, number, room]);

  return (
    <div ref={frame}>
      <canvas ref={canvas} role="img" aria-label={pdf ? `${title}, page ${number} of ${pdf.numPages}` : title} className="work-embed-page" data-drawn={drawn || undefined} />
    </div>
  );
}

function PdfPages({ artifactId, title, pages, onPages }: { artifactId: string; title: string; pages: readonly number[]; onPages?: (count: number) => void }) {
  const frame = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [failed, setFailed] = useState(false);
  const [index, setIndex] = useState(0);
  const count = useRef(onPages);
  count.current = onPages;

  useEffect(() => {
    const element = frame.current;
    if (!element || near) return;
    const observer = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && setNear(true), { rootMargin: "400px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [near]);

  useEffect(() => {
    if (!near) return;
    let gone = false;
    let close: (() => unknown) | undefined;
    void (async () => {
      try {
        const pdfjs = await loadPdfjs();
        if (gone) return;
        const task = pdfjs.getDocument({ url: fileUrl(artifactId), ...pdfParts(pdfjs.version) });
        close = () => task.destroy();
        // One with a password opens in the viewer, which asks for it.
        task.onPassword = () => { if (!gone) setFailed(true); void task.destroy(); };
        const opened = await task.promise;
        if (gone) return;
        setPdf(opened);
        count.current?.(opened.numPages);
      } catch {
        if (!gone) setFailed(true);
      }
    })();
    return () => { gone = true; void close?.(); };
  }, [artifactId, near]);

  if (failed) return <p className="work-embed-empty">{GONE}</p>;
  // Pages chosen that a newer file no longer has drop out.
  const chosen = pages.filter((page) => !pdf || page <= pdf.numPages);
  return (
    <div ref={frame} className="work-embed-stage">
      {chosen.length ? chosen.map((page) => <PdfPage key={page} pdf={pdf} page={page} title={title} />) : <PdfPage pdf={pdf} page={index + 1} title={title} />}
      {pdf && !chosen.length ? <Stepper index={index} count={pdf.numPages} noun="page" onStep={setIndex} /> : null}
    </div>
  );
}

function Opening({ work }: { work: PreviewSource }) {
  const ref = useRef<HTMLDivElement>(null);
  const preview = useWorkPreview(work, ref);
  return (
    <div ref={ref} className="work-embed-opening">
      {preview === undefined ? <GhostLines count={3} className="py-2" /> : <PreviewFace type="resource" title={work.title ?? ""} nativeFormat={work.nativeFormat} preview={preview} />}
    </div>
  );
}

const NO_PAGES: readonly string[] = [];

export default function EmbedFileFace({ work, pages = NO_PAGES, onPages }: { work: PreviewSource; /** Only these pages, by number; every one with a stepper when not said. */ pages?: readonly string[]; onPages?: (count: number) => void }) {
  const title = work.title ?? "File";
  // An imported file's title may have lost its extension; its format hasn't.
  const kind = embeddedFileKind(title, work.nativeFormat);
  const chosen = useMemo(() => pages.map(Number).filter((page) => Number.isInteger(page) && page > 0), [pages]);
  if (kind === "image") return <Picture artifactId={work._id} title={title} />;
  if (kind === "pdf") return <PdfPages artifactId={work._id} title={title} pages={chosen} onPages={onPages} />;
  return <Opening work={work} />;
}
