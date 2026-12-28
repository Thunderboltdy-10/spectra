"use client";

import { useEffect, useRef, useState } from "react";
import type { LibraryCard } from "@/features/spectra/agents/agent-library-entry";
import { AgentShelfCard } from "@/features/spectra/agents/agent-shelf-card";
import type { AgentFoundryContent } from "@/features/spectra/agents/foundry";
import { AgentTry } from "@/features/spectra/agents/page/agent-try";
import { useLoop } from "../../spectra/loop";
import { Scaled } from "../../spectra/window";
import { HELPERS } from "./agent-replies";
import { Thought, tone } from "./thought";

/*
 * Agents, to talk to. Taking one from the shelf opens the app's own place to
 * try it; the examiner marks whatever the visitor writes.
 */

const cardOf = ({ id, name, line }: (typeof HELPERS)[number]): LibraryCard => ({ id, section: "yours", title: name, summary: line, subject: "", capabilities: [], owner: { name: "You" }, updatedAt: 0, releaseNumber: 1 });
const CARDS = HELPERS.map(cardOf);
/** The place to try an agent reads only its example questions. */
const AGENTS = HELPERS.map(({ asks }) => ({ routing: { examples: asks } }) as unknown as AgentFoundryContent);

export function Check() {
  const sceneRef = useRef<HTMLElement>(null);
  const talkRef = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<number | null>(null);
  const mine = useRef(false);
  const helper = at === null ? null : HELPERS[at]!;

  // Every visit starts from the first question.
  useEffect(() => {
    for (const { id } of HELPERS) window.localStorage.removeItem(`spectra.agent.try.${id}`);
  }, []);
  const take = (index: number) => {
    window.localStorage.removeItem(`spectra.agent.try.${HELPERS[index]!.id}`);
    setAt(index);
  };
  const choose = (index: number) => {
    mine.current = true;
    take(index);
  };
  // The agent is asked something as it is opened, and the first answer is written for the visitor to see it marked.
  useEffect(() => {
    if (at === null) return;
    const { reply } = HELPERS[at]!;
    const gone = new AbortController();
    const { signal } = gone;
    const talk = talkRef.current;
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    // From the first press in the conversation, it is the visitor's.
    talk?.addEventListener("pointerdown", (event) => event.isTrusted && gone.abort(), { capture: true, signal });
    talk?.addEventListener("keydown", () => gone.abort(), { capture: true, signal });
    void (async () => {
      await wait(200);
      if (signal.aborted) return;
      talk?.querySelector<HTMLButtonElement>(".ap-try-examples button")?.click();
      if (!reply) return;
      await wait(1500);
      const box = talk?.querySelector<HTMLTextAreaElement>("textarea");
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      if (!box || !set) return;
      for (let length = 1; length < reply.length + 3; length += 3) {
        if (signal.aborted) return;
        set.call(box, reply.slice(0, length));
        box.dispatchEvent(new Event("input", { bubbles: true }));
        await wait(34);
      }
      await wait(260);
      if (!signal.aborted) talk?.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
    })();
    return () => gone.abort();
  }, [at]);

  useLoop(sceneRef, {
    threshold: 0.2,
    open: async ({ wait, still }) => {
      await wait(80);
      // With less motion nothing goes round: the first agent's conversation is simply there.
      if (still) take(0);
    },
    round: async ({ wait, signal, round }) => {
      // The conversation is the visitor's while they are in it.
      while (mine.current && !signal.aborted) {
        mine.current = false;
        await wait(20_000);
      }
      if (signal.aborted) return;
      const index = round % HELPERS.length;
      take(index);
      await wait(HELPERS[index]!.reply ? 8800 : 5200);
    },
  });

  return (
    <section ref={sceneRef} className="hw-scene" data-lay="left" {...tone("#e6bf2e", "#48c997")} aria-labelledby="hw-check">
      <div className="hw-copy">
        <Thought id="hw-check" text="Agents check it with you.">
          Each agent does one job and can use your own criteria. Use one of these, or make your own.
        </Thought>
      </div>
      <div className="hw-stage hw-check">
        <Scaled width={1160} height={640} shortest={560} least={0.8} className="hw-check-room">
          <ul className="as-shelf hw-shelf">
            {CARDS.map((card, index) => (
              <div key={card.id} className="hw-agent" data-on={at === index || undefined}>
                <AgentShelfCard card={card} onOpen={() => choose(index)} onUse={() => choose(index)} />
              </div>
            ))}
          </ul>
          <div ref={talkRef} className="hw-talk" onPointerDownCapture={(event) => { if (event.isTrusted) mine.current = true; }} onKeyDownCapture={(event) => { if (event.isTrusted) mine.current = true; }} data-on={helper ? "" : undefined}>
            {helper ? (
              <>
                <h3>{helper.name}</h3>
                <AgentTry key={helper.id} agentId={helper.id} agent={AGENTS[at!]!} name={helper.name} ready />
              </>
            ) : null}
          </div>
        </Scaled>
      </div>
    </section>
  );
}
