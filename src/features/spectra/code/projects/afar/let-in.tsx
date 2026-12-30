"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api } from "../../../../../../convex/_generated/api";
import { useAuthedArgs } from "../../../data/use-authed-args";
import { useSideQuery } from "../../../data/use-kept-query";
import { sentence } from "../words";
import { deviceName } from "./device-key";
import { canLetIn, lettingIn, onLettingIn, type LettingIn } from "./letting-in";
import type { AfarLine } from "./line";

const WAIT_MS = 130_000;

/** The one-time yes on its way: a window opens on the computer with the number that is shown here. */
export function useAskToBeLetIn(line: AfarLine) {
  const [step, setStep] = useState<{ is: "before"; trouble?: string } | { is: "asking"; number: string | null }>({ is: "before" });
  const turn = useRef(0);
  useEffect(() => () => {
    turn.current += 1;
    line.onNumber = null;
  }, [line]);
  const ask = async () => {
    const mine = (turn.current += 1);
    line.onNumber = (number) => mine === turn.current && setStep({ is: "asking", number });
    setStep({ is: "asking", number: null });
    try {
      const yes = await line.letIn(deviceName(), WAIT_MS);
      if (mine !== turn.current) return false;
      setStep({ is: "before", ...(yes ? {} : { trouble: "The computer said no." }) });
      return yes;
    } catch (error) {
      if (mine === turn.current) setStep({ is: "before", trouble: sentence(error) });
      return false;
    }
  };
  const leave = () => {
    turn.current += 1;
    setStep({ is: "before" });
  };
  return { step, ask, leave };
}

/** Asks the person to say yes to this device once, on the computer itself. */
export function LetIn() {
  useEffect(() => canLetIn(), []);
  const now = useSyncExternalStore(onLettingIn, lettingIn, () => null);
  return now ? <Ask key={now.computer} now={now} /> : null;
}

function Ask({ now }: { now: LettingIn }) {
  const devices = useSideQuery(api.bridge.devices, useAuthedArgs({}));
  const name = devices?.find((device) => String(device._id) === now.computer)?.name ?? "your computer";
  const { step, ask } = useAskToBeLetIn(now.line);
  const asking = step.is === "asking";
  return (
    <Dialog open onOpenChange={(open) => !open && now.answer(false)}>
      <DialogContent className="max-w-[420px]">
        <DialogHeader>
          <DialogTitle>{asking ? `Say yes on ${name}` : "Let this device in"}</DialogTitle>
          <DialogDescription>
            {asking ? "A window opened there. Check that it shows this number, then say yes."
              : `This device can look at your projects on ${name}. To change or start anything there, it needs your yes on that computer, once.`}
          </DialogDescription>
        </DialogHeader>
        {asking ? <p className="code-let-in-number" role="status" aria-label={step.number ? spoken(step.number) : "Asking the computer"}>{step.number ?? "····"}</p> : null}
        {step.is === "before" && step.trouble ? <p className="code-let-in-trouble" role="alert">{step.trouble}</p> : null}
        <DialogFooter>
          <Button onClick={() => now.answer(false)}>{asking ? "Stop" : "Not now"}</Button>
          {asking ? null : <Button variant="primary" onClick={() => void ask().then((yes) => yes && now.answer(true))}>{step.trouble ? "Ask again" : `Ask on ${name}`}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export const spoken = (number: string) => `Number ${number.split("").join(" ")}`;
