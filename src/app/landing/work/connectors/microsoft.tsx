"use client";

import { useState } from "react";
import { dayAt } from "../../world/story";
import { Thought, tone } from "../how-it-works/thought";
import { ExcelSheet, MicrosoftToDo, OutlookCalendar, OutlookMail, PowerPointDeck, WordPage, type Post } from "../outside/microsoft";
import { Crossing } from "./crossing";
import { SlideFace, Typed } from "./faces";
import { AppIcon } from "./icons";
import { DAYS, INBOX, MICROSOFT_TODO, NEW_EMAIL, NEW_SCHOOL, SCHOOL, TIMES_ROWS, card } from "./own";
import { Days, Emails, Scene, Todos, WorkCard, rise, thing } from "./pieces";

const SPEECH = card("cn-speech", "Speech for the open evening", 20, "docx");
const RATES = card("cn-times", "Rates of reaction", 130, "xlsx");
const SLIDES = card("work-deck", "Respiration in five slides", 300, "pptx");
const VIOLET = "var(--hue-violet)";
const POSTS: Post[] = [
  { id: "m0", who: "Leo", subject: "Yeast results for the report", words: "I timed the last tube again and it gave 2.3 cm³.", when: "7:42 PM", unread: true, fresh: true, ink: "#8764b8" },
  { id: "m1", who: "Football club", subject: "Training is on pitch 2", words: "Same time, bring both shirts.", when: "6:07 PM", unread: true, ink: "#498205" },
  { id: "m2", who: "School library", subject: "Your book is due back", words: "The Weimar Republic is due back this week.", when: "4:12 PM", ink: "#ca5010" },
  { id: "m3", who: "Maya", subject: "Notes from Tuesday", words: "Thank you! The diagram is on the second page.", when: "1:30 PM", ink: "#0078d4" },
];

/** Microsoft: Office files, the Outlook calendar and mail, and To Do. */
export function Microsoft() {
  const [events, setEvents] = useState(SCHOOL);
  const [todo, setTodo] = useState(MICROSOFT_TODO);
  const [mail, setMail] = useState(INBOX);
  const [days] = useState(() => DAYS.slice(0, 3).map((day) => new Date(dayAt(day, 12))));
  const tick = (id: string, done?: boolean) => setTodo((was) => was.map((each) => (each.id === id ? { ...each, done: done ?? !each.done } : each)));
  return (
    <Scene id="microsoft" tone={tone("#6f7bea", "#4fb3e6")} words={<Thought id="cn-microsoft" text="Your Microsoft, in Spectra.">Word, Excel and PowerPoint, your Outlook calendar and mail, and To Do.</Thought>}>
      <Crossing
        id="microsoft"
        glyph="microsoft"
        tint={VIOLET}
        name="Microsoft"
        hues={[4, 5.4]}
        pieces={[
          { id: "mail", name: "Outlook mail", icon: <AppIcon of="outlook" size={34} />, theirs: <OutlookMail items={POSTS} />, ours: <Emails items={mail} /> },
          { id: "calendar", name: "Outlook calendar", icon: <AppIcon of="outlook" size={34} />, theirs: <OutlookCalendar days={days} first={15} last={19} items={[...SCHOOL, { ...NEW_SCHOOL, fresh: true }]} />, ours: <Days items={events} provider="microsoft" ink={VIOLET} days={3} hour={46} /> },
          {
            id: "word",
            name: "Word",
            icon: <AppIcon of="word" size={34} />,
            theirs: (
              <WordPage icon={<AppIcon of="word" size={24} />} name="Speech for the open evening" title="Speech for the open evening">
                <p>Good evening, and thank you for coming.</p>
                <p>I joined this school three years ago and got lost on the way to my first lesson. <Typed>Someone I had never met walked me there.</Typed></p>
              </WordPage>
            ),
            ours: <WorkCard card={SPEECH} />,
          },
          { id: "tasks", name: "To Do", icon: <AppIcon of="todo" size={34} />, theirs: <MicrosoftToDo list="Tasks" items={MICROSOFT_TODO.slice(0, 3).map((each, index) => ({ ...each, fresh: index === 1 }))} />, ours: <Todos items={todo} list="Tasks" icon="outlook" ink={VIOLET} onTick={tick} /> },
          { id: "excel", name: "Excel", icon: <AppIcon of="excel" size={34} />, theirs: <ExcelSheet icon={<AppIcon of="excel" size={24} />} name="Rates of reaction" rows={TIMES_ROWS} at={[2, 3]} />, ours: <WorkCard card={RATES} /> },
          { id: "slides", name: "PowerPoint", icon: <AppIcon of="powerpoint" size={34} />, theirs: <PowerPointDeck icon={<AppIcon of="powerpoint" size={24} />} name="Respiration in five slides" slides={[<SlideFace key="0" of={0} />, <SlideFace key="1" of={1} />, <SlideFace key="2" of={2} />]}><SlideFace of={0} /></PowerPointDeck>, ours: <WorkCard card={SLIDES} /> },
        ]}
        onStart={() => {
          setMail(INBOX);
          setEvents(SCHOOL);
          setTodo(MICROSOFT_TODO);
        }}
        story={async ({ send, wait, over }) => {
          await send("mail");
          if (over()) return;
          setMail([NEW_EMAIL(), ...INBOX()]);
          await wait(30);
          rise(document.querySelector('[data-of="microsoft"] .mail-row'));
          await wait(700);
          await send("word");
          rise(thing("microsoft", SPEECH.id));
          await wait(700);
          if (over()) return;
          await send("calendar");
          setEvents([...SCHOOL, NEW_SCHOOL]);
          await wait(30);
          rise(thing("microsoft", NEW_SCHOOL.id));
          await wait(700);
          if (over()) return;
          tick("speech", true);
          await send("tasks", true);
          await wait(700);
          if (over()) return;
          await send("excel");
          rise(thing("microsoft", RATES.id));
          await wait(2600);
        }}
      />
    </Scene>
  );
}
