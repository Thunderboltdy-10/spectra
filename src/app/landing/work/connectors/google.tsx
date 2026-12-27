"use client";

import { useState } from "react";
import { Thought, tone } from "../how-it-works/thought";
import { Branches } from "./branches";
import { AppIcon } from "./icons";
import { GOOGLE_TODO, NEW_PERSONAL, NEW_SENT, PERSONAL, SENT, card } from "./own";
import { Cards, Days, Emails, Scene, Todos, rise, thing } from "./pieces";

const CARDS = [card("work-ia", "History IA", 12), card("cn-budget", "Film night", 95), card("work-deck", "Respiration", 240)];
const BLUE = "var(--hue-blue)";

/** Google: Drive files, the calendar, tasks, and Gmail to send from. */
export function Google() {
  const [events, setEvents] = useState(PERSONAL);
  const [todo, setTodo] = useState(GOOGLE_TODO);
  const [sent, setSent] = useState(SENT);
  const tick = (id: string, done?: boolean) => setTodo((was) => was.map((each) => (each.id === id ? { ...each, done: done ?? !each.done } : each)));
  return (
    <Scene id="google" tone={tone("#4285f4", "#48c997")} words={<Thought id="cn-google" text="Your Google, in Spectra.">Files from Drive, your calendar, your tasks, and email from your own Gmail.</Thought>}>
      <Branches
        id="google"
        glyph="google"
        tint={BLUE}
        name="Google"
        way="across"
        hues={[3, 4.4]}
        branches={[
          { id: "files", name: "Drive", from: <AppIcon of="drive" size={30} />, carries: <AppIcon of="googleDocs" size={34} />, children: <Cards cards={CARDS} /> },
          { id: "calendar", name: "Calendar", from: <AppIcon of="googleCalendar" size={30} />, carries: <AppIcon of="googleCalendar" size={30} />, children: <Days items={events} icon="google" ink={BLUE} /> },
          { id: "tasks", name: "Tasks", from: <AppIcon of="googleTasks" size={30} />, carries: <AppIcon of="googleTasks" size={30} />, children: <Todos items={todo} list="My Tasks" icon="google" ink={BLUE} onTick={tick} /> },
          { id: "mail", name: "Gmail", from: <AppIcon of="gmail" size={30} />, carries: <AppIcon of="gmail" size={30} />, children: <Emails items={sent} outgoing /> },
        ]}
        story={async ({ send, wait, over }) => {
          await send("calendar");
          if (over()) return;
          setEvents([...PERSONAL, NEW_PERSONAL]);
          await wait(30);
          rise(thing("google", NEW_PERSONAL.id));
          await wait(1100);
          await send("files");
          rise(thing("google", CARDS[0]!.id));
          await wait(1100);
          if (over()) return;
          tick("yeast", true);
          await send("tasks", true);
          await wait(1100);
          if (over()) return;
          setSent([NEW_SENT(), ...SENT()]);
          await wait(30);
          rise(document.querySelector('[data-of="google"] .mail-row'));
          await send("mail", true);
          await wait(2600);
          if (over()) return;
          setEvents(PERSONAL);
          tick("yeast", false);
          setSent(SENT);
          await wait(900);
        }}
      />
    </Scene>
  );
}
