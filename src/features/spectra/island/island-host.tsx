"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef } from "react";
import { useSpectraRun } from "../ai/use-spectra-run";
import { spectraBus } from "../events";
import type { SpectraCommandOutcome } from "../events/contracts";
import { prepareConversation } from "../components/conversation-part";
import { whenSettled } from "../shell/ready-part";
import { useProvideIslandEngine } from "./engine";
import { Island } from "./island";
import { useSideThread } from "./side-thread";
import { HOME_PATH } from "../chat/home-routes";
import { useSetupScene } from "../onboarding/setup-scene";

const LetIn = dynamic(() => import("../code/projects/afar/let-in").then((part) => part.LetIn), { ssr: false });
const ConfirmComputer = dynamic(() => import("../code/projects/github/confirm-computer").then((part) => part.ConfirmComputer), { ssr: false });

/** Pages that lend the island their own run engine (they show the runs they start): Home's conversation among them. */
const ROUTES_WITH_OWN_ENGINE = [HOME_PATH, "/workspace", "/library", "/code"];
/** The shelf lends one; an agent's own page does not, so the general engine stays there. */
const EXACT_ROUTES_WITH_OWN_ENGINE = ["/agents"];

function ownsEngine(pathname: string) {
  return EXACT_ROUTES_WITH_OWN_ENGINE.includes(pathname) || ROUTES_WITH_OWN_ENGINE.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/**
 * The island on every signed-in page, with the general run engine. Pages
 * that own an engine lend theirs over it while they are mounted; everywhere
 * else this one sends, answers and stops. A run it starts arrives as a tab.
 */
export function IslandHost() {
  const pathname = usePathname();
  useEffect(() => whenSettled(prepareConversation), []);
  const practising = useSetupScene().on;
  const general = practising || !ownsEngine(pathname);
  const engine = useSpectraRun({
    surface: "chat",
    currentView: pathname,
    observeDurableRuns: general,
    onOpenArtifact: async (workId) => {
      await spectraBus.command("work.open", { workId, surface: "panel" });
    },
  });

  const side = useSideThread();
  const focus = general ? side.thread : null;
  const letGo = useRef(side.letGo);
  letGo.current = side.letGo;

  useEffect(() => {
    if (!general) return;
    return spectraBus.handle("run.stopRequested", async ({ runId }) => {
      if (runId && engine.activeRunId && engine.activeRunId !== runId) return;
      await engine.stop(runId);
      return { status: "completed", message: "Stop requested. Committed work remains available." } satisfies SpectraCommandOutcome;
    });
  }, [general, engine]);

  useProvideIslandEngine(
    useMemo(
      () => ({
        engine,
        focus,
        startNewThread: focus ? () => letGo.current() : undefined,
      }),
      [engine, focus],
    ),
    { fallback: true },
  );
  return (
    <>
      <Island />
      <LetIn />
      <ConfirmComputer />
    </>
  );
}
