"use client";

import { useEffect, useState } from "react";
import { useClerk, useUser } from "@clerk/nextjs";
import { ConfirmItsYou } from "@/components/auth/confirm-its-you";
import { asksForProof } from "@/components/auth/use-proof";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";

/** An assistant that is still here this long after the answer never took it. */
const TAKEN_MS = 12_000;

/** A request that ran out. Nothing was connected, and only the chat can ask again. */
export function StartAgain({ assistant = "ChatGPT or Claude" }: { assistant?: string }) {
  return (
    <div role="alert">
      <h1 className="auth-title">This link has expired</h1>
      <p className="auth-lede">Nothing was connected. Go back to {assistant} and press Connect again to get a new one.</p>
    </div>
  );
}

/** What ChatGPT or Claude will be able to do, and the person's yes or no. */
export function ConnectAssistant({ request, assistant, asksToEdit, endsAt }: { request: string; assistant: string; asksToEdit: boolean; endsAt: number }) {
  const { user } = useUser();
  const { signOut } = useClerk();
  const [canEdit, setCanEdit] = useState(asksToEdit);
  const [state, setState] = useState<"asking" | "sending" | "sent" | "expired">("asking");
  const [problem, setProblem] = useState("");
  const [confirming, setConfirming] = useState(false);
  const email = user?.primaryEmailAddress?.emailAddress;

  // The page can stay open longer than the request holds: it says so, and doesn't offer a press that can't work.
  useEffect(() => {
    if (state !== "asking") return;
    const timer = setTimeout(() => setState("expired"), Math.max(0, endsAt - Date.now()));
    return () => clearTimeout(timer);
  }, [endsAt, state]);
  useEffect(() => {
    if (state !== "sent") return;
    const timer = setTimeout(() => {
      setProblem(`${assistant} didn't open, so it isn't connected yet. Go back to it and press Connect again.`);
      setState("asking");
    }, TAKEN_MS);
    return () => clearTimeout(timer);
  }, [assistant, state]);

  /** False while Spectra wants to be sure that it is them. */
  const send = async (allow: boolean) => {
    const response = await fetch("/api/spectra/assistants", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ request, allow, canEdit }),
    });
    const body = (await response.json().catch(() => null)) as { address?: string; error?: unknown } | null;
    if (response.status === 410) {
      setState("expired");
      return true;
    }
    if (asksForProof(body)) return false;
    if (!response.ok || !body?.address) throw new Error(typeof body?.error === "string" ? body.error : "Spectra couldn't connect it just now. Try again.");
    setState("sent");
    window.location.assign(body.address);
    return true;
  };
  const answer = async (allow: boolean) => {
    setState("sending");
    setProblem("");
    try {
      if (await send(allow)) return;
      setState("asking");
      setConfirming(true);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Try again.");
      setState("asking");
    }
  };

  if (state === "expired") return <StartAgain assistant={assistant} />;
  return (
    <>
      <div>
        <h1 className="auth-title">Connect {assistant} to Spectra</h1>
        <p className="auth-lede">
          {assistant} will be able to look through your Library, calendar, school tasks and mail in Spectra, and open Spectra beside your chat. What it
          reads goes to {assistant}, under your account there.
        </p>
      </div>
      {asksToEdit ? (
        <label className="flex items-start justify-between gap-6">
          <span className="min-w-0">
            <span className="block text-ui font-medium text-[var(--text-primary)]">Let it make changes</span>
            <span className="mt-0.5 block text-caption text-[var(--text-secondary)]">What you ask for in the chat is made in Spectra, where you can undo it. It asks you before it deletes, sends or shares anything.</span>
          </span>
          <Switch checked={canEdit} onCheckedChange={setCanEdit} aria-label="Let it make changes" className="mt-0.5" />
        </label>
      ) : null}
      <p className="auth-note">You can disconnect it at any time in Connections. Continue only if you just pressed Connect in {assistant}.</p>
      {confirming ? (
        <ConfirmItsYou
          why={`${assistant} stays connected after you sign out, so Spectra makes sure it’s you first.`}
          tell={() => send(true)}
          onAnswer={(yes) => {
            setConfirming(false);
            if (!yes) setProblem(`${assistant} isn't connected: you haven't confirmed that it's you. Press Connect to try again.`);
          }}
        />
      ) : null}
      {problem ? (
        <p role="alert" className="border-l-2 border-[var(--danger)] pl-3 text-ui leading-6">
          {problem}
        </p>
      ) : null}
      <div className="flex items-center gap-2">
        <button type="button" className="auth-handoff-button auth-go" disabled={state !== "asking" || !user} onClick={() => void answer(true)}>
          {state === "asking" ? `Connect ${assistant}` : `Returning to ${assistant}`}
        </button>
        <Button variant="ghost" size="lg" className="shrink-0" disabled={state !== "asking"} onClick={() => void answer(false)}>
          Not now
        </Button>
      </div>
      {email ? (
        <p className="text-caption text-[var(--text-tertiary)]">
          Signed in as {email}.{" "}
          <button type="button" className="underline underline-offset-2" onClick={() => void signOut({ redirectUrl: window.location.href })}>
            Use another account
          </button>
        </p>
      ) : null}
    </>
  );
}
