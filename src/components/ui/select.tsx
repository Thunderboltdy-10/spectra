"use client";

import * as React from "react";
import { layerContainer } from "./layer-root";
import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown } from "@/components/icons/glyph-icons";
import { cn } from "@/lib/utils";
import { clearOfIsland, LAYER_CLASS, type SpectraLayer } from "./layers";
import { useFloatingLayer } from "./layer-context";
import { useHandOpen } from "./hand-open";
import { createPortal } from "react-dom";

/**
 * Spectra's one Select. Replaces every native `<select>`: an OS dropdown cannot
 * match the product's menu grammar, hover, focus ring or radius scale.
 *
 * Prefer `SelectField` — it is a 1:1 mechanical replacement for a native
 * `<select>` plus its `<option>` list. The parts below are exported for the
 * rare case that needs groups, separators or custom item rendering.
 */

/** Opened by Spectra's cursor: the primitive's own list would hold the page, so the same list is drawn without it. */
type HandList = { value: string; trigger: HTMLElement | null };
const HandListContext = React.createContext<HandList | null>(null);
const HandTriggerContext = React.createContext<((element: HTMLElement | null) => void) | null>(null);
const InHandList = React.createContext<string | null>(null);

function Select({ children, open, defaultOpen, onOpenChange, ...props }: React.ComponentProps<typeof SelectPrimitive.Root>) {
  const { byHand, ...state } = useHandOpen({ open, defaultOpen, onOpenChange });
  const [trigger, setTrigger] = React.useState<HTMLElement | null>(null);
  const value = String(props.value ?? props.defaultValue ?? "");
  const list = React.useMemo(() => (byHand && state.open ? { value, trigger } : null), [byHand, state.open, trigger, value]);
  return (
    <SelectPrimitive.Root {...props} open={byHand ? false : state.open} onOpenChange={state.onOpenChange}>
      <HandTriggerContext.Provider value={setTrigger}>
        <HandListContext.Provider value={list}>{children}</HandListContext.Provider>
      </HandTriggerContext.Provider>
    </SelectPrimitive.Root>
  );
}
const SelectGroup = SelectPrimitive.Group;
const SelectValue = SelectPrimitive.Value;

/** Trigger heights match the three real densities in the product. */
const triggerSizes = {
  sm: "h-8 px-2.5 text-caption",
  md: "h-9 px-3 text-ui",
  lg: "h-10 px-3 text-ui",
} as const;

export type SelectSize = keyof typeof triggerSizes;

const SelectTrigger = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger> & {
    size?: SelectSize;
  }
>(({ className, children, size = "md", ...props }, ref) => {
  const note = React.useContext(HandTriggerContext);
  const byHand = React.useContext(HandListContext) !== null;
  const setRefs = React.useCallback(
    (node: HTMLButtonElement | null) => {
      note?.(node);
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [note, ref],
  );
  return (
  <SelectPrimitive.Trigger
    ref={setRefs}
    className={cn(
      // No box: the same words-and-glyph treatment as the buttons around it.
      "flex min-w-0 items-center justify-between gap-2 rounded-control bg-transparent font-medium text-[var(--text-primary)] outline-none transition-colors",
      // SelectValue must stay a direct child of Trigger. An extra span around
      // it makes Radix ItemText re-render until the tree blows the update cap
      // (sheet/slide pickers in a tight tab workbar were the first to hit it).
      "[&>[data-radix-select-value]]:min-w-0 [&>[data-radix-select-value]]:truncate [&>[data-radix-select-value]]:text-left",
      "hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]",
      "focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)]",
      // `--text-placeholder` and `--text-tertiary` both fail WCAG AA against
      // the page surface; placeholder text uses `--text-secondary` (4.9:1).
      "data-[placeholder]:font-normal data-[placeholder]:text-[var(--text-secondary)]",
      "disabled:cursor-not-allowed disabled:opacity-45",
      triggerSizes[size],
      className,
    )}
    {...props}
    {...(byHand ? { "data-state": "open" } : {})}
  >
    {children}
    <SelectPrimitive.Icon asChild>
      <ChevronDown
        aria-hidden="true"
        className="size-4 shrink-0 text-[var(--text-secondary)]"
      />
    </SelectPrimitive.Icon>
  </SelectPrimitive.Trigger>
  );
});
SelectTrigger.displayName = SelectPrimitive.Trigger.displayName;

const LIST =
  "relative max-h-72 overflow-hidden rounded-card border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-[var(--shadow-lg)] spectra-float";

/** The list as Spectra's cursor opens it: under its control, or over it when there is no room below. */
function DrawnList({ list, layer, className, children }: { list: HandList; layer: SpectraLayer; className?: string; children: React.ReactNode }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [at, setAt] = React.useState<React.CSSProperties>({ left: 0, top: 0, visibility: "hidden" });
  React.useLayoutEffect(() => {
    const from = list.trigger?.getBoundingClientRect();
    const own = ref.current;
    if (!from || !own) return;
    const edge = clearOfIsland(layer, 8);
    const foot = window.innerHeight - (typeof edge === "number" ? edge : (edge.bottom ?? 8));
    const height = own.offsetHeight;
    const below = from.bottom + 4 + height <= foot;
    setAt({
      minWidth: from.width,
      left: Math.max(8, Math.min(from.left, window.innerWidth - Math.max(from.width, own.offsetWidth) - 8)),
      top: below ? from.bottom + 4 : Math.max(8, from.top - 4 - height),
    });
  }, [layer, list.trigger]);
  return createPortal(
    <div ref={ref} role="listbox" inert data-hand-open="" data-state="open" className={cn(LIST, LAYER_CLASS[layer], className, "fixed")} style={at}>
      <div className="max-h-72 overflow-y-auto p-1.5">
        <InHandList.Provider value={list.value}>{children}</InHandList.Provider>
      </div>
    </div>,
    layerContainer()!,
  );
}

const SelectContent = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content> & {
    /** Stacking layer. Defaults to the host dialog/sheet's layer, else dropdown. */
    layer?: SpectraLayer;
  }
>(
  (
    {
      className,
      children,
      position = "popper",
      style,
      layer: explicitLayer,
      ...props
    },
    ref,
  ) => {
    const layer = useFloatingLayer(explicitLayer);
    const list = React.useContext(HandListContext);
    return (
      <>
      {list ? <DrawnList list={list} layer={layer} className={className}>{children}</DrawnList> : null}
      <SelectPrimitive.Portal container={layerContainer()}>
        <SelectPrimitive.Content
          ref={ref}
          position={position}
          sideOffset={4}
          collisionPadding={clearOfIsland(layer, 8)}
          className={cn(
            "relative max-h-72 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-card border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-[var(--shadow-lg)] spectra-float origin-[var(--radix-select-content-transform-origin)]",
            LAYER_CLASS[layer],
            className,
          )}
          style={{
            backgroundColor: "var(--bg-elevated)",
            borderColor: "var(--border-default)",
            ...style,
          }}
          {...props}
        >
          {/* The viewport must size to its content and scroll. Pinning it to
          `--radix-select-trigger-height` clamps the list to one row. */}
          <SelectPrimitive.Viewport className="max-h-72 overflow-y-auto p-1.5">
            {children}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
      </>
    );
  },
);
SelectContent.displayName = SelectPrimitive.Content.displayName;

const SelectItem = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item>
>(({ className, children, ...props }, ref) => {
  const chosen = React.useContext(InHandList);
  const look = cn(
    "relative flex w-full cursor-pointer select-none items-center rounded-chip py-2 pl-8 pr-3 text-ui outline-none data-[disabled]:pointer-events-none data-[highlighted]:bg-[var(--bg-hover)] data-[highlighted]:text-[var(--text-primary)] data-[disabled]:opacity-40",
    className,
  );
  if (chosen !== null)
    return (
      <div role="option" aria-selected={chosen === props.value} data-disabled={props.disabled ? "" : undefined} className={look}>
        <span className="absolute left-2.5 flex size-3.5 items-center justify-center">
          {chosen === props.value ? <Check className="size-3.5 text-[var(--text-primary)]" /> : null}
        </span>
        <span>{children}</span>
      </div>
    );
  return (
  <SelectPrimitive.Item ref={ref} className={look} {...props}>
    {/* Selection is text-primary, matching the product's one active-state
        treatment. A green check would read as a health signal. */}
    <span className="absolute left-2.5 flex size-3.5 items-center justify-center">
      <SelectPrimitive.ItemIndicator>
        <Check className="size-3.5 text-[var(--text-primary)]" />
      </SelectPrimitive.ItemIndicator>
    </span>
    <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
  </SelectPrimitive.Item>
  );
});
SelectItem.displayName = SelectPrimitive.Item.displayName;

const SelectLabel = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Label>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Label>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.Label
    ref={ref}
    className={cn(
      "px-2 py-1.5 text-micro font-semibold text-[var(--text-secondary)]",
      className,
    )}
    {...props}
  />
));
SelectLabel.displayName = SelectPrimitive.Label.displayName;

const SelectSeparator = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Separator>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.Separator
    ref={ref}
    className={cn("my-1 h-px bg-[var(--border-subtle)]", className)}
    {...props}
  />
));
SelectSeparator.displayName = SelectPrimitive.Separator.displayName;

export type SelectOption = {
  value: string;
  label: string;
  disabled?: boolean;
};

/**
 * The drop-in replacement for a native `<select>`.
 *
 * `<select value={v} onChange={(e) => set(e.target.value)}>` plus its options
 * becomes `<SelectField value={v} onChange={set} options={[…]} />`.
 *
 * Either `label` (rendered above the control) or `ariaLabel` is required, so a
 * converted control can never lose its accessible name.
 */
export function SelectField({
  label,
  ariaLabel,
  value,
  onChange,
  options,
  placeholder,
  size = "md",
  disabled,
  id,
  className,
  triggerClassName,
  contentClassName,
  layer,
}: {
  label?: string;
  ariaLabel?: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly SelectOption[];
  placeholder?: string;
  size?: SelectSize;
  disabled?: boolean;
  id?: string;
  className?: string;
  triggerClassName?: string;
  contentClassName?: string;
  /** Stacking layer for the opened list; "modal" when the field sits in one. */
  layer?: SpectraLayer;
}) {
  const uid = React.useId();
  const labelId = label ? `${uid}-label` : undefined;
  // Empty is a real state, and it belongs to the primitive rather than to each
  // call site: with nothing to choose, the control says so and cannot be
  // opened onto an empty menu.
  const empty = options.length === 0;
  const matched = options.some((option) => option.value === value);
  // Always controlled: an unmatched value is "" (Radix shows the placeholder),
  // never undefined, which would hand the choice to Radix's own state. An
  // action picker ("Link work…", "Add reminder…") keeps value="" and so
  // returns to its prompt after every pick instead of showing the last one.
  const resolvedValue = empty || !matched ? "" : value;

  const trigger = (
    <SelectTrigger
      id={id}
      size={size}
      disabled={disabled || empty}
      aria-labelledby={labelId}
      aria-label={labelId ? undefined : (ariaLabel ?? placeholder)}
      className={cn(label ? "w-full" : undefined, triggerClassName)}
    >
      <SelectValue
        placeholder={
          placeholder ?? (empty ? "Nothing to choose yet" : "Select")
        }
      />
    </SelectTrigger>
  );

  const control = (
    <Select
      value={resolvedValue}
      onValueChange={onChange}
      disabled={disabled || empty}
    >
      {trigger}
      <SelectContent className={contentClassName} layer={layer}>
        {options.map((option) => (
          <SelectItem
            key={option.value}
            value={option.value}
            disabled={option.disabled}
          >
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  if (!label)
    return className ? <div className={className}>{control}</div> : control;

  return (
    <div className={cn("block min-w-0", className)}>
      <span
        id={labelId}
        className="mb-1.5 block text-caption font-medium text-[var(--text-secondary)]"
      >
        {label}
      </span>
      {control}
    </div>
  );
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
};
