"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import { PrismLoader, reducedMotion } from "@/components/spectra-prism-optic";

/*
 * What Spectra for desktop does, shown before it is asked for: a class folder
 * on the computer and the same class in the Library, with the prism between.
 * A save on the computer travels through to Spectra, then an edit in Spectra
 * travels back to the file, over and over. One quiet loop; still for anyone
 * who asks for less motion.
 */

const BEATS = [
  { way: "up", line: "Saved in Word on this computer: it's in your Library a moment later." },
  { way: "down", line: "Edited in Spectra: the file on this computer changes too." },
] as const;
const BEAT_MS = 3_600;

export function BridgeFlow({ computer }: { computer: string }) {
  const [beat, setBeat] = useState(0);
  const [still, setStill] = useState(false);
  useEffect(() => {
    if (reducedMotion()) {
      setStill(true);
      return;
    }
    const timer = window.setInterval(() => setBeat((at) => (at + 1) % BEATS.length), BEAT_MS);
    return () => window.clearInterval(timer);
  }, []);
  const now = BEATS[beat]!;
  return (
    <figure className="setup-flow" data-way={now.way} data-still={still || undefined}>
      <div className="setup-flow-row" aria-hidden>
        <div className="setup-flow-side">
          <span className="setup-flow-place">
            <Icon name="devices" size={14} />
            This {computer}
          </span>
          <span className="setup-flow-file">
            <Icon name="folder" size={14} />
            History
          </span>
          <span className="setup-flow-file" data-moving>
            <Icon name="document" size={14} />
            IA draft.docx
          </span>
        </div>
        <div className="setup-flow-pipe">
          <i className="setup-flow-light" key={`${beat}-a`} />
          <span className="setup-flow-prism">
            <PrismLoader size={30} optics={still ? "dormant" : "working"} />
          </span>
          <i className="setup-flow-light" key={`${beat}-b`} />
        </div>
        <div className="setup-flow-side">
          <span className="setup-flow-place">
            <Icon name="library" size={14} />
            Library
          </span>
          <span className="setup-flow-file">
            <Icon name="folder" size={14} />
            History
          </span>
          <span className="setup-flow-file" data-moving>
            <Icon name="document" size={14} />
            IA draft
          </span>
        </div>
      </div>
      <figcaption className="setup-flow-line" aria-live="off">
        {still ? "Save on this computer or edit in Spectra: both sides stay the same." : now.line}
      </figcaption>
    </figure>
  );
}
