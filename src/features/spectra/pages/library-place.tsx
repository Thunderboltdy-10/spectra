"use client";

import { useRouter } from "next/navigation";
import { Icon, type IconName } from "@/components/icons";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import type { SpectraWorkspace } from "../data/api";
import { isClassWorkspace } from "../organization/class-shelf";
import { useTreePath } from "../organization/tree-client";
import { WorkspaceLinksMenu } from "../organization/workspace-links-menu";
import { useClassBook } from "../school/use-class-book";

/*
 * What the open place in the Library offers besides its contents
 * (LIBRARY.md, "The bar"). The path already names it, so nothing stands over
 * what is in it: who it is shared with sits in the bar, and the rest leads
 * the bar's one menu.
 */

type Entry = { key: string; label: string; icon: IconName; onSelect: () => void; danger?: boolean };

function Entries({ entries }: { entries: readonly Entry[] }) {
  return (
    <>
      {entries.map(({ key, label, icon, onSelect, danger }) => (
        <DropdownMenuItem key={key} onSelect={onSelect} className={danger ? "text-[var(--danger)] data-[highlighted]:text-[var(--danger)]" : undefined}>
          <Icon name={icon} size={14} className={danger ? undefined : "text-[var(--text-tertiary)]"} />
          {label}
        </DropdownMenuItem>
      ))}
      <DropdownMenuSeparator />
    </>
  );
}

const threadsEntry = (onOpenThreads: () => void): Entry => ({ key: "threads", label: "Threads", icon: "conversations", onSelect: onOpenThreads });

/** Shared workspaces shown inside a workspace's own folder. */
export function PlaceLinks({ folderId }: { folderId: string | null }) {
  const node = useTreePath(folderId)?.node;
  return node?.nodeId === folderId && node?.kind === "workspace" && node.workspace ? <WorkspaceLinksMenu workspaceId={node.workspace.workspaceId} /> : null;
}

export function PlaceEntries({ folderId, onOpenThreads }: { folderId: string | null; onOpenThreads: () => void }) {
  const router = useRouter();
  const book = useClassBook();
  const node = useTreePath(folderId)?.node;
  const classId = node && node.nodeId === folderId && isClassWorkspace(node) ? (book.idNamed(node.name) ?? "") : null;
  return (
    <Entries
      entries={[
        ...(classId === null
          ? []
          : [{ key: "school", label: "Open in School", icon: "school", onSelect: () => router.push(classId ? `/school?section=classes&class=${encodeURIComponent(classId)}` : "/school?section=classes") } satisfies Entry]),
        threadsEntry(onOpenThreads),
      ]}
    />
  );
}

export function WorkspacePeople({ workspace, onShare }: { workspace: SpectraWorkspace | null; onShare: () => void }) {
  const count = workspace?.sharedWithCount ?? 0;
  const people = count ? `${count} ${count === 1 ? "person" : "people"}` : "People";
  // Someone else's, shared with the reader: said in words, for eyes and screen readers alike.
  const label = workspace?.isShared ? `Shared workspace, ${people}` : people;
  return (
    <button type="button" className="library-place-people" aria-label={label} title={label} onClick={onShare}>
      <Icon name="people" size={16} />
      {count ? <span className="tabular-nums">{count}</span> : workspace?.isShared ? <span>Shared</span> : null}
    </button>
  );
}

export function WorkspaceEntries({ onOpenThreads, onEdit, onExport, onDelete }: { onOpenThreads: () => void; onEdit: () => void; onExport: () => void; onDelete: () => void }) {
  return (
    <Entries
      entries={[
        threadsEntry(onOpenThreads),
        { key: "settings", label: "Workspace settings", icon: "settings", onSelect: onEdit },
        { key: "export", label: "Export workspace", icon: "download", onSelect: onExport },
        { key: "delete", label: "Delete workspace", icon: "trash", onSelect: onDelete, danger: true },
      ]}
    />
  );
}
