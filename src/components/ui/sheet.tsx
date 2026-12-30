"use client";

import { IslandMark } from "./island-marks";
import { layerContainer } from "./layer-root";
import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Icon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { LAYER_CLASS, type SpectraLayer } from "./layers";
import { HostLayer, useFocusReturn } from "./layer-context";
import { HAND_CONTENT, HandOpenProvider, useHandOpen, useOpenedByHand } from "./hand-open";

/**
 * Spectra's edge panel for content that must remain reachable when an inline
 * rail no longer fits. It shares Dialog's focus trap, Escape behavior, overlay,
 * accessible close control, and named layer contract.
 */
function Sheet({ children, modal, ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
  const { byHand, ...state } = useHandOpen(props);
  return (
    <DialogPrimitive.Root modal={byHand ? false : modal} {...state}>
      <HandOpenProvider value={byHand}>{children}</HandOpenProvider>
    </DialogPrimitive.Root>
  );
}
const SheetTrigger = DialogPrimitive.Trigger;
const SheetClose = DialogPrimitive.Close;

const SheetContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
    layer?: SpectraLayer;
  }
>(
  (
    {
      className,
      children,
      layer = "modal",
      onOpenAutoFocus,
      onCloseAutoFocus,
      ...props
    },
    ref,
  ) => {
    const focusReturn = useFocusReturn(onOpenAutoFocus, onCloseAutoFocus);
    const byHand = useOpenedByHand();
    return (
      <DialogPrimitive.Portal container={layerContainer()}>
        <DialogPrimitive.Overlay
          className={cn(
            "spectra-veil fixed inset-0 bg-[var(--bg-overlay)] xl:hidden",
            LAYER_CLASS[layer],
          )}
        />
        <DialogPrimitive.Content
          ref={ref}
          className={cn(
            "spectra-sheet fixed inset-y-0 right-0 flex h-dvh w-[min(380px,calc(100vw-24px))] flex-col overflow-hidden border-l border-[var(--border-default)] bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-[var(--shadow-lg)] outline-none xl:hidden",
            LAYER_CLASS[layer],
            className,
          )}
          aria-modal={byHand ? undefined : "true"}
          {...props}
          {...focusReturn}
          {...(byHand ? HAND_CONTENT : {})}
        >
          {byHand ? null : <IslandMark kind="inert" />}
          <HostLayer layer={layer}>{children}</HostLayer>
          <DialogPrimitive.Close
            aria-label="Close panel"
            className="touch-target absolute right-3 top-3 grid size-8 place-items-center rounded-control text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)]"
          >
            <Icon name="close" size={16} aria-hidden="true" />
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    );
  },
);
SheetContent.displayName = "SheetContent";

const SheetTitle = DialogPrimitive.Title;
const SheetDescription = DialogPrimitive.Description;

export {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
};
