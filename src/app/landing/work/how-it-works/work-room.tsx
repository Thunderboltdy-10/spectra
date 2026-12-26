"use client";

import { useRef, useState, type CSSProperties } from "react";
import { showOverview } from "@/features/spectra/work-units/open-work";
import { WorkFrame } from "@/features/spectra/work-units/work-page";
import { InlineStudio } from "../../kit/inline-studio";
import { useWorld } from "../../kit/world-context";
import type { HowWorld } from "./how-world";
import { usePresses } from "./theirs";

/*
 * A piece of work, open: its own page and a tab for each thing in it, two of
 * them side by side when that is asked for. Everything in it can be pressed
 * and written in.
 */

type Named = { id: string };
const noop = () => undefined;

export function WorkRoom({ unitId, at, onAsk }: { unitId: string; /** Names this one apart from others on the page. */ at: string; onAsk?: (text: string, beside: (left: string, right: string) => void) => void }) {
  const world = useWorld() as HowWorld;
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<string[]>([]);
  const [seen, setSeen] = useState<string[]>([]);

  const lay = (ids: string[]) => {
    const here = ids.filter((id) => world.works.has(id));
    if (!here.length) return;
    showOverview(unitId, false);
    setOpen(here);
    setSeen((was) => [...was, ...here.filter((id) => !was.includes(id))]);
  };
  const show = ({ id }: Named) => lay([id]);
  const beside = ({ id }: Named) => lay([...open.filter((each) => each !== id).slice(0, 1), id]);
  const away = (id: string) => setOpen((was) => was.filter((each) => each !== id));
  usePresses(ref, { onOpen: (id) => lay([id]), onAsk: (text) => onAsk?.(text, (left, right) => lay([left, right])) });

  return (
    <div ref={ref} className="hw-work-room" style={{ "--open": open.length || 1 } as CSSProperties}>
      <WorkFrame unitId={unitId} open={open} lead={null} onTitle={noop} onGone={noop} onShow={show} onBeside={beside} onPutAway={away}>
        {seen.map((id) => (
          <div key={id} className="hw-work-file" data-open={open.includes(id) || undefined} inert={!open.includes(id)} style={{ "--at": Math.max(0, open.indexOf(id)) } as CSSProperties}>
            <InlineStudio work={world.works.get(id)!} instanceKey={`how-${at}-${id}`} label="In this work" className="sp-studio" compact />
          </div>
        ))}
      </WorkFrame>
    </div>
  );
}
