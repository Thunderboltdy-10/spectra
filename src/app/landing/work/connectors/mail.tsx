"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { editorIn } from "../../kit/doc-hand";
import { useHands } from "../../spectra/hands";
import { flash, shine } from "../../spectra/light/light";
import { useLoop, type Beat } from "../../spectra/loop";
import { Scaled, Window } from "../../spectra/window";
import { YOU } from "../how-it-works/how-world";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { Connected } from "./beside-world";
import { Gmail, OutlookInbox } from "./mail-apps";
import { Outside } from "./outside";
import { ADDED, ARRIVES, Post, WRITTEN } from "./post";
import { useWhich } from "./which";

const MailApplication = dynamic(() => import("@/features/spectra/mail/ui/mail-application").then((module) => module.MailApplication), { ssr: false, loading: () => <div className="sp-calendar-ghost" /> });

/*
 * Their mail in Spectra. Outlook's inbox is read there, and what is opened or
 * flagged in one is in the other. With Gmail an email is written there with the
 * work it is about, and is in Gmail's Sent the moment it goes.
 */
export function Mail() {
  const { of } = useWhich();
  const google = of === "google";
  return (
    <section className="hw-scene cn-mail" data-lay="right" {...(google ? tone("#ef7d6b", "#f4b860") : tone("#4f9fe6", "#6f8bea"))} aria-labelledby="cn-mail">
      <div className="hw-copy">
        <Thought id="cn-mail" text={google ? "Send work from Gmail." : "Your Outlook mail, here too."}>
          {google ? "Write the email in Spectra, with the work attached. It goes from your own address." : "Read, answer and send without leaving your work. Outlook always shows the same."}
        </Thought>
      </div>
      <Both key={of} google={google} />
    </section>
  );
}

function Both({ google }: { google: boolean }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [post] = useState(() => new Post(google ? "google" : "microsoft"));
  const [outside] = useState(() => new Outside(google ? "google" : "microsoft"));
  const inbox = useSyncExternalStore(post.on, () => post.inbox, () => post.inbox);
  const sent = useSyncExternalStore(post.on, () => post.sent, () => post.sent);
  const [open, setOpen] = useState<string | null>(null);
  const theirs = useTheirs();
  const { layer, hand } = useHands();
  /** Spectra's Mail starts over with each round. */
  const [turn, setTurn] = useState(0);
  /** It asks Microsoft for the inbox as soon as it is there, so it waits for the answers to be ready. */
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const stop = post.answer();
    setReady(true);
    return stop;
  }, [post]);
  useEffect(() => {
    if (stageRef.current) shine("cn-mail", { el: stageRef.current, at: [0.5, 0.5], rx: 640, ry: 400, strength: 0.4, hues: google ? [0.6, 1.6] : [3.8, 4.8], flow: 0.4, ease: 1200 });
  }, [google]);

  const all = (selector: string) => [...(stageRef.current?.querySelectorAll<HTMLElement>(selector) ?? [])];
  const inSpectra = (text: string) => all(".cn-mail-spectra .mail-row").find((row) => row.textContent?.includes(text));
  const found = async (find: () => HTMLElement | undefined, { wait, signal }: Beat) => {
    for (let tries = 0; tries < 60 && !signal.aborted; tries += 1) {
      const node = find();
      if (node) return node;
      await wait(60);
    }
  };
  const light = (el?: HTMLElement) => el && flash({ el, rx: 230, ry: 80, strength: 0.7, hues: google ? [0.6, 1.4] : [3.6, 4.6], hold: 700 });
  const press = async (node: HTMLElement | undefined, beat: Beat, done?: () => void) => {
    if (!node || theirs.now() || beat.signal.aborted) return;
    const you = hand(YOU, beat.signal);
    await you.show(node, [0.5, 0.55]);
    await you.press();
    if (done) done();
    else node.click();
    void you.hide().then(() => you.remove());
  };

  const outlook = async (beat: Beat) => {
    await beat.wait(700);
    post.arrive({ ...ARRIVES, at: Date.now() });
    light(all('.cn-mail-app [data-mail="leo"]')[0]);
    const row = await found(() => inSpectra(ARRIVES.subject), beat);
    light(row);
    await beat.wait(1100);
    await press(row?.querySelector<HTMLElement>(".mail-row-hit") ?? undefined, beat);
    setOpen("leo");
    await beat.wait(2200);
    await press(all('.cn-mail-app [data-mail="leo"] .cn-ol-flag')[0], beat);
    light(inSpectra(ARRIVES.subject));
    await beat.wait(3000);
  };
  const gmail = async (beat: Beat) => {
    await beat.wait(260);
    const row = await found(() => all(".cn-mail-spectra .mail-row-hit")[0], beat);
    await beat.wait(500);
    await press(row, beat);
    await found(() => all(".cn-mail-spectra .mail-body .ProseMirror")[0], beat);
    await beat.wait(300);
    const editor = editorIn(all(".cn-mail-spectra .mail-body")[0] ?? null);
    for (let to = 1; editor && to <= ADDED.length && !beat.signal.aborted && !theirs.now(); to += 1) {
      editor.commands.insertContentAt(1 + WRITTEN.length + to - 1, { type: "text", text: ADDED[to - 1]! });
      await beat.wait(24);
    }
    if (!theirs.now()) post.write(WRITTEN + ADDED);
    await beat.wait(300);
    await press(all(".cn-mail-spectra .mail-send button")[0], beat);
    const arrived = await found(() => all(".cn-mail-app [data-new]")[0], beat);
    light(arrived);
    await beat.wait(1000);
    await press(arrived?.querySelector("button") ?? undefined, beat);
    await beat.wait(3400);
  };

  useLoop(stageRef, {
    threshold: 0.4,
    open: ({ still }) => {
      if (!still) return;
      if (google) {
        post.write(WRITTEN + ADDED);
        post.send();
      } else post.arrive(ARRIVES);
    },
    round: async (beat) => {
      if ((await theirs.done(beat)) || beat.round) {
        post.again();
        setOpen(null);
        setTurn((was) => was + 1);
      }
      await (google ? gmail : outlook)(beat);
    },
  });

  return (
    <div ref={stageRef} className="hw-stage cn-mail-stage" {...theirs.on}>
      <div className="cn-mail-spectra">
        <Connected outside={outside} also={post}>
          <Window at="library" width={1060} height={700} shortest={520} label="Spectra">{ready ? <MailApplication key={turn} /> : null}</Window>
        </Connected>
      </div>
      <div className="cn-pair-app cn-mail-app" data-of={google ? "gmail" : "outlook"}>
        <Scaled width={google ? 640 : 430} height={google ? 330 : 350} shortest={google ? 330 : 350} least={0.7}>
          {google ? <Gmail sent={sent} open={open} onOpen={setOpen} /> : (
            <OutlookInbox
              inbox={inbox}
              at={open}
              onOpen={(id) => {
                setOpen(id);
                post.change(id, { read: true });
              }}
              onFlag={(id, flagged) => post.change(id, { flagged })}
            />
          )}
        </Scaled>
      </div>
      {layer}
    </div>
  );
}
