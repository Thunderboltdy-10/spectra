"use client";

import { useEffect, useState } from "react";
import { setPractice } from "../data/practice";
import { EXPORT_SET, exportSetAnswer } from "./__fixtures__/export-set";
import { exportNotes } from "./export-notes";
import { ExportDialog } from "../organization/export-dialog";
import type { ExportFormat, ExportPacking, ExportWork } from "./export-plan";

type Drawn = { title: string; pages: string[]; notes: string[]; words: number; ms: number };
type Lab = { /** Opens the export list for these. */ ask: (artifactIds: string[]) => void; set: typeof EXPORT_SET; pages: (artifactId: string, scale?: number) => Promise<Drawn>; pdf: (artifactIds: string[]) => Promise<string>; /** Any format, as the menu makes it. */ file: (artifactIds: string[], format: ExportFormat, packing?: ExportPacking) => Promise<{ name: string; notes: string[]; data: string; ms: number }> };
declare global {
  interface Window {
    exportLab?: Lab;
  }
}

const base64 = async (blob: Blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let out = "";
  for (let at = 0; at < bytes.length; at += 0x8000) out += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(out);
};
const setOf = (ids: string[]) => EXPORT_SET.filter((work) => ids.includes(work.artifactId));

async function drawPages(artifactId: string, scale = 1): Promise<Drawn> {
  const [{ withPaper }, { loadPaperWork }, { pageCanvas, wordsOn }] = await Promise.all([import("./paper"), import("./paper-load"), import("./paper-out")]);
  const notes = exportNotes();
  const work = setOf([artifactId])[0]!;
  const started = performance.now();
  const pages: string[] = [];
  let words = 0;
  await withPaper(await loadPaperWork(work, notes), async (drawn) => {
    for (const page of drawn) {
      words += wordsOn(page.element).length;
      pages.push((await pageCanvas(page, scale)).toDataURL("image/png"));
    }
  });
  return { title: work.title, pages, notes: notes.list(), words, ms: Math.round(performance.now() - started) };
}

async function drawPdf(artifactIds: string[]) {
  const [{ withPaper }, { loadPaperWork }, { PaperPdf }] = await Promise.all([import("./paper"), import("./paper-load"), import("./paper-out")]);
  const pdf = new PaperPdf("Export lab"), notes = exportNotes();
  for (const work of setOf(artifactIds)) await withPaper(await loadPaperWork(work, notes), async (pages) => { for (const page of pages) await pdf.page(page); });
  return base64(pdf.blob());
}

async function makeFile(artifactIds: string[], format: ExportFormat, packing: ExportPacking = "one") {
  const { exportWorks } = await import("./export-works"), started = performance.now();
  const made = await exportWorks(setOf(artifactIds), { format, packing, name: "Export lab" });
  return { name: made.name, notes: made.notes, data: made.blob ? await base64(made.blob) : "", ms: Math.round(performance.now() - started) };
}

/** The export lab: draws a work of the test set as its pages, on the page or for a script (`window.exportLab`). */
export function ExportLab() {
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const [failed, setFailed] = useState("");
  const [exporting, setExporting] = useState<ExportWork[] | null>(null);
  useEffect(() => {
    setPractice(exportSetAnswer);
    window.exportLab = { ask: (ids: string[]) => setExporting(setOf(ids)), set: EXPORT_SET, pages: drawPages, pdf: drawPdf, file: makeFile };
    return () => {
      setPractice(null);
      delete window.exportLab;
    };
  }, []);
  return (
    <main className="mx-auto max-w-5xl p-6">
      <div className="flex flex-wrap gap-2">
        {EXPORT_SET.map((work) => (
          <button key={work.artifactId} type="button" className="rounded-control px-3 py-1.5 text-caption hover:bg-[var(--surface-hover)]" onClick={() => { setFailed(""); void drawPages(work.artifactId).then(setDrawn, (error: unknown) => setFailed(String(error))); }}>
            {work.title}
          </button>
        ))}
        <button type="button" className="rounded-control px-3 py-1.5 text-caption font-medium hover:bg-[var(--surface-hover)]" onClick={() => setExporting(EXPORT_SET)}>Export all…</button>
      </div>
      {exporting ? <ExportDialog works={exporting} name="Export lab" onClose={() => setExporting(null)} /> : null}
      {failed ? <p role="alert" className="mt-4 text-caption">{failed}</p> : null}
      {drawn ? (
        <section className="mt-6 grid gap-4">
          {drawn.notes.map((note) => <p key={note} className="text-caption">{note}</p>)}
          {/* eslint-disable-next-line @next/next/no-img-element -- pictures made on this page */}
          {drawn.pages.map((page, index) => <img key={index} src={page} alt={`Page ${index + 1}`} className="border border-[var(--border-default)]" />)}
        </section>
      ) : null}
    </main>
  );
}
