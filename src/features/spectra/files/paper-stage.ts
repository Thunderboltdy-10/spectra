"use client";

import { createContext, type ReactNode } from "react";

/**
 * How an embed is drawn where a work is drawn for paper: already read, whole,
 * with no bar and nothing to press. Null on screen, where an embed is alive
 * and fetches itself.
 */
export const PaperEmbedSlot = createContext<((embedId: string, box?: { width: number; height: number; semanticLabel?: string }) => ReactNode) | null>(null);
