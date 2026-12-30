"use client";

import { IslandMark } from "./island-marks";
import { layerContainer } from "./layer-root";
import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Icon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { LAYERS, LAYER_CLASS, type SpectraLayer } from "./layers";
import { HostLayer, useFocusReturn } from "./layer-context";
import { HAND_CONTENT, HandOpenProvider, useHandOpen, useOpenedByHand } from "./hand-open";
import { useBackCloses, usePhone } from "@/features/spectra/shell/phone";
import { useSheetDrag } from "./use-sheet-drag";

/**
 * Spectra's one dialog (CANON R16, ARCHITECTURE-PLATFORM §3).
 *
 * Three hand-rolled properties end here:
 *
 * 1. **One overlay.** Every modal surface wears the same ink veil
 *    (`--bg-overlay`); dialogs no longer negotiate their own scrim tint or
 *    blur the page beneath them.
 * 2. **One layer contract.** `layer` is the only way a floating surface
 *    takes a z-index, and it names one of the seven layers wired into
 *    `spectra-tokens.css` (`base < chrome < dropdown < panel < modal <
 *    composer-dock < toast`). Numeric z-index in feature code is lint-banned.
 * 3. **One accessibility floor.** Radix supplies the focus trap, Escape
 *    handling and portal; the close button always carries an accessible name
 *    (DS-4: unnamed icon buttons are the product's widest a11y hole).
 *
 * `modal` is the default layer. `composer-dock` is for capture surfaces that
 * must stay above the dock (the viewport context picker); `panel` for sheets.
 * Nothing else takes a new layer without editing the contract itself.
 */
export { LAYERS };
export type DialogLayer = SpectraLayer;

function Dialog({ children, modal, ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
  const { byHand, ...state } = useHandOpen(props);
  return (
    <DialogPrimitive.Root modal={byHand ? false : modal} {...state}>
      <HandOpenProvider value={byHand}>{children}</HandOpenProvider>
    </DialogPrimitive.Root>
  );
}
const DialogTrigger = DialogPrimitive.Trigger;
const DialogPortal = DialogPrimitive.Portal;
const DialogClose = DialogPrimitive.Close;

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay> & {
    layer?: DialogLayer;
  }
>(({ className, layer = "modal", ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      "spectra-veil fixed inset-0 bg-[var(--bg-overlay)]",
      LAYER_CLASS[layer],
      className,
    )}
    {...props}
  />
));
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

/** On a phone a dialog is a sheet: it is pulled down by its grip, or put away with the phone's Back. */
function SheetGrip() {
  const grip = React.useRef<HTMLButtonElement>(null);
  const leave = React.useCallback(() => grip.current?.click(), []);
  const drag = useSheetDrag(leave);
  useBackCloses(true, leave);
  React.useEffect(() => drag(grip.current?.closest<HTMLElement>("[data-dialog-sheet]") ?? null), [drag]);
  return (
    <DialogPrimitive.Close ref={grip} tabIndex={-1} aria-hidden data-sheet-grip="" className="dialog-sheet-grip">
      <span />
    </DialogPrimitive.Close>
  );
}

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
    layer?: DialogLayer;
    hideCloseButton?: boolean;
    overlayClassName?: string;
    /** Keeps the shape its class gives it on a phone, where a dialog is otherwise a sheet from the foot of the screen. */
    ownShape?: boolean;
  }
>(
  (
    {
      className,
      children,
      layer = "modal",
      hideCloseButton = false,
      overlayClassName,
      ownShape = false,
      onOpenAutoFocus,
      onCloseAutoFocus,
      ...props
    },
    ref,
  ) => {
    const focusReturn = useFocusReturn(onOpenAutoFocus, onCloseAutoFocus);
    const sheet = usePhone() && !ownShape;
    const byHand = useOpenedByHand();
    // A dialog forms from what opened it and parts where it was when it closes (LIFE.md).
    return (
      <DialogPortal container={layerContainer()}>
        <DialogOverlay layer={layer} className={overlayClassName} />
        <DialogPrimitive.Content
          ref={ref}
          className={cn(
            "spectra-float fixed left-1/2 top-1/2 grid grid-cols-[minmax(0,1fr)] max-h-[calc(100dvh-32px)] w-full max-w-lg overflow-y-auto overscroll-contain -translate-x-1/2 -translate-y-1/2 gap-4 rounded-surface border border-[var(--border-default)] bg-[var(--bg-elevated)] p-6 text-[var(--text-primary)] shadow-[var(--shadow-lg)]",
            LAYER_CLASS[layer],
            className,
          )}
          aria-modal={byHand ? undefined : "true"}
          {...(sheet ? { "data-dialog-sheet": "" } : {})}
          {...props}
          {...focusReturn}
          {...(byHand ? HAND_CONTENT : {})}
        >
          {byHand ? null : <IslandMark kind={layer === "modal" || sheet ? "hidden" : "inert"} />}
          {sheet && !byHand ? <SheetGrip /> : null}
          <HostLayer layer={layer}>{children}</HostLayer>
          {hideCloseButton ? null : (
            <DialogPrimitive.Close
              aria-label="Close dialog"
              className="touch-target absolute right-4 top-4 grid size-8 place-items-center rounded-control text-[var(--text-secondary)] outline-none transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)]"
            >
              <Icon name="close" size={16} aria-hidden="true" />
            </DialogPrimitive.Close>
          )}
        </DialogPrimitive.Content>
      </DialogPortal>
    );
  },
);
DialogContent.displayName = DialogPrimitive.Content.displayName;

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("flex flex-col gap-1.5 text-left", className)}
      {...props}
    />
  );
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("flex justify-end gap-2", className)} {...props} />;
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      className={cn(
        "text-heading font-semibold leading-tight text-[var(--text-primary)]",
        className,
      )}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      className={cn(
        "text-ui leading-5 text-[var(--text-secondary)]",
        className,
      )}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogTrigger,
  DialogPortal,
  DialogClose,
  DialogOverlay,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
