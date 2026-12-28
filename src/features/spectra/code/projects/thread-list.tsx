"use client";

import Link from "next/link";
import { useMemo } from "react";
import { Icon } from "@/components/icons";
import { OverflowMenu } from "@/components/ui/dropdown-menu";
import { IconButton } from "@/components/ui/icon-button";
import { formatRelativeTime } from "../../components/spectra-view-model";
import { RuntimeLogo } from "../../ai/runtime-logo";
import { codeHref } from "./available";
import type { SmallProjectRow } from "./in-library";
import type { CodeProject, CodeThread } from "./protocol";

const STATUS = { working: "Working", waiting: "Needs you" } as const;

export function ThreadList({ projects, threads, threadId, projectId, onAdd, onRename, onDelete, onRemove, onBackup, onNew, small, artifactId }: {
  /** Projects kept in Spectra itself: they run in the browser. */
  small: readonly SmallProjectRow[];
  artifactId: string | null;
  projects: readonly CodeProject[];
  threads: readonly CodeThread[];
  threadId: string | null;
  projectId: string | null;
  /** Absent where no folder can be chosen. */
  onAdd?: () => void;
  onNew: (project: CodeProject) => void;
  onRename: (thread: CodeThread) => void;
  onDelete: (thread: CodeThread) => void;
  onRemove: (project: CodeProject) => void;
  onBackup: (project: CodeProject) => void;
}) {
  const byProject = useMemo(() => Map.groupBy(threads, (thread) => thread.projectId), [threads]);
  return (
    <nav className="code-list" aria-label="Projects and threads">
      <header className="code-list-head">
        <h1 className="page-greeting page-greeting--place">Code</h1>
        {onAdd ? <IconButton icon="add" label="Add a project" onClick={onAdd} /> : null}
      </header>
      <div className="code-list-body">
        {projects.map((project) => (
          <section key={project.id} aria-label={project.name} className="code-project">
            <div className="code-project-head" data-current={(projectId === project.id && !threadId) || undefined}>
              <Icon name="folder" size={16} className="shrink-0 text-[var(--text-secondary)]" />
              <h2 title={project.path}>{project.name}</h2>
              <span className="code-row-actions">
                <OverflowMenu label={`More for ${project.name}`} size={28} items={[...(project.library ? [{ key: "backup", label: "Backup", icon: "computer" as const }] : []), { key: "remove", label: "Remove from Code", icon: "remove" }]} onSelect={(key) => (key === "backup" ? onBackup(project) : onRemove(project))} />
              </span>
              <IconButton icon="add" label={`New thread in ${project.name}`} size="compact" onClick={() => onNew(project)} />
            </div>
            <ul>
              {(byProject.get(project.id) ?? []).map((thread) => (
                <li key={thread.id} className="code-thread" data-current={thread.id === threadId || undefined}>
                  <Link href={`/code?thread=${thread.id}`} aria-current={thread.id === threadId ? "page" : undefined}>
                    <RuntimeLogo provider={thread.agent} size={14} className="shrink-0" />
                    <span className="min-w-0 flex-1 truncate">{thread.title}</span>
                    <span className="code-thread-meta" data-status={thread.status}>
                      {thread.status === "idle" ? formatRelativeTime(thread.updatedAt) : STATUS[thread.status]}
                    </span>
                  </Link>
                  <span className="code-row-actions">
                    <OverflowMenu
                      label={`More for ${thread.title}`}
                      size={28}
                      items={[{ key: "rename", label: "Rename", icon: "edit" }, { key: "delete", label: "Delete", icon: "trash" }]}
                      onSelect={(key) => (key === "rename" ? onRename(thread) : onDelete(thread))}
                    />
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {small.length ? (
          <section aria-label="In your Library" className="code-project">
            <div className="code-project-head"><h2>In your Library</h2></div>
            <ul>
              {small.map((one) => (
                <li key={one.id} className="code-thread" data-current={one.id === artifactId || undefined}>
                  <Link href={codeHref(one.id)} aria-current={one.id === artifactId ? "page" : undefined}>
                    <Icon name={one.visual ? "analytics" : "code"} size={16} className="shrink-0" />
                    <span className="min-w-0 flex-1 truncate">{one.title}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </nav>
  );
}
