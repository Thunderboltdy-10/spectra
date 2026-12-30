"use client";

import { useEffect, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { onThisComputer } from "../../say";
import { computer as reach, useComputers } from "./computers";
import { spoken, useAskToBeLetIn } from "./let-in";
import type { AfarLine } from "./line";

/*
 * The island's field, for a chat whose project is on another computer
 * (docs/workspace/12-code.md, "From another device"). A device that was let in
 * there writes as anywhere. Any other finds one line in the field's own place,
 * with the button that lets it in; what it had typed waits underneath.
 */

export type WrittenThere = { computerId: string; name: string };

export function WritingThere({ there, onHeld }: { there: WrittenThere; onHeld: (held: boolean) => void }) {
  return !there.computerId || onThisComputer(there.computerId) ? null : <There there={there} onHeld={onHeld} />;
}

function There({ there: { computerId, name }, onHeld }: { there: WrittenThere; onHeld: (held: boolean) => void }) {
  const view = useComputers(useMemo(() => [{ id: computerId, seen: 0 }], [computerId])).get(computerId);
  const away = view && view.phase !== "ready" && view.phase !== "joining";
  const outside = view?.phase === "ready" && view.trusted === false;
  const held = Boolean(away || outside);
  useEffect(() => {
    onHeld(held);
    return () => onHeld(false);
  }, [held, onHeld]);
  if (outside) return <Outside line={reach(computerId).line} name={name} />;
  if (!away) return null;
  return (
    <p className="composer-there" role="status">
      {view.phase === "old" ? `Spectra on ${name} needs an update first` : view.phase === "lost" ? `Writing waits for ${name}. Check that you’re online` : `Writing waits until ${name} is back`}
    </p>
  );
}

function Outside({ line, name }: { line: AfarLine; name: string }) {
  const { step, ask, leave } = useAskToBeLetIn(line);
  if (step.is === "asking") {
    return (
      <p className="composer-there" role="status">
        <span>Say yes on {name} if it shows <b aria-label={step.number ? spoken(step.number) : "a number"}>{step.number ?? "····"}</b></span>
        <Button size="sm" onClick={leave}>Stop</Button>
      </p>
    );
  }
  return (
    <p className="composer-there">
      <span role={step.trouble ? "alert" : undefined}>{step.trouble ?? "You can only look here"}</span>
      <Button size="sm" variant="primary" onClick={() => void ask()}>{step.trouble ? "Ask again" : "Let this device in"}</Button>
    </p>
  );
}
