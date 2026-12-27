"use client";

import { useState } from "react";
import { Thought, tone } from "../how-it-works/thought";
import { Branches } from "./branches";
import { AppIcon } from "./icons";
import { INBOX, MICROSOFT_TODO, NEW_EMAIL, NEW_SCHOOL, SCHOOL, card } from "./own";
import { Days, Emails, Scene, Todos, WorkCard, rise, thing } from "./pieces";

const CARDS = [card("cn-speech", "Speech for the open evening", 20, "docx"), card("cn-times", "Rates of reaction", 130, "xlsx"), card("work-deck", "Respiration in five slides", 300, "pptx")];
const VIOLET = "var(--hue-violet)";

/** Microsoft: Office files, the Outlook calendar and mail, and To Do. */
export function Microsoft() {
  const [events, setEvents] = useState(SCHOOL);
  const [todo, setTodo] = useState(MICROSOFT_TODO);
  const [mail, setMail] = useState(INBOX);
  const [front, setFront] = useState(0);
  const tick = (id: string, done?: boolean) => setTodo((was) => was.map((each) => (each.id === id ? { ...each, done: done ?? !each.done } : each)));
  return (
    <Scene id="microsoft" tone={tone("#6f7bea", "#4fb3e6")} words={<Thought id="cn-microsoft" text="Your Microsoft, in Spectra.">Word, Excel and PowerPoint, your Outlook calendar and mail, and To Do.</Thought>}>
      <Branches
        id="microsoft"
        glyph="microsoft"
        tint={VIOLET}
        name="Microsoft"
        way="down"
        hues={[4, 5.4]}
        branches={[
          {
            id: "files",
            name: "OneDrive",
            from: <AppIcon of="onedrive" size={34} />,
            carries: <AppIcon of={(["word", "excel", "powerpoint"] as const)[front]!} size={34} />,
            children: <div className="cn-stack" data-front={front}>{CARDS.map((each, index) => <div key={each.id} data-at={(index - front + CARDS.length) % CARDS.length} onClick={() => setFront(index)}><WorkCard card={each} /></div>)}</div>,
          },
          { id: "mail", name: "Outlook mail", from: <AppIcon of="outlook" size={34} />, carries: <AppIcon of="outlook" size={34} />, children: <Emails items={mail} /> },
          { id: "calendar", name: "Outlook calendar", from: <AppIcon of="outlook" size={34} />, carries: <AppIcon of="outlook" size={34} />, children: <Days items={events} icon="outlook" ink={VIOLET} /> },
          { id: "tasks", name: "To Do", from: <AppIcon of="todo" size={34} />, carries: <AppIcon of="todo" size={34} />, children: <Todos items={todo} list="Tasks" icon="outlook" ink={VIOLET} onTick={tick} /> },
        ]}
        story={async ({ send, wait, over }) => {
          await send("mail");
          if (over()) return;
          setMail([NEW_EMAIL(), ...INBOX()]);
          await wait(30);
          rise(document.querySelector('[data-of="microsoft"] .mail-row'));
          await wait(1200);
          for (const next of [1, 2, 0]) {
            if (over()) return;
            setFront(next);
            await send("files");
            await wait(700);
          }
          await send("calendar");
          if (over()) return;
          setEvents([...SCHOOL, NEW_SCHOOL]);
          await wait(30);
          rise(thing("microsoft", NEW_SCHOOL.id));
          await wait(1100);
          if (over()) return;
          tick("speech", true);
          await send("tasks", true);
          await wait(2400);
          if (over()) return;
          setMail(INBOX);
          setEvents(SCHOOL);
          tick("speech", false);
          await wait(900);
        }}
      />
    </Scene>
  );
}
