"use client";

import { useState } from "react";
import { FolderCards } from "@/features/spectra/organization/folder-cards";
import { GmailMessage, GoogleCalendar, GoogleDocs, GoogleDrive, GoogleSheets, GoogleSlides, GoogleTasks } from "../outside/google";
import { dayAt } from "../../world/story";
import { Thought, tone } from "../how-it-works/thought";
import { Crossing } from "./crossing";
import { SlideFace, Typed } from "./faces";
import { AppIcon } from "./icons";
import { BUDGET_ROWS, DAYS, FOLDERS, GOOGLE_TODO, NEW_PERSONAL, NEW_SENT, PERSONAL, SENT, card } from "./own";
import { Days, Emails, Scene, Todos, WorkCard, rise, thing } from "./pieces";

const DOC = card("work-ia", "History IA", 12);
const SHEET = card("cn-budget", "Film night", 95);
const DECK = card("work-deck", "Respiration", 240);
const BLUE = "var(--hue-blue)";
const INKS = ["#039be5", "#33b679", "#f4511e", "#7986cb"];
const noop = () => undefined;

/** Google: files from Drive, the calendar, tasks, and Gmail to send from. */
export function Google() {
  const [events, setEvents] = useState(PERSONAL);
  const [todo, setTodo] = useState(GOOGLE_TODO);
  const [sent, setSent] = useState(SENT);
  const [now] = useState(() => dayAt(0, 20));
  const [days] = useState(() => DAYS.map((day) => new Date(dayAt(day, 12))));
  const tick = (id: string, done?: boolean) => setTodo((was) => was.map((each) => (each.id === id ? { ...each, done: done ?? !each.done } : each)));
  return (
    <Scene id="google" tone={tone("#4285f4", "#48c997")} words={<Thought id="cn-google" text="Your Google, in Spectra.">Files from Drive, your calendar, your tasks, and email from your own Gmail.</Thought>}>
      <Crossing
        id="google"
        glyph="google"
        tint={BLUE}
        name="Google"
        hues={[3, 4.4]}
        pieces={[
          {
            id: "docs",
            name: "Google Docs",
            icon: <AppIcon of="googleDocs" size={32} />,
            theirs: (
              <GoogleDocs icon={<AppIcon of="googleDocs" size={34} />} name="History IA" title="The Enabling Act of 1933">
                <p>The Act was passed by 444 votes to 94. <Typed>It was legal in form, but the conditions of the vote were not free.</Typed></p>
              </GoogleDocs>
            ),
            ours: <WorkCard card={DOC} />,
          },
          {
            id: "calendar",
            name: "Google Calendar",
            icon: <AppIcon of="googleCalendar" size={32} />,
            theirs: <GoogleCalendar icon={<AppIcon of="googleCalendar" size={32} />} days={days} first={15} last={19} items={[...PERSONAL.map((each, index) => ({ ...each, ink: INKS[index] })), { ...NEW_PERSONAL, ink: "#8e24aa", fresh: true }]} />,
            ours: <Days items={events} provider="google" ink={BLUE} hour={46} />,
          },
          {
            id: "mail",
            name: "Gmail",
            icon: <AppIcon of="gmail" size={32} />,
            theirs: <GmailMessage to="Leo" subject="Yeast lab report"><Typed>Hi Leo, here is my lab report. Can you check the graph?</Typed></GmailMessage>,
            ours: <Emails items={sent} outgoing />,
          },
          {
            id: "tasks",
            name: "Google Tasks",
            icon: <AppIcon of="googleTasks" size={32} />,
            theirs: <GoogleTasks icon={<AppIcon of="googleTasks" size={26} />} list="My Tasks" items={GOOGLE_TODO.map((each, index) => ({ ...each, fresh: index === 1 }))} />,
            ours: <Todos items={todo} list="My Tasks" icon="google" ink={BLUE} onTick={tick} />,
          },
          {
            id: "sheets",
            name: "Google Sheets",
            icon: <AppIcon of="googleSheets" size={32} />,
            theirs: <GoogleSheets icon={<AppIcon of="googleSheets" size={34} />} name="Film night" rows={BUDGET_ROWS} at={[1, 2]} />,
            ours: <WorkCard card={SHEET} />,
          },
          {
            id: "slides",
            name: "Google Slides",
            icon: <AppIcon of="googleSlides" size={32} />,
            theirs: <GoogleSlides icon={<AppIcon of="googleSlides" size={34} />} name="Respiration" slides={[<SlideFace key="0" of={0} />, <SlideFace key="1" of={1} />, <SlideFace key="2" of={2} />]}><SlideFace of={0} /></GoogleSlides>,
            ours: <WorkCard card={DECK} />,
          },
          {
            id: "files",
            name: "Google Drive",
            icon: <AppIcon of="drive" size={32} />,
            carries: <AppIcon of="googleDocs" size={34} />,
            theirs: (
              <GoogleDrive
                icon={<AppIcon of="drive" size={34} />}
                folders={FOLDERS.map(({ name }) => name)}
                files={[
                  { name: "Respiration", icon: <AppIcon of="googleSlides" size={18} />, face: <SlideFace of={0} /> },
                  { name: "Four stages", icon: <AppIcon of="googleSlides" size={18} />, face: <SlideFace of={2} /> },
                ]}
              />
            ),
            ours: <FolderCards folders={FOLDERS} now={now} onOpen={noop} onMenu={noop} />,
          },
        ]}
        onStart={() => {
          setEvents(PERSONAL);
          setTodo(GOOGLE_TODO);
          setSent(SENT);
        }}
        story={async ({ send, wait, over }) => {
          await send("calendar");
          if (over()) return;
          setEvents([...PERSONAL, NEW_PERSONAL]);
          await wait(30);
          rise(thing("google", NEW_PERSONAL.id));
          await wait(700);
          await send("docs");
          rise(thing("google", DOC.id));
          await wait(700);
          if (over()) return;
          tick("yeast", true);
          await send("tasks", true);
          await wait(700);
          if (over()) return;
          setSent([NEW_SENT(), ...SENT()]);
          await wait(30);
          rise(document.querySelector('[data-of="google"] .mail-row'));
          await send("mail", true);
          await wait(700);
          if (over()) return;
          await send("sheets");
          rise(thing("google", SHEET.id));
          await wait(2600);
        }}
      />
    </Scene>
  );
}
