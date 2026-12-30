"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CodeAway } from "../protocol";
import { computer as reach } from "./computers";
import { askToBeLetIn, NotLetIn } from "./letting-in";
import { computerLineUrl, freshRelayTicket, keepTicketFresh, RELAY_PROTOCOL } from "../../../bridge/device-relay";

/*
 * Where a running app on another computer is seen from here. The hub gives it
 * an address of its own for as long as this page keeps the line
 * (scripts/agent-hub-apps.mjs), and with it a key that opens it once: a tab has it
 * in its address, a frame is handed it here when it asks. The app takes whatever
 * is sent to it, so that computer opens it only for a device that was let in.
 */

/** `outside`: this device isn't let in there. */
export type AppAddress = { is: "none" } | { is: "outside" } | { is: "opening" } | { is: "here"; address: string; key: string } | { is: "trouble"; said: string; again: boolean };

const RETRY_MS = [1_000, 3_000, 8_000];

export function useAppAddress(computer: string | null, projectId: string | null, on: boolean) {
  const [now, setNow] = useState<AppAddress>({ is: "none" });
  const [turn, setTurn] = useState(0);
  const socket = useRef<WebSocket | null>(null);
  /** The next address is for a tab that is open already, waiting for it. */
  const tab = useRef<Window | null>(null);
  useEffect(() => {
    if (!computer || !projectId || !on) return setNow({ is: "none" });
    let over = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopFresh = () => {};
    const trouble = (said: string, again = true) => {
      over = true;
      setNow({ is: "trouble", said, again });
    };
    const dial = async () => {
      setNow((before) => (before.is === "here" ? before : { is: "opening" }));
      const [ticket, seen] = await Promise.all([
        freshRelayTicket().catch(() => null),
        reach(computer).line.ask<{ pass?: string }>({ do: "see-app", projectId }, 30_000).catch((error: Error) => error),
      ]);
      if (over) return;
      if (seen instanceof Error && !(seen instanceof CodeAway)) return trouble(seen.message);
      if (!ticket || seen instanceof Error) return broke();
      if (!seen.pass) {
        over = true;
        return setNow({ is: "outside" });
      }
      const mine = (socket.current = new WebSocket(computerLineUrl(ticket, "app", computer, { project: projectId, pass: seen.pass }), [RELAY_PROTOCOL, ticket.ticket]));
      let up = false;
      mine.onmessage = ({ data }) => {
        if (over || socket.current !== mine) return;
        const said = JSON.parse(String(data)) as { is: string; address?: string; key?: string; said?: string };
        if (said.is === "no") return trouble(said.said || "The app can’t be shown here.");
        if (said.is !== "app" || !said.address || !said.key) return;
        if (tab.current) {
          tab.current.location.href = `${said.address}?key=${said.key}`;
          tab.current = null;
          return;
        }
        if (!up) stopFresh = keepTicketFresh(mine);
        up = true;
        tries = 0;
        setNow({ is: "here", address: said.address, key: said.key });
      };
      mine.onclose = ({ code }) => {
        stopFresh();
        if (over || socket.current !== mine) return;
        if (code === 4501) return trouble("Running apps can only be seen on the computer itself for now.", false);
        if (code === 4426) return trouble("Spectra on that computer needs an update first.", false);
        if (code === 4404 && !up) return trouble("That computer is off, or Spectra isn’t open on it.");
        broke();
      };
    };
    const broke = () => {
      const wait = RETRY_MS[tries];
      if (wait === undefined) return trouble("The connection to the app broke.");
      tries += 1;
      timer = setTimeout(() => void dial(), wait);
    };
    void dial();
    return () => {
      over = true;
      clearTimeout(timer);
      stopFresh();
      socket.current?.close();
      socket.current = null;
    };
  }, [computer, projectId, on, turn]);
  const again = useCallback(() => setTurn((times) => times + 1), []);
  const letIn = useCallback(() => {
    if (computer) void askToBeLetIn(computer, reach(computer).line).then(again, (error: unknown) => { if (!(error instanceof NotLetIn)) throw error; });
  }, [again, computer]);
  /** Opens it in a tab. The tab opens with the press, or the browser would stop it. */
  const inTab = useCallback(() => {
    if (socket.current?.readyState !== WebSocket.OPEN) return again();
    tab.current = window.open("about:blank", "_blank");
    if (tab.current) tab.current.opener = null;
    socket.current.send(JSON.stringify({ again: true }));
  }, [again]);
  return { now, again, inTab, letIn };
}
