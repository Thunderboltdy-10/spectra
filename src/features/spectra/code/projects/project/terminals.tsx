"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { EmptyState } from "@/components/ui/page-state";
import { NotLetIn } from "../afar/letting-in";
import type { Place, PlaceView } from "../place";
import { sentence } from "../use-code";

const TerminalScreen = dynamic(() => import("../terminal-screen"), { ssr: false });

/** The person's own command lines in this folder. They stay open while they are elsewhere in Spectra. */
export function Terminals({ place, view, on }: { place: Place; view: PlaceView; /** The other computer it is on, by name. */ on?: string }) {
  const [asking, setAsking] = useState(false);
  const [read, setRead] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const computer = place.computer();
  const open = useCallback(async () => {
    setAsking(true);
    setTrouble(null);
    await place.openTerminal(100, 24).catch((error: unknown) => error instanceof NotLetIn || setTrouble(sentence(error)));
    setAsking(false);
  }, [place]);
  const began = useRef<Place | null>(null);
  useEffect(() => {
    if (began.current === place) return;
    began.current = place;
    place.readTerminals().catch((error: unknown) => setTrouble(sentence(error))).finally(() => setRead(true));
  }, [place]);
  const names = view.terminals.map((terminal, index) => {
    const before = view.terminals.slice(0, index).filter((other) => other.name === terminal.name).length;
    return before ? `${terminal.name} ${before + 1}` : terminal.name;
  });
  return (
    <section className="code-terminal" aria-label="Terminal">
      {view.terminals.length ? (
        <div className="code-tabs">
          <div role="tablist" aria-label="Terminals">
            {view.terminals.map((terminal, index) => (
              <div key={terminal.id} className="code-tab" data-on={terminal.id === view.terminal || undefined}>
                <button type="button" role="tab" aria-selected={terminal.id === view.terminal} onClick={() => place.pick(terminal.id)}>{names[index]}</button>
                <IconButton icon="close" size="compact" label={`End ${names[index]}`} onClick={() => place.closeTerminal(terminal.id)} />
              </div>
            ))}
          </div>
          <IconButton icon="add" size="compact" label="New terminal" disabled={asking} onClick={() => void open()} />
        </div>
      ) : null}
      {trouble ? <p className="code-terminal-note" role="status">{trouble}</p> : null}
      {view.terminal ? <TerminalScreen key={view.terminal} id={view.terminal} computer={computer} on={on} onEnded={() => place.closeTerminal(view.terminal!, true)} />
        : read ? (
          <EmptyState
            compact
            icon="terminal"
            title="A command line in this folder"
            detail={computer ? `It is your own shell on ${on ?? "that computer"}. The first time from this device, you say yes to it there.` : asking ? "Spectra for desktop is asking you on this computer." : "It is your own shell. The first time in a project, Spectra for desktop asks you on this computer."}
            action={<Button disabled={asking} onClick={() => void open()}>Open a terminal</Button>}
          />
        ) : null}
    </section>
  );
}
