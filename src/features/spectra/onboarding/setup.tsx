"use client";

import { IslandMark } from "@/components/ui/island-marks";
import { useDesktop } from "../desktop/desktop";
import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { useConvexAuth, useMutation } from "convex/react";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { useSchoolOnboardingStatus } from "../data/shared-queries";
import { api } from "../../../../convex/_generated/api";
import { Icon, type IconName } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { PrismLoader } from "@/components/spectra-prism-optic";
import { createPortal } from "react-dom";
import { FeedbackButton } from "@/components/layout/feedback-button";
import { ClassShelfChoice, type ClassShelfAnswer } from "../components/class-shelf-onboarding";
import { useSpectraPreferences } from "../settings/preference-store";
import { useSpectraRouter } from "../hooks/use-spectra-router";
import { HOME_PATH } from "../chat/home-routes";
import { spectraBus } from "../events";
import { SAFARI_BRIDGE_REASON, useBridgeAvailability } from "../bridge/availability";
import { sealedBrowser } from "../devices/this-mac";
import { bridgeDownloadUrl, bridgePlatform, setBridgeRemovedHere, type BridgePlatform } from "../bridge/client";
import { NETWORK_PERMISSION_FIX, useNetworkPermission } from "../bridge/network-permission";
import { PairingPanel } from "../devices/pairing-panel";
import { devicePairing } from "../devices/pairing";
import { BridgeInstallSteps } from "../devices/bridge-install-steps";
import { RECOMMENDED, WorkHomeChoice, type Computers } from "../devices/work-home-choice";
import { humanizePublicFailure } from "../bridge/humanize";
import { toast } from "@/components/ui/toast";
import { useDeviceState, type WorkStorage } from "../bridge/device-works";
import { SubscriptionSetup } from "../ai/provider-setup";
import { useAgentRuntime } from "../ai/use-agent-runtime";
import { openConnectSheet } from "../connections/connect-sheet-store";
import { ABILITY_LOOK, abilityWord } from "../connections/model";
import type { Ability, CloudProvider } from "../connectors/cloud-links";
import { life } from "../life/life";
import { useIslandShowcase } from "../island/phone-rest";
import { BridgeFlow } from "./bridge-flow";
import { Kinds } from "./kinds";
import { endSetupPreview, useSetupDue } from "./setup-state";
import { firstMessage, reach } from "./first-run";
import { useFirstRunStatus } from "./first-run-mount";
import { showMeAfter } from "./show-me";
import { useAssistantAddress } from "../connections/assistant-connection";
import type { PassportApp } from "../../../../shared/passport/prompts";
import { AiYouUse, type PlanWay } from "./ai-you-use";

/*
 * Setup (08): a few short screens on the first day, each with one picture
 * and one choice, every one skippable: Welcome, The AI you use, Classes (with a school),
 * Your accounts, Your Library, Spectra for desktop (Windows and Mac), Try Spectra. Done is
 * Home itself, with the Finish setup card holding whatever was left. Every
 * screen has Finish later; Setup never blocks the app, and it carries on
 * where it was, on any computer.
 */

type StepId = "welcome" | "assistants" | "classes" | "accounts" | "library" | "desktop" | "try";

const STEP_NAME: Record<StepId, string> = {
  welcome: "Welcome",
  assistants: "The AI you use",
  classes: "Classes",
  accounts: "Your accounts",
  library: "Your Library",
  desktop: "Spectra for desktop",
  try: "Try Spectra",
};

/** The spectrum the progress line fills with, a hue for each step done. */
const STEP_HUES = ["--hue-red", "--hue-orange", "--hue-yellow", "--hue-green", "--hue-blue", "--hue-violet", "--hue-red"];

const noop = () => () => {};
/** The platform after mount: the server cannot tell which computer this is. */
function usePlatform(): BridgePlatform | null {
  return useSyncExternalStore(noop, () => bridgePlatform(), () => null);
}

const STEP_ORDER: readonly StepId[] = ["welcome", "assistants", "classes", "accounts", "library", "desktop", "try"];
/** Steps saved by the Setup before this one, resumed at the screen that now holds them. */
const OLDER_STEP: Record<string, StepId> = {
  passport: "desktop",
  bridge: "desktop",
  storage: "desktop",
  subscriptions: "desktop",
  embeds: "try",
  island: "try",
  syncs: "try",
};

export function savedStepIndex(steps: readonly StepId[], saved: string) {
  const id = (OLDER_STEP[saved] ?? saved) as StepId;
  const exact = steps.indexOf(id);
  if (exact >= 0) return exact;
  const rank = STEP_ORDER.indexOf(id);
  if (rank < 0) return 0;
  const later = steps.findIndex((step) => STEP_ORDER.indexOf(step) > rank);
  return later >= 0 ? later : Math.max(0, steps.length - 1);
}

const PLAN_FIRST = "spectra.setup.plan-first.v1";

/** Finished in this tab: an older answer echoing back never brings Setup back. */
let finishedHere = false;

export function SetupMount() {
  const { isAuthenticated } = useConvexAuth();
  const { preferences, accountReady } = useSpectraPreferences();
  const due = useSetupDue(preferences.integrations);
  if (!isAuthenticated || !accountReady || !due || finishedHere) return null;
  return <Setup />;
}

function Setup() {
  const router = useSpectraRouter();
  const { preferences, update, saveError } = useSpectraPreferences();
  const school = useSchoolOnboardingStatus();
  const availability = useBridgeAvailability();
  const platform = usePlatform();
  const phase = school?.phase;
  const schoolConnected = phase !== undefined && phase !== "no_school" && phase !== "awaiting_connection";
  // Joined once during Setup, the computer stays joined here: a moment of
  // re-checking must not pull the screen out from under the person.
  const [bridgeSeen, setBridgeSeen] = useState(false);
  useEffect(() => {
    if (availability === "ready") setBridgeSeen(true);
  }, [availability]);
  const bridgeHere = availability === "ready" || bridgeSeen;

  const assistantAddress = useAssistantAddress();
  // Asked to use their own plan: Spectra for desktop comes next instead of near the end, a reload included.
  const [planFirst, setPlanFirst] = useState(() => window.localStorage.getItem(PLAN_FIRST) === "1");
  const steps = useMemo(() => {
    const list: StepId[] = ["welcome"];
    list.push("assistants");
    // Chromebooks, iPads and phones: Spectra for desktop is for Windows and Mac.
    const desktop = platform !== null && platform !== "other";
    if (desktop && planFirst) list.push("desktop");
    if (schoolConnected) list.push("classes");
    list.push("accounts");
    list.push("library");
    if (desktop && !planFirst) list.push("desktop");
    list.push("try");
    return list;
  }, [planFirst, platform, schoolConnected]);

  // Once this person moves a step here, that step is the one shown: an older
  // answer echoing back never sends them back. A save that fails after the
  // move lets go at once, so they see what the account kept.
  const [held, setHeld] = useState<{ step: StepId; error: string | null } | null>(null);
  const stored = preferences.integrations.setupStep;
  const hold = (step: StepId) => setHeld({ step, error: saveError ?? null });
  const index = savedStepIndex(steps, held && held.error === (saveError ?? null) ? held.step : stored);
  const step = steps[index]!;

  /** Home, with the Finish setup card; `then` is a Show me waiting there (Upload's Add). */
  const finish = (choice: Partial<ClassShelfAnswer> = {}, then?: { path: string; command: string }) => {
    finishedHere = true;
    endSetupPreview();
    window.localStorage.removeItem(PLAN_FIRST);
    update("integrations", { ...choice, setupStatus: "done", setupStep: "" });
    reach("setup_finished");
    spectraBus.emit("workspace.refreshRequested", {});
    if (then) {
      showMeAfter(then.path, then.command);
      router.push(then.path);
    } else router.push(HOME_PATH);
  };
  const [uploadAfter, setUploadAfter] = useState(false);
  const landing = uploadAfter ? { path: "/library", command: "library.import" } : undefined;
  const advance = (choice: Partial<ClassShelfAnswer> = {}) => {
    const after = steps[index + 1];
    if (!after) return finish(choice, landing);
    hold(after);
    return update("integrations", { ...choice, setupStep: after });
  };
  const next = () => advance();
  const setUpDesktop = () => {
    window.localStorage.setItem(PLAN_FIRST, "1");
    setPlanFirst(true);
    hold("desktop");
    update("integrations", { setupStep: "desktop" });
  };
  const back = index > 0 ? () => {
    const to = steps[index - 1]!;
    hold(to);
    update("integrations", { setupStep: to });
  } : undefined;
  const later = () => finish({}, landing);

  // Whatever was focused in the app behind stays behind.
  useEffect(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
  }, []);

  if (school === undefined || platform === null)
    return <section className="spectra-setup" aria-busy="true" aria-label="Setting up Spectra"><IslandMark kind="hidden" /></section>;

  return (
    <section className="spectra-setup" data-step={step} role="dialog" aria-modal={step !== "try" || undefined} aria-labelledby="setup-heading">
      {step !== "try" ? <IslandMark kind="hidden" /> : null}
      <div className="spectra-setup-sheet">
        <header className="spectra-setup-progress">
          <div className="spectra-setup-count">
            <span>
              Setting up Spectra
              <span className="spectra-setup-of">
                {index + 1} of {steps.length}
              </span>
            </span>
            <button type="button" className="spectra-setup-later" onClick={later}>
              Finish later
            </button>
          </div>
          <ol className="spectra-setup-line" aria-label="Steps">
            {steps.map((id, at) => (
              <li
                key={id}
                data-state={at < index ? "done" : at === index ? "now" : "ahead"}
                style={{ "--setup-hue": `var(${STEP_HUES[at % STEP_HUES.length]})` } as CSSProperties}
                aria-current={at === index ? "step" : undefined}
              >
                <span className="sr-only">
                  {STEP_NAME[id]}
                  {at < index ? ", done" : ""}
                </span>
              </li>
            ))}
          </ol>
        </header>
        {saveError ? <p role="alert">{saveError}</p> : null}
        <div className="spectra-setup-body" key={step}>
          {step === "welcome" ? (
            <WelcomeStep onDone={next} />
          ) : step === "assistants" ? (
            <AssistantsStep address={assistantAddress} plan={platform === "other" ? null : { ready: bridgeHere, onSetUp: setUpDesktop }} onDone={next} onBack={back} />
          ) : step === "classes" ? (
            <ClassesStep phase={phase} onDone={advance} onBack={back} />
          ) : step === "accounts" ? (
            <AccountsStep onDone={next} onBack={back} upload={uploadAfter} onUpload={setUploadAfter} />
          ) : step === "library" ? (
            <LibraryStep onDone={next} onBack={back} />
          ) : step === "desktop" ? (
            <DesktopStep platform={platform} ready={bridgeHere} plan={planFirst} onDone={next} onBack={back} />
          ) : (
            <TryStep school={schoolConnected} onDone={next} onBack={back} />
          )}
        </div>
        <footer className="spectra-setup-feedback">
          <FeedbackButton collapsed={false} />
          <span>Something not right? Tell us.</span>
        </footer>
      </div>
    </section>
  );
}

function StepFrame({
  title,
  about,
  picture,
  children,
  actions,
}: {
  title: string;
  about: ReactNode;
  picture?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <>
      {picture ? <div className="spectra-setup-picture">{picture}</div> : null}
      <h1 id="setup-heading" className="spectra-setup-heading">
        {title}
      </h1>
      <p className="spectra-setup-about">{about}</p>
      {children ? <div className="spectra-setup-content">{children}</div> : null}
      {actions ? <div className="spectra-setup-actions">{actions}</div> : null}
    </>
  );
}

function Actions({ onBack, children }: { onBack?: () => void; children: ReactNode }) {
  return (
    <>
      {onBack ? (
        <Button variant="ghost" onClick={onBack}>
          Back
        </Button>
      ) : (
        <span />
      )}
      <span className="flex flex-wrap items-center justify-end gap-2">{children}</span>
    </>
  );
}

/* ── Welcome ─────────────────────────────────────────────────────────── */

/** Where the light goes once through the prism: a ray per thing Spectra holds. */
const RAYS: readonly { glyph: IconName; hue: string; y: number }[] = [
  { glyph: "folder", hue: "--hue-red", y: 22 },
  { glyph: "calendar", hue: "--hue-yellow", y: 58 },
  { glyph: "mail", hue: "--hue-green", y: 94 },
  { glyph: "agent", hue: "--hue-violet", y: 130 },
];

/** A beam of white light, through the prism, out as the app's colours, each landing on what it is. */
function PrismPicture() {
  return (
    <div className="setup-prism" aria-hidden>
      <svg viewBox="0 0 360 152" width="360" height="152">
        <line className="setup-prism-beam" x1="0" y1="80" x2="112" y2="80" />
        {RAYS.map((ray, at) => (
          <path
            key={ray.glyph}
            className="setup-prism-ray"
            d={`M168 80 C 210 80, 236 ${ray.y}, 300 ${ray.y}`}
            style={{ "--ray": `var(${ray.hue})`, "--ray-i": at } as CSSProperties}
            pathLength={100}
          />
        ))}
      </svg>
      {/* The app's own prism, the one on the rail and the island, turning once as the light goes through. */}
      <span className="setup-prism-body">
        <PrismLoader size={72} optics="dormant" interactive />
      </span>
      {RAYS.map((ray, at) => (
        <span key={ray.glyph} className="setup-prism-end" style={{ "--ray": `var(${ray.hue})`, "--ray-i": at, top: `${ray.y - 14}px` } as CSSProperties}>
          <Icon name={ray.glyph} size={16} />
        </span>
      ))}
    </div>
  );
}

function WelcomeStep({ onDone }: { onDone: () => void }) {
  return (
    <StepFrame
      picture={<PrismPicture />}
      title="Welcome to Spectra"
      about="Your files, calendar, mail and an AI that knows them, in one place. This takes about two minutes, and you can skip any of it."
      actions={
        <Actions>
          <Button variant="primary" onClick={onDone}>
            Start
          </Button>
        </Actions>
      }
    />
  );
}

/* ── The AI you use ──────────────────────────────────────────────── */

function AssistantsStep({ address, plan, onDone, onBack }: { address: string | null; plan: PlanWay | null; onDone: () => void; onBack?: () => void }) {
  const [picked, setPicked] = useState<PassportApp | null>(null);
  return (
    <StepFrame
      title="Do you already use an AI?"
      about="Spectra works together with it. Pick yours to see how. You can do any of this later too, in Connections and your Passport."
      actions={
        <Actions onBack={onBack}>
          <Button variant={picked ? "primary" : "ghost"} onClick={onDone}>
            {picked ? "Continue" : "Skip"}
          </Button>
        </Actions>
      }
    >
      <AiYouUse address={address} plan={plan} picked={picked} onPick={setPicked} />
    </StepFrame>
  );
}

/* ── Classes ─────────────────────────────────────────────────────────── */

function ClassesStep({ phase, onDone, onBack }: { phase: string | undefined; onDone: (choice?: ClassShelfAnswer) => void; onBack?: () => void }) {
  const listing = phase === "loading_classes";
  return (
    <StepFrame
      title="Choose this year's classes"
      about="Each class you keep becomes a workspace in your Library, and its tasks and deadlines come in from ManageBac."
      actions={
        listing ? (
          <Actions onBack={onBack}>
            <Button variant="ghost" onClick={() => onDone()}>
              Choose later
            </Button>
          </Actions>
        ) : onBack ? (
          <Actions onBack={onBack}>{null}</Actions>
        ) : undefined
      }
    >
      {listing ? (
        <p className="spectra-setup-waiting" role="status">
          <span aria-hidden className="spectra-setup-pulse" />
          Finding your classes in ManageBac. This takes a moment the first time.
        </p>
      ) : (
        <ClassShelfChoice active saveChoice={false} selectionConfirmed={phase === "ready" || phase === "syncing"} onCompleted={onDone} />
      )}
    </StepFrame>
  );
}

/* ── Your accounts ───────────────────────────────────────────────────── */

const ACCOUNT_TILES: readonly { provider: CloudProvider; name: string; glyph: IconName; brings: readonly Ability[] }[] = [
  { provider: "google", name: "Google", glyph: "google", brings: ["files", "calendar", "mail", "tasks"] },
  { provider: "microsoft", name: "Microsoft", glyph: "microsoft", brings: ["files", "calendar", "mail", "tasks"] },
  { provider: "notion", name: "Notion", glyph: "notion", brings: ["files"] },
];

/** Ticked in setup: what most people want on day one. Mail waits until Mail is opened. */
const SETUP_TICKS: readonly Ability[] = ["files", "calendar", "tasks"];

type Connected = { provider: CloudProvider; state: string };

function AccountsStep({ onDone, onBack, upload, onUpload }: { onDone: () => void; onBack?: () => void; upload: boolean; onUpload: (on: boolean) => void }) {
  const mine = useQuery(api.cloudConnections.mine, {}) as Connected[] | undefined;
  const connected = new Set((Array.isArray(mine) ? mine : []).filter((account) => account.state === "active").map((account) => account.provider));
  const any = connected.size > 0 || upload;
  return (
    <StepFrame
      title="Bring in your accounts"
      about="Spectra works with what's already in them. Connect any you use, or none. You can connect these any time in Connections."
      actions={
        <Actions onBack={onBack}>
          <Button variant={any ? "primary" : "ghost"} onClick={onDone}>
            {any ? "Continue" : "Skip"}
          </Button>
        </Actions>
      }
    >
      <ul className="setup-accounts">
        {ACCOUNT_TILES.map((tile, at) => {
          const on = connected.has(tile.provider);
          return (
            <li key={tile.provider} style={{ "--tile-i": at } as CSSProperties}>
              <button
                type="button"
                className="setup-account"
                data-on={on || undefined}
                onClick={() => openConnectSheet({ provider: tile.provider, ticked: SETUP_TICKS })}
                aria-label={on ? `${tile.name}, connected. Connect another ${tile.name} account` : `Connect ${tile.name}`}
              >
                <span className="setup-account-glyph" aria-hidden>
                  <Icon name={tile.glyph} size={26} />
                  <span className="setup-account-check">
                    <Icon name="check" size={12} />
                  </span>
                </span>
                <span className="setup-account-name">{tile.name}</span>
                <span className="setup-account-chips" aria-hidden>
                  {tile.brings.map((ability) => (
                    <span key={ability} className="setup-account-chip">
                      <Icon name={ABILITY_LOOK[ability].glyph} size={12} />
                      {abilityWord(tile.provider, ability)}
                    </span>
                  ))}
                </span>
              </button>
            </li>
          );
        })}
        <li style={{ "--tile-i": ACCOUNT_TILES.length } as CSSProperties}>
          <button type="button" className="setup-account" data-on={upload || undefined} aria-pressed={upload} onClick={() => onUpload(!upload)}>
            <span className="setup-account-glyph" aria-hidden>
              <Icon name="upload" size={24} />
              <span className="setup-account-check">
                <Icon name="check" size={12} />
              </span>
            </span>
            <span className="setup-account-name">Upload</span>
            <span className="setup-account-chips">
              <span className="setup-account-chip">{upload ? "Opens when you finish" : "Files from any device"}</span>
            </span>
          </button>
        </li>
      </ul>
    </StepFrame>
  );
}

/* ── What your AI knows ─────────────────────────────────────────────── */

/* ── Your Library ────────────────────────────────────────────────────── */

function LibraryStep({ onDone, onBack }: { onDone: () => void; onBack?: () => void }) {
  return (
    <StepFrame
      title="Everything goes in your Library"
      about="Three things keep it in order. You can start without any of them."
      actions={
        <Actions onBack={onBack}>
          <Button variant="primary" onClick={onDone}>
            Next
          </Button>
        </Actions>
      }
    >
      <Kinds />
    </StepFrame>
  );
}

/* ── Spectra for desktop ─────────────────────────────────────────────── */

const DESKTOP_GAINS: readonly { glyph: IconName; words: string }[] = [
  { glyph: "folder", words: "Folders on this computer, kept in sync" },
  { glyph: "word", words: "Word, Excel and PowerPoint files" },
  { glyph: "agent", words: "Your own AI subscriptions" },
];

function DesktopStep({ platform, ready, plan, onDone, onBack }: { platform: BridgePlatform; ready: boolean; /** They came here to use their own AI plan. */ plan: boolean; onDone: () => void; onBack?: () => void }) {
  const pairing = devicePairing();
  const pairingState = useSyncExternalStore(pairing.subscribe, pairing.get, pairing.get);
  const requestPairing = useMutation(api.bridge.requestPairing);
  const permission = useNetworkPermission();
  const connecting = pairingState.phase !== "idle" && pairingState.phase !== "paired";
  const computer = platform === "macos" ? "Mac" : "computer";
  const desktop = useDesktop();
  // Safari can't reach the app at all: setting it up here would wait forever.
  const [safari, setSafari] = useState(false);
  useEffect(() => setSafari(sealedBrowser()), []);

  const connect = () => {
    setBridgeRemovedHere(false);
    void pairing.start(requestPairing);
  };
  // Paired: the store settles back to idle for the next time.
  useEffect(() => {
    if (pairingState.phase !== "paired") return;
    const settle = window.setTimeout(() => pairing.reset(), 600);
    return () => window.clearTimeout(settle);
  }, [pairing, pairingState.phase]);

  if (ready) return <DesktopPaired computer={computer} plan={plan} onDone={onDone} onBack={onBack} />;

  return (
    <StepFrame
      picture={<BridgeFlow computer={computer} />}
      title={`Put Spectra for desktop on this ${computer}`}
      about="It lets Spectra work with what's on your computer, and only what you allow."
      actions={
        <Actions onBack={onBack}>
          <Button variant="ghost" onClick={() => {
            pairing.cancel();
            onDone();
          }}>
            Later
          </Button>
          {connecting ? null : safari ? (
            <Button asChild variant="primary">
              <a href={bridgeDownloadUrl(platform) ?? "#"} rel="noopener">
                Download for Mac
              </a>
            </Button>
          ) : (
            <Button variant="primary" onClick={connect}>
              {desktop ? "Connect" : "Download"}
            </Button>
          )}
        </Actions>
      }
    >
      <ul className="setup-gains">
        {DESKTOP_GAINS.map((gain, at) => (
          <li key={gain.glyph} style={{ "--tile-i": at } as CSSProperties}>
            <Icon name={gain.glyph} size={18} />
            {gain.words}
          </li>
        ))}
      </ul>
      {connecting ? (
        <>
          <p className="spectra-setup-waiting" role="status">
            <span aria-hidden className="spectra-setup-pulse" />
            Waiting for Spectra for desktop…
          </p>
          <PairingPanel state={pairingState} onCancel={() => pairing.cancel()} onRetry={connect} />
        </>
      ) : desktop ? null : safari ? (
        <div className="spectra-setup-note">
          <p>{SAFARI_BRIDGE_REASON}</p>
          <BridgeInstallSteps platform={platform} />
        </div>
      ) : null}
      {permission === "denied" ? (
        <p className="device-problem mt-3" role="alert">
          Your browser is blocking Spectra from reaching Spectra for desktop. {NETWORK_PERMISSION_FIX}
        </p>
      ) : null}
    </StepFrame>
  );
}

/** Paired: the computer's card, where new artifacts are kept, and the AI subscription offer when one is found. */
function DesktopPaired({ computer, plan, onDone, onBack }: { computer: string; plan: boolean; onDone: () => void; onBack?: () => void }) {
  const choose = useMutation(api.deviceWorks.choose);
  const sayComputers = useMutation(api.deviceWorks.sayComputers);
  const { storeId } = useDeviceState();
  const settings = useQuery(api.deviceWorks.settings, storeId ? { storeId } : {}) as
    | { storage?: WorkStorage | null; computers?: Computers | null }
    | null
    | undefined;
  const stored = settings?.storage ?? null;
  // How many computers decides what is recommended: a backup for one, online for several.
  const [computers, setComputers] = useState<Computers | null>(null);
  const said = computers ?? settings?.computers ?? null;
  const [pick, setPick] = useState<WorkStorage | null>(null);
  const shown: WorkStorage = pick ?? stored ?? RECOMMENDED[said ?? "one"];
  const [saving, setSaving] = useState(false);
  // Offered whether or not Codex or Claude Code is on this computer yet: the rows install what's missing.
  const { status } = useAgentRuntime();
  const found = (["codex", "claude"] as const).some((runtime) => status?.[runtime]?.state === "ready" || status?.[runtime]?.state === "signed-out");
  const [offer, setOffer] = useState<"asked" | "using" | "declined">(plan ? "using" : "asked");

  const save = () => {
    const answer = computers && computers !== settings?.computers ? sayComputers({ computers }) : null;
    if (shown === stored) return void Promise.resolve(answer).finally(onDone);
    setSaving(true);
    void Promise.all([answer, choose({ storage: shown, ...(storeId ? { storeId } : {}) })])
      .then(onDone)
      .catch((error) => toast.error(humanizePublicFailure(error)))
      .finally(() => setSaving(false));
  };

  return (
    <StepFrame
      title={`Spectra for desktop is on this ${computer}`}
      about="Folders you pick here stay in sync with your Library, and Spectra can open files on this computer."
      actions={
        <Actions onBack={onBack}>
          <Button variant="primary" disabled={saving || settings === undefined || !said} onClick={save}>
            {saving ? "Saving…" : "Continue"}
          </Button>
        </Actions>
      }
    >
      <p className="spectra-setup-done setup-paired" role="status">
        <span className="setup-paired-glyph" aria-hidden>
          <Icon name="devices" size={20} />
        </span>
        This {computer} is connected
        <span aria-hidden className="spectra-setup-check" />
      </p>
      <div className="setup-sub">
        <p className="setup-sub-title" id="setup-computers">
          How many computers do you use Spectra on?
        </p>
        <span className="flex gap-2" role="radiogroup" aria-labelledby="setup-computers">
          {(["one", "several"] as const).map((answer) => (
            <Button
              key={answer}
              size="sm"
              variant={said === answer ? "primary" : "secondary"}
              role="radio"
              aria-checked={said === answer}
              onClick={() => {
                setComputers(answer);
                // A new answer brings its own recommendation, unless a choice is already kept.
                setPick(null);
              }}
            >
              {answer === "one" ? `Just this ${computer}` : "Several"}
            </Button>
          ))}
        </span>
      </div>
      {said ? (
        <div className="setup-sub">
          <p className="setup-sub-title">Where new artifacts are kept</p>
          <WorkHomeChoice compact value={shown} onValue={setPick} computers={said} />
        </div>
      ) : null}
      {offer !== "declined" ? (
        <div className="setup-sub setup-offer">
          <p className="setup-sub-title">Use your own AI subscription</p>
          <p className="setup-sub-line">
            {found ? "Spectra can use your Claude or ChatGPT plan on this computer." : "Have a Claude or ChatGPT plan? Spectra sets up what it needs on this computer and uses it."}
          </p>
          {offer === "using" ? (
            <div className="spectra-setup-card">
              <SubscriptionSetup compact />
            </div>
          ) : (
            <span className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={() => setOffer("using")}>
                Use it
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setOffer("declined")}>
                Not now
              </Button>
            </span>
          )}
        </div>
      ) : null}
    </StepFrame>
  );
}

/* ── Try Spectra ─────────────────────────────────────────────────────── */

/** The first message, made from what was added (first-run.ts). */
function useFirstMessage(school: boolean) {
  const status = useFirstRunStatus();
  const mine = useQuery(api.cloudConnections.mine, {}) as { state: string; abilities?: Partial<Record<Ability, string>> }[] | undefined;
  const accounts = (Array.isArray(mine) ? mine : []).filter((account) => account.state === "active");
  const has = (ability: Ability) => accounts.some((account) => account.abilities?.[ability] === "on");
  return firstMessage({ school, leader: Boolean(status?.leads), files: has("files"), calendar: has("calendar"), className: status?.leads?.title ?? null });
}

/** Spectra's light rises once from the real island below when this step opens. */
function useIslandLight() {
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const composer = document.querySelector("[data-island-composer]");
      if (!composer) return;
      const box = composer.getBoundingClientRect();
      life.pulse(box.left + box.width / 2, box.top + box.height / 2, 0.6, "spectrum");
    }, 560);
    return () => window.clearTimeout(timer);
  }, []);
}

/**
 * Where to look, drawn over Setup on the real island: a ring around its field
 * while the words are to be typed, then a fall of light onto the new tab above
 * it. Lined up with wherever the island and the tab are.
 */
function IslandBeam({ phase, runId }: { phase: Guided; runId: string | null }) {
  const [at, setAt] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const typing = phase === "type" || phase === "refused";
  useEffect(() => {
    if (phase === "opened") return;
    let frame = 0;
    const place = () => {
      const target = typing
        ? document.querySelector("[data-island-composer]")
        : runId
          ? document.querySelector(`[data-island-tab][data-run-id="${CSS.escape(runId)}"]`)
          : null;
      if (!target) return setAt(null);
      const box = target.getBoundingClientRect();
      setAt({ left: box.left, top: box.top, width: box.width, height: box.height });
    };
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    soon();
    // The island and its tabs settle after they move: look again a little later, and while it works.
    const again = window.setInterval(soon, 700);
    window.addEventListener("resize", soon);
    return () => {
      cancelAnimationFrame(frame);
      window.clearInterval(again);
      window.removeEventListener("resize", soon);
    };
  }, [phase, runId, typing]);
  if (!at || phase === "opened") return null;
  return createPortal(
    typing ? (
      <span className="setup-try-ring" style={{ left: at.left - 5, top: at.top - 5, width: at.width + 10, height: at.height + 10 }} aria-hidden />
    ) : (
      <span className="setup-try-beam" style={{ left: at.left + at.width / 2, top: at.top - 64 }} aria-hidden />
    ),
    document.body,
  );
}

type Guided = "type" | "refused" | "sent" | "answered" | "opened";

const TRY_WORDS: Record<Guided, { title: string; about: string }> = {
  type: { title: "Meet the island", about: "It sits at the bottom of every page. Type this into it, then press Enter." },
  refused: { title: "Meet the island", about: "Type it just as it's written here, then press Enter." },
  sent: { title: "It became a tab", about: "Each message gets a tab above the island and keeps working there, even if you go to another page." },
  answered: { title: "The answer is ready", about: "Press the tab above the island to read it." },
  opened: { title: "That's all there is to it", about: "Press a tab to open it, press anywhere else to put it away. Ctrl J opens the island from any page." },
};

function TryStep({ school, onDone, onBack }: { school: boolean; onDone: () => void; onBack?: () => void }) {
  const message = useFirstMessage(school);
  const [phase, setPhase] = useState<Guided>("type");
  const [runId, setRunId] = useState<string | null>(null);
  useIslandShowcase();
  useIslandLight();
  // The island takes only these words while this step is open, and says how its thread does.
  useEffect(() => {
    spectraBus.emit("island.guide", { text: message });
    spectraBus.emit("island.compose", {});
    return () => spectraBus.emit("island.guide", { text: null });
  }, [message]);
  useEffect(
    () =>
      spectraBus.on("island.guided", ({ phase: next, runId: guided }) => {
        if (guided) setRunId(guided);
        setPhase((current) => {
          const rank: Guided[] = ["type", "refused", "sent", "answered", "opened"];
          return rank.indexOf(next) > rank.indexOf(current) ? next : current;
        });
      }),
    [],
  );
  const words = TRY_WORDS[phase];
  const typing = phase === "type" || phase === "refused";
  return (
    <StepFrame
      title={words.title}
      about={words.about}
      actions={
        <Actions onBack={typing ? onBack : undefined}>
          <Button variant={phase === "opened" ? "primary" : "ghost"} onClick={onDone}>
            {typing ? "Skip" : "Finish setup"}
          </Button>
        </Actions>
      }
    >
      <div className="setup-try" data-phase={phase} aria-live="polite">
        {typing ? (
          <p className="setup-try-words" data-refused={phase === "refused" || undefined}>
            {message}
          </p>
        ) : null}
      </div>
      <IslandBeam phase={phase} runId={runId} />
    </StepFrame>
  );
}
