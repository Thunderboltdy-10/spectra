"use client";

import type { ReactNode } from "react";
import { normalizeCodeContent } from "../../code/model";
import { readyPart } from "../../shell/ready-part";
import { useCodeHome } from "./code-home";

const LibraryProject = readyPart(() => import("./library-project").then((module) => module.LibraryProject), () => null);

/** Code where it is shown: a project in the Library is its app and its README; a visual, and the Code page's panel, are the thing itself. */
export function CodeInItsPlace({ artifactId, title, content, visual, children }: { artifactId: string; title: string; content: unknown; visual: boolean; children: ReactNode }) {
  const home = useCodeHome();
  if (visual || home !== "library") return children;
  return <LibraryProject artifactId={artifactId} title={title} content={normalizeCodeContent(content)}>{children}</LibraryProject>;
}
