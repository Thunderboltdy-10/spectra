import type { Playhead } from "../live/playhead";
import { arrive, clamp, glide, leave, level, linear, mix, pose, seg, track, writer, type Key } from "./engine";
import { AT, LINES } from "./script";
import type { Subject } from "./subjects";

/*
 * The choreography. Three windows share one place on the stage: ManageBac in
 * Chrome, Spectra, and Word. The score moves them past each other for the beat
 * the scroll is at, and says what is on in Spectra's own (live/playhead.ts).
 */

type Pose = { x: number; y: number; s: number; ry: number; rx: number; o: number };

/** Places are in shares of the stage, so they hold on every screen. */
const HOME: Pose = { x: 0, y: 0, s: 1, ry: 0, rx: 0, o: 1 };

const appKeys = (low: number): Key<Pose>[] => [
  [0, { y: low, s: 0.94, rx: 9 }],
  [1.2, { y: -0.015, s: 0.88, rx: 0 }],
  [2.15, {}],
  [3.0, { y: 0, s: 1 }],
  [15.8, {}],
  [16.6, { s: 0.9, x: -0.05 }],
  [17.7, {}],
  [18.4, { s: 1, x: 0 }],
];
const MANAGEBAC: Key<Pose>[] = [
  [0.25, { y: 1.05, s: 0.94, rx: -8 }],
  [1.3, { y: 0, s: 1, rx: 0 }],
  [2.15, {}],
  [3.0, { x: -1.08, s: 0.84, ry: 24 }, leave],
];
const WORD: Key<Pose>[] = [
  [15.75, { x: 1.08, s: 0.84, ry: -24 }],
  [16.6, { x: 0, s: 1, ry: 0 }, arrive],
  [17.7, {}],
  [18.4, { x: 1.08, s: 0.84, ry: -24 }, leave],
];

/** How far through a stretch, at the pace of the scroll. */
const through = (t: number, [from, to]: readonly [number, number]) => seg(t, from, to, linear);

type Point = { x: number; y: number };

const named = (scope: string, name: string) => (window: HTMLElement | null) => [...(window?.querySelectorAll(`${scope} button`) ?? [])].find((button) => button.textContent?.trim() === name);

/** What the student presses: when they set off, are there, press and go, and what in which window. */
const PRESSES: [from: number, there: number, down: number, gone: number, inside: "app" | "mb", find: (window: HTMLElement | null) => Element | null | undefined][] = [
  [1.35, 1.9, 2.0, 2.3, "mb", (window) => window?.querySelector('[data-k="mb-row"] b')],
  [3.35, 4.2, 4.36, 4.75, "app", named(".work-page", "Continue")],
  [20.85, 21.4, 21.55, 21.85, "app", named(".as-shelf", "Use in chat")],
  [24.85, 25.2, 25.3, 25.5, "app", named(".ap-question-foot", "Continue")],
];

export type Stage = { root: HTMLElement; world: HTMLElement; head: Playhead; subject: Subject; /** Where the opening words end, from the top of the stage. */ opening: number; windowed: { top: number; width: number; height: number } };

export function compose({ root, world, head, subject, windowed, opening }: Stage) {
  const write = writer();
  const part = (key: string) => root.querySelector<HTMLElement>(`[data-k="${key}"]`);
  const width = root.clientWidth;
  const height = root.clientHeight;
  const windows = { app: part("app"), mb: part("mb"), word: part("word") };
  const pointer = part("pointer");
  const hero = part("hero");
  const foot = part("hero-foot");
  const glow = part("glow");
  const typed = part("word-typed");
  const lines = LINES.map((line) => {
    const node = root.querySelector<HTMLElement>(`[data-line="${line.id}"]`);
    return { ...line, node, words: [...(node?.querySelectorAll<HTMLElement>("[data-word]") ?? [])] };
  });
  // At the top Spectra's window stands under the words, as much of it as fits.
  const under = opening + Math.max(34, height * 0.055) - windowed.top;
  const app = track(HOME, appKeys(clamp((under - windowed.height * 0.03) / height, 0.1, 0.5)));
  const mb = track(HOME, MANAGEBAC);
  const word = track(HOME, WORD);
  const shade = level([[0, 1], [0.6, 0.55], [1.2, 0.55], [2.2, 0.55], [3, 1], [15.8, 1], [16.6, 0.5], [17.7, 0.5], [18.4, 1]]);
  const light = level([[0, 0.8], [1.3, 0.5], [3, 0.85], [16, 0.85], [16.6, 0.5], [18.4, 0.85]]);

  /** Where a thing in a window is, from the window's own top left, whatever pose it is in now. */
  const spot = (node: Element, window: HTMLElement | null, at: Point): Point => {
    if (!window) return { x: windowed.width / 2, y: windowed.height / 2 };
    const box = node.getBoundingClientRect();
    const frame = window.getBoundingClientRect();
    const scale = frame.width / windowed.width || 1;
    return { x: (box.left - frame.left + box.width * at.x) / scale, y: (box.top - frame.top + box.height * at.y) / scale };
  };
  const spots: (Point | undefined)[] = [];

  const body = (node: HTMLElement | null, { x, y, s, ry, rx, o }: Pose, on: boolean) => {
    write(node, "visibility", on ? "visible" : "hidden");
    if (!on) return;
    write(node, "transform", pose(x * width, y * height, s, 0, rx, ry));
    write(node, "opacity", String(Math.round(o * 100) / 100));
  };

  return {
    play(t: number, intro: number) {
      const rise = arrive(intro);
      write(world, "opacity", String(Math.round(clamp(intro * 1.6) * 100) / 100));
      const at = app(t);
      body(windows.app, { ...at, y: at.y + (1 - rise) * 0.16 }, true);
      write(windows.app, "--shade", String(Math.round(shade(t) * 100) / 100));
      body(windows.mb, mb(t), t > 0.25 && t < 3);
      body(windows.word, word(t), t > 15.75 && t < 18.4);
      write(glow, "opacity", String(Math.round(light(t) * rise * 100) / 100));

      // The opening's words go up and out of the way of what rises under them.
      const gone = seg(t, 0.15, 1.05, glide);
      write(hero, "opacity", String(Math.round((1 - clamp(gone * 1.5)) * 100) / 100));
      write(hero, "transform", `translate3d(0, ${Math.round(-gone * height * 0.2)}px, 0)`);
      write(hero, "visibility", gone >= 1 ? "hidden" : "visible");
      write(foot, "opacity", String(Math.round((1 - clamp(gone * 2.4)) * 100) / 100));
      write(foot, "visibility", gone > 0.45 ? "hidden" : "visible");

      for (const { at: [from, to, out, away], node, words } of lines) {
        const on = t > from && t < away;
        write(node, "visibility", on ? "visible" : "hidden");
        if (!on) continue;
        const leaving = seg(t, out, away, linear);
        write(node, "opacity", String(Math.round((1 - leaving) * 100) / 100));
        const span = (to - from) / (words.length + 2);
        words.forEach((each, index) => write(each, "--w", String(Math.round(seg(t, from + index * span, from + (index + 3) * span, linear) * 100) / 100)));
      }

      // The student's own pointer goes to one thing after another, and presses it.
      const press = PRESSES.findIndex(([from, , , gone]) => t > from && t < gone);
      write(pointer, "visibility", press < 0 ? "hidden" : "visible");
      if (press >= 0) {
        const [from, there, down, gone, inside, find] = PRESSES[press]!;
        const window = windows[inside];
        // Where it is, is read until it gets there: the window may still be moving under it.
        const node = t < there || !spots[press] ? find(window) : null;
        if (node) spots[press] = spot(node, window, { x: 0.55, y: 0.6 });
        const to = spots[press] ?? { x: windowed.width / 2, y: windowed.height / 2 };
        const k = seg(t, from, there);
        write(pointer, "transform", `translate3d(${Math.round(mix(windowed.width * 0.76, to.x, k))}px, ${Math.round(mix(windowed.height * 0.9, to.y, k))}px, 0) scale(${t > down && t < down + 0.13 ? 0.84 : 1})`);
        write(pointer, "opacity", String(Math.round(Math.min(seg(t, from, from + 0.12, linear), 1 - seg(t, gone - 0.15, gone, linear)) * 100) / 100));
      }
      write(windows.mb, "data-pointed", t > 1.85 && t < 2.3 ? "true" : "");

      const last = subject.draft.word;
      write(typed, "text", last.slice(0, Math.round(last.length * seg(t, 16.75, 17.5, linear))));

      const page = t < AT.word[1] - 0.05 ? "work" : t < AT.calendar[1] + 0.1 ? "calendar" : t < AT.reader[0] ? "agents" : t < AT.make[0] ? "work" : t < AT.made[1] ? "agents" : "work";
      const tab = t < 4.5 ? "overview" : t < 9.45 ? "draft" : t < 13.1 ? "board" : t < 15.7 ? "sheet" : t < AT.made[1] ? "draft" : "overview";
      const files = through(t, [24.55, 24.85]);
      head.set({
        page,
        tab,
        asked: t > AT.draft[0] ? 0 : Math.round(subject.ask.length * through(t, [AT.ask[0] + 0.25, AT.ask[1] - 0.1])),
        draft: through(t, [AT.draft[0], AT.draft[1] - 0.25]),
        board: through(t, [AT.board[0], AT.board[1] - 0.3]),
        sheet: through(t, [AT.sheet[0], AT.sheet[1] - 0.25]),
        word: t > 17.55 ? 1 : 0,
        planned: t < 18.8 ? 0 : t < 19.15 ? 1 : t < 19.5 ? 2 : 3,
        remarks: t < 22.05 || t > AT.reader[1] ? 0 : t < 22.8 ? 1 : 2,
        agents: t < AT.make[0] - 0.1 ? "shelf" : t < AT.made[0] ? "make" : "made",
        told: Math.round(subject.agents.made.told.length * through(t, [23.8, 24.5])),
        files: files <= 0 ? 0 : files < 1 ? 1 : 2,
      });
    },
  };
}
