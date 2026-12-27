"use client";

import { createContext, useContext } from "react";
import type { Os } from "../outside/os";
import { Apple, Windows } from "./marks";

/* Which computer the page is shown on: theirs, or the other one if they pick it. */

export const OPTIONS = [
  { id: "mac" as Os, name: "Mac", mark: <Apple size={17} /> },
  { id: "windows" as Os, name: "Windows", mark: <Windows size={15} /> },
];

type Which = {
  os: Os;
  /** The page is open on a phone or a tablet, which Spectra for desktop is not for. */
  away: boolean;
  choose: (os: Os) => void;
  /** Has the place Spectra is downloaded put in before it is near. */
  ready: () => void;
};
export const WhichContext = createContext<Which | null>(null);
export const useWhich = () => useContext(WhichContext)!;

/** The keys that bring Spectra up, as each keyboard names them. */
export const KEYS: Record<Os, [string, string]> = { mac: ["control", "space"], windows: ["Ctrl", "Space"] };
/** A file is looked for in one of these. */
export const FILES_APP: Record<Os, string> = { mac: "Finder", windows: "File Explorer" };
