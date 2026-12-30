"use client";

import { createElement, type MouseEvent, type ReactNode } from "react";
import { toast as sonner } from "sonner";
import { Loader2 } from "@/components/icons/glyph-icons";

/*
 * A short word to the user, in the toaster at the right of the screen
 * (providers.tsx). The island only lights in the colour of what happened;
 * the words themselves are always here.
 */

export type ToastTone = "success" | "error" | "warning" | "info" | "loading";

export type ToastAction = {
  label: ReactNode;
  /** Prevent the event's default to keep the word up (a retry that may fail again). */
  onClick: (event: MouseEvent<HTMLButtonElement>) => void | Promise<void>;
};

export type ToastOptions = {
  /** The same id updates the word already shown. */
  id?: string | number;
  description?: ReactNode;
  action?: ToastAction;
  /** In milliseconds; `Infinity` keeps it until dismissed. */
  duration?: number;
  closeButton?: boolean;
  onDismiss?: () => void;
};

/** A word with something to do (Undo, Retry, Open) stays long enough to reach it; hovering holds it (sonner). */
const WITH_ACTION_MS = 8_000;

/* Sonner gives a word of its own "loading" kind no close button, no swipe and no end, whatever it is told. So one
   that is still going is a plain word with this beside it, and goes away like any other. */
const GOING = createElement(Loader2, { className: "size-4 animate-spin motion-reduce:animate-none", "aria-hidden": true });

/** The newest word said to whoever was here before (`forget`). */
let forgotten = 0;
let newest = 0;

function say(tone: ToastTone, message: ReactNode, given?: ToastOptions): string | number {
  // How something went that was begun by the account before this one is not for whoever is here now.
  if (typeof given?.id === "number" && given.id <= forgotten) return given.id;
  const duration = given?.duration ?? (tone === "loading" ? Infinity : given?.action ? WITH_ACTION_MS : undefined);
  const options: Parameters<typeof sonner.message>[1] = { ...given, ...(duration === undefined ? {} : { duration }) };
  if (tone === "loading") options.icon = GOING;
  // An update keeps what the word before it had, unless it is told otherwise.
  else if (given?.id !== undefined) Object.assign(options, { icon: undefined, duration });
  const id = Object.keys(options).length ? show(tone, message, options) : show(tone, message);
  if (typeof id === "number") newest = Math.max(newest, id);
  return id;
}

function show(tone: ToastTone, ...args: Parameters<typeof sonner.message>): string | number {
  if (tone === "success") return sonner.success(...args);
  if (tone === "error") return sonner.error(...args);
  if (tone === "warning") return sonner.warning(...args);
  return sonner.message(...args);
}

export const toast = Object.assign((message: ReactNode, options?: ToastOptions) => say("info", message, options), {
  success: (message: ReactNode, options?: ToastOptions) => say("success", message, options),
  error: (message: ReactNode, options?: ToastOptions) => say("error", message, options),
  warning: (message: ReactNode, options?: ToastOptions) => say("warning", message, options),
  info: (message: ReactNode, options?: ToastOptions) => say("info", message, options),
  /** Something still going: a spinner until the same id says how it ended. */
  loading: (message: ReactNode, options?: ToastOptions) => say("loading", message, options),
  message: (message: ReactNode, options?: ToastOptions) => say("info", message, options),
  dismiss: (id?: string | number) => sonner.dismiss(id),
  /** Another account, or none, is here now: every word goes, and what is still under way says no more. */
  forget: () => {
    forgotten = newest;
    sonner.dismiss();
  },
  /** A whole surface of its own. */
  custom: sonner.custom,
});
