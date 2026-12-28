"use client";

import * as React from "react";
import { layerContainer } from "./layer-root";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useBackCloses } from "@/features/spectra/shell/phone";
import { cn } from "@/lib/utils";
import { IslandMark } from "./island-marks";
import { HostLayer } from "./layer-context";
import { LAYER_CLASS, type SpectraLayer } from "./layers";
import { useSheetDrag } from "./use-sheet-drag";

/*
 * What stands beside the page on a computer rises from the foot of a phone
 * (SHELL.md, "On a phone"): a page's panels, a work's panes, More. It is put
 * away by pulling it down, pressing the page over it, or the phone's Back.
 */
export function BottomSheet({
  open,
  onOpenChange,
  label,
  layer = "modal",
  tall = false,
  keepIsland = false,
  className,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Its accessible name. What it holds draws its own heading. */
  label: string;
  layer?: SpectraLayer;
  /** Takes the height it may have at once, for contents that change size while they are used. */
  tall?: boolean;
  /** The island stays reachable, for a sheet that is used with it. */
  keepIsland?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const close = React.useCallback(() => onOpenChange(false), [onOpenChange]);
  useBackCloses(open, close);
  const drag = useSheetDrag(close);
  const returnTo = React.useRef<HTMLElement | null>(null);
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal container={layerContainer()}>
        <DialogPrimitive.Overlay className={cn("spectra-veil fixed inset-0 bg-[var(--bg-overlay)]", LAYER_CLASS[layer])} />
        <DialogPrimitive.Content
          ref={drag}
          aria-describedby={undefined}
          aria-modal="true"
          data-bottom-sheet=""
          data-tall={tall || undefined}
          className={cn("bottom-sheet", LAYER_CLASS[layer], className)}
          onOpenAutoFocus={(event) => {
            const active = document.activeElement;
            returnTo.current = active instanceof HTMLElement && active !== document.body ? active : null;
            // The sheet itself takes the focus: a field in it would bring the keyboard up over it.
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // Something the sheet led to may already hold it, such as the field for a new thread.
            const active = document.activeElement;
            if (active && active !== document.body) return;
            if (returnTo.current?.isConnected) returnTo.current.focus({ preventScroll: true });
          }}
        >
          {keepIsland ? null : <IslandMark kind="hidden" />}
          <DialogPrimitive.Title className="sr-only">{label}</DialogPrimitive.Title>
          <button type="button" tabIndex={-1} aria-label={`Close ${label.toLowerCase()}`} data-sheet-grip="" className="bottom-sheet-grip" onClick={close}>
            <span aria-hidden />
          </button>
          <HostLayer layer={layer}>{children}</HostLayer>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
