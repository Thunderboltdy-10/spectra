"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { api } from "../../../../convex/_generated/api";
import type { LookFrom } from "../../../../shared/context-look";
import type { PassportApp } from "../../../../shared/passport/prompts";
import { useAuthedArgs } from "../data/use-authed-args";
import { useBrought } from "../profile/passport-import";
import { lookNow } from "../proposals/look-ahead";
import { zonedDay } from "../today/daily-brief";
import { homeLines } from "./setup-lines";
import { keepLooked, setupLooked, setupTold } from "./setup-told";
import { NO_BRIEF, type SetupAnswers } from "./setup-script";
import { StageWords } from "./setup-stage";
import { StagePrism } from "./stage-prism";

/*
 * What comes in while Setup goes on, and its end (08). As soon as the school's
 * tasks and what another AI wrote are here, Spectra looks through them once
 * and makes the workspaces and works that are worth it, or leaves them as
 * suggestions, as was chosen. Then the first brief is written on top of them.
 * The end waits for that, says one after another what this person chose and
 * what is still coming in (setup-lines.ts), and opens Home on it.
 */

type Coming = "none" | "coming" | "here";
export type Gathering = { school: Coming; memory: Coming; look: Coming; brief: Coming };

/** How long the last screen waits for ManageBac before it goes on with the rest. */
const SCHOOL_WAIT_MS = 20_000;

/** `asked`: everything it looks through has been answered. `last`: Setup is at its end. */
export function useSetupGathering(answers: SetupAnswers, asked: boolean, last: boolean): Gathering {
  const arriving = useQuery(api.contextLooks.arriving, useAuthedArgs({}, "account"));
  const brought = useBrought();
  const draft = useQuery(api.spectraMemory.draft, useAuthedArgs({}, "account"));
  const save = useMutation(api.spectraMemory.saveDraft);
  const [looked, setLooked] = useState(false);

  const from = answers.ai?.value.endsWith(":brought") ? (answers.ai.value.split(":")[0] as PassportApp) : null;
  const make = answers.ai?.make !== false;
  const memory: Coming = !from ? "none" : draft && make ? "coming" : brought(from) === "reading" ? "coming" : "here";
  const chosen = answers.library?.value === "classes";
  const school: Coming = !chosen || !arriving || arriving.school === "none" ? (chosen && !arriving ? "coming" : "none") : arriving.school;

  // Memory writes what it read as a draft to go over, line by line. Asked to set everything up, it is saved once the last
  // line is in: what came after a save would be refused. It can be changed on the Passport.
  const written = Boolean(from) && brought(from!) === "done";
  const saving = useRef<string | null>(null);
  useEffect(() => {
    if (!written || !make || !draft || saving.current === draft.draftId) return;
    saving.current = draft.draftId;
    void save({ draftId: draft.draftId }).catch(() => undefined);
  }, [draft, make, save, written]);

  // One look through all of it, once the tasks are in. What the AI wrote is told to it as it is, so it needn't wait for Memory.
  const looking = useRef(false);
  // A school that takes too long is left behind: what it brings is looked through when it comes.
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!last || school !== "coming") return;
    const timer = window.setTimeout(() => setLate(true), SCHOOL_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [last, school]);
  const ready = asked && (school !== "coming" || late);
  useEffect(() => {
    if (!ready || looking.current) return;
    looking.current = true;
    const told = setupTold();
    const what = `${answers.library?.label ?? ""}|${answers.ai?.value ?? ""}|${told.length}`;
    if (setupLooked() === what) return setLooked(true);
    const makes: LookFrom[] = [...(answers.library?.make !== false ? (["school"] as const) : []), ...(make ? (["memory"] as const) : [])];
    const look = (tries: number): Promise<void> =>
      lookNow({ reason: "setup", ...(told ? { told } : {}), make: makes })
        .then(async ({ waitMs }) => {
          // Another tab is looking: its answer is the same one.
          if (waitMs && tries) {
            await new Promise((resolve) => window.setTimeout(resolve, Math.min(waitMs, 15_000)));
            return look(tries - 1);
          }
          keepLooked(what);
          setLooked(true);
        });
    void look(1).catch(() => setLooked(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, with what was answered by then
  }, [ready]);

  // The first brief, whatever the hour: what to do now, from everything that came in.
  const briefed = answers.brief !== undefined && answers.brief.value !== NO_BRIEF;
  const [day] = useState(() => zonedDay(Date.now(), timeZone()));
  const brief = useQuery(api.dailyBriefs.today, useAuthedArgs(briefed && last ? { day } : "skip", "account"));
  const [gone, setGone] = useState(false);
  const writes = briefed && last && looked && !gone;
  const writing = useRef(false);
  useEffect(() => {
    if (!writes || writing.current) return;
    writing.current = true;
    const ask = async (tries: number): Promise<void> => {
      const answer = await fetch("/api/spectra/brief", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ timeZone: timeZone() }) });
      const { written } = (await answer.json().catch(() => ({}))) as { written?: boolean };
      // Refused until the account knows Setup is at its last screen, so it is asked again.
      if (written) return;
      if (!tries) return setGone(true);
      await new Promise((resolve) => window.setTimeout(resolve, 1_500));
      return ask(tries - 1);
    };
    void ask(4).catch(() => setGone(true));
  }, [writes]);

  return { school, memory, look: looked ? "here" : "coming", brief: !briefed ? "none" : (gone && brief?.state !== "writing") || brief?.state === "ready" || brief?.state === "failed" ? "here" : "coming" };
}

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** By then nobody should be kept: what is missing goes on coming in on Home. */
const LONG_MS = 45_000;
/** Each line is left to be read before the next; one still going on holds the rest back this long at most. */
const LINE_MS = 900;
const HELD_MS = 6_000;
/** Home is ready: what is left to say comes within this, and is seen settled for a moment. */
const REST_MS = 1_000;
const SETTLED_MS = 800;
/** Lines on screen at once; the older ones move up and out. */
const SHOWN = 5;

export function SetupFinish({ gathering, answers, name, onHome }: { gathering: Gathering; answers: SetupAnswers; name: string | null; /** Home opens under the stage, and Setup ends. */ onHome: () => void }) {
  const [long, setLong] = useState(false);
  const mine = useQuery(api.cloudConnections.mine, useAuthedArgs({}, "account"));
  const accounts = useMemo(
    () =>
      (mine ?? [])
        .filter((row) => row.state === "active")
        .map((row) => ({ provider: row.provider, calendar: row.abilities.calendar === "on" }))
        .filter((row, at, all) => all.findIndex((other) => other.provider === row.provider) === at),
    [mine],
  );
  const lines = homeLines(answers, gathering, accounts);
  const ready = lines.every((line) => !line.coming);
  /** How many have been said. */
  const [said, setSaid] = useState(1);
  const left = Math.max(0, lines.length - said);
  const held = Boolean(lines[said - 1]?.coming);
  useEffect(() => {
    if (!left) return;
    const timer = window.setTimeout(() => setSaid((count) => count + 1), ready ? Math.min(LINE_MS, REST_MS / left) : held ? HELD_MS : LINE_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once a line; hurried when Home is ready
  }, [said, held, ready, left > 0]);
  const settled = ready && !left;

  useEffect(() => {
    const timer = window.setTimeout(() => setLong(true), LONG_MS);
    return () => window.clearTimeout(timer);
  }, []);
  const going = useRef(false);
  const latest = useRef(onHome);
  latest.current = onHome;
  const go = () => {
    if (going.current) return;
    going.current = true;
    latest.current();
  };
  useEffect(() => {
    if (!settled) return;
    const timer = window.setTimeout(go, SETTLED_MS);
    return () => window.clearTimeout(timer);
  }, [settled]);

  return (
    <div className="stage-hello" data-last>
      <StagePrism />
      <StageWords title={settled ? `It's all yours${name ? `, ${name}` : ""}.` : "Getting your Home ready."} />
      <ul className="stage-coming" role="status">
        {lines.slice(0, said).map((line, at, shown) => (
          <li key={line.key} data-here={!line.coming || undefined} data-old={at < shown.length - SHOWN || undefined}>
            <span>
              <Icon name={line.coming ? "working" : "check"} size={16} animate={line.coming} />
              {line.words}
            </span>
          </li>
        ))}
      </ul>
      {long && !settled ? (
        <div className="stage-long">
          <p>This is taking longer than I&apos;d like. The rest can come in while you look around.</p>
          <Button variant="primary" className="stage-go" onClick={go}>
            Open Home
          </Button>
        </div>
      ) : null}
    </div>
  );
}
