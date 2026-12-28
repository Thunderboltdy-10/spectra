"use client";

import Link from "next/link";
import { useState } from "react";
import { LivePrism } from "../../spectra/prism/live-prism";
import { APPS, AppMark, type AppId } from "../chatgpt-and-claude/chat";
import { Glyph } from "../chatgpt-and-claude/glyphs";
import { Thought, tone } from "../how-it-works/thought";
import { Branches } from "./branches";
import { card } from "./own";
import { WorkCard, rise } from "./pieces";

/*
 * What is asked in ChatGPT or in Claude goes to the same Spectra, and what
 * comes of it is there as a card. Each box goes to the page about it.
 */

const MADE = [
  { app: "chatgpt", ask: "Finish the conclusion of my lab report", card: card("how-lab-report", "Yeast lab report", 0) },
  { app: "claude", ask: "Quiz me on respiration before Friday", card: card("work-quiz", "Respiration quiz", 0) },
  { app: "chatgpt", ask: "Turn my biology notes into slides", card: card("work-deck", "Respiration in five slides", 0) },
  { app: "claude", ask: "Make flashcards from chapter 4", card: card("work-cards", "Respiration cards", 0) },
] satisfies { app: AppId; ask: string; card: ReturnType<typeof card> }[];

function Box({ app, words }: { app: AppId; words: string }) {
  const gpt = app === "chatgpt";
  return (
    <Link href="/landing/work/chatgpt-and-claude" className="cn-chat" data-app={app} aria-label={`Spectra in ${APPS[app].name}`}>
      <span className="cn-chat-name"><AppMark app={app} size={24} />{APPS[app].name}</span>
      <span className="ca-box">
        <span className="cn-chat-words" data-empty={words ? undefined : ""}>{words || (gpt ? "Ask ChatGPT" : "How can I help you today?")}</span>
        <span className="ca-box-plus"><Glyph name="plus" /></span>
        {gpt ? <span className="ca-box-mic"><Glyph name="mic" /></span> : null}
        <span className="ca-send" data-ready={words ? "" : undefined}><Glyph name={gpt && !words ? "voice" : "send"} size={gpt ? 19 : 18} weight={1.7} /></span>
      </span>
    </Link>
  );
}

export function Chats() {
  const [words, setWords] = useState<Record<AppId, string>>({ chatgpt: "", claude: "" });
  const [made, setMade] = useState(0);
  return (
    <section className="hw-scene cn-chats" data-lay="middle" {...tone("#48c997", "#f08a62")} aria-labelledby="cn-chats">
      <Thought id="cn-chats" text="Already use ChatGPT or Claude?">Ask there. What you make is in your Spectra, whichever you ask.</Thought>
      <Branches
        id="chats"
        mark={<span className="cn-prism"><LivePrism width="104px" /></span>}
        tint="#8f7be0"
        name="Spectra"
        way="across"
        hues={[2, 5]}
        branches={(["chatgpt", "claude"] as const).map((app) => ({ id: app, carries: <AppMark app={app} size={30} />, children: <div data-port><Box app={app} words={words[app]} /></div> }))}
        foot={
          <div className="cn-made">
            {MADE.map((each, index) => <div key={index} data-made={index} data-in={index < made || undefined} aria-hidden={index >= made}><WorkCard card={each.card} /></div>)}
          </div>
        }
        still={() => setMade(MADE.length)}
        story={async ({ send, wait, over }) => {
          setMade(0);
          await wait(400);
          for (const [index, { app, ask }] of MADE.entries()) {
            for (let count = 1; count <= ask.length; count += 2) {
              if (over()) return;
              setWords((was) => ({ ...was, [app]: ask.slice(0, count + 1) }));
              await wait(20);
            }
            await wait(260);
            if (over()) return;
            setWords((was) => ({ ...was, [app]: "" }));
            await send(app, true);
            setMade(index + 1);
            rise(document.querySelector(`[data-made="${index}"]`));
            await wait(620);
          }
          await wait(3400);
        }}
      />
      <p className="cn-more"><Link href="/landing/work/chatgpt-and-claude" className="wk-button">See how</Link></p>
    </section>
  );
}
