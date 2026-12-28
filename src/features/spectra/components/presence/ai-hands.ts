"use client";

import { useEffect, useRef, type RefObject } from "react";
import { stableAiActorId } from "../../collaboration/ai-actor-id";
import { resolvePlacement, resolveSurfaceFrame, SURFACE_ATTRIBUTE } from "../../collaboration/interaction-geometry";
import { actIsDrag, actorLabel, presenceColor, TERMINAL_LIFECYCLES, type InteractionAct, type InteractionState } from "../../collaboration/interaction-model";
import { handOf, handOut, type HandLook } from "../../hand/hand";
import { controlByWords } from "../../hand/find";
import { inSight, placeIn, placeOf, type Spot } from "../../hand/place";
import { placementRequest } from "./placement-request";

/*
 * An AI at work in an artifact, as Spectra's one cursor (hand/): it points at
 * what the frame names, presses it, and is the caret where words are written.
 * The frames say what happens; how the cursor gets there, and whether the
 * person can see it at all, is the hand's.
 */

/** An AI whose last frame is older than this has gone. */
const STALE_AFTER_MS = 20_000;

const WRITES: ReadonlySet<InteractionAct["kind"]> = new Set(["type", "insert", "delete", "replace"]);
const PRESSES: ReadonlySet<InteractionAct["kind"]> = new Set(["press", "toggle", "menuOpen", "menuSelect", "switchView", "create", "remove", "caret"]);

export function handLook(state: InteractionState, ownAccountId?: string): HandLook {
  const { actor } = state;
  if (actor.assistantName && (!actor.ownerAccountId || actor.ownerAccountId === ownAccountId)) return { name: actor.assistantName };
  const own = !actor.ownerName || (Boolean(ownAccountId) && actor.ownerAccountId === ownAccountId);
  return own ? { name: "Spectra" } : { name: actorLabel(actor), color: presenceColor(actor) };
}

/** What makes the next frame another thing to go to, rather than the same place further along. */
function goal(state: InteractionState) {
  const { act, target } = state;
  if (state.press) return `press|${state.press}|${target?.path}`;
  const where = [target?.artifactId, target?.scope?.id ?? "", target?.path, target?.part ?? ""].join("|");
  if (WRITES.has(act.kind)) return `write|${where}`;
  if (actIsDrag(act)) return `drag|${where}`;
  if (act.kind === "select") return `select|${where}|${JSON.stringify(act.span.anchor)}`;
  return `${act.kind}|${where}|${"point" in act ? JSON.stringify(act.point) : ""}|${state.menu?.highlighted ?? ""}`;
}

type Work = { state: InteractionState; goal: string };

export function useAiHands(anchorRef: RefObject<HTMLElement | null>, states: readonly InteractionState[], ownAccountId?: string) {
  const working = useRef(new Map<string, Work>());

  useEffect(() => {
    const anchor = anchorRef.current;
    const surface = anchor?.closest<HTMLElement>(`[${SURFACE_ATTRIBUTE}]`) ?? anchor?.parentElement;
    if (!anchor || !surface) return;
    // A run works under one name whichever of its operations speaks; the last word counts.
    const latest = new Map<string, InteractionState>();
    for (const state of states) {
      if (state.actor.kind !== "ai") continue;
      const id = stableAiActorId(state.actor) ?? state.actor.clientId;
      const other = latest.get(id);
      if (!other || state.at >= other.at) latest.set(id, state);
    }

    for (const [id, state] of latest) {
      const next = goal(state);
      const over = state.lifecycle === "settled" || TERMINAL_LIFECYCLES.has(state.lifecycle) || state.act.kind === "idle" || !state.target;
      if (over || Date.now() - state.at > STALE_AFTER_MS) {
        if (working.current.delete(id)) handOut(id)?.rest(state.lifecycle === "completed" || state.lifecycle === "settled" ? undefined : 300);
        continue;
      }
      const before = working.current.get(id);
      const work = before ?? { state, goal: next };
      work.state = state;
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
          return WRITES.has(act.kind) ? { on, point: middle, height: caret.height * frame.scale } : { on, point: middle, size: 14 };
        }
        const size = Math.min(box.width, box.height) * frame.scale;
        if (part || ("at" in act && act.at)) return { on, point: at(point.left, point.top), size };
        // A control is pointed at in its middle; something large, near its start.
        return { on, point: at(box.left + Math.min(box.width / 2, 110), box.top + Math.min(box.height / 2, 48)), size };
      };
      // The words stay selected while their button is pressed; a button that is not in view is not looked for.
      const button = state.press ? controlByWords([state.press], surface.closest(".spectra-artifact-studio") ?? document) : null;
      const pressing = button && inSight(button) ? button : null;
      const place = pressing ? placeOf(pressing) : placeIn(surface, read);
      const mode = pressing ? "point" : actIsDrag(state.act) || state.act.kind === "select" ? "drag" : WRITES.has(state.act.kind) && read()?.height ? "write" : "point";
      const hand = handOf(id, handLook(state, ownAccountId));
      const moved = !before || before.goal !== next;
      work.goal = next;
      void hand.aim(next, place, mode).then((reached) => {
        if (moved && reached === "there" && (pressing || PRESSES.has(work.state.act.kind)) && work.goal === next) void hand.press();
      });
      hand.rest(STALE_AFTER_MS);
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
