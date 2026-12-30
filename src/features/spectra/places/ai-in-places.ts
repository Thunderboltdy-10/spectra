import { api } from "../../../../convex/_generated/api";
import { handPlace, type HandStep } from "../app-map/hand-places";
import { askOnce } from "../data/use-kept-query";
import { PlaceRoom, type RoomKey } from "./place-room";

/*
 * A person's own AI, at work on something in a shared place, seen by the others
 * there: its cursor goes to the thing on their page, as it does on this one
 * (hand/play.ts). The others see it wherever this person is, so when this page
 * isn't in that place their AI goes there alone, and leaves once it is done.
 */

/** The places this page is in now. */
export const liveRooms = new Map<RoomKey, PlaceRoom>();
const alone = new Map<RoomKey, { room: PlaceRoom; leaves?: ReturnType<typeof setTimeout> }>();

/** Changes nobody presses a control for, but which are made to a thing that stands in a place. */
const ON_THE_THING: ReadonlySet<string> = new Set(["work.edit", "work.add_picture"]);
/** Where a thing is hardly ever changes between two steps. */
const KNOWN_MS = 60_000;
/** From what is taken to where it goes. */
const CARRY_MS = 900;
const STAYS_MS = 4_500;
const LEAVES_MS = 9_000;

const known = new Map<string, { at: number; room: Promise<RoomKey | null> }>();
function roomOf(id: string): Promise<RoomKey | null> {
  const before = known.get(id);
  if (before && Date.now() - before.at < KNOWN_MS) return before.room;
  const room = askOnce(api.placeRooms.near, { ids: [id] }).then((found) => (found?.[0]?.room as RoomKey | undefined) ?? null);
  known.set(id, { at: Date.now(), room });
  if (known.size > 200) known.delete(known.keys().next().value!);
  return room;
}

/** The room itself, while the AI is at it. */
function presentIn(key: RoomKey): PlaceRoom {
  const live = liveRooms.get(key);
  if (live) return live;
  const there = alone.get(key) ?? { room: new PlaceRoom(key, () => undefined, true) };
  clearTimeout(there.leaves);
  there.leaves = setTimeout(() => {
    alone.delete(key);
    there.room.close();
  }, LEAVES_MS);
  alone.set(key, there);
  return there.room;
}

let presses = 0;
const resting = new Map<string, ReturnType<typeof setTimeout>>();

/** A step of the AI as it starts, told to whoever else is where it happens. */
export async function tellPlaces(task: string, step: HandStep): Promise<void> {
  const { target, to } = step;
  if (!target || !(ON_THE_THING.has(step.command) || handPlace(step)?.press.length)) return;
  const key = await roomOf(target);
  if (!key) return;
  const point = (on: string, more: { n?: number; d?: string } = {}) => presentIn(key).sayAi(task, { on: [on], x: 0.4, y: 0.5, ...more });
  point(target, { n: (presses += 1) });
  if (to) setTimeout(() => point(to, { d: target }), CARRY_MS);
  // Moved, it may be somewhere else from now on.
  if (to) known.delete(target);
  const rests = `${key}|${task}`;
  clearTimeout(resting.get(rests));
  resting.set(
    rests,
    setTimeout(() => {
      resting.delete(rests);
      (liveRooms.get(key) ?? alone.get(key)?.room)?.sayAi(task, null);
    }, STAYS_MS),
  );
}
