"use client";

import { useEffect, useSyncExternalStore } from "react";
import { ConfirmItsYou } from "@/components/auth/confirm-its-you";
import { asksForProof } from "@/components/auth/use-proof";
import { sent } from "../git-client";
import { confirming } from "./confirming";

/** Whether the server has the person's yes to this computer now. */
async function tell(computer: string) {
  const response = await fetch("/api/spectra/code/computers", sent({ computer }));
  if (!response.ok && !asksForProof(await response.json().catch(() => null))) throw new Error("That didn’t work. Try again.");
  return response.ok;
}

/** Asks the person, once for each computer, to show that it is them before it works with their GitHub. */
export function ConfirmComputer() {
  useEffect(() => confirming.canShow(), []);
  const now = useSyncExternalStore(confirming.listen, confirming.now, () => null);
  if (!now) return null;
  const { id, name, since } = now.computer;
  const connected = new Date(since).toLocaleString(undefined, { day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
  return (
    <ConfirmItsYou
      key={id}
      why={`The first time ${name} works with your GitHub, Spectra makes sure it’s you. Once is enough for this computer. It was connected to your account on ${connected}: if that wasn’t you, press Not now and take it out on the Devices page.`}
      tell={() => tell(id)}
      onAnswer={now.answer}
    />
  );
}
