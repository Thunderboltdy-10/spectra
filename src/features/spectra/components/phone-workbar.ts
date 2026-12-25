"use client";

import { createContext, type RefObject } from "react";

/**
 * The foot of the screen, where an editor's tools stand on a phone (SHELL.md,
 * "On a phone"): under the thumb, and above the keyboard while writing. Null
 * wherever the workbar stays over its work.
 */
export const PhoneWorkbarSlot = createContext<HTMLElement | null>(null);

/**
 * What opens the contents of the work in hand (its slides, questions, cards,
 * files) as a sheet: the contents rail leaves it here, and the picker in the
 * bar calls it. Without a rail the picker shows its own list.
 */
export const PhoneContents = createContext<RefObject<(() => void) | null> | null>(null);
