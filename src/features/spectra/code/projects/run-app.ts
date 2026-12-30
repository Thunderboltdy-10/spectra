"use client";

import { useCallback, useState } from "react";
import { toast } from "@/components/ui/toast";
import { askWork, type CodeAbout, type CodeApp } from "./protocol";
import { NotLetIn } from "./afar/letting-in";
import { sentence, type AComputer, type CodeCard } from "./use-code";

/** What a button for a project's app says and does. */
export type Running = {
  /** It can be started: its files, or the person, say how. */
  startable: boolean;
  about: CodeAbout | null;
  app: CodeApp | null;
  live: boolean;
  busy: boolean;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  /** The other computer it runs on, or null for this one. */
  computer: AComputer | null;
  projectId: string | null;
};

export const isLive = (app: CodeApp | null) => app?.state === "starting" || app?.state === "running" || app?.state === "window";

/** Where it shows, without the part everyone knows. */
export const placeOfApp = (app: CodeApp) => app.address?.replace(/^https?:\/\//, "").replace(/\/$/, "") ?? null;

export function appWords(app: CodeApp | null): string | null {
  if (!app) return null;
  if (app.state === "starting") return "Starting";
  if (app.state === "running") return `Running at ${placeOfApp(app)}`;
  if (app.state === "window") return "Running in its own window";
  return app.state === "failed" ? "It stopped with a problem" : "It finished";
}

export function useRunApp(card: Pick<CodeCard, "projectId" | "about" | "app" | "start" | "computer">): Running {
  const [busy, setBusy] = useState(false);
  const { projectId, about, app, start: set } = card;
  const act = useCallback(async (failed: string, what: () => Promise<unknown>) => {
    setBusy(true);
    await what().catch((error: unknown) => (error instanceof NotLetIn ? undefined : toast.error(failed, { description: sentence(error) })));
    setBusy(false);
  }, []);
  const start = useCallback(() => act("It couldn’t start", async () => (projectId ? askWork("start-app", { projectId, ...(set ? { command: set } : {}) }) : undefined)), [act, projectId, set]);
  const stop = useCallback(() => act("It couldn’t be stopped", async () => (projectId ? askWork("stop-app", { projectId }) : undefined)), [act, projectId]);
  return { startable: Boolean(projectId && (set || about?.start || about?.page !== undefined && about?.page !== null)), about, app, live: isLive(app), busy, start, stop, computer: card.computer ?? null, projectId };
}
