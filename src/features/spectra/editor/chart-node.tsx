"use client";

import { Node, mergeAttributes, type Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useMemo, useRef, useState } from "react";
import { Pencil, Trash2 } from "@/components/icons/glyph-icons";
import { IconButton } from "@/components/ui/icon-button";
import { DocumentChartData } from "../components/document-chart-data";
import { DOCUMENT_CHART_SIZE, NEW_DOCUMENT_CHART, chartFromTable, documentChartOf, documentChartSvg, type DocumentChart } from "../lenses/document-chart";
import { chartDescription } from "../lenses/document-chart-words";

/*
 * A graph in a document: the page keeps its numbers and draws it from them, and
 * the Word file gets it as a chart of Word's own (lenses/docx-charts.ts).
 */

const EMU_PER_PIXEL = 9525;

export type ChartStorage = { /** The block whose numbers open for writing as it appears. */ open: string | null };

function sizeOf(attrs: Record<string, unknown>) {
  const size = (value: unknown, fallback: number) => Math.max(40, Math.round((Number(value) || fallback) / EMU_PER_PIXEL));
  return { width: size(attrs.widthEmu, DOCUMENT_CHART_SIZE.widthEmu), height: size(attrs.heightEmu, DOCUMENT_CHART_SIZE.heightEmu) };
}

/** The drawing as a picture's address: each graph keeps its own names and clips to itself. */
function pictureOf(chart: DocumentChart, width: number, height: number) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(documentChartSvg(chart, width, height))}`;
}

function ChartNodeView({ node, selected, editor, updateAttributes, deleteNode }: NodeViewProps) {
  const chart = useMemo(() => documentChartOf(node.attrs.data), [node.attrs.data]);
  const { width, height } = sizeOf(node.attrs);
  const src = useMemo(() => (chart ? pictureOf(chart, width, height) : ""), [chart, width, height]);
  const storage = (editor.storage as unknown as { chart?: ChartStorage }).chart;
  const [open, setOpen] = useState(() => {
    const asked = Boolean(storage?.open) && storage!.open === node.attrs.blockId;
    if (asked) storage!.open = null;
    return asked;
  });
  const figure = useRef<HTMLDivElement>(null);
  const editable = editor.isEditable && !node.attrs.nativeReadOnly;
  return (
    <NodeViewWrapper as="figure" className="document-chart" data-document-chart="" data-selected={selected || open || undefined} contentEditable={false}>
      <div ref={figure} className="document-chart-picture" style={{ width, aspectRatio: `${width} / ${height}` }} data-drag-handle="" onDoubleClick={() => editable && chart && setOpen(true)}>
        {/* eslint-disable-next-line @next/next/no-img-element -- drawn here from the graph's own numbers */}
        {chart ? <img src={src} alt={chartDescription(chart)} width={width} height={height} draggable={false} /> : <span>This graph’s numbers can’t be read.</span>}
        {/* Out of the way while the numbers are open, so nothing of the graph is covered. */}
        {open ? null : (
          <span className="document-chart-actions" data-chart-actions="">
            <IconButton label="Edit graph" icon={<Pencil aria-hidden />} size="compact" disabled={!chart} onClick={() => editable && setOpen(true)} />
            <IconButton label="Remove" icon={<Trash2 aria-hidden />} size="compact" onClick={() => editable && deleteNode()} />
          </span>
        )}
      </div>
      {open && chart && editable ? (
        <DocumentChartData
          chart={chart}
          anchor={() => figure.current}
          onChange={(data) => updateAttributes({ data })}
          onClose={() => setOpen(false)}
          onClosed={() => editor.commands.focus()}
        />
      ) : null}
    </NodeViewWrapper>
  );
}

/** The words of a table the caret is in, row by row, and where the table ends (its caption beneath included). */
function tableAtCaret(editor: Editor) {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const table = $from.node(depth);
    if (table.type.name !== "table") continue;
    const rows: string[][] = [];
    table.forEach((row) => { const cells: string[] = []; row.forEach((cell) => { cells.push(cell.textBetween(0, cell.content.size, " ")); }); rows.push(cells); });
    let end = $from.after(depth);
    const next = editor.state.doc.nodeAt(end);
    if (next?.type.name === "paragraph" && /^(?:table|tabla)\s+\d/i.test(next.textContent)) end += next.nodeSize;
    return { rows, end, top: depth === 1 };
  }
  return undefined;
}

/** Puts a chart after the block the caret is in: of the table's numbers there, or a new one whose numbers open for writing. */
export function insertChartAtCaret(editor: Editor) {
  const table = tableAtCaret(editor);
  const made = table?.top ? chartFromTable(table.rows) : null;
  const { doc, schema, selection } = editor.state;
  const blockId = `block_${crypto.randomUUID()}`;
  const node = schema.nodes.chart!.create({ blockId, data: made ?? NEW_DOCUMENT_CHART });
  if (!made) (editor.storage as unknown as { chart: ChartStorage }).chart.open = blockId;
  const { $from } = selection;
  const line = $from.depth ? $from.node(1) : undefined;
  const at = table ? table.end : $from.depth ? $from.after(1) : selection.to;
  const transaction = editor.state.tr;
  // An empty line the caret is on becomes the chart, as a picture takes it.
  const blank = !table && line?.type.name === "paragraph" && !line.content.size;
  const place = blank ? $from.before(1) : at;
  if (blank) transaction.replaceWith(place, at, node);
  else transaction.insert(place, node);
  // There is always a line to go on from.
  if (!transaction.doc.resolve(place + node.nodeSize).nodeAfter) transaction.insert(place + node.nodeSize, schema.nodes.paragraph!.create());
  transaction.setSelection(NodeSelection.create(transaction.doc, place)).scrollIntoView();
  editor.view.dispatch(transaction);
  editor.view.focus();
  return doc !== editor.state.doc;
}

const jsonAttribute = (value: string | null) => {
  try { return documentChartOf(JSON.parse(value ?? "")); } catch { return null; }
};

export const ChartNode = Node.create<Record<string, never>, ChartStorage>({
  name: "chart",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addStorage() {
    return { open: null };
  },

  addAttributes() {
    const number = (name: string, fallback: number) => ({
      default: fallback,
      parseHTML: (element: HTMLElement) => Number(element.getAttribute(name)) || fallback,
      renderHTML: () => ({}),
    });
    return {
      data: {
        default: null,
        parseHTML: (element) => jsonAttribute(element.getAttribute("data-chart")),
        renderHTML: (attributes) => ({ "data-chart": JSON.stringify(attributes.data ?? null) }),
      },
      widthEmu: { ...number("data-width-emu", DOCUMENT_CHART_SIZE.widthEmu), renderHTML: (attributes) => ({ "data-width-emu": String(attributes.widthEmu) }) },
      heightEmu: { ...number("data-height-emu", DOCUMENT_CHART_SIZE.heightEmu), renderHTML: (attributes) => ({ "data-height-emu": String(attributes.heightEmu) }) },
    };
  },

  parseHTML() {
    return [{ tag: "figure[data-document-chart]", getAttrs: (element) => (jsonAttribute(element.getAttribute("data-chart")) ? null : false) }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const chart = documentChartOf(node.attrs.data);
    const { width, height } = sizeOf(node.attrs);
    return ["figure", mergeAttributes(HTMLAttributes, { "data-document-chart": "", class: "document-chart", contenteditable: "false" }),
      ...(chart ? [["img", { src: pictureOf(chart, width, height), alt: chartDescription(chart), width: String(width), height: String(height) }] as const] : [])];
  },

  renderText({ node }) {
    return documentChartOf(node.attrs.data)?.title ?? "";
  },

  addNodeView() {
    const render = ReactNodeViewRenderer(ChartNodeView);
    return (props) => {
      const view = render(props);
      // Its buttons are its own; the page never sees their presses or keys.
      const own = view.stopEvent?.bind(view);
      view.stopEvent = (event: Event) =>
        (event.target instanceof Element && Boolean(event.target.closest("[data-chart-actions]"))) || Boolean(own?.(event));
      return view;
    };
  },
});
