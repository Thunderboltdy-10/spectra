"use client";

import { Check, ChevronLeft, Pipette, Plus, X } from "@/components/icons/glyph-icons";
import {
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

/*
 * Spectra's one way of choosing a colour. Every place that offers colours shows
 * a few good ones, the person's own, and a picker for any other.
 */

/* ---- The colours a person mixed themselves, kept on this device ---------- */

const OWN_KEY = "spectra:own-colours:v1";
const MOST_OWN = 12;
const NONE: readonly string[] = [];
let own: readonly string[] | null = null;
const watchers = new Set<() => void>();

function readOwn(): readonly string[] {
  if (own) return own;
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(OWN_KEY) ?? "[]");
    own = Array.isArray(stored) ? stored.filter((entry): entry is string => typeof entry === "string" && /^#[0-9a-f]{6}$/i.test(entry)).slice(0, MOST_OWN) : NONE;
  } catch {
    own = NONE;
  }
  return own;
}

function keepOwn(next: readonly string[]) {
  own = next.slice(0, MOST_OWN);
  try {
    window.localStorage.setItem(OWN_KEY, JSON.stringify(own));
  } catch {
    // A browser that keeps nothing still has them until the page closes.
  }
  for (const watcher of watchers) watcher();
}

/** A colour mixed once and no longer wanted leaves the person's own. */
function forgetOwn(color: string) {
  keepOwn(readOwn().filter((entry) => entry !== color));
}

function useOwnColors() {
  return useSyncExternalStore(
    (watcher) => {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    readOwn,
    () => NONE,
  );
}

/* ---- Colour arithmetic ---------------------------------------------------- */

type Hsv = { h: number; s: number; v: number };

function hexOf({ h, s, v }: Hsv) {
  const channel = (n: number) => {
    const k = (n + h / 60) % 6;
    const value = v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
    return Math.round(value * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${channel(5)}${channel(3)}${channel(1)}`;
}

function hsvOf(hex: string): Hsv {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
  const v = Math.max(r, g, b);
  const c = v - Math.min(r, g, b);
  const h = c === 0 ? 0 : v === r ? ((g - b) / c) % 6 : v === g ? (b - r) / c + 2 : (r - g) / c + 4;
  return { h: (h * 60 + 360) % 360, s: v === 0 ? 0 : c / v, v };
}

/** `#abc`, `abcdef` or `#abcdef` as the six-digit form, else nothing. */
export function normalHex(value: string): string | undefined {
  const clean = value.trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{3}$/.test(clean)) return `#${[...clean].map((digit) => digit + digit).join("")}`;
  return /^[0-9a-f]{6}$/.test(clean) ? `#${clean}` : undefined;
}

/** A token or a named colour as the hex it draws, for the picker to start from. */
function drawnHex(value: string | undefined): string {
  const direct = value ? normalHex(value) : undefined;
  if (direct || !value || typeof document === "undefined" || value === "transparent") return direct ?? "#2f5fb3";
  const probe = document.createElement("i");
  probe.style.color = value;
  document.body.append(probe);
  const [r, g, b] = /rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)/.exec(getComputedStyle(probe).color)?.slice(1).map(Number) ?? [];
  probe.remove();
  return r === undefined || g === undefined || b === undefined
    ? "#2f5fb3"
    : `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

const inkOn = (hex: string) => (hsvOf(hex).v > 0.72 && hsvOf(hex).s < 0.65 ? "#1c1b19" : "#ffffff");

/* ---- The picker ----------------------------------------------------------- */

type EyeDropperCtor = new () => { open: () => Promise<{ sRGBHex: string }> };

export function ColorMixer({
  value,
  onUse,
  onBack,
  useLabel = "Use",
}: {
  value?: string;
  onUse: (color: string) => void;
  onBack?: () => void;
  useLabel?: string;
}) {
  const [start] = useState(() => drawnHex(value));
  const [hsv, setHsv] = useState(() => hsvOf(start));
  const [typed, setTyped] = useState<string>();
  const areaRef = useRef<HTMLDivElement>(null);
  const hexId = useId();
  const hex = hexOf(hsv);
  const pick = (next: Partial<Hsv>) => {
    setTyped(undefined);
    setHsv((current) => ({ ...current, ...next }));
  };
  const use = () => {
    const chosen = typed === undefined ? hex : (normalHex(typed) ?? hex);
    keepOwn([chosen, ...readOwn().filter((entry) => entry !== chosen)]);
    onUse(chosen);
  };
  const follow = (event: ReactPointerEvent<HTMLDivElement>) => {
    const box = areaRef.current!.getBoundingClientRect();
    const clamp = (part: number) => Math.min(1, Math.max(0, part));
    pick({ s: clamp((event.clientX - box.left) / box.width), v: clamp(1 - (event.clientY - box.top) / box.height) });
  };
  const nudge = (event: KeyboardEvent) => {
    const step = event.shiftKey ? 0.1 : 0.02;
    const move: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    const by = move[event.key];
    if (!by) return;
    event.preventDefault();
    pick({ s: Math.min(1, Math.max(0, hsv.s + by[0])), v: Math.min(1, Math.max(0, hsv.v + by[1])) });
  };
  const Dropper = typeof window === "undefined" ? undefined : (window as { EyeDropper?: EyeDropperCtor }).EyeDropper;
  return (
    <div className="color-mixer" style={{ "--mix": hex, "--mix-hue": `hsl(${hsv.h} 100% 50%)`, "--mix-ink": inkOn(hex) } as CSSProperties}>
      <div
        ref={areaRef}
        className="color-mixer-area"
        role="slider"
        tabIndex={0}
        aria-label="Shade"
        aria-valuenow={Math.round(hsv.v * 100)}
        aria-valuetext={`${Math.round(hsv.s * 100)}% strong, ${Math.round(hsv.v * 100)}% bright`}
        onKeyDown={nudge}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          follow(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) follow(event);
        }}
      >
        <i style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }} />
      </div>
      <input
        type="range"
        className="color-mixer-hue"
        aria-label="Hue"
        min={0}
        max={359}
        value={Math.round(hsv.h)}
        onChange={(event) => pick({ h: Number(event.target.value) })}
      />
      <div className="color-mixer-foot">
        {onBack ? (
          <button type="button" className="color-mixer-icon" aria-label="Back to the colours" title="Back to the colours" onClick={onBack}>
            <ChevronLeft className="size-4" />
          </button>
        ) : null}
        <label htmlFor={hexId} className="sr-only">
          Colour code
        </label>
        <input
          id={hexId}
          className="color-mixer-hex"
          spellCheck={false}
          autoComplete="off"
          value={typed ?? hex}
          aria-invalid={typed !== undefined && !normalHex(typed)}
          onChange={(event) => {
            setTyped(event.target.value);
            const next = normalHex(event.target.value);
            if (next) setHsv(hsvOf(next));
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            use();
          }}
        />
        {Dropper ? (
          <button
            type="button"
            className="color-mixer-icon"
            aria-label="Pick a colour from the screen"
            title="Pick a colour from the screen"
            onClick={() =>
              void new Dropper()
                .open()
                .then(({ sRGBHex }) => {
                  const next = normalHex(sRGBHex);
                  if (next) pick(hsvOf(next));
                })
                .catch(() => undefined)
            }
          >
            <Pipette className="size-4" />
          </button>
        ) : null}
        <button type="button" className="color-mixer-use" onClick={use}>
          {useLabel}
        </button>
      </div>
    </div>
  );
}

/* ---- The palette ---------------------------------------------------------- */

export function ColorPalette({
  value,
  swatches,
  names,
  clearLabel,
  onPick,
  onClear,
}: {
  value?: string | null;
  swatches: readonly string[];
  /** What each colour is called; its code otherwise. */
  names?: Readonly<Record<string, string>>;
  /** Offers no colour at all, under this name. */
  clearLabel?: string;
  onPick: (color: string) => void;
  onClear?: () => void;
}) {
  const [mixing, setMixing] = useState(false);
  const mine = useOwnColors();
  const current = value?.toLowerCase();
  if (mixing) return <ColorMixer value={value ?? undefined} onBack={() => setMixing(false)} onUse={onPick} />;
  const offered = new Set(swatches.map((swatch) => swatch.toLowerCase()));
  const others = [...new Set([...(current && normalHex(current) && !offered.has(current) ? [current] : []), ...mine])].filter((entry) => !offered.has(entry));
  const dot = (swatch: string) => {
    const chosen = swatch.toLowerCase() === current;
    const name = names?.[swatch] ?? (swatch === "transparent" ? "No colour" : swatch.startsWith("var(") ? "Plain" : swatch);
    return (
      <button
        key={swatch}
        type="button"
        role="option"
        aria-selected={chosen}
        aria-label={name}
        title={name}
        data-none={swatch === "transparent" || undefined}
        className="color-dot"
        style={{ "--dot": swatch } as CSSProperties}
        onClick={() => onPick(swatch)}
      >
        {chosen ? <Check className="size-3.5" strokeWidth={3} style={{ color: inkOn(drawnHex(swatch)) }} /> : null}
      </button>
    );
  };
  return (
    <div className="color-palette">
      {clearLabel ? (
        <button type="button" role="option" aria-selected={!value} className="color-palette-clear" onClick={() => onClear?.()}>
          <i className="color-dot" data-none="" aria-hidden="true" />
          {clearLabel}
          {!value ? <Check className="ml-auto size-3.5" /> : null}
        </button>
      ) : null}
      <div className="color-palette-dots">{swatches.map(dot)}</div>
      <div className="color-palette-own">
        <span>Your colours</span>
        <div className="color-palette-dots">
          <button type="button" className="color-dot color-dot-new" aria-label="Mix a colour" title="Mix a colour" onClick={() => setMixing(true)}>
            <Plus className="size-3.5" strokeWidth={2.5} />
          </button>
          {others.slice(0, MOST_OWN).map((swatch) =>
            // The colour in use stays; any other of the person's own can go.
            swatch === current || !mine.includes(swatch) ? (
              dot(swatch)
            ) : (
              <span
                key={swatch}
                className="color-own"
                onContextMenu={(event) => {
                  event.preventDefault();
                  forgetOwn(swatch);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Delete" && event.key !== "Backspace") return;
                  event.preventDefault();
                  forgetOwn(swatch);
                }}
              >
                {dot(swatch)}
                <button
                  type="button"
                  className="color-own-remove"
                  aria-label={`Remove ${swatch} from your colours`}
                  title="Remove from your colours"
                  onClick={() => forgetOwn(swatch)}
                >
                  <X className="size-2.5" strokeWidth={3} />
                </button>
              </span>
            ),
          )}
        </div>
      </div>
    </div>
  );
}

/** A colour as a field: its well shows it, and opens the colours. */
export function ColorField({
  value,
  swatches,
  names,
  clearLabel,
  label,
  disabled,
  className,
  children,
  onPick,
  onClear,
}: {
  value?: string | null;
  swatches: readonly string[];
  names?: Readonly<Record<string, string>>;
  clearLabel?: string;
  label: string;
  disabled?: boolean;
  className?: string;
  /** The well's own drawing, in place of the plain one. */
  children?: ReactNode;
  onPick: (color: string) => void;
  onClear?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={cn(children ? undefined : "color-field", className)} disabled={disabled} aria-label={label} title={label}>
          {children ?? <i className="color-dot" data-none={!value || value === "transparent" ? "" : undefined} style={value ? ({ "--dot": value } as CSSProperties) : undefined} />}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label={label} className="color-popover">
        <ColorPalette
          value={value}
          swatches={swatches}
          names={names}
          clearLabel={clearLabel}
          onPick={(color) => {
            setOpen(false);
            onPick(color);
          }}
          onClear={() => {
            setOpen(false);
            onClear?.();
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
