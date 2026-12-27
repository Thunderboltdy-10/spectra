"use client";

import { createContext, useContext } from "react";
import { APPS, AppMark, type AppId } from "./chat";

/* Which of the two the page is shown in. Everything but adding it follows this. */

export const ORDER: AppId[] = ["chatgpt", "claude"];
export const otherOf = (app: AppId): AppId => (app === "chatgpt" ? "claude" : "chatgpt");
export const OPTIONS = ORDER.map((id) => ({ id, name: APPS[id].name, mark: <AppMark app={id} size={18} /> }));

type Chosen = {
  app: AppId;
  /** Those that were read to the end. */
  seen: AppId[];
  choose: (app: AppId) => void;
  /** The page again from its top in this one, whose window (`from`) goes up there. */
  again: (app: AppId, from: HTMLElement) => void;
};
export const ChosenContext = createContext<Chosen | null>(null);
export const useChosen = () => useContext(ChosenContext)!;
