"use client";

import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { Icon, type IconName } from "@/components/icons";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/components/ui/toast";
import { spectraObjectKey, useSpectraContextStore } from "@/stores/spectra-context-store";
import { presentNode } from "../artifacts/presentation";
import { spectraBus } from "../events";
import { useLibrarySets, type SetWork } from "../panes/library-sets";
import { TAB_MIME } from "../panes/pane-drop";
import { usePanes } from "../panes/pane-store";
import { ArtifactFinder, type FoundArtifact } from "../semantic/artifact-finder";
import { useSpectraPreferences } from "../settings/preference-store";
import type { TrayActionId, TrayRow } from "./tray-model";
import { addToTray, clearTray, removeFromTray, trayKey, useTray, type TrayItem } from "./tray-store";
import { artifactOf, useTrayActions, type TrayAction } from "./use-tray-actions";
import { useTrayRows } from "./use-tray-rows";
import { AddToWorkMenu } from "../work-units/work-menu";

/*
 * The tray over the island: what was picked, from anywhere, and the few things
 * to do with all of it. On a page that is for reading or writing one thing it
 * folds to its count. While something is dragged it is a place to let go.
 */

const MAIN: readonly TrayActionId[] = ["tile", "work", "move", "share"];
const MORE: readonly (readonly TrayActionId[])[] = [["ask", "favorite", "export"], ["show-in", "duplicate", "copy", "place-share"], ["trash"]];

export function trayGlyph(item: Pick<TrayItem, "kind" | "type" | "title" | "nativeFormat">): { glyph: IconName; color?: string; label: string } {
  if (item.kind === "folder") return { glyph: "folder", color: "var(--type-folder, var(--text-secondary))", label: "Folder" };
  if (item.kind === "workspace") return { glyph: "library", label: "Workspace" };
  if (item.kind === "thread") return { glyph: "conversations", color: "var(--type-chat)", label: "Thread" };
  const { glyph, color, label } = presentNode(item.type, item.title, item.nativeFormat);
  return { glyph, color, label };
}

const foundItem = (found: FoundArtifact): TrayItem => ({
  key: trayKey("artifact", found.id),
  kind: "artifact",
  id: found.id,
  title: found.title,
  ...(found.typeKey ? { type: found.typeKey } : {}),
  ...(found.nativeFormat ? { nativeFormat: found.nativeFormat } : {}),
});

/** The artifact that fills the page, when one does: the tray keeps out of its way and opens things beside it. */
function useFront(): { page: boolean; artifact: SetWork | null } {
  const pathname = usePathname();
  const set = useLibrarySets((state) => state.front);
  const open = useSpectraContextStore((state) => {
    const row = state.openObjects.find((object) => spectraObjectKey(object) === state.activeOpenObjectKey);
    return row?.type === "artifact" && row.presentation === "tab" ? row : null;
  });
  const inLibrary = /^\/(library|workspace)(\/|$)/.test(pathname);
  const browsing = pathname === "/home" || (inLibrary && !open && !set);
  return useMemo(() => ({ page: !browsing, artifact: inLibrary && open ? { id: open.id, title: open.label } : null }), [browsing, inLibrary, open]);
}

export function Tray() {
  const count = useTray((state) => state.items.length);
  const dragging = useTray((state) => state.dragging);
  const tab = usePanes((state) => (state.drag?.seed.kind === "artifact" || state.drag?.seed.kind === "thread" ? state.drag.seed : null));
  if (!count && !dragging && !tab) return null;
  return <TrayDock dragging={dragging || Boolean(tab)} />;
}

function TrayDock({ dragging }: { dragging: boolean }) {
  const { preferences } = useSpectraPreferences();
  const { rows, loading } = useTrayRows();
  const front = useFront();
  const { actions, dialogs } = useTrayActions(rows, front.artifact);
  const menuAt = useTray((state) => state.menuAt);
  const pathname = usePathname();
  const place = `${pathname}:${front.page}`;
  const [unfolded, setUnfolded] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const folded = front.page && unfolded !== place && !dragging;

  // The same actions, asked for from elsewhere: Delete on something picked, or a command.
  const acting = useRef(actions);
  useEffect(() => void (acting.current = actions));
  useEffect(
    () =>
      spectraBus.handle("tray.act", ({ action }) => {
        acting.current[action]?.run({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
      }),
    [],
  );

  const clear = () => {
    const held = clearTray();
    toast.message(held.length === 1 ? "Let go of 1 item." : `Let go of ${held.length} items.`, { action: { label: "Undo", onClick: () => void addToTray(held) } });
  };
  const artifacts = rows.filter((row) => row.item.kind === "artifact").map(artifactOf);
  const more = <TrayMore actions={actions} artifacts={artifacts} />;

  return (
    <>
      <div className="tray-dock" data-centre={preferences.ai.islandCentre} data-dragging={dragging || undefined}>
        <motion.div
          layout="position"
          role="toolbar"
          aria-label={`${rows.length} picked`}
          className="tray"
          data-tray-drop=""
          data-folded={folded || undefined}
          data-over={over || undefined}
          initial={{ opacity: 0, y: 14, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ type: "spring", stiffness: 520, damping: 34 }}
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes(TAB_MIME)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(event) => {
            const seed = usePanes.getState().drag?.seed;
            setOver(false);
            if (!seed || (seed.kind !== "artifact" && seed.kind !== "thread")) return;
            event.preventDefault();
            event.stopPropagation();
            addToTray([{ key: trayKey(seed.kind, seed.ref), kind: seed.kind, id: seed.ref, title: seed.title }]);
            usePanes.getState().setDrag(null);
          }}
        >
          {folded ? (
            <button type="button" className="tray-count" aria-expanded={false} aria-label={`${rows.length} picked. Show what to do with them`} onClick={() => setUnfolded(place)}>
              <Glyphs rows={rows} />
              <Count of={rows.length} />
            </button>
          ) : rows.length ? (
            <>
              <TrayContents rows={rows} />
              <span aria-hidden className="tray-rule" />
              {MAIN.map((id) => {
                const action = actions[id];
                return action ? <TrayButton key={id} action={action} waiting={loading && id !== "tile"} /> : null;
              })}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" className="tray-button">
                    <Icon name="more" size={15} />
                    More
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="center" side="top" className="w-[232px]" layer="composer-dock">
                  {more}
                </DropdownMenuContent>
              </DropdownMenu>
              <span aria-hidden className="tray-rule" />
              <button type="button" className="tray-close" aria-label="Clear the tray" title="Clear the tray" onClick={clear}>
                <Icon name="close" size={14} />
              </button>
            </>
          ) : (
            <span className="tray-invite">Drop here to gather it</span>
          )}
        </motion.div>
      </div>
      {menuAt && rows.length ? (
        <DropdownMenu open onOpenChange={(open) => (open ? undefined : useTray.setState({ menuAt: null }))}>
          <DropdownMenuTrigger asChild>
            <span aria-hidden style={{ position: "fixed", left: menuAt.x, top: menuAt.y, width: 0, height: 0 }} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="bottom" sideOffset={2} className="w-[232px]" layer="composer-dock" collisionPadding={{ bottom: 16 }}>
            {MAIN.map((id) => (actions[id] ? <TrayMenuItem key={id} action={actions[id]} at={menuAt} /> : null))}
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Icon name="more" size={14} className="text-[var(--text-tertiary)]" />
                More
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-[232px]" layer="composer-dock">
                <TrayMore actions={actions} artifacts={artifacts} groups={MORE.slice(0, -1)} />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSeparator />
            {actions.trash ? <TrayMenuItem action={actions.trash} at={menuAt} /> : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {dialogs}
    </>
  );
}

const Count = ({ of }: { of: number }) => (
  <span className="tray-number-words">
    <span key={of} className="tray-number">
      {of}
    </span>{" "}
    picked
  </span>
);

/** The last few picked, by their glyphs. */
function Glyphs({ rows }: { rows: readonly TrayRow[] }) {
  return (
    <span aria-hidden className="tray-glyphs">
      <AnimatePresence initial={false}>
        {rows.slice(-4).map(({ item }) => {
          const { glyph, color } = trayGlyph(item);
          return (
            <motion.span key={item.key} initial={{ opacity: 0, scale: 0.4, y: 8 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.4 }} style={{ color }}>
              <Icon name={glyph} size={17} />
            </motion.span>
          );
        })}
      </AnimatePresence>
    </span>
  );
}

/** What is in the tray, to read, take out of, and add to by name or by what things are about. */
function TrayContents({ rows }: { rows: readonly TrayRow[] }) {
  const [adding, setAdding] = useState(false);
  const picked = useMemo(() => new Set(rows.flatMap(({ item }) => (item.kind === "artifact" ? [item.id] : []))), [rows]);
  return (
    <Popover onOpenChange={() => setAdding(false)}>
      <PopoverTrigger asChild>
        <button type="button" className="tray-count" title="See what is picked">
          <Glyphs rows={rows} />
          <Count of={rows.length} />
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" sideOffset={10} className="tray-list" aria-label="What is picked">
        {adding ? (
          <ArtifactFinder
            label="A name, or what it is about"
            picked={picked}
            onPick={(found) => (picked.has(found.id) ? removeFromTray([trayKey("artifact", found.id)]) : void addToTray([foundItem(found)]))}
            onPickAll={(found) => void addToTray(found.map(foundItem))}
          />
        ) : (
          <ul className="spectra-thin-scrollbar">
            {rows.map(({ item, place }) => {
              const { glyph, color, label } = trayGlyph(item);
              return (
                <li key={item.key} className="tray-row">
                  <Icon name={glyph} size={16} className="shrink-0" style={{ color }} />
                  <span className="min-w-0 flex-1 truncate">{item.title}</span>
                  <span className="tray-row-place">{place ?? label}</span>
                  <button type="button" aria-label={`Take out ${item.title}`} title="Take out" onClick={() => removeFromTray([item.key])}>
                    <Icon name="close" size={12} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <button type="button" className="tray-add" onClick={() => setAdding((now) => !now)}>
          <Icon name={adding ? "chevronLeft" : "add"} size={14} />
          {adding ? "Back to what is picked" : "Find more"}
        </button>
      </PopoverContent>
    </Popover>
  );
}

const above = (event: MouseEvent<HTMLElement>) => {
  const box = event.currentTarget.getBoundingClientRect();
  return { x: box.left, y: box.top - 8 };
};

function TrayButton({ action, waiting }: { action: TrayAction; waiting: boolean }) {
  const cannot = waiting ? undefined : action.cannot;
  return (
    <button type="button" className="tray-button" aria-disabled={Boolean(cannot) || undefined} disabled={waiting && Boolean(action.cannot)} title={cannot} onClick={(event) => action.run(above(event))}>
      <Icon name={action.icon} size={15} />
      {action.label}
    </button>
  );
}

function TrayMenuItem({ action, at }: { action: TrayAction; at?: { x: number; y: number } }) {
  const spot = useRef<HTMLDivElement>(null);
  return (
    <DropdownMenuItem
      ref={spot}
      disabled={Boolean(action.cannot)}
      title={action.cannot}
      className={action.danger ? "text-[var(--danger)] data-[highlighted]:text-[var(--danger)]" : undefined}
      onSelect={() => {
        const box = spot.current?.getBoundingClientRect();
        action.run(at ?? { x: box?.left ?? 0, y: box?.top ?? 0 });
      }}
    >
      <Icon name={action.icon} size={14} className={action.danger ? undefined : "text-[var(--text-tertiary)]"} />
      {action.label}
    </DropdownMenuItem>
  );
}

function TrayMore({ actions, groups = MORE, artifacts }: { actions: Record<TrayActionId, TrayAction | null>; groups?: typeof MORE; artifacts: readonly SetWork[] }) {
  return groups.map((group, index) => (
    <div key={group[0]}>
      {index ? <DropdownMenuSeparator /> : artifacts.length ? <AddToWorkMenu artifacts={artifacts} /> : null}
      {group.map((id) => (actions[id] ? <TrayMenuItem key={id} action={actions[id]} /> : null))}
    </div>
  ));
}
