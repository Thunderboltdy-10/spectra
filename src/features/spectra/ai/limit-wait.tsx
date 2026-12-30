"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { toast } from "@/components/ui/toast";
import { buttonVariants } from "@/components/ui/button";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { isMaker } from "../../../../shared/models";
import { moveTitle, type Move } from "../../../../shared/model-switch";
import { isPracticeId } from "../data/practice";
import { useAuthedArgs } from "../data/use-authed-args";
import { QuietLine, untilWords } from "./move-line";
import { thinkingLabel } from "./thinking-levels";
import { useModels } from "./use-models";

/** What the chat waits for, when everybody who may answer it is used up (convex/limitWaits.ts). */
export function useLimitWait(threadId: string | undefined) {
  return useQuery(api.limitWaits.forThread, useAuthedArgs(threadId && !threadId.startsWith("pending:") && !isPracticeId(threadId) ? { threadId: threadId as Id<"spectraThreads"> } : "skip", "account")) ?? null;
}
export type LimitWait = NonNullable<ReturnType<typeof useLimitWait>>;

const button = buttonVariants({ variant: "secondary", size: "sm" });

/** Under an answer that stopped because nobody is left: one press, and it goes on by itself when one can again. */
export function LimitWaitLine({ threadId, wait }: { threadId: string; wait: LimitWait }) {
  const goOnThen = useMutation(api.limitWaits.goOnThen);
  const [busy, setBusy] = useState(false);
  const press = () => {
    setBusy(true);
    void goOnThen({ threadId: threadId as Id<"spectraThreads">, on: !wait.going })
      .catch(() => toast.error("That didn't work. Try again."))
      .finally(() => setBusy(false));
  };
  const today = new Date(wait.until).toDateString() === new Date().toDateString();
  const when = `${today ? "at" : "on"} ${untilWords(wait.until)}`;
  return (
    <QuietLine about="wait" maker={isMaker(wait.maker) ? wait.maker : "spectra"} title={wait.going ? `This goes on by itself ${when}.` : `${wait.name} is back ${when}.`}>
      <button type="button" disabled={busy} className={buttonVariants({ variant: wait.going ? "ghost" : "primary", size: "sm" })} onClick={press}>
        {wait.going ? "Don't go on" : `Go on ${when}`}
      </button>
    </QuietLine>
  );
}

/** Another was chosen while an answer is being written: it counts from the next message, or at once. */
export function SwitchNowLine({ threadId, move }: { threadId: string; move: Move }) {
  const { choice, set } = useModels(threadId);
  const [pressed, setPressed] = useState(false);
  return (
    <QuietLine about="next" maker={move.to.maker} title={moveTitle(move, thinkingLabel)} reason={pressed ? "Switching…" : "From your next message."}>
      {pressed ? null : (
        <button
          type="button"
          className={button}
          onClick={() => {
            setPressed(true);
            void set({ main: choice }, true);
          }}
        >
          Switch now
        </button>
      )}
    </QuietLine>
  );
}
