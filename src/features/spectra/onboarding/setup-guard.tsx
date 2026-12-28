"use client";

import type { ReactNode, SyntheticEvent } from "react";
import { refuseWhileHeld } from "../hooks/navigation-hold";

/*
 * What is in view while Setup has the app but isn't part of its step (08):
 * the rail and the row of tabs. They look and answer the pointer as they
 * always do; pressing one does nothing but say why.
 */

const refuse = (event: SyntheticEvent) => {
  event.preventDefault();
  event.stopPropagation();
};

export function SetupGuard({ on, children }: { on: boolean; children: ReactNode }) {
  if (!on) return <div className="contents">{children}</div>;
  return (
    <div
      className="contents"
      onPointerDownCapture={refuse}
      onDragStartCapture={refuse}
      onDoubleClickCapture={refuse}
      onContextMenuCapture={refuse}
      onClickCapture={(event) => {
        refuse(event);
        refuseWhileHeld();
      }}
      onKeyDownCapture={(event) => {
        if (event.key !== "Tab" && event.key !== "Shift") refuse(event);
        if (event.key === "Enter" || event.key === " ") refuseWhileHeld();
      }}
    >
      {children}
    </div>
  );
}
