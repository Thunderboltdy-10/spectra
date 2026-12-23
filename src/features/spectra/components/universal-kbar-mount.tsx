"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { COMMAND_HANDOFF_EVENT, readCommandHandoff, type CommandHandoff } from "../desktop/command-handoff";
import { spectraBus } from "../events";
import { readyPart, usePartHere } from "../shell/ready-part";
import type { KBarRequest } from "./universal-kbar";

const UniversalKBar = readyPart<{ asked?: KBarRequest }>(() => import("./universal-kbar").then((module) => module.UniversalKBar), () => null);

/**
 * The command bar knows every command, so it is read once the page has
 * settled. Until then this listens for it: the shortcut, a page's button and
 * a command from the desktop overlay open it as soon as it is here.
 */
export function UniversalKBarMount() {
  const [asked, setAsked] = useState<KBarRequest | undefined>();
  const arrived = readCommandHandoff(new URLSearchParams(useSearchParams().toString())) !== null;
  const here = usePartHere(UniversalKBar, asked !== undefined || arrived);

  useEffect(() => {
    if (here) return;
    const onShortcut = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey) || event.altKey) return;
      event.preventDefault();
      setAsked({});
    };
    const onHandoff = (event: Event) => {
      const handoff = (event as CustomEvent<CommandHandoff | undefined>).detail;
      if (handoff && typeof handoff.commandId === "string") setAsked({ handoff });
    };
    const letGo = spectraBus.on("shell.openCommandBar", (request) => setAsked({ only: request?.only }));
    window.addEventListener("keydown", onShortcut);
    window.addEventListener(COMMAND_HANDOFF_EVENT, onHandoff);
    return () => {
      letGo();
      window.removeEventListener("keydown", onShortcut);
      window.removeEventListener(COMMAND_HANDOFF_EVENT, onHandoff);
    };
  }, [here]);

  return here ? <UniversalKBar asked={asked} /> : null;
}
