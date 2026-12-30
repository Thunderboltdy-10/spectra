"use client";

import { useEffect, useRef, useState } from "react";
import { layerRoot } from "@/components/ui/layer-root";
import { api } from "../../../../convex/_generated/api";
import { presenceColor } from "../collaboration/interaction-model";
import { disengageFollow, meetAgain, watchedPerson } from "../collaboration/follow";
import { isSignature, ownAccountId, roomHolds } from "../collaboration/signature";
import type { CollaborationPresence } from "../collaboration/types";
import { CollaborationPresenceIndicator } from "../components/collaboration-presence";
import { useAuthedArgs } from "../data/use-authed-args";
import { useQuery } from "../data/use-kept-query";
import { liveRooms } from "./ai-in-places";
import { lookOf, PlaceHands, watchOwnPointer } from "./place-hands";
import { PlaceRoom, type PlaceMember, type RoomKey } from "./place-room";

/*
 * Who is in a shared folder, work or space right now: their faces, in its head,
 * and their cursors on what it holds, each with Watch, the same as in an
 * artifact. Drawn only where convex/placeRooms.ts says there is a room: never in
 * a person's own Library, and never in a class space.
 */

/** The page it is on: what the cursors are in. */
const PAGE = "[data-spectra-section='contents'], .work-page";
/** A page left open behind others is not somebody here. */
const HIDDEN_FOR_MS = 60_000;
/** Watched, someone who went is waited for this long before watching ends. */
const COMES_BACK_MS = 12_000;
/** An AI's frames keep it among the faces; they need not draw them again each time. */
const FACES_EVERY_MS = 2_000;
const NO_REGIONS: [] = [];
const LOOKS_EVERY_MS = 400;

/** Whether something was opened over this page: it is still there, but they have gone into that. A menu or a window over it is part of being here. */
function openedOver(surface: HTMLElement) {
  const box = surface.getBoundingClientRect();
  if (!box.width || !box.height || surface.closest("[inert]")) return true;
  return [0.12, 0.5, 0.88].every((part) => {
    const hit = document.elementFromPoint(box.left + box.width * part, box.top + box.height * (0.2 + part * 0.5));
    return Boolean(hit) && !surface.contains(hit) && !hit!.contains(surface) && !layerRoot().contains(hit) && !hit!.closest("[data-island]");
  });
}

function facesOf(people: Iterable<PlaceMember>, at: number): CollaborationPresence[] {
  const faces: CollaborationPresence[] = [];
  for (const { id, account, name, color, away, ais } of people) {
    const same = { ...(isSignature(color) ? { color } : {}), accountId: account };
    const state = (actor: NonNullable<CollaborationPresence["interactionState"]>["actor"], now: number): CollaborationPresence["interactionState"] => ({ v: 2, actor, act: { kind: "hover" }, lifecycle: "active", target: null, at: now });
    if (!away) faces.push({ ...same, clientId: id, name, actorKind: "human", interactionState: state({ clientId: id, kind: "human", name, accountId: account }, 0) });
    for (const task of ais.keys()) faces.push({ ...same, clientId: task, runId: task, actorKind: "ai", interactionState: { ...state({ clientId: task, kind: "ai", name: "", ownerName: name, ownerAccountId: account, runId: task }, at)!, note: "Working here" } });
  }
  return faces;
}

/** Someone watched who left, waited for on whichever page they turn up. */
let going: { id: string; timer: ReturnType<typeof setTimeout> } | null = null;
function waitFor(id: string) {
  clearTimeout(going?.timer);
  going = { id, timer: setTimeout(() => watchedPerson() === id && disengageFollow("explicit"), COMES_BACK_MS) };
}

/** Joins a place while its page is open, and draws the others in it. Returns what leaves it. */
function joinPlace(key: RoomKey, surface: HTMLElement, onFaces: (faces: CollaborationPresence[]) => void) {
  const hands = new PlaceHands(surface, key);
  let room: PlaceRoom | null = null;
  let facesAt = 0;
  /** The last press of each that opened something. */
  const openedBy = new Map<string, number>();
  let hidden: ReturnType<typeof setTimeout> | undefined;

  const faces = () => {
    facesAt = Date.now();
    onFaces(room ? facesOf(room.people.values(), facesAt) : []);
  };
  const colorOf = ({ account, id }: PlaceMember) => presenceColor({ clientId: id, kind: "human", name: "", accountId: account });
  const draw = (member: PlaceMember) => {
    const color = colorOf(member);
    if (!member.away) hands.show(member.id, lookOf(member.name, color, false), member.f ?? null);
    for (const [task, frame] of member.ais) hands.show(task, lookOf(member.name, color, true), frame, true);
  };
  const everyone = () => {
    const people = room ? [...room.people.values()] : [];
    // Who is here settles who wears which colour, before anyone is drawn in it.
    roomHolds(key, people.map(({ account, color }) => ({ accountId: account, ...(isSignature(color) ? { chosen: color } : {}) })));
    for (const { id, f } of people) if (!openedBy.has(id)) openedBy.set(id, f?.o ?? 0);
    hands.keep(new Set(people.flatMap(({ id, ais }) => [id, ...ais.keys()])));
    people.forEach(draw);
    faces();
  };
  const enter = () => {
    if (room) return;
    const joined: PlaceRoom = new PlaceRoom(key, (change) => {
      if (room !== joined) return;
      if (change.kind === "person") {
        const { id, account, name } = change.member;
        const opened = change.frame?.o ?? 0;
        const news = opened > (openedBy.get(id) ?? 0);
        openedBy.set(id, opened);
        hands.show(id, lookOf(name, colorOf(change.member), false), change.frame);
        // Watched in what they opened beside this page, and back here now.
        if (change.frame) meetAgain([{ clientId: id, accountId: account }]);
        if (news && watchedPerson() === id) hands.goInto(id);
        return;
      }
      if (change.kind === "ai") {
        hands.show(change.ai!, lookOf(change.member.name, colorOf(change.member), true), change.frame, true);
        if (!change.frame || Date.now() - facesAt > FACES_EVERY_MS) faces();
        return;
      }
      if (change.kind === "out" && !change.member.away) {
        const watched = watchedPerson() === change.member.id;
        if (watched) waitFor(change.member.id);
        hands.left(change.member.id, watched);
      }
      if (going && joined.people.has(going.id)) clearTimeout(going.timer);
      everyone();
    });
    room = joined;
    liveRooms.set(key, joined);
  };
  const leave = () => {
    if (!room) return;
    own.leaving();
    const left = room;
    room = null;
    if (liveRooms.get(key) === left) liveRooms.delete(key);
    left.close();
    everyone();
  };
  const inFront = () => {
    if (document.visibilityState !== "visible") return;
    if (openedOver(surface)) leave();
    else enter();
  };
  const onVisible = () => {
    clearTimeout(hidden);
    if (document.visibilityState === "visible") inFront();
    else hidden = setTimeout(leave, HIDDEN_FOR_MS);
  };
  const looks = setInterval(inFront, LOOKS_EVERY_MS);
  enter();
  document.addEventListener("visibilitychange", onVisible);
  const own = watchOwnPointer(surface, key, (frame) => room?.say(frame));
  return {
    hands,
    leave: () => {
      clearTimeout(hidden);
      clearInterval(looks);
      document.removeEventListener("visibilitychange", onVisible);
      leave();
      own.stop();
      hands.close();
    },
  };
}

export function PlaceHere({ type, id }: { type: "folder" | "work" | "space"; id: string | null | undefined }) {
  const under = useQuery(api.placeRooms.room, useAuthedArgs(id ? { type, id } : "skip"));
  const open = Boolean(under);
  const mark = useRef<HTMLSpanElement>(null);
  const joined = useRef<ReturnType<typeof joinPlace> | null>(null);
  const [faces, setFaces] = useState<CollaborationPresence[]>([]);
  useEffect(() => {
    const surface = open ? mark.current?.closest<HTMLElement>(PAGE) : null;
    if (!surface) return;
    const place = joinPlace(`${type}:${id!}`, surface, setFaces);
    joined.current = place;
    return () => {
      joined.current = null;
      place.leave();
      setFaces([]);
    };
  }, [id, open, type]);
  return (
    <span ref={mark} className="place-here">
      {faces.length ? <CollaborationPresenceIndicator presence={faces} currentAccountId={ownAccountId()} regions={NO_REGIONS} onFocusPresence={(person) => joined.current?.hands.reveal(person.clientId)} /> : null}
    </span>
  );
}
