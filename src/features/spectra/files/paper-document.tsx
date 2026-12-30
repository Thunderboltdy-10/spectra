"use client";

import { NodeViewWrapper, ReactNodeViewRenderer, EditorContent, useEditor, type Editor, type JSONContent, type NodeViewProps } from "@tiptap/react";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { DocumentPageChrome, type PageChromeTemplates } from "../components/document-page-chrome";
import { countContentsPages } from "../editor/contents-view";
import { documentSchemaExtensions } from "../editor/document-extensions";
import { PageFlow, settlePages } from "../editor/page-flow";
import { stackedEmbedIds } from "../editor/reference-stack";
import { wordFontVariables } from "../editor/word-fonts";
import { wordStyleSheet } from "../editor/word-style-sheet";
import { docxStyleCatalogueSchema } from "../lenses/projection-contracts";
import { pageGeometry, twipsCss, type PageGeometry } from "../lenses/page-geometry";
import { PaperEmbed, PaperVisual } from "./paper-embed";

/*
 * A document drawn for paper by the editor that shows it, read-only and on the
 * page view, so its type, its breaks and its running head and foot are the
 * ones on screen. Embeds stand whole in their places.
 */

type Json = Record<string, unknown>;
const record = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const text = (value: unknown) => (typeof value === "string" ? value : "");

export type DocumentPaperSetup = {
  geometry: PageGeometry;
  chrome: PageChromeTemplates;
  columns: number;
  size: string;
  orientation: "portrait" | "landscape";
  margins: string;
};

/** The paper a document is written on, with its running head and foot, as its studio reads them. */
export function documentPaper(content: unknown): DocumentPaperSetup {
  const stored = record(record(content).pageSetup);
  const own = record(stored.chrome) as PageChromeTemplates;
  const header = text(stored.header), footer = text(stored.footer);
  const orientation = stored.orientation === "landscape" ? "landscape" : "portrait";
  const size = text(stored.size) || "a4", margins = text(stored.margins) || "normal";
  const columns = Number(stored.columns);
  return {
    size, orientation, margins,
    columns: Number.isFinite(columns) && columns > 0 ? Math.min(3, columns) : 1,
    geometry: pageGeometry({ size, orientation, margins, ...(stored.page && typeof stored.page === "object" ? { page: stored.page as Partial<PageGeometry> } : {}) }),
    chrome: { ...own, header: own.header ?? (header || undefined), footer: own.footer ?? (footer ? footer.split("\n").map((line) => `\t${line}`).join("\n") : undefined) },
  };
}

/** One sheet's size in CSS pixels. */
export const sheetSize = ({ width, height }: Pick<PageGeometry, "width" | "height">) => ({ width: width / 15, height: height / 15 });

function ReferenceOnPaper({ node }: NodeViewProps) {
  return (
    <NodeViewWrapper className="my-3" data-spectra-reference="" contentEditable={false}>
      {stackedEmbedIds(node.attrs).map((id) => <PaperEmbed key={id} embedId={id} />)}
    </NodeViewWrapper>
  );
}

function VisualOnPaper({ node }: NodeViewProps) {
  return (
    <NodeViewWrapper as="figure" className="document-visual" data-document-visual="" contentEditable={false}>
      <PaperVisual html={String(node.attrs.html ?? "")} title={String(node.attrs.title ?? "")} />
    </NodeViewWrapper>
  );
}

/** The document's own schema, with the parts that fetch, run or can be pressed drawn still. */
function paperExtensions() {
  const still: Record<string, Parameters<typeof ReactNodeViewRenderer>[0]> = { spectraReference: ReferenceOnPaper, visual: VisualOnPaper };
  return [
    ...documentSchemaExtensions().map((extension) => {
      const view = still[extension.name];
      return view ? extension.extend({ addNodeView: () => ReactNodeViewRenderer(view) } as never) : extension;
    }),
    PageFlow,
  ];
}

/** Every sheet the words reach. */
function sheetsOf(editor: Editor, height: number) {
  const surface = editor.view.dom as HTMLElement;
  const last = surface.lastElementChild?.getBoundingClientRect().bottom ?? 0;
  const written = last - surface.getBoundingClientRect().top + parseFloat(getComputedStyle(surface).paddingBottom || "0");
  return Math.max(1, Math.ceil((written - 1) / height));
}

export type DocumentPaperReady = { settle: () => number };

export function DocumentPaper({ content, json, scope, onReady }: { content: unknown; json: JSONContent; scope: string; onReady: (ready: DocumentPaperReady) => void }) {
  const setup = useMemo(() => documentPaper(content), [content]);
  const { geometry } = setup;
  const sheet = sheetSize(geometry);
  const [total, setTotal] = useState(1);
  const styles = useMemo(() => {
    const parsed = docxStyleCatalogueSchema.safeParse(record(content).styles);
    return wordStyleSheet(parsed.success ? parsed.data : undefined, `.document-page[data-word-styles="${scope}"] .ProseMirror`, { ownQuotes: record(record(content).nativeBinding).format !== "docx" });
  }, [content, scope]);
  const editor = useEditor({
    extensions: paperExtensions() as never[],
    content: json,
    editable: false,
    immediatelyRender: true,
    editorProps: { attributes: { class: "spectra-prose min-h-full px-2 pt-2 outline-none", role: "document" } },
  });
  useEffect(() => {
    if (!editor) return;
    onReady({
      settle: () => {
        settlePages(editor.view);
        countContentsPages(editor);
        settlePages(editor.view);
        const sheets = sheetsOf(editor, sheet.height);
        setTotal(sheets);
        return sheets;
      },
    });
  }, [editor, onReady, sheet.height]);
  return (
    <div
      className="spectra-document-studio paper-document"
      data-layout="page"
      data-page-size={setup.size}
      data-orientation={setup.orientation}
      data-margins={setup.margins}
      data-columns={setup.columns > 1 ? setup.columns : undefined}
      style={{
        "--spectra-page-width": twipsCss(geometry.width),
        "--spectra-page-height": twipsCss(geometry.height),
        "--spectra-page-margin": twipsCss(geometry.left),
        "--spectra-page-margin-top": twipsCss(geometry.top),
        "--spectra-page-margin-right": twipsCss(geometry.right),
        "--spectra-page-margin-bottom": twipsCss(geometry.bottom),
        "--spectra-page-margin-left": twipsCss(geometry.left),
      } as CSSProperties}
    >
      <main className="document-desk">
        {styles ? <style>{styles}</style> : null}
        <div className={styles ? `document-page ${wordFontVariables}` : "document-page"} data-word-styles={styles ? scope : undefined} style={{ "--doc-pages": total } as CSSProperties}>
          <DocumentPageChrome total={total} geometry={geometry} templates={setup.chrome} sheetGap={0} />
          <EditorContent editor={editor} className="tiptap-root spectra-document-canvas" />
        </div>
      </main>
    </div>
  );
}
