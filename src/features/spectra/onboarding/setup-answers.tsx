"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { Icon, type IconName } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Switch } from "@/components/ui/switch";
import { api } from "../../../../convex/_generated/api";
import { useQuery } from "../data/use-kept-query";
import { SAFARI_BRIDGE_REASON, useBridgeAvailability } from "../bridge/availability";
import { bridgeDownloadUrl, setBridgeRemovedHere, type BridgePlatform } from "../bridge/client";
import { NETWORK_PERMISSION_FIX, useNetworkPermission } from "../bridge/network-permission";
import { ClassShelfChoice, type ClassShelfAnswer } from "../components/class-shelf-onboarding";
import { openConnectSheet } from "../connections/connect-sheet-store";
import { abilityWord } from "../connections/model";
import type { Ability, CloudProvider } from "../connectors/cloud-links";
import { useDesktop } from "../desktop/desktop";
import { BridgeInstallSteps } from "../devices/bridge-install-steps";
import { devicePairing } from "../devices/pairing";
import { PairingPanel } from "../devices/pairing-panel";
import { sealedBrowser } from "../devices/this-mac";
import { AnswerPair } from "../questions/answer-pair";
import { ConfirmFull } from "../settings/ui/profile-choice";
import { PROFILES, PROFILE_WORDS, type Profile } from "../../../../shared/permissions";
import { BRIEF_TIMES, DESKTOP_COMING, DESKTOP_ON, NO_BRIEF, SKIP_MEANS, clockLabel, namesOf, type SetupAnswer, type SetupContext, type SetupOption } from "./setup-script";

/*
 * What is under each of Setup's questions. A choice is the same quiet row
 * everywhere; the steps that bring something in (classes, accounts, Spectra
 * for desktop) use the app's own parts for it. Another AI has a file of its
 * own (setup-memory.tsx).
 */

type Answer = (answer: SetupAnswer) => void;

export function Options({ options, busy, onAnswer }: { options: readonly SetupOption[]; busy: string | null; onAnswer: Answer }) {
  return (
    <div className="setup-options" role="group" aria-label="Your answer" data-short={options.every((option) => !option.about) || undefined}>
      {options.map((option, at) => (
        <button
          key={option.value}
          type="button"
          className="setup-option"
          style={{ "--at": at } as CSSProperties}
          disabled={busy !== null}
          data-picked={busy === option.value || undefined}
          onClick={() => onAnswer({ value: option.value, label: option.label })}
        >
          <span className="setup-option-label">
            {option.label}
            {option.recommended ? <span className="setup-option-best">Recommended</span> : null}
          </span>
          {option.about ? <span className="setup-option-about">{option.about}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** Not now, for what comes from outside: it says what that means before it goes on. */
export function NotNow({ label, means, onSkip }: { label: string; means: string; onSkip: () => void }) {
  const [asked, setAsked] = useState(false);
  if (!asked)
    return (
      <Button variant="ghost" size="sm" onClick={() => setAsked(true)}>
        {label}
      </Button>
    );
  return (
    <div className="setup-skip">
      <p role="status">{means}</p>
      <Button variant="secondary" size="sm" autoFocus onClick={onSkip}>
        Continue without
      </Button>
    </div>
  );
}

/** Yes or not now, as one pair. With `means`, the no first says what that is, and the same place then goes on without. */
export function YesOrNot({ yes, onYes, no = "Not now", means, busy, onNo }: { yes: string; onYes: () => void; no?: string; means?: string; busy?: boolean; onNo: () => void }) {
  const [asked, setAsked] = useState(false);
  const told = Boolean(means) && asked;
  return (
    <div className={means ? "setup-skip" : undefined}>
      {told ? <p role="status">{means}</p> : null}
      <AnswerPair className="setup-pair" busy={busy} yes={{ label: yes, onPress: onYes }} no={{ label: told ? "Continue without" : no, onPress: means && !told ? () => setAsked(true) : onNo }} />
    </div>
  );
}

export const Foot = ({ children }: { children: ReactNode }) => <div className="setup-foot">{children}</div>;

/** What comes in here becomes workspaces and works by itself, or waits as suggestions. */
export function MakeThem({ checked, onChange, about, off = "I'll suggest them on Home, and you add the ones you want." }: { checked: boolean; onChange: (checked: boolean) => void; about: string; /** What happens without it. */ off?: string }) {
  return (
    <label className="setup-make">
      <span className="setup-make-words">
        <span>Set it all up for me</span>
        <span>{checked ? about : off}</span>
      </span>
      <Switch checked={checked} onCheckedChange={onChange} aria-label="Set it all up for me" />
    </label>
  );
}

/* ── What an AI may do ──────────────────────────────────────────────── */

/** The three profiles, one of them chosen already: this confirms it, or takes another. */
export function YourPermissions({ now, busy, onAnswer }: { now: Profile; busy: boolean; onAnswer: Answer }) {
  const [chosen, setChosen] = useState(now);
  const [asking, setAsking] = useState(false);
  const say = () => onAnswer({ value: chosen, label: PROFILE_WORDS[chosen].label });
  return (
    <>
      <div className="setup-options" role="radiogroup" aria-label="How freely an AI works for you">
        {PROFILES.map((profile, at) => {
          const words = PROFILE_WORDS[profile];
          return (
            <label key={profile} className="setup-option" style={{ "--at": at } as CSSProperties} data-chosen={chosen === profile || undefined}>
              <input type="radio" name="setup-permissions" className="sr-only" checked={chosen === profile} disabled={busy} onChange={() => setChosen(profile)} />
              <span className="setup-option-label">
                {words.label}
                {profile === "balanced" ? <span className="setup-option-best">Recommended</span> : null}
              </span>
              <span className="setup-option-about">{words.goes}.</span>
              <span className="setup-option-about">{words.asks}.</span>
            </label>
          );
        })}
      </div>
      <Foot>
        <Button variant="ghost" size="sm" className="setup-go" disabled={busy} onClick={() => (chosen === "full" ? setAsking(true) : say())}>
          Go with {PROFILE_WORDS[chosen].label}
        </Button>
        <span className="setup-foot-note">Settings has a switch for each kind of thing.</span>
      </Foot>
      <ConfirmFull open={asking} onCancel={() => setAsking(false)} onConfirm={say} />
    </>
  );
}

/* ── The morning brief ──────────────────────────────────────────────── */

export function BriefTime({ busy, onLook, onAnswer }: { busy: string | null; /** Shown on Home as it is pointed at. */ onLook: (time: string) => void; onAnswer: Answer }) {
  const [own, setOwn] = useState<string | null>(null);
  const say = (time: string) => onAnswer({ value: time, label: clockLabel(time) });
  return (
    <>
      <div className="setup-options" role="group" aria-label="When the brief should be ready" data-short>
        {BRIEF_TIMES.map((time, at) => (
          <button key={time} type="button" className="setup-option" style={{ "--at": at } as CSSProperties} disabled={busy !== null} data-picked={busy === time || undefined} onPointerEnter={() => onLook(time)} onFocus={() => onLook(time)} onClick={() => say(time)}>
            <span className="setup-option-label">{clockLabel(time)}</span>
          </button>
        ))}
        {own === null ? (
          <button type="button" className="setup-option" style={{ "--at": 3 } as CSSProperties} disabled={busy !== null} onClick={() => setOwn("07:30")}>
            <span className="setup-option-label">Another time</span>
          </button>
        ) : (
          <form
            className="setup-time"
            onSubmit={(event) => {
              event.preventDefault();
              if (own) say(own);
            }}
          >
            <input
              type="time"
              autoFocus
              value={own}
              aria-label="Your own time"
              onChange={(event) => {
                setOwn(event.target.value);
                if (event.target.value) onLook(event.target.value);
              }}
            />
            <IconButton type="submit" icon="arrowRight" label="Use this time" disabled={!own || busy !== null} />
          </form>
        )}
      </div>
      <Foot>
        <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => onAnswer({ value: NO_BRIEF, label: "No brief for me" })}>
          No brief for me
        </Button>
      </Foot>
    </>
  );
}

/* ── Workspaces, without a school ───────────────────────────────────── */

const LIKELY = ["Economics", "Biology", "History", "Maths", "English", "Clubs"] as const;

export function NewWorkspaces({ busy, onAnswer }: { busy: boolean; onAnswer: Answer }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [name, setName] = useState("");
  const has = (each: string) => picked.some((entry) => entry.toLowerCase() === each.toLowerCase());
  const add = (typed: string) => {
    setPicked((was) => namesOf([...was, typed].join(",")).slice(0, 12));
    setName("");
  };
  return (
    <>
      <div className="setup-names" role="group" aria-label="Spaces to make">
        {[...LIKELY, ...picked.filter((each) => !LIKELY.some((likely) => likely.toLowerCase() === each.toLowerCase()))].map((each) => (
          <button key={each} type="button" aria-pressed={has(each)} disabled={busy} onClick={() => (has(each) ? setPicked((was) => was.filter((entry) => entry.toLowerCase() !== each.toLowerCase())) : add(each))}>
            {has(each) ? <Icon name="check" size={13} /> : null}
            {each}
          </button>
        ))}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) add(name);
          }}
        >
          <input value={name} maxLength={80} placeholder="Another one" aria-label="Another space" disabled={busy} onChange={(event) => setName(event.target.value)} />
          {name.trim() ? <IconButton type="submit" icon="add" label="Add it" /> : null}
        </form>
      </div>
      <Foot>
        {picked.length || name.trim() ? (
          <YesOrNot
            yes={picked.length + (name.trim() ? 1 : 0) === 1 ? "Make it" : "Make them"}
            busy={busy}
            onYes={() => {
              const names = namesOf([...picked, name].join(","));
              onAnswer({ value: names.join(", "), label: names.join(", "), names });
            }}
            onNo={() => onAnswer({ value: "", label: "Not now" })}
          />
        ) : (
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => onAnswer({ value: "", label: "Not now" })}>
            Not now
          </Button>
        )}
      </Foot>
    </>
  );
}

/* ── Classes ────────────────────────────────────────────────────────── */

export function YourClasses({ phase, onChosen }: { phase: string | undefined; onChosen: (choice: ClassShelfAnswer | null, make: boolean, names?: string[]) => void }) {
  const [slow, setSlow] = useState(false);
  const [make, setMake] = useState(true);
  const listing = phase === "loading_classes";
  useEffect(() => {
    if (!listing) return;
    const timer = window.setTimeout(() => setSlow(true), 12_000);
    return () => window.clearTimeout(timer);
  }, [listing]);
  if (!listing)
    return (
      <>
        <MakeThem checked={make} onChange={setMake} about="Your classes become spaces, and the tasks worth it become works." off="Your classes become spaces. I'll suggest the works on Home, and you add the ones you want." />
        <ClassShelfChoice active saveChoice={false} selectionConfirmed={phase === "ready" || phase === "syncing"} onCompleted={(choice, names) => onChosen(choice, make, names)} />
      </>
    );
  return (
    <>
      <p className="setup-waiting" role="status">
        <Icon name="working" size={14} animate />
        Finding your classes in ManageBac.
      </p>
      {slow ? (
        <Foot>
          <span className="setup-foot-note">It&apos;s taking a while. School asks again when they are here.</span>
          <Button variant="secondary" size="sm" onClick={() => onChosen(null, make)}>
            Continue
          </Button>
        </Foot>
      ) : null}
    </>
  );
}

/* ── Accounts ───────────────────────────────────────────────────────── */

const ACCOUNTS: readonly { provider: CloudProvider; name: string; glyph: IconName; brings: readonly Ability[] }[] = [
  { provider: "google", name: "Google", glyph: "google", brings: ["files", "calendar", "mail", "tasks"] },
  { provider: "microsoft", name: "Microsoft", glyph: "microsoft", brings: ["files", "calendar", "mail", "tasks"] },
  { provider: "notion", name: "Notion", glyph: "notion", brings: ["files"] },
];
/** Ticked to begin with: what most people want on day one. Mail waits until Mail is opened. */
const TICKED: readonly Ability[] = ["files", "calendar", "tasks"];

export function YourAccounts({ onAnswer }: { onAnswer: Answer }) {
  const mine = useQuery(api.cloudConnections.mine, {}) as { provider: CloudProvider; state: string }[] | undefined;
  const connected = ACCOUNTS.filter((account) => (Array.isArray(mine) ? mine : []).some((entry) => entry.state === "active" && entry.provider === account.provider));
  return (
    <>
      <ul className="setup-sources">
        {ACCOUNTS.map((account, at) => {
          const on = connected.includes(account);
          return (
            <li key={account.provider} style={{ "--at": at } as CSSProperties}>
              <button type="button" className="setup-source" data-on={on || undefined} onClick={() => openConnectSheet({ provider: account.provider, ticked: TICKED })} aria-label={on ? `${account.name}, connected. Connect another` : `Connect ${account.name}`}>
                <Icon name={account.glyph} size={24} />
                <span className="setup-source-words">
                  <span className="setup-source-name">{account.name}</span>
                  <span className="setup-source-brings">{account.brings.map((ability) => abilityWord(account.provider, ability)).join(", ")}</span>
                </span>
                <span className="setup-source-state">
                  {on ? (
                    <>
                      <Icon name="check" size={13} />
                      Connected
                    </>
                  ) : (
                    "Connect"
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <Foot>
        {connected.length ? (
          <Button variant="primary" size="sm" className="setup-go" onClick={() => onAnswer({ value: connected.map((account) => account.provider).join(","), label: connected.map((account) => account.name).join(", ") })}>
            Continue
          </Button>
        ) : (
          <NotNow label="None for now" means={SKIP_MEANS.accounts} onSkip={() => onAnswer({ value: "", label: "None for now" })} />
        )}
      </Foot>
    </>
  );
}

/* ── Spectra for desktop ────────────────────────────────────────────── */

export function DesktopApp({ context, platform, late = false, onAnswer }: { context: Pick<SetupContext, "computer">; platform: BridgePlatform; /** Asked again once the rest is done: it was still on its way. */ late?: boolean; onAnswer: Answer }) {
  const pairing = devicePairing();
  const state = useSyncExternalStore(pairing.subscribe, pairing.get, pairing.get);
  const requestPairing = useMutation(api.bridge.requestPairing);
  const permission = useNetworkPermission();
  const inApp = useDesktop();
  const available = useBridgeAvailability();
  // Joined once here, it stays joined: a moment of re-checking must not pull this out from under the person.
  const [joined, setJoined] = useState(false);
  useEffect(() => {
    if (available === "ready" || state.phase === "paired") setJoined(true);
  }, [available, state.phase]);
  // Paired: the store settles back to idle for the next time.
  useEffect(() => {
    if (state.phase !== "paired") return;
    const settle = window.setTimeout(() => pairing.reset(), 600);
    return () => window.clearTimeout(settle);
  }, [pairing, state.phase]);
  // Safari can't reach the app at all: setting it up here would wait forever.
  const [safari, setSafari] = useState(false);
  useEffect(() => setSafari(sealedBrowser()), []);
  const connecting = state.phase !== "idle" && state.phase !== "paired";
  // "Yes, get it" is the only yes: not on this computer yet, it starts downloading by itself, once.
  const download = useRef<HTMLAnchorElement>(null);
  const forMac = useRef<HTMLAnchorElement>(null);
  const asked = useRef(false);
  const fetching = state.phase === "download" ? state.url : null;
  useEffect(() => {
    if (!fetching || !asked.current) return;
    asked.current = false;
    download.current?.click();
  }, [fetching]);
  const later = () => onAnswer({ value: "later", label: "Ask me later" });
  const without = () => {
    pairing.cancel();
    onAnswer({ value: "", label: "Not now" });
  };
  const connect = () => {
    setBridgeRemovedHere(false);
    asked.current = true;
    void pairing.start(requestPairing);
  };

  if (joined)
    return (
      <>
        <p className="setup-joined" role="status">
          <Icon name="done" size={18} />
          This {context.computer} is connected.
        </p>
        <Foot>
          <Button variant="primary" size="sm" className="setup-go" onClick={() => onAnswer({ value: DESKTOP_ON, label: "It's on" })}>
            Continue
          </Button>
        </Foot>
      </>
    );
  return (
    <>
      {/* The page beside has the whole card, with its steps; here, only where it is. */}
      {state.phase === "failed" ? (
        <PairingPanel state={state} onCancel={() => pairing.cancel()} onRetry={connect} />
      ) : connecting ? (
        <p className="setup-waiting" role="status">
          <Icon name="syncing" size={16} />
          {fetching ? "It's downloading. Open the file and sign in there. I'll notice when it starts." : `Looking for it on this ${context.computer}.`}
        </p>
      ) : null}
      {safari && !inApp ? (
        <div className="setup-safari">
          <p>{SAFARI_BRIDGE_REASON}</p>
          <BridgeInstallSteps platform={platform} />
        </div>
      ) : null}
      {permission === "denied" ? (
        <p className="device-problem" role="alert">
          Your browser is blocking Spectra from reaching Spectra for desktop. {NETWORK_PERMISSION_FIX}
        </p>
      ) : null}
      <Foot>
        {connecting ? (
          <Button variant="primary" size="sm" className="setup-go" onClick={late ? later : () => onAnswer({ value: DESKTOP_COMING, label: "It's on its way" })}>
            {late ? "Ask me later" : "Continue meanwhile"}
          </Button>
        ) : (
          <YesOrNot
            yes={safari && !inApp ? "Download for Mac" : inApp || available === "not-connected" ? "Connect it" : "Yes, get it"}
            onYes={safari && !inApp ? () => forMac.current?.click() : connect}
            {...(late ? { no: "Ask me later", onNo: later } : { means: SKIP_MEANS.desktop(context), onNo: without })}
          />
        )}
        {safari && !inApp ? <a ref={forMac} hidden href={bridgeDownloadUrl(platform) ?? "#"} rel="noopener" /> : null}
        {fetching ? (
          <Button asChild variant="ghost" size="sm">
            <a ref={download} href={fetching} rel="noopener">
              Download it again
            </a>
          </Button>
        ) : null}
      </Foot>
    </>
  );
}

/** The group a question's answers are in: focus goes to it once they appear, for a keyboard or a screen reader. */
export function AnswerGroup({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const focused = document.activeElement;
    // Someone busy on the page keeps their place.
    if (!focused || focused === document.body || focused.closest(".setup")) ref.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div ref={ref} tabIndex={-1} className="setup-answers">
      {children}
    </div>
  );
}
