"use client";

import { useEffect, useRef, type RefObject } from "react";
import { stableAiActorId } from "../../collaboration/ai-actor-id";
import { resolvePlacement, resolveSurfaceFrame, SURFACE_ATTRIBUTE } from "../../collaboration/interaction-geometry";
import { actIsDrag, presenceColor, TERMINAL_LIFECYCLES, type InteractionAct, type InteractionState } from "../../collaboration/interaction-model";
import { watchedPerson } from "../../collaboration/follow";
import { act } from "../../hand/acting";
import { aiName, handOf, handOut, ownAiLook, personName, type HandLook } from "../../hand/hand";
import { controlByWords } from "../../hand/find";
import { inSight, placeIn, placeOf, type Spot } from "../../hand/place";
import { placementRequest } from "./placement-request";

/*
 * Everyone else at work in an artifact, people and AIs alike, as the one cursor
 * (hand/): it points at what the frame names, presses it, and is the caret
 * where words are written. The frames say what happens; how the cursor gets
 * there, and whether it can be seen at all, is the hand's.
 */

/** Someone whose last frame is older than this has gone. */
const STALE_AFTER_MS = 20_000;
/** A person stopping to think is still there: they leave when they close the work. */
const PERSON_STAYS_MS = 600_000;

const WRITES: ReadonlySet<InteractionAct["kind"]> = new Set(["type", "insert", "delete", "replace"]);
const PRESSES: ReadonlySet<InteractionAct["kind"]> = new Set(["press", "toggle", "menuOpen", "menuSelect", "switchView", "create", "remove", "caret"]);

export function handLook({ actor }: Pick<InteractionState, "actor">, ownAccountId?: string): HandLook {
  if (actor.kind !== "ai") return { name: personName(actor.name), color: presenceColor(actor) };
  const own = !actor.ownerName || (Boolean(ownAccountId) && actor.ownerAccountId === ownAccountId);
  return own ? (actor.ownerName ? { name: aiName(actor.ownerName, actor.assistantName) } : ownAiLook(actor.assistantName)) : { name: aiName(actor.ownerName, actor.assistantName), color: presenceColor(actor) };
}

/** What makes the next frame another thing to go to, rather than the same place further along. */
function goal(state: InteractionState, writing = false) {
  const { act, target } = state;
  if (state.press) return `press|${state.press}|${target?.path}`;
  const where = [target?.artifactId, target?.scope?.id ?? "", target?.path, target?.part ?? ""].join("|");
  if (WRITES.has(act.kind) || writing) return `write|${where}`;
  if (actIsDrag(act)) return `drag|${where}`;
  // A pointer that is moved about is one long move, not a new place each time.
  if (act.kind === "hover") return `hover|${target?.artifactId}`;
  if (act.kind === "caret" && state.actor.kind !== "ai") return `write|${where}`;
  if (act.kind === "select") return `select|${where}|${JSON.stringify(act.span.anchor)}`;
  return `${act.kind}|${where}|${"point" in act ? JSON.stringify(act.point) : ""}|${state.menu?.highlighted ?? ""}`;
}

type Work = { state: InteractionState; goal: string; /** In the middle of its words: the next line is gone to as a caret, not pointed at and clicked. */ writing: boolean };
/** What the frames say between two paragraphs of a document: go to the end of this one, make the next. */
const BETWEEN: ReadonlySet<InteractionAct["kind"]> = new Set(["caret", "focus", "create"]);
const goesOn = ({ act, press, target }: InteractionState, before: Work | undefined) =>
  WRITES.has(act.kind) || (BETWEEN.has(act.kind) && !press && Boolean(before?.writing && target?.path?.startsWith("/blocks") && target.artifactId === before.state.target?.artifactId));

export function useHands(anchorRef: RefObject<HTMLElement | null>, states: readonly InteractionState[], ownAccountId?: string) {
  const working = useRef(new Map<string, Work>());

  useEffect(() => {
    const anchor = anchorRef.current;
    const surface = anchor?.closest<HTMLElement>(`[${SURFACE_ATTRIBUTE}]`) ?? anchor?.parentElement;
    // Its first words are being written on top (writing-studio.tsx): the same hand is not also at work out of sight.
    if (!anchor || !surface || anchor.closest("[data-saved-under]")) return;
    // A run works under one name whichever of its operations speaks; the last word counts.
    const latest = new Map<string, InteractionState>();
    for (const state of states) {
      const id = (state.actor.kind === "ai" ? stableAiActorId(state.actor) : null) ?? state.actor.clientId;
      const other = latest.get(id);
      if (!other || state.at >= other.at) latest.set(id, state);
    }

    // The words someone else's AI writes here arrive in its colour, as its cursor has it.
    const other = [...latest.values()].filter(({ actor }) => actor.kind === "ai").map((state) => handLook(state, ownAccountId).color).find(Boolean);
    if (other) surface.style.setProperty("--hand-ink", other);
    else surface.style.removeProperty("--hand-ink");

    for (const [id, state] of latest) {
      const writing = goesOn(state, working.current.get(id));
      const inText = Boolean(state.target?.path?.startsWith("/blocks"));
      const next = goal(state, writing);
      const over = state.lifecycle === "settled" || TERMINAL_LIFECYCLES.has(state.lifecycle) || state.act.kind === "idle" || !state.target;
      if (over || Date.now() - state.at > STALE_AFTER_MS) {
        if (working.current.delete(id)) handOut(id)?.rest(state.lifecycle === "completed" || state.lifecycle === "settled" ? undefined : 300);
        continue;
      }
      const before = working.current.get(id);
      const work = before ?? { state, goal: next, writing };
      work.state = state;
      work.writing = writing;
      working.current.set(id, work);

      const read = (): Omit<Spot, "clip"> | null => {
        const { act, target } = work.state;
        // A scene that is not up (the landing's stage) hides its layer.
        if (!target || !anchor.isConnected || getComputedStyle(anchor).opacity === "0") return null;
        const frame = resolveSurfaceFrame(surface, anchor);
        const placement = resolvePlacement(frame, { target, ...placementRequest(work.state) });
        if (!placement) return null;
        const at = (left: number, top: number) => ({ x: frame.origin.left + left * frame.scale, y: frame.origin.top + top * frame.scale });
        const { box, caret, part, point, element: on } = placement;
        if (caret) {
          const middle = at(caret.left, caret.top + caret.height / 2);
          return work.writing || (act.kind === "caret" && work.state.actor.kind !== "ai") ? { on, point: middle, height: caret.height * frame.scale } : { on, point: middle, size: 14 };
        }
        // A paragraph with nothing in it yet: the caret stands where its first word goes.
        if (work.writing && target.path?.startsWith("/blocks") && !part) return { on, point: at(box.left, box.top + Math.min(box.height / 2, 13)), height: Math.min(box.height, 22) * frame.scale };
        const size = Math.min(box.width, box.height) * frame.scale;
        if (part || ("at" in act && act.at)) return { on, point: at(point.left, point.top), size, glides: act.kind === "hover" };
        // A control is pointed at in its middle; something large, near its start.
        return { on, point: at(box.left + Math.min(box.width / 2, 110), box.top + Math.min(box.height / 2, 48)), size };
      };
      // The words stay selected while their button is pressed; a button that is not in view is not looked for.
      const button = state.press ? controlByWords([state.press], surface.closest(".spectra-artifact-studio") ?? document) : null;
      const pressing = button && inSight(button) ? button : null;
      const place = pressing ? placeOf(pressing) : placeIn(surface, read);
      const mode = pressing ? "point" : actIsDrag(state.act) || state.act.kind === "select" ? "drag" : read()?.height || (writing && inText) ? "write" : "point";
      const hand = handOf(id, handLook(state, ownAccountId));
      const moved = !before || before.goal !== next;
      work.goal = next;
      void hand.aim(next, place, mode).then((reached) => {
        if (!moved || reached !== "there" || work.goal !== next || !(pressing || (!writing && PRESSES.has(work.state.act.kind)))) return;
        void hand.press();
        // Watching someone, you see the tab they are on; what their other buttons do is theirs.
        if (pressing?.getAttribute("role") === "tab" && watchedPerson() === id) act(() => pressing.click());
      });
      hand.rest(state.actor.kind === "ai" ? STALE_AFTER_MS : PERSON_STAYS_MS, false);
    }
    for (const id of [...working.current.keys()])
      if (!latest.has(id)) {
        working.current.delete(id);
        handOut(id)?.rest(600);
      }
  }, [anchorRef, ownAccountId, states]);

  useEffect(() => {
    const out = working.current;
    return () => {
      for (const id of out.keys()) handOut(id)?.rest(0);
      out.clear();
    };
  }, []);
}
