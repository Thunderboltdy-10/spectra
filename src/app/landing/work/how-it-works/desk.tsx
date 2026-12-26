"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ArtifactEmbed } from "@/features/spectra/components/artifact-embed";
import type { SpectraArtifact, SpectraArtifactEmbed } from "@/features/spectra/data/api";
import { GALLERY } from "../../world/gallery";
import { WORKS } from "../../world/works";
import { told } from "./how-world";

/*
 * The top of the page: five pieces of one topic, dealt out of a pile. They
 * are the app's own cards, so the quiz can be answered and the cards turned.
 */

const ON: { work: SpectraArtifact; x: number; y: number; turn: number }[] = [
  { work: told(WORKS.deck), x: -500, y: 46, turn: -6 },
  { work: WORKS.cards, x: -258, y: 10, turn: -2.6 },
  { work: WORKS.quiz, x: 0, y: -6, turn: 0.6 },
  { work: WORKS.notes, x: 258, y: 12, turn: 3 },
  { work: GALLERY.whiteboard, x: 500, y: 50, turn: 6.4 },
];

const embedOf = (work: SpectraArtifact): SpectraArtifactEmbed => ({
  embedId: `how-${work._id}`,
  containerType: "thread",
  containerId: "how-desk",
  containerRegionId: "reply:how-desk",
  sourceArtifactId: work._id,
  mode: "expanded",
  interaction: "interact",
  versionPolicy: "live",
  contextPolicy: "none",
  state: "ready",
  source: { artifactId: work._id, title: work.title, blueprintKey: work.blueprintKey, updatedAt: work.updatedAt, snapshot: { title: work.title, content: work.content } },
});
const EMBEDS = ON.map(({ work }) => embedOf(work));

export function Desk() {
  const ref = useRef<HTMLDivElement>(null);
  const [dealt, setDealt] = useState(false);
  const [top, setTop] = useState(2);
  useEffect(() => {
    const timer = window.setTimeout(() => setDealt(true), 350);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div ref={ref} className="hw-desk" data-dealt={dealt || undefined} aria-label="Work made in Spectra, to try">
      {ON.map(({ work, x, y, turn }, index) => (
        <div
          key={work._id}
          className="hw-card spectra-artifact-studio"
          data-artifact-id={work._id}
          data-top={top === index || undefined}
          style={{ "--x": `${x}px`, "--y": `${y}px`, "--turn": `${turn}deg`, "--i": index, "--z": index === top ? 9 : 5 - Math.abs(index - top) } as CSSProperties}
          onPointerEnter={() => setTop(index)}
          onFocusCapture={() => setTop(index)}
        >
          <ArtifactEmbed embed={EMBEDS[index]!} />
        </div>
      ))}
    </div>
  );
}
