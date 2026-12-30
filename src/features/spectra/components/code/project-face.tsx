"use client";

import { useEffect, useMemo, useState } from "react";
import { EmptyState } from "@/components/ui/page-state";
import { api } from "../../../../../convex/_generated/api";
import { isKeyFile, type CodeContent } from "../../code/model";
import { AwayProject } from "../../code/projects/away-project";
import { localOnly } from "../../code/projects/local-markdown";
import { askCode, type CodeProject } from "../../code/projects/protocol";
import { useAuthedArgs } from "../../data/use-authed-args";
import { useSideQuery } from "../../data/use-kept-query";
import { IncrementalRichContentParser } from "../../rich-content";
import "../../code/projects/afar/computers";
import { SpectraRichContent } from "../spectra-rich-content";
import { readmeIn, wordsOf } from "./code-home";

/*
 * The README of a project in the Library, or the file someone chose to show
 * in its place. A folder's file is read from the folder, on the computer
 * that has it, and goes no further than this person's page.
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

type Read = { is: "reading" } | { is: "away" } | { is: "file"; path: string; text: string } | { is: "nothing"; project: CodeProject };

/** On this computer when it is here, or else on the one of theirs that has it. */
async function readFolder(id: string, other: string | null): Promise<Read> {
  const find = async (computer: string | null) => (await askCode("state", {}, { computer })).projects.find((one) => one.id === id);
  const here = await find(null).catch(() => undefined);
  const computer = here ? null : other;
  const project = here ?? (other ? await find(other) : undefined);
  if (!project) return { is: "away" };
  const at = { project: id };
  const { entries } = await askCode("list", { at, path: "", all: false }, { computer });
  const readme = readmeIn(entries.filter((entry) => !entry.folder).map((entry) => entry.name));
  for (const path of [project.shows, readme]) {
    if (!path || isKeyFile(path)) continue;
    // A file that was chosen and has gone since gives way to the README.
    const opened = await askCode("open", { at, path }, { computer }).catch(() => null);
    if (opened?.is === "text" && opened.text.trim()) return { is: "file", path, text: opened.text };
  }
  return { is: "nothing", project };
}

/** With nothing written about it: its name and where it is. */
function About({ project }: { project: CodeProject }) {
  return (
    <article className="code-face" aria-label={project.name}>
      <h2>{project.name}</h2>
      {project.path ? <p>{project.path}</p> : null}
      <p>It has no README yet. Ask for one in its chat.</p>
    </article>
  );
}

function FolderFace({ project, artifactId, name }: { project: NonNullable<CodeContent["project"]>; artifactId: string; name: string }) {
  const [read, setRead] = useState<Read>({ is: "reading" });
  const kept = useSideQuery(api.codeProjects.get, useAuthedArgs({ artifactId }));
  const place = kept?.place;
  const [id, other] = [place?.projectId ?? project.id, place?.computerId ? String(place.computerId) : null];
  const known = kept !== undefined;
  useEffect(() => {
    if (!known) return;
    let live = true;
    readFolder(id, other).then((got) => live && setRead(got), () => live && setRead({ is: "away" }));
    return () => void (live = false);
  }, [id, known, other]);
  if (read.is === "reading") return null;
  if (read.is === "file") return <Words path={read.path} text={read.text} />;
  if (read.is === "nothing") return <About project={read.project} />;
  return <AwayProject artifactId={artifactId} name={name} computer={project.computer} />;
}

export function ProjectFace({ content, artifactId, name }: { content: CodeContent; artifactId: string; name: string }) {
  if (content.project) return <FolderFace key={content.project.id} project={content.project} artifactId={artifactId} name={name} />;
  const words = wordsOf(content);
  if (words) return <Words path={words.path} text={words.source} />;
  return <EmptyState icon="document" title="No README yet" detail="Ask for one in the project’s chat, and it shows here." />;
}
