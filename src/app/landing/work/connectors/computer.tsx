"use client";

import Link from "next/link";
import { FileIcon, type FileKind } from "../desktop/marks";
import { Thought, tone } from "../how-it-works/thought";
import { Branches } from "./branches";
import { card } from "./own";
import { Scene, WorkCard, rise, thing } from "./pieces";

const FILES: { kind: FileKind; name: string; card: ReturnType<typeof card> }[] = [
  { kind: "docx", name: "Word", card: card("how-lab-method", "Yeast lab method", 15) },
  { kind: "pptx", name: "PowerPoint", card: card("work-deck", "Respiration in five slides", 60) },
  { kind: "csv", name: "Excel or CSV", card: card("work-sheet", "Yeast lab results", 110) },
  { kind: "apkg", name: "Anki", card: card("work-cards", "Respiration cards", 170) },
  { kind: "md", name: "Markdown", card: card("work-notes", "Cell respiration notes", 230) },
];

/** This computer: a folder kept in step, or any file dropped in. */
export function Computer() {
  return (
    <Scene id="computer" tone={tone("#35b8c8", "#7cc46b")} words={<Thought id="cn-computer" text="Your computer, in Spectra.">Keep a folder in sync, or drop in any file. Each one becomes something you can work on.</Thought>}>
      <Branches
        id="computer"
        glyph="computer"
        tint="var(--accent-cyan)"
        name="Your computer"
        way="down"
        hues={[3, 4]}
        branches={FILES.map(({ kind, name, card: each }) => ({ id: kind, name, from: <FileIcon kind={kind} size={58} />, carries: <FileIcon kind={kind} size={40} />, children: <WorkCard card={each} /> }))}
        story={async ({ send, wait, over }) => {
          for (const { kind, card: each } of FILES) {
            if (over()) return;
            await send(kind);
            rise(thing("computer", each.id));
            await wait(1100);
          }
          await wait(600);
        }}
      />
      <p className="cn-more"><Link href="/landing/work/desktop" className="wk-button">Get the desktop app</Link></p>
    </Scene>
  );
}
