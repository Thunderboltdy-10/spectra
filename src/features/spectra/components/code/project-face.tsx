"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { EmptyState } from "@/components/ui/page-state";
import { isKeyFile, type CodeContent } from "../../code/model";
import { AwayProject } from "../../code/projects/away-project";
import { localOnly } from "../../code/projects/local-markdown";
import { askCode, type CodeProject, type CodeThread } from "../../code/projects/protocol";
import { IncrementalRichContentParser } from "../../rich-content";
import { SpectraRichContent } from "../spectra-rich-content";
import { RuntimeLogo } from "../../ai/runtime-logo";
import { formatRelativeTime } from "../spectra-view-model";
import { faceOf, readmeIn } from "./code-home";

/*
 * What the Library shows of a project that makes no page: its README, or the
 * file someone chose. A folder's file is read from the folder, on the computer
 * that has it, and goes no further than this page.
 */

function Words({ path, text }: { path: string; text: string }) {
  const written = /\.(md|markdown|mdx)$/i.test(path);
  const ast = useMemo(() => (written ? localOnly(new IncrementalRichContentParser().replace(text, { streaming: false })) : null), [written, text]);
  return (
    <article className="code-face" aria-label={path}>
      {ast ? <SpectraRichContent ast={ast} /> : <pre>{text}</pre>}
    </article>
  );
}

type Read = { is: "reading" } | { is: "away" } | { is: "file"; path: string; text: string } | { is: "nothing"; project: CodeProject; threads: CodeThread[] };

async function readFolder(id: string): Promise<Read> {
  const { projects, threads } = await askCode("state", {});
  const project = projects.find((one) => one.id === id);
  if (!project) return { is: "away" };
  const at = { project: id };
  const { entries } = await askCode("list", { at, path: "", all: false });
  const readme = readmeIn(entries.filter((entry) => !entry.folder).map((entry) => entry.name));
  for (const path of [project.shows, readme]) {
    if (!path || isKeyFile(path)) continue;
    // A file that was chosen and has gone since gives way to the README.
    const opened = await askCode("open", { at, path }).catch(() => null);
    if (opened?.is === "text" && opened.text.trim()) return { is: "file", path, text: opened.text };
  }
  return { is: "nothing", project, threads: threads.filter((thread) => thread.projectId === id).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 5) };
}

/** With nothing written about it: where it is, and what was last worked on. */
function About({ project, threads }: { project: CodeProject; threads: readonly CodeThread[] }) {
  return (
    <article className="code-face" aria-label={project.name}>
      <h2>{project.name}</h2>
      <p>{project.path}</p>
      {threads.length ? (
        <ul>
          {threads.map((thread) => (
            <li key={thread.id} className="code-thread">
              <Link href={`/code?thread=${thread.id}`}>
                <RuntimeLogo provider={thread.agent} size={14} className="shrink-0" />
                <span className="min-w-0 flex-1 truncate">{thread.title}</span>
                <span className="code-thread-meta">{formatRelativeTime(thread.updatedAt)}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}

function FolderFace({ project, artifactId, name }: { project: NonNullable<CodeContent["project"]>; artifactId: string; name: string }) {
  const [read, setRead] = useState<Read>({ is: "reading" });
  useEffect(() => {
    let live = true;
    readFolder(project.id).then((got) => live && setRead(got), () => live && setRead({ is: "away" }));
    return () => void (live = false);
  }, [project.id]);
  if (read.is === "reading") return null;
  if (read.is === "file") return <Words path={read.path} text={read.text} />;
  if (read.is === "nothing") return <About project={read.project} threads={read.threads} />;
  return <AwayProject artifactId={artifactId} name={name} computer={project.computer} />;
}

export function ProjectFace({ content, artifactId, name }: { content: CodeContent; artifactId: string; name: string }) {
  const face = faceOf(content);
  if (face.is === "folder") return <FolderFace key={content.project!.id} project={content.project!} artifactId={artifactId} name={name} />;
  if (face.is === "file") return <Words path={face.file.path} text={face.file.source} />;
  return <EmptyState icon="code" title="Nothing to show yet" detail="This project makes no page and has no README. Open it in Code to see its files." />;
}
