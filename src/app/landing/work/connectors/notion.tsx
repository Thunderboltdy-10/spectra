"use client";

import { Thought, tone } from "../how-it-works/thought";
import { Branches } from "./branches";
import { AppIcon } from "./icons";
import { PAGES, card } from "./own";
import { Scene, WorkCard, rise, thing } from "./pieces";

const CARDS = PAGES.map((page, index) => card(page._id, page.title, 8 + index * 47));

/** Notion: each page is a document in the Library. */
export function Notion() {
  return (
    <Scene id="notion" tone={tone("#f0a04b", "#e6789a")} words={<Thought id="cn-notion" text="Your Notion pages, in Spectra.">Each page is a document you can open and write in. Both stay the same.</Thought>}>
      <Branches
        id="notion"
        glyph="notion"
        tint="var(--hue-orange)"
        name="Notion"
        way="down"
        hues={[0.6, 1.8]}
        branches={CARDS.map((each, index) => ({ id: `page${index + 1}`, carries: <AppIcon of="notion" size={30} />, children: <WorkCard card={each} /> }))}
        story={async ({ send, wait, over }) => {
          for (const index of [2, 0, 4, 1, 3]) {
            if (over()) return;
            await send(`page${index + 1}`);
            rise(thing("notion", CARDS[index]!.id));
            await wait(1300);
          }
        }}
      />
    </Scene>
  );
}
