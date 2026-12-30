"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useProof, type Step } from "./use-proof";

const FIELD = {
  password: { label: "Your password", type: "password", autoComplete: "current-password" },
  email_code: { label: "The code from the email", autoComplete: "one-time-code", inputMode: "numeric" },
  phone_code: { label: "The code from the message", autoComplete: "one-time-code", inputMode: "numeric" },
  totp: { label: "The code from your authenticator app", autoComplete: "one-time-code", inputMode: "numeric" },
  backup_code: { label: "One of your backup codes", autoComplete: "off" },
} as const;

function words(step: Exclude<Step, { is: "before" }>) {
  if (step.is === "sign-in") {
    return step.from === "browser" ? "You sign in with another account, and that can’t be checked in this window. Open Spectra in your browser and press the same button there, once."
      : "Sign in again, then press the same button within ten minutes. You come back to this page.";
  }
  if (step.kind === "passkey") return "Use your passkey, the way you sign in.";
  if (step.kind === "email_code" || step.kind === "phone_code") return `We sent a code to ${step.to ?? "you"}.`;
  return step.kind === "password" ? "Type the password you sign in to Spectra with." : "You use a second step to sign in, so it’s asked here too.";
}

/**
 * Has the person show that it is them, with what they sign in with. `why` says
 * what for. `tell` asks the server for what they pressed: true once it was
 * done, false while it wants a proof (lib/fresh-proof.ts).
 */
export function ConfirmItsYou({ why, tell, onAnswer }: { why: string; tell: () => Promise<boolean>; onAnswer: (yes: boolean) => void }) {
  const proof = useProof(tell, () => onAnswer(true));
  const [typed, setTyped] = useState("");
  const { step, busy } = proof;
  const kind = step.is === "way" ? step.kind : null;
  const field = kind && kind !== "passkey" ? FIELD[kind] : null;
  const { label, ...attributes } = field ?? { label: "" };
  const go = (event: FormEvent) => {
    event.preventDefault();
    if (step.is === "before") return void proof.start();
    if (step.is === "sign-in") return void proof.signInAgain();
    setTyped("");
    void proof.show(typed);
  };
  const browserOnly = step.is === "sign-in" && step.from === "browser";
  return (
    <Dialog open onOpenChange={(open) => !open && onAnswer(false)}>
      <DialogContent className="max-w-[420px]" data-autocorrect="off">
        <form className="contents" onSubmit={go}>
          <DialogHeader>
            <DialogTitle>Confirm it’s you</DialogTitle>
            <DialogDescription>{step.is === "before" ? why : words(step)}</DialogDescription>
          </DialogHeader>
          {field ? <Input key={kind} autoFocus required aria-label={label} placeholder={label} {...attributes} value={typed} onChange={(event) => setTyped(event.target.value)} /> : null}
          {proof.trouble ? <p className="text-ui text-[var(--ink-red)]" role="alert">{proof.trouble}</p> : null}
          <DialogFooter>
            {kind ? <Button type="button" variant="ghost" disabled={busy} onClick={() => { setTyped(""); void proof.another(); }}>Another way</Button> : null}
            <Button type="button" onClick={() => onAnswer(false)}>{browserOnly ? "Close" : "Not now"}</Button>
            {browserOnly ? null : (
              <Button type="submit" variant="primary" disabled={busy || Boolean(field && !typed)}>
                {step.is === "sign-in" ? "Sign in again" : busy ? "Checking" : kind === "passkey" ? "Use passkey" : "Confirm it’s me"}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
