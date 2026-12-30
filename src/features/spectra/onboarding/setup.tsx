"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { useClerk, useUser } from "@clerk/nextjs";
import { useMutation } from "convex/react";
import { FeedbackButton } from "@/components/layout/feedback-button";
import { SpectraMark } from "@/components/spectra-mark";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { layerRoot } from "@/components/ui/layer-root";
import { api } from "../../../../convex/_generated/api";
import { useBridgeAvailability } from "../bridge/availability";
import { bridgePlatform, type BridgePlatform } from "../bridge/client";
import { useDeviceState, type WorkStorage } from "../bridge/device-works";
import { humanizePublicFailure } from "../bridge/humanize";
import { pageOf } from "../components/page-sides";
import { useSchoolOnboardingStatus } from "../data/shared-queries";
import { spectraBus } from "../events";
import { clearHighlight, highlight } from "../highlight/highlight";
import { holdNavigation } from "../hooks/navigation-hold";
import { useSpectraRouter } from "../hooks/use-spectra-router";
import { somethingNew } from "../proposals/look-ahead";
import { useModels } from "../ai/use-models";
import { useSpectraPreferences } from "../settings/preference-store";
import { usePhone } from "../shell/phone";
import { gainsOf, reach } from "./first-run";
import { useFirstRunStatus } from "./first-run-mount";
import { tourAdd } from "./add-tour";
import { practiceRead, startPractice } from "./practice-world";
import { AnswerGroup, BriefTime, DesktopApp, NewWorkspaces, Options, YesOrNot, YourAccounts, YourClasses, YourPermissions } from "./setup-answers";
import { DesktopFolders, DesktopHello, DesktopPlans, DesktopReady, YourModels } from "./desktop-setup";
import { SetupFinish, useSetupGathering } from "./setup-finish";
import { OtherAi } from "./setup-memory";
import { WorkPicture, WorkspacePicture } from "./setup-picture";
import { SETUP_OPENS, setSetupScene, setupScene } from "./setup-scene";
import { BRIEF_TIMES, DESKTOP_COMING, DESKTOP_ON, NO_BRIEF, PICTURE, SETUP_PLACES, modelsKept, namesOf, resumeStep, setupOptions, setupReplies, setupSays, setupSteps, type SetupAnswer, type SetupAnswers, type SetupContext, type SetupFlow, type SetupStepId } from "./setup-script";
import { HelloStage, IslandStage } from "./setup-stage";
import { finishDesktopSetup, finishSetupHere, keepSetupProgress, readSetupProgress } from "./setup-state";
import { SaidByYou, SpokenReply, ThreadScroll, useReadOut } from "./setup-thread";
import { forgetTold } from "./setup-told";
import { isProfile, readPermissions, storeProfile } from "../../../../shared/permissions";
import { sendLater, withinReach } from "./setup-unsent";

/*
 * Setup (08). Spectra says hello over the whole window, on its own background,
 * (setup-stage.tsx); then it goes to each place it talks about, beside the
 * real page, lights what it means and asks one thing. Once there are works,
 * the island has the window to itself, since a work's chat is what is in it.
 * At the end it has the window once more while everything comes in
 * (setup-finish.tsx), and gives way to Home. Every answer changes something
 * real. While it runs the app goes only where Setup goes, and what is on the
 * page can be used. It goes on where it was after a reload, and nothing
 * that fails can hold it up.
 */

const noSubscription = () => () => {};
const usePlatform = (): BridgePlatform | null => useSyncExternalStore(noSubscription, () => bridgePlatform(), () => null);

/** How long an answer's reply is left to be read, and longer where it points at something. */
const READ_MS = 1_100;
const LOOK_MS = 2_000;
/** New workspaces are seen arriving in the Library before Setup goes on, unless they take longer than this. */
const LAND_MS = 9_000;
const coversShown = () => document.querySelectorAll('[aria-labelledby="shelf-workspaces"] .workspace-cover').length;
async function workspacesLand() {
  const until = Date.now() + LAND_MS;
  let shown = coversShown();
  // General is always there. Once the others have stopped coming: they may arrive one after another.
  for (let still = 0; Date.now() < until && !(shown > 1 && still >= 3); ) {
    await new Promise((resolve) => window.setTimeout(resolve, 200));
    const now = coversShown();
    still = now === shown ? still + 1 : 0;
    shown = now;
    // The Library is on another view, or not drawn: there is nothing to see arriving.
    if (!shown && Date.now() > until - LAND_MS + 2_000) return;
  }
}
/** A page that hasn't opened by then doesn't keep the thread waiting. */
const ARRIVE_MS = 3_500;
/** Not on its page after this long: it goes there again. */
const ARRIVE_AGAIN_MS = 6_000;
/** Home that hasn't opened by then doesn't keep anyone in Setup. */
const HOME_MS = 5_000;
/** Workspaces take the inks in turn, so no two look alike. */
const INKS = ["blue", "green", "orange", "violet", "red", "yellow"] as const;

export function Setup({ flow }: { flow: SetupFlow }) {
  const platform = usePlatform();
  const school = useSchoolOnboardingStatus();
  const { preferences, accountReady } = useSpectraPreferences();
  // Without a connection the school's answer never comes: Setup begins without it.
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setWaited(true), 4_000);
    return () => window.clearTimeout(timer);
  }, []);
  // Spectra's background is all there is until then; the shell keeps the app out of sight.
  if (platform === null || !accountReady || (flow === "account" && school === undefined && !waited)) return null;
  return <SetupRun flow={flow} platform={platform} phase={school?.phase} saved={preferences.integrations.setupStep} />;
}

type Stage = "saying" | "asking" | "answering" | "replying";

function SetupRun({ flow, platform, phase, saved }: { flow: SetupFlow; platform: BridgePlatform; phase: string | undefined; /** The step the account had it at, as it opens. */ saved: string }) {
  const router = useSpectraRouter();
  const pathname = usePathname() ?? "/home";
  const phone = usePhone();
  const { user } = useUser();
  const { signOut } = useClerk();
  const { preferences, update, saveError } = useSpectraPreferences();
  const models = useModels();
  const choose = useMutation(api.deviceWorks.choose);
  const offer = useMutation(api.proposals.offer);
  const accept = useMutation(api.proposals.answer);
  const { storeId } = useDeviceState();
  const permissions = readPermissions(preferences.ai).profile;
  const gained = useFirstRunStatus();
  const bridge = useBridgeAvailability();

  const desktop = platform !== "other";
  const onlineOnly = /CrOS/i.test(navigator.userAgent);
  const [{ step, answers }, setAt] = useState<{ step: SetupStepId; answers: SetupAnswers }>(() => {
    const kept = readSetupProgress(flow);
    const answered = kept?.answers ?? (flow === "desktop" ? { desktop: { value: DESKTOP_ON, label: "It's on" } } : {});
    return { step: resumeStep(setupSteps({ flow, desktop, onlineOnly, phone, answers: answered }), kept?.step ?? (flow === "account" ? saved : "")), answers: answered };
  });
  const steps = useMemo(() => setupSteps({ flow, desktop, onlineOnly, phone, answers }), [answers, desktop, flow, onlineOnly, phone]);
  const hasSchool = phase !== undefined && phase !== "no_school" && phase !== "awaiting_connection";
  const context: SetupContext = {
    // One letter is an initial, not what anyone is called.
    name: user?.firstName && user.firstName.length > 1 ? user.firstName : null,
    school: hasSchool,
    phone,
    desktop,
    onlineOnly,
    computer: platform === "macos" ? "Mac" : "computer",
    joined: bridge === "ready",
    answers,
  };

  const [stage, setStage] = useState<Stage>("saying");
  /** The answer being saved, shown as said at once. */
  const [given, setGiven] = useState<SetupAnswer | null>(null);
  const [reply, setReply] = useState<{ text: string; light?: string } | null>(null);
  const [problem, setProblem] = useState<{ text: string; answer: SetupAnswer } | null>(null);
  /** The time Home's example shows while one is being picked. */
  const [morning, setMorning] = useState<string>(BRIEF_TIMES[0]);
  const index = Math.max(0, steps.indexOf(step));
  const place = SETUP_PLACES[step];
  const beside = place !== null;
  /** The island is there once it has been shown, and from the start for whoever knows it. */
  const islandOut = !steps.includes("talk") || index > steps.indexOf("talk");
  // Reads everything there is as soon as it is here, long before the end is reached.
  const gathering = useSetupGathering(answers, flow === "account" && steps.indexOf("ai") >= 0 && index > steps.indexOf("ai"), step === "finish");

  /* ------------------------------------------- the app under Setup */

  useLayoutEffect(() => {
    if (!setupScene().on) setSetupScene(SETUP_OPENS);
    setSetupScene(
      place
        ? { stage: false, page: true, island: islandOut, wake: null, held: false, morning: step === "brief" ? morning : null, library: place.path !== "/library" ? null : step === "work" ? "works" : "top", rehearsal: step === "add" }
        // One prism on a stage. The one that shows the island brings it out itself, and the last brings it back with Home.
        : { stage: true, page: false, island: false, wake: null, held: false, morning: null, library: null, rehearsal: false },
    );
  }, [islandOut, morning, place, step]);
  useEffect(() => () => setSetupScene(null), []);
  // What is sent while Setup has the app is practice: no real thread can begin and lead away.
  useEffect(() => startPractice(), []);
  useEffect(() => {
    if (beside) practiceRead();
  }, [beside]);
  useEffect(() => clearHighlight, []);
  // Whatever was focused in the app behind stays behind.
  useEffect(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
  }, []);

  /* --------------------------------------------------- where it is */

  const [nudge, setNudge] = useState(0);
  // Only the page Setup is on can be used: links and commands to others are refused.
  useLayoutEffect(
    () =>
      holdNavigation({
        allows: (to) => (step === "finish" || step === "ready" ? pageOf(to) === "home" && !to.startsWith("/chat") : place ? pageOf(to) === pageOf(place.path) && !/^\/(workspace|library)\/./.test(to) : false),
        refused: () => setNudge((count) => count + 1),
      }),
    [place, step],
  );
  // Each step goes to its place once; after that, the browser's Back is the only way to stray, and it is brought back.
  const reached = useRef<string | null>(null);
  const here = !place || pageOf(pathname) === pageOf(place.path);
  useEffect(() => {
    if (!place) return;
    if (pathname === place.path) reached.current = step;
    const there = () => reached.current === step && here;
    const go = () => {
      if (!there()) router.push(place.path);
    };
    go();
    if (there()) return;
    // The page being left can write its own address in the same moment, which drops the way here. Asked again until it
    // is there, each time after a longer wait, so a slow connection gets to finish.
    let wait = ARRIVE_AGAIN_MS;
    let timer = window.setTimeout(function again() {
      go();
      wait *= 2;
      timer = window.setTimeout(again, wait);
    }, wait);
    window.addEventListener("online", go);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", go);
    };
  }, [here, pathname, place, router, step]);

  // It starts to speak once the page is there, or after a moment when it can't open.
  const [late, setLate] = useState<SetupStepId | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setLate(step), ARRIVE_MS);
    return () => window.clearTimeout(timer);
  }, [step]);
  const arrived = !place || pathname === place.path || late === step || (stage !== "saying" && here);

  /* -------------------------------------------------- moving along */

  const moveTo = useCallback((next: SetupStepId, kept: SetupAnswers) => {
    setAt({ step: next, answers: kept });
    setGiven(null);
    setReply(null);
    setProblem(null);
    setStage("saying");
  }, []);
  const nextOf = (kept: SetupAnswers) => {
    const all = setupSteps({ flow, desktop, onlineOnly, phone, answers: kept });
    return all[all.indexOf(step) + 1] ?? all.at(-1)!;
  };
  const keep = (next: SetupStepId, kept: SetupAnswers) => {
    keepSetupProgress({ flow, step: next, answers: kept });
    if (flow === "account") update("integrations", { setupStep: next });
  };

  /** The question gone back to, until its place is lit again. */
  const returned = useRef<SetupStepId | null>(null);
  const back = () => {
    const before = steps[index - 1];
    if (!before) return;
    clearHighlight();
    const kept = { ...answers };
    delete kept[before];
    keep(before, kept);
    moveTo(before, kept);
    // Its words are on screen already, so it can be answered again at once; one that isn't there is said first.
    if (!answers[before] || !SETUP_PLACES[before]) return;
    returned.current = before;
    setStage("asking");
  };
  useEffect(() => {
    if (returned.current !== step || !place?.light || pathname !== place.path) return;
    returned.current = null;
    void highlight(place.light);
  }, [pathname, place, step]);

  // Spectra for desktop, downloaded a while ago, has started: the question it was waiting for can be asked.
  useEffect(() => {
    if (answers.desktop?.value !== DESKTOP_COMING || bridge !== "ready") return;
    const kept = { ...answers, desktop: { value: DESKTOP_ON, label: "It's on" } };
    keepSetupProgress({ flow, step, answers: kept });
    setAt((now) => ({ ...now, answers: kept }));
    if (step === "storage" && stage !== "replying") setStage("saying");
  }, [answers, bridge, flow, stage, step]);

  /** Makes the answer true. What it gives back is what is kept. */
  const apply = useCallback(
    async (id: SetupStepId, answer: SetupAnswer): Promise<SetupAnswer> => {
      const { value } = answer;
      switch (id) {
        case "brief":
          update("notifications", value === NO_BRIEF ? { dailyBrief: false } : { dailyBrief: true, dailyBriefTime: value });
          return answer;
        case "library": {
          const names = hasSchool ? [] : namesOf(value);
          if (!names.length) return answer;
          // One go for all of them, and one that is there already is used: trying again never makes two.
          const { proposalId } = await withinReach(offer({ make: names.map((name, at) => ({ kind: "workspace" as const, name, color: INKS[at % INKS.length]! })) }), "refuse");
          if (proposalId) await withinReach(accept({ proposalId, accept: true }), "refuse");
          spectraBus.emit("workspaces.changed", {});
          return answer;
        }
        case "storage": {
          if (value === "later") return answer;
          const storage = value as WorkStorage;
          await sendLater({ storage, ...(storeId ? { storeId } : {}) }, () => choose({ storage, ...(storeId ? { storeId } : {}) }));
          // The desktop part has a question after this one: it is done when it is left.
          if (flow === "account") update("integrations", { desktopSetup: "done" });
          return answer;
        }
        case "permissions":
          // The one that holds already is only confirmed: single choices made in Settings stay.
          if (isProfile(value) && value !== permissions) update("ai", storeProfile(value));
          return answer;
        case "model": {
          const chosen = modelsKept(value);
          if (chosen) models.setDefaults(chosen);
          return answer;
        }
        default:
          return answer;
      }
    },
    [accept, choose, flow, hasSchool, models, offer, permissions, storeId, update],
  );

  const settle = (answer: SetupAnswer) => {
    const kept = { ...answers, [step]: answer };
    const next = nextOf(kept);
    keep(next, kept);
    setGiven(answer);
    const said = setupReplies(step, answer.value, { ...context, answers: kept });
    setReply(said);
    if (said) setStage("replying");
    else window.setTimeout(() => moveTo(next, kept), 420);
  };

  const answer = async (picked: SetupAnswer) => {
    if (stage !== "asking") return;
    // It has just joined: now where work is kept can be asked, on the same page.
    if (step === "storage" && picked.value === DESKTOP_ON) {
      const kept = { ...answers, desktop: picked };
      keepSetupProgress({ flow, step, answers: kept });
      return moveTo("storage", kept);
    }
    clearHighlight();
    setProblem(null);
    setGiven(picked);
    setStage("answering");
    try {
      settle(await apply(step, picked));
    } catch (error) {
      setGiven(null);
      setProblem({ text: humanizePublicFailure(error), answer: picked });
      setStage("asking");
    }
  };

  /** Something that keeps failing never keeps anyone here: the answer stands, and the setting is where it was. */
  const goOn = () => {
    if (!problem) return;
    setProblem(null);
    settle(step === "library" ? { value: "", label: problem.answer.label } : problem.answer);
  };

  /** From the stage: nothing is said back, the next step says enough. */
  const onward = (answer: SetupAnswer) => {
    const kept = { ...answers, [step]: answer };
    const next = nextOf(kept);
    keep(next, kept);
    moveTo(next, kept);
  };

  /** Home is ready: Setup gives way to it. */
  const leave = () => {
    if (flow === "desktop") {
      update("integrations", { desktopSetup: "done" });
      return finishDesktopSetup();
    }
    reach("setup_finished");
    update("integrations", {
      setupStatus: "done",
      setupStep: "",
      newForYouSeen: [...new Set([...preferences.integrations.newForYouSeen, ...(gained ? gainsOf(gained) : [])])].slice(-32),
      hintsDone: [...new Set([...preferences.integrations.hintsDone, "work.search", "work.create", "library.import", "conversation.send"])].slice(-32),
    });
    finishSetupHere();
    forgetTold();
    spectraBus.emit("workspace.refreshRequested", {});
    // Folders and calendars go on coming in: they are looked through once they have.
    if (answers.accounts?.value) window.setTimeout(() => somethingNew("connection"), 0);
  };

  // The app comes out from under the last stage once Home is there, not over the page Setup was on before.
  const [leaving, setLeaving] = useState(false);
  const atHome = pageOf(pathname) === "home";
  const [homeSlow, setHomeSlow] = useState(false);
  const latestLeave = useRef(leave);
  latestLeave.current = leave;
  useEffect(() => {
    if (!leaving) return;
    if (!atHome) router.push("/home");
    const timer = window.setTimeout(() => setHomeSlow(true), HOME_MS);
    return () => window.clearTimeout(timer);
  }, [atHome, leaving, router]);
  useEffect(() => {
    if (!leaving || !(atHome || homeSlow)) return;
    setSetupScene({ page: true, island: true });
    const timer = window.setTimeout(() => latestLeave.current(), 700);
    return () => window.clearTimeout(timer);
  }, [atHome, homeSlow, leaving]);

  const said = () => {
    if (stage === "saying") {
      setStage("asking");
      if (place?.light && here) void highlight(place.light);
      return;
    }
    if (stage !== "replying") return;
    if (reply?.light && here) void highlight(reply.light);
    const kept = { ...answers, [step]: given! };
    const next = nextOf(kept);
    const go = (after: number) => window.setTimeout(() => moveTo(next, kept), after);
    if (step === "library" && given!.value) void workspacesLand().then(() => go(LOOK_MS));
    else go(reply?.light ? LOOK_MS : READ_MS);
  };

  // The Add sheet is shown by using it, until the person does.
  const showing = step === "add" && stage === "asking";
  useEffect(() => {
    if (!showing) return;
    const stop = new AbortController();
    const theirs = (event: Event) => {
      if (event.isTrusted && event.target instanceof Element && event.target.closest(".add-sheet")) stop.abort("theirs");
    };
    for (const type of ["pointerdown", "keydown"]) window.addEventListener(type, theirs, true);
    void tourAdd(stop.signal);
    return () => {
      for (const type of ["pointerdown", "keydown"]) window.removeEventListener(type, theirs, true);
      stop.abort("left");
    };
  }, [showing]);

  const saveAgain = () => {
    if (answers.brief) void apply("brief", answers.brief);
    if (flow === "account") update("integrations", { setupStep: step });
  };

  /* -------------------------------------------------------- drawing */

  const [room, setRoom] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setRoom(document.querySelector<HTMLElement>("[data-shell-sheet]")), []);
  const options = setupOptions(step);
  const busy = stage === "answering" ? (given?.value ?? "") : null;
  const asking = stage === "asking" || stage === "answering";
  const problems = (
    <>
      {saveError ? (
        <div className="setup-problem" role="alert">
          <p>{saveError}</p>
          <Button variant="secondary" size="sm" onClick={saveAgain}>
            Save again
          </Button>
        </div>
      ) : null}
    </>
  );

  return (
    <>
      {beside && room ? createPortal(<div className="setup-room" aria-hidden />, room) : null}
      {createPortal(
        <section className="setup" data-place={beside ? "beside" : "stage"} data-step={step} role="complementary" aria-label="Setting up Spectra">
          <header className="setup-head">
            {index > 0 && step !== "finish" && step !== "ready" ? <IconButton icon="arrowLeft" label="Back to the last question" disabled={stage === "answering" || stage === "replying"} onClick={back} /> : null}
            <SpectraMark size={18} />
            <span className="setup-head-name">Setting up</span>
            <span className="setup-head-line" role="progressbar" aria-label="Setup" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={index + 1} style={{ "--done": (index + 1) / steps.length } as CSSProperties} />
            <FeedbackButton collapsed />
          </header>
          {step === "hello" ? (
            <HelloStage name={context.name} account={user?.primaryEmailAddress?.emailAddress ?? null} onSignOut={() => void signOut({ redirectUrl: "/sign-in" })} onGo={() => onward({ value: "ok", label: "Let's go" })} />
          ) : step === "talk" ? (
            <IslandStage phone={phone} onIsland={onward} />
          ) : step === "computer" ? (
            <DesktopHello computer={context.computer} onGo={() => onward({ value: "ok", label: "Let's go" })} />
          ) : step === "ready" ? (
            <DesktopReady folders={Boolean(answers.folders?.value)} onHome={() => setLeaving(true)} />
          ) : step === "finish" ? (
            <SetupFinish gathering={gathering} answers={answers} name={context.name} onHome={() => setLeaving(true)} />
          ) : (
            <ThreadScroll>
              {steps.slice(0, index + 1).map((id) => {
                const now = id === step;
                const answered = now ? given : answers[id];
                // The stage's own steps aren't part of the thread; carried on from another computer, only what is asked now is known here.
                if (!SETUP_PLACES[id] || (!now && !answered)) return null;
                return (
                  <Turn
                    key={id === "storage" ? `${id}:${answers.desktop?.value}` : id}
                    id={id}
                    context={context}
                    live={now}
                    ready={!now || arrived}
                    stage={now ? stage : null}
                    answered={answered ?? null}
                    reply={now ? reply : setupReplies(id, answered!.value, context)}
                    onSaid={said}
                  />
                );
              })}
              {asking ? (
                <AnswerGroup key={`${step}:${step === "storage" ? answers.desktop?.value : ""}`}>
                  {step === "storage" && answers.desktop?.value !== DESKTOP_ON ? (
                    <DesktopApp late context={context} platform={platform} onAnswer={(picked) => void answer(picked)} />
                  ) : options ? (
                    <Options options={options} busy={busy} onAnswer={(picked) => void answer(picked)} />
                  ) : step === "brief" ? (
                    <BriefTime busy={busy} onLook={setMorning} onAnswer={(picked) => void answer(picked)} />
                  ) : step === "library" ? (
                    hasSchool ? (
                      <YourClasses
                        phase={phase}
                        onChosen={(choice, make, names) => {
                          if (choice) update("integrations", choice);
                          const count = choice?.classShelfRecordIds.length ?? 0;
                          void answer({ value: count ? "classes" : "", label: count === 1 ? "One class" : count ? `${count} classes` : "None for now", make, names });
                        }}
                      />
                    ) : (
                      <NewWorkspaces busy={busy !== null} onAnswer={(picked) => void answer(picked)} />
                    )
                  ) : step === "ai" ? (
                    <OtherAi onAnswer={(picked) => void answer(picked)} />
                  ) : step === "permissions" ? (
                    <YourPermissions now={permissions} busy={busy !== null} onAnswer={(picked) => void answer(picked)} />
                  ) : step === "folders" ? (
                    <DesktopFolders onAnswer={(picked) => void answer(picked)} />
                  ) : step === "plans" ? (
                    <DesktopPlans onAnswer={(picked) => void answer(picked)} />
                  ) : step === "model" ? (
                    <YourModels plans={answers.plans?.value ?? ""} busy={busy} onAnswer={(picked) => void answer(picked)} />
                  ) : step === "accounts" ? (
                    <YourAccounts onAnswer={(picked) => void answer(picked)} />
                  ) : step === "desktop" ? (
                    <DesktopApp context={context} platform={platform} onAnswer={(picked) => void answer(picked)} />
                  ) : null}
                  {problem ? (
                    <div className="setup-problem" role="alert">
                      <p>{problem.text}</p>
                      <YesOrNot yes="Try again" no="Continue" onYes={() => void answer(problem.answer)} onNo={goOn} />
                    </div>
                  ) : null}
                </AnswerGroup>
              ) : null}
              {problems}
            </ThreadScroll>
          )}
          {nudge ? (
            <p key={nudge} className="setup-nudge" role="status">
              That&apos;s yours as soon as we&apos;re done here.
            </p>
          ) : null}
        </section>,
        layerRoot(),
      )}
    </>
  );
}

const PICTURES: Partial<Record<SetupStepId, () => React.ReactNode>> = { library: WorkspacePicture, work: WorkPicture };

/** One question, its answer, and what Spectra said back. The words are settled when it is first asked. */
function Turn({ id, context, live, ready, stage, answered, reply, onSaid }: { id: SetupStepId; context: SetupContext; live: boolean; ready: boolean; stage: Stage | null; answered: SetupAnswer | null; reply: { text: string } | null; onSaid: () => void }) {
  const [text] = useState(() => setupSays(id, context));
  const parts = text.split(PICTURE).map((part) => part.trim());
  const Picture = PICTURES[id];
  const words = useReadOut(text.replace(PICTURE, ""));
  const [spoken] = useState(live);
  // The picture comes once the words before it are said; the rest follows it.
  const [shown, setShown] = useState(!spoken || parts.length === 1);
  return (
    <article className="setup-turn">
      <SpokenReply text={parts[0]!} live={spoken} ready={ready} onSaid={parts.length === 1 ? onSaid : () => setShown(true)} />
      {parts.length > 1 && shown ? (
        <>
          {Picture ? <Picture /> : null}
          <SpokenReply text={parts[1]!} live={spoken} onSaid={onSaid} />
        </>
      ) : null}
      {stage === "asking" ? (
        <p className="sr-only" role="status">
          {words}
        </p>
      ) : null}
      {answered ? <SaidByYou>{answered.label}</SaidByYou> : null}
      {reply ? <SpokenReply text={reply.text} live={live} onSaid={onSaid} /> : null}
    </article>
  );
}
