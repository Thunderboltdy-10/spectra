"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { request, sent } from "../git-client";
import { CHOOSE_REPOSITORIES } from "./use-github";

type Step = { is: "starting" } | { is: "code"; id: string; code: string; url: string; every: number } | { is: "done"; login: string } | { is: "over"; why: string };
type Checked = { is: "waiting"; every: number } | { is: "done"; login: string } | { is: "over"; why: string };

const ask = <T,>(body: object) => request<T>("/api/spectra/connectors/github", sent(body));

/**
 * Signing in at GitHub with a code: this page shows it, the person types it
 * there, and GitHub says when it is done. Nothing of GitHub is ever typed here.
 */
export function useGitHubSignIn() {
  const [step, setStep] = useState<Step>({ is: "starting" });
  const [turn, setTurn] = useState(0);
  const again = useCallback(() => {
    setStep({ is: "starting" });
    setTurn((now) => now + 1);
  }, []);
  const failed = (error: unknown) => setStep({ is: "over", why: error instanceof Error ? error.message : "GitHub couldn’t be reached. Try again." });
  useEffect(() => {
    let live = true;
    ask<{ id: string; code: string; url: string; every: number }>({ do: "start" }).then((got) => live && setStep({ is: "code", ...got }), (error: unknown) => live && failed(error));
    return () => void (live = false);
  }, [turn]);
  const id = step.is === "code" ? step.id : null;
  const every = step.is === "code" ? step.every : 5;
  useEffect(() => {
    if (!id) return;
    let timer = 0;
    let live = true;
    const next = (seconds: number) => (timer = window.setTimeout(check, seconds * 1000));
    const check = () => {
      ask<Checked>({ do: "check", id }).then(
        (got) => {
          if (!live) return;
          if (got.is === "waiting") next(got.every);
          else setStep(got);
        },
        // A moment without network isn't the end of it: the code stays good.
        () => live && next(every * 2),
      );
    };
    next(every);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [id, every]);
  return { step, again };
}

export function ConnectGitHub({ onClose }: { onClose: (done: boolean) => void }) {
  const { step, again } = useGitHubSignIn();
  const [copied, setCopied] = useState(false);
  const go = useRef<HTMLButtonElement>(null);
  const ready = step.is === "code";
  useEffect(() => {
    if (ready) go.current?.focus();
  }, [ready]);
  const open = async () => {
    if (step.is !== "code") return;
    await navigator.clipboard.writeText(step.code).then(() => setCopied(true), () => undefined);
    window.open(step.url, "_blank", "noopener");
  };
  const done = step.is === "done";
  return (
    <Dialog open onOpenChange={(next) => !next && onClose(done)}>
      <DialogContent className="max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{done ? `Connected as ${step.login}` : "Connect GitHub"}</DialogTitle>
          <DialogDescription>
            {done ? "Now choose which repositories Spectra may use. You can change it there at any time."
              : step.is === "over" ? step.why
              : "GitHub asks for this code. It is copied when you open the page."}
          </DialogDescription>
        </DialogHeader>
        {step.is === "code" ? (
          <button type="button" className="code-github-code" aria-label={`Copy the code ${step.code.split("").join(" ")}`} onClick={() => void navigator.clipboard.writeText(step.code).then(() => setCopied(true), () => undefined)}>
            <span>{step.code}</span>
            <small role="status">{copied ? "Copied" : "Press to copy"}</small>
          </button>
        ) : step.is === "starting" ? <p className="code-github-code" role="status"><small>Asking GitHub for a code</small></p> : null}
        <DialogFooter>
          {done ? (
            <>
              <Button onClick={() => onClose(true)}>Later</Button>
              <Button asChild variant="primary"><a href={CHOOSE_REPOSITORIES} target="_blank" rel="noreferrer" onClick={() => onClose(true)}>Choose repositories</a></Button>
            </>
          ) : (
            <>
              <Button onClick={() => onClose(false)}>Cancel</Button>
              {step.is === "over" ? <Button variant="primary" onClick={again}>Try again</Button>
                : <Button ref={go} variant="primary" disabled={step.is !== "code"} onClick={() => void open()}><Icon name="github" size={16} />Open GitHub</Button>}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
