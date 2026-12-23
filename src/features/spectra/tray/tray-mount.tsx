"use client";

import { usePanes } from "../panes/pane-store";
import { readyPart, usePartHere } from "../shell/ready-part";
import { useTray } from "./tray-store";

const TrayDock = readyPart<{ dragging: boolean }>(() => import("./tray").then((module) => module.TrayDock), () => null);

/** The tray shows itself while something is in it, or while something is dragged. */
export function Tray() {
  const count = useTray((state) => state.items.length);
  const dragging = useTray((state) => state.dragging);
  const tab = usePanes((state) => (state.drag?.seed.kind === "artifact" || state.drag?.seed.kind === "thread" ? state.drag.seed : null));
  const shown = count > 0 || dragging || Boolean(tab);
  const here = usePartHere(TrayDock, shown);
  return here && shown ? <TrayDock dragging={dragging || Boolean(tab)} /> : null;
}
