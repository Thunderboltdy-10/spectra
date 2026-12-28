"use client";

import { useState, type CSSProperties } from "react";
import { BlockFace } from "@/features/spectra/calendar/ui/block-face";
import { DueTask } from "@/features/spectra/organization/due-task";
import { WorkspaceTiles } from "@/features/spectra/organization/library-shelf";
import { inkStyle, useClassBook } from "@/features/spectra/school/use-class-book";
import type { SchoolTask } from "@/features/spectra/school/school-model";
import { useWorld } from "../../kit/world-context";
import { folderOf } from "../../world/classes";
import { schoolTask, schoolDay } from "../../world/school";
import { CLASSES, type ClassKey } from "../../world/works";
import { dayAt } from "../../world/story";
import type { HowWorld } from "../how-it-works/how-world";
import { TaskLine } from "../outside/managebac";
import { Web } from "../outside/marks";
import { Thought, tone } from "../how-it-works/thought";
import { Branches } from "./branches";
import { AppIcon } from "./icons";
import { Scene, rise, thing } from "./pieces";

type Lesson = { from: string; to: string; room: string };
const ORDER: ClassKey[] = ["biology", "history", "maths", "english", "spanish"];
const LESSONS: Record<ClassKey, Lesson> = {
  biology: { from: "8:30", to: "9:25", room: "Lab 2" },
  history: { from: "9:30", to: "10:25", room: "Room 14" },
  maths: { from: "10:45", to: "11:40", room: "Room 8" },
  english: { from: "11:45", to: "12:40", room: "Room 21" },
  spanish: { from: "1:30", to: "2:25", room: "Room 5" },
};
const due = (id: string, key: ClassKey, title: string, days: number, hour: number) =>
  ({ ...schoolTask({ id, kind: "deadline", title, classId: CLASSES[key].providerClassId, startAt: dayAt(schoolDay(days), hour) } as unknown as Parameters<typeof schoolTask>[0]), taskType: null }) as unknown as SchoolTask;
const SET: Record<ClassKey, SchoolTask> = {
  biology: due("cn-bio", "biology", "Unit test: cell respiration", 2, 10),
  history: due("cn-his", "history", "Source analysis: the Enabling Act", 3, 8),
  maths: due("cn-mat", "maths", "Problem set 4: sequences", 1, 8),
  english: due("cn-eng", "english", "Paper 2 practice essay", 5, 8),
  spanish: due("cn-spa", "spanish", "Oral: el medio ambiente", 6, 9),
};
const NEXT: Partial<Record<ClassKey, SchoolTask>> = {
  biology: due("cn-bio2", "biology", "Yeast lab report", 4, 16),
  english: due("cn-eng2", "english", "Unseen poem: notes", 4, 8),
};
const noop = () => undefined;

/** The same class as ManageBac has it: its name in the list of classes, its lesson in the timetable, and the task. */
function Theirs({ subject, task, lesson }: { subject: ClassKey; task: SchoolTask; lesson: Lesson }) {
  const at = new Date(task.dueAt ?? 0);
  const course = `IB DP ${CLASSES[subject].title} (DP 1)`;
  return (
    <div className="wx-mb cn-mb">
      <span className="cn-mb-class"><i><Web icon="map" size={20} /></i><span><b>{course}</b><small>{CLASSES[subject].teacher}</small></span></span>
      <span className="cn-mb-lesson"><b>{lesson.from} - {lesson.to}</b><small>{lesson.room}</small></span>
      <div className="wx-mb-task"><TaskLine task={{ title: task.title, when: `${at.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`, of: course, tags: [TAGS[subject]], hue: TAGS[subject] === "Test" ? "amber" : TAGS[subject] === "Summative" ? "red" : "navy" }} /></div>
    </div>
  );
}
const TAGS = { biology: "Test", history: "Formative", maths: "Formative", english: "Summative", spanish: "Summative" } as const;

/** ManageBac: the classes, their lessons and what is due in each. */
export function ManageBac() {
  const world = useWorld() as HowWorld;
  const book = useClassBook();
  const [set, setSet] = useState(SET);
  const [now] = useState(() => dayAt(0, 20));
  const places = world.places;
  return (
    <Scene id="managebac" tone={tone("#f08a62", "#9176e8")} words={<Thought id="cn-managebac" text="Your ManageBac, in Spectra.">Your school connects it. Your classes, your lessons and what is due come by themselves.</Thought>}>
      <Branches
        id="managebac"
        glyph="school"
        tint="var(--ink-violet)"
        name="ManageBac"
        way="across"
        hues={[0.8, 5]}
        branches={ORDER.map((key) => {
          const { title, providerClassId } = CLASSES[key];
          const identity = book.of(providerClassId, title);
          const lesson = LESSONS[key];
          return {
            id: key,
            carries: <AppIcon of="managebac" size={30} />,
            before: <Theirs subject={key} task={set[key]} lesson={lesson} />,
            children: (
              <div className="cn-class cal-sheet" style={inkStyle(identity)}>
                <div className="cn-class-cover" data-port><WorkspaceTiles nodes={places.filter(({ nodeId }) => nodeId === folderOf(key))} now={now} onOpen={noop} onMenu={noop} /></div>
                <button type="button" className="spectra-calendar-block group overflow-hidden text-left" style={{ "--block-ink": "var(--class-ink)" } as CSSProperties}>
                  <BlockFace from={lesson.from} until={lesson.to} title={lesson.room} />
                </button>
                <div className="class-due" data-thing={`due-${key}`}><DueTask task={set[key]} now={now} open={{ onClick: noop }} /></div>
              </div>
            ),
          };
        })}
        story={async ({ send, wait, over }) => {
          for (const key of ["biology", "english"] as const) {
            await send(key);
            if (over()) return;
            setSet((was) => ({ ...was, [key]: NEXT[key]! }));
            await wait(30);
            rise(thing("managebac", `due-${key}`));
            await wait(1800);
          }
          await wait(1200);
          if (over()) return;
          setSet(SET);
          await wait(1200);
        }}
      />
    </Scene>
  );
}
