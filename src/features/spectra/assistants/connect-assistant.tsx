"use client";

import { useState } from "react";
import { useClerk, useUser } from "@clerk/nextjs";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";

/** What ChatGPT or Claude will be able to do, and the person's yes or no. */
export function ConnectAssistant({ request, assistant, asksToEdit }: { request: string; assistant: string; asksToEdit: boolean }) {
  const { user } = useUser();
  const { signOut } = useClerk();
  const [canEdit, setCanEdit] = useState(asksToEdit);
  const [state, setState] = useState<"asking" | "sending" | "sent">("asking");
  const [problem, setProblem] = useState("");
  const email = user?.primaryEmailAddress?.emailAddress;

  const answer = async (allow: boolean) => {
    setState("sending");
    setProblem("");
    try {
      const response = await fetch("/api/spectra/assistants", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ request, allow, canEdit }),
      });
      const body = (await response.json().catch(() => null)) as { address?: string; error?: unknown } | null;
      if (!response.ok || !body?.address) throw new Error(typeof body?.error === "string" ? body.error : "Spectra couldn't connect it just now. Try again.");
      setState("sent");
      window.location.assign(body.address);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Try again.");
      setState("asking");
    }
  };

  return (
    <>
      <div>
        <h1 className="auth-title">Connect {assistant} to Spectra</h1>
        <p className="auth-lede">
          {assistant} will be able to find your work in progress, read its documents and open them beside your chat. What it reads goes to {assistant}, under
          your account there.
        </p>
      </div>
      {asksToEdit ? (
        <label className="flex items-start justify-between gap-6">
          <span className="min-w-0">
            <span className="block text-ui font-medium text-[var(--text-primary)]">Let it edit</span>
            <span className="mt-0.5 block text-caption text-[var(--text-secondary)]">Changes you ask for in the chat go into your live documents.</span>
          </span>
          <Switch checked={canEdit} onCheckedChange={setCanEdit} aria-label="Let it edit" className="mt-0.5" />
        </label>
      ) : null}
      <p className="auth-note">For this trial it reaches only the test work, never the rest of your Library. Continue only if you just pressed Connect in {assistant}.</p>
      {problem ? (
        <p role="alert" className="border-l-2 border-[var(--danger)] pl-3 text-ui leading-6">
          {problem}
        </p>
      ) : null}
      <div className="flex items-center gap-2">
        <Button variant="primary" size="lg" className="-ml-3" disabled={state !== "asking" || !user} onClick={() => void answer(true)}>
          {state === "asking" ? `Connect ${assistant}` : `Returning to ${assistant}`}
        </Button>
        <Button variant="ghost" size="lg" disabled={state !== "asking"} onClick={() => void answer(false)}>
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
