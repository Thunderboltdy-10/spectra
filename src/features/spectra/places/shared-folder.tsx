"use client";

import { useState, type CSSProperties } from "react";
import { Icon } from "@/components/icons";
import { Copy, ExternalLink, X } from "@/components/icons/glyph-icons";
import { objectAttrs } from "@/components/ui/spectra-targets";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { LibraryNote, pickable, type WorkPicking } from "../organization/library-note";
import { LibraryShelfSkeleton } from "../organization/library-shelf-skeleton";
import { relativeTime } from "../organization/node-identity";
import { ShelfSection } from "../organization/shelf-fold";
import { copyWorkHere } from "../organization/shared-works";
import type { TreeNode } from "../organization/tree-client";
import { WorkUnitCard } from "../work-units/work-unit-card";
import type { WorkUnitRead } from "../work-units/work-unit-model";
import { PlacePeople } from "./place-people";
import { KeptForNow } from "./bring-online";
import { PlaceHere } from "./place-here";
import { PutHere } from "./put-here";
import { useFoldersWithMe, usePlaceActions, useSharedFolder, type SharedFolder } from "./use-places";

/*
 * A folder somebody shared (docs/workspace/11, "Folders and works"). It stays
 * in its owner's Library, so it has a page of its own here: the folders in it,
 * then its artifacts, each saying whose it is when it isn't its owner's.
 */

type SharedWork = SharedFolder["works"][number];
/** Where the reader goes: a shared folder, by its id and name. */
export type GoToShared = (folderId: string, name: string) => void;

export function SharedFolderPage({ folderId, now, onGo, onLeave, onOpen, picking }: { folderId: string; now: number; onGo: GoToShared; /** Out of it: they left, or it isn't shared any more. */ onLeave: () => void; onOpen: (node: TreeNode) => void; picking?: WorkPicking }) {
  const folder = useSharedFolder(folderId);
  if (folder === undefined) return <LibraryShelfSkeleton />;
  if (folder === null)
    return (
      <div className="library-shelf">
        <div className="class-shelf-empty">
          <p>This folder isn&apos;t shared with you any more.</p>
          <button type="button" className="library-shelf-new" onClick={onLeave}>
            See what is shared with you
          </button>
        </div>
      </div>
    );
  const place = { id: String(folder.folderId), name: folder.name };
  return (
    <div className="library-shelf">
      <div className="min-w-0">
        <div className="place-head">
          <PlacePeople type="folder" id={String(folder.sharedAs.folderId)} name={folder.sharedAs.name} people={folder.people} mine={folder.mine} onLeft={onLeave} />
          <PlaceHere type="folder" id={place.id} />
          <KeptForNow type="folder" id={place.id} />
          {folder.level === "modify" && !folder.mine ? <PutHere type="folder" {...place} held={new Set(folder.works.flatMap((work) => work.sourceId ?? []))} /> : null}
        </div>
        {folder.folders.length ? (
          <ShelfSection foldKey="folder:folders" id="shelf-folders" title="Folders" count={folder.folders.length}>
            <ul className="library-notes library-folders" aria-label="Folders">
              {folder.folders.map((each) => (
                <FolderFront key={each.folderId} id={String(each.folderId)} name={each.name} color={each.color} items={each.items} onOpen={() => onGo(String(each.folderId), each.name)} />
              ))}
            </ul>
          </ShelfSection>
        ) : null}
        {folder.works.length ? (
          <ShelfSection foldKey="when:all" label="Artifacts" title="Artifacts" count={folder.works.length}>
            <PlaceWorkNotes works={folder.works} place={place} mine={folder.mine} owner={folder.owner.name} now={now} onOpen={onOpen} picking={picking} />
          </ShelfSection>
        ) : folder.folders.length ? null : (
          <div className="class-shelf-empty">
            <p>Nothing in {folder.name} yet. What {folder.owner.name} adds shows here.</p>
          </div>
        )}
      </div>
    </div>
  );
}

/** Artifacts in a shared folder, with only what this person may do to each. */
function PlaceWorkNotes({ works, place, mine, owner, now, onOpen, picking }: { works: readonly SharedWork[]; place: { id: string; name: string }; mine: boolean; owner: string; now: number; onOpen: (node: TreeNode) => void; picking?: WorkPicking }) {
  const { takeOut } = usePlaceActions();
  const [menu, setMenu] = useState<{ x: number; y: number; work: SharedWork } | null>(null);
  const node = (work: SharedWork) => work as unknown as TreeNode;
  const whose = (work: SharedWork) => (work.mine ? "From you" : work.author !== owner ? `From ${work.author}` : work.accessLevel === "modify" ? "You can edit" : undefined);
  return (
    <>
      <ul className="library-notes">
        {works.map((work) => (
          <li key={work.nodeId}>
            <LibraryNote
              node={node(work)}
              place={null}
              where={whose(work)}
              now={now}
              onOpen={picking && pickable(node(work)) ? picking.toggle : onOpen}
              onMenu={(event) => {
                event.preventDefault();
                setMenu({ x: event.clientX, y: event.clientY, work });
              }}
              picked={picking && pickable(node(work)) ? picking.has(node(work)) : undefined}
            />
          </li>
        ))}
      </ul>
      {menu ? (
        <DropdownMenu open onOpenChange={(open) => (open ? undefined : setMenu(null))}>
          <DropdownMenuTrigger asChild>
            <span aria-hidden style={{ position: "fixed", left: menu.x, top: menu.y, width: 0, height: 0 }} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="bottom" sideOffset={2} className="w-[220px]">
            <DropdownMenuItem onSelect={() => onOpen(node(menu.work))}>
              <ExternalLink className="size-3.5 text-[var(--text-tertiary)]" />
              Open
            </DropdownMenuItem>
            {menu.work.mine ? null : (
              <DropdownMenuItem onSelect={() => void copyWorkHere(menu.work.sourceId!)}>
                <Copy className="size-3.5 text-[var(--text-tertiary)]" />
                Make a copy
              </DropdownMenuItem>
            )}
            {menu.work.put && (menu.work.mine || mine) ? (
              <DropdownMenuItem onSelect={() => void takeOut("folder", place, { id: menu.work.sourceId!, title: menu.work.name, mine: menu.work.mine })}>
                <X className="size-3.5 text-[var(--text-tertiary)]" />
                Take out of this folder
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </>
  );
}

/** Over the person's own folder, once it is shared: who is in it. */
export function OwnSharedFolder({ folder }: { folder: SharedFolder | null | undefined }) {
  if (!folder?.mine) return null;
  return (
    <div className="place-head">
      <PlacePeople type="folder" id={String(folder.sharedAs.folderId)} name={folder.sharedAs.name} people={folder.people} mine />
      <PlaceHere type="folder" id={String(folder.folderId)} />
      <KeptForNow type="folder" id={String(folder.folderId)} />
      {folder.sharedAs.folderId !== folder.folderId ? <span className="place-head-note">Shared because it is in {folder.sharedAs.name}.</span> : null}
    </div>
  );
}

/** What the others put in the person's own shared folder. */
export function PutByOthers({ folder, now, onOpen, picking }: { folder: SharedFolder | null | undefined; now: number; onOpen: (node: TreeNode) => void; picking?: WorkPicking }) {
  if (!folder?.mine || !folder.works.length) return null;
  return (
    <ShelfSection foldKey="folder:others" label="From the others" title="From the others" count={folder.works.length}>
      <PlaceWorkNotes works={folder.works} place={{ id: String(folder.folderId), name: folder.name }} mine owner="" now={now} onOpen={onOpen} picking={picking} />
    </ShelfSection>
  );
}

/** The folders others shared with the person, at the top of Shared. */
export function FoldersWithMe({ now, onGo }: { now: number; onGo: GoToShared }) {
  const folders = useFoldersWithMe();
  if (!folders.length) return null;
  return (
    <section className="shared-band" aria-labelledby="shared-folders-title">
      <header className="shared-band-head">
        <h2 id="shared-folders-title">Folders shared with me</h2>
      </header>
      <ul className="library-notes library-folders">
        {folders.map((folder) => (
          <FolderFront key={folder.folderId} id={String(folder.folderId)} name={folder.name} color={folder.color} items={folder.items} from={folder.owner.name} when={relativeTime(folder.updatedAt, now)} onOpen={() => onGo(String(folder.folderId), folder.name)} />
        ))}
      </ul>
    </section>
  );
}

/** The works others shared with the person: they are among their own works too, but this is where they look for what somebody gave them. */
export function WorksWithMe({ works }: { works: readonly WorkUnitRead[] }) {
  if (!works.length) return null;
  return (
    <section className="shared-band" aria-labelledby="shared-works-title">
      <header className="shared-band-head">
        <h2 id="shared-works-title">Works shared with me</h2>
      </header>
      <div className="unit-desk">
        {works.map((unit) => (
          <WorkUnitCard key={unit.workUnitId} unit={unit} />
        ))}
      </div>
    </section>
  );
}

/** The same folder as any other on a shelf, without a look inside: it is somebody else's. */
function FolderFront({ id, name, color, items, from, when, onOpen }: { id: string; name: string; color?: string; items: number; from?: string; when?: string; onOpen: () => void }) {
  return (
    <li className="folder-card-slot">
      <button type="button" className="folder-card" {...objectAttrs("folder", id)} data-life-launch aria-label={`${name}, folder${from ? ` from ${from}` : ""}`} onClick={onOpen}>
        <span aria-hidden className="folder-card-sheets" data-count={Math.min(2, items)}>
          {items > 0 ? <span /> : null}
          {items > 1 ? <span /> : null}
        </span>
        <span className="folder-card-front">
          <span className="folder-card-name">{name}</span>
          <span className="folder-card-meta">
            <Icon name="folder" size={14} style={color ? ({ color } as CSSProperties) : undefined} />
            <span className="min-w-0 truncate">{from ? `From ${from}` : items ? "Folder" : "Empty"}</span>
            {when ? <span className="folder-card-when">{when}</span> : null}
          </span>
        </span>
      </button>
    </li>
  );
}
