"use client";

import type { CodeFile } from "../code/model";
import { hastToReact, type HastNode } from "../components/spectra-rich-content";

/** Coloured code as lines: a comment or a string that runs over several keeps its colour on each. */
export function linesOf(nodes: readonly HastNode[]): HastNode[][] {
  const lines: HastNode[][] = [[]];
  for (const node of nodes) {
    const parts: HastNode[][] = node.type === "text"
      ? (node.value ?? "").split("\n").map((value) => (value ? [{ type: "text", value }] : []))
      : linesOf(node.children ?? []).map((children) => (children.length ? [{ ...node, children }] : []));
    parts.forEach((part, index) => {
      if (index) lines.push([]);
      lines.at(-1)!.push(...part);
    });
  }
  return lines;
}

/** Code on paper: each file under its name, its lines numbered and coloured as in the editor. */
export function PaperSource({ title, files, highlight }: { title: string; files: readonly CodeFile[]; highlight: (code: string, language: string) => HastNode[] }) {
  return (
    <>
      <h1 data-paper-item="" data-keep="">{title}</h1>
      {files.flatMap((file) => [
        <h2 key={file.id} data-paper-item="" data-keep="">{file.path}</h2>,
        ...linesOf(highlight(file.source.replace(/\r\n?/g, "\n").replace(/\n$/, ""), file.language)).map((line, index) => (
          <pre key={`${file.id}:${index}`} data-paper-item="" className="paper-code-line spectra-prose"><i>{index + 1}</i><code>{line.length ? hastToReact(line) : " "}</code></pre>
        )),
      ])}
    </>
  );
}
