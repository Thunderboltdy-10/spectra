"use client";

import { useEffect, useId, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { WorkingMark } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { bridgePlatform, type BridgePlatform } from "../bridge/client";
import { useProgramsAway } from "./programs-away";
import { PROVIDER_LABEL, agentRuntimeNow, recheckAgentRuntime, useAgentRuntime, type AgentProviderStatus, type AgentRuntimeStatus, type SubscriptionUsage } from "./use-agent-runtime";
import { ProgramUpdateRow, updateWord } from "./program-update";
import { RuntimeLogo } from "./runtime-logo";
import { beginSignIn, cancelSignIn, CODE_CHARS, giveCode, signOutOf, useSignIn, type SignInStep } from "./provider-sign-in";
import { hasKeptUsage, keptUsage, measureUsage, measuringUsage, subscribeUsage, usageSaidAt, usageVersion } from "./subscription-usage";
import { formatRelativeTime } from "../components/spectra-view-model";

/*
 * Getting Codex or Claude Code ready, for someone who pays for ChatGPT or
 * Claude. One place, shown by Setup, the model menu, Settings and Connections.
 * Spectra for desktop runs the official installer out of sight, then the
 * program's own sign-in, whose steps show here (provider-sign-in.ts). A
 * terminal opens only for someone who asks for one, or with a desktop app from
 * before this.
 */

type Provider = keyof typeof PROVIDER_LABEL;
type SetupAction = "install" | "login";
type RequestAction = SetupAction | "install-quiet";
type SetupResult = { opened: true } | { opened: false; reason: "unsupported" | "update-bridge" | "no-bridge" | "failed" };

/** The same official commands Bridge runs, for doing it by hand. */
const COMMANDS: Record<Provider, Record<"windows" | "macos", { install: string; login: string }>> = {
  claude: {
    windows: { install: "irm https://claude.ai/install.ps1 | iex", login: "claude auth login" },
    macos: { install: "curl -fsSL https://claude.ai/install.sh | bash", login: "claude auth login" },
  },
  codex: {
    windows: { install: "irm https://chatgpt.com/codex/install.ps1 | iex", login: "codex login" },
    macos: { install: "curl -fsSL https://chatgpt.com/codex/install.sh | sh", login: "codex login" },
  },
};

export function setupCommands(provider: Provider, action: SetupAction, platform: BridgePlatform) {
  const commands = COMMANDS[provider][platform === "windows" ? "windows" : "macos"];
  return action === "login" ? [commands.login] : [commands.install, commands.login];
}

const terminalName = (platform: BridgePlatform) => (platform === "windows" ? "PowerShell" : "Terminal");

/** What a state needs: an install, a log-in, or nothing Spectra can do from here. */
export function setupActionFor(state: AgentProviderStatus["state"] | undefined): SetupAction | null {
  return state === "not-installed" ? "install" : state === "signed-out" ? "login" : null;
}

const REASON: Record<Exclude<SetupResult, { opened: true }>["reason"], string> = {
  unsupported: "Spectra can't open a terminal on this computer.",
  "update-bridge": "Update Spectra for desktop to do this in one click.",
  "no-bridge": "Spectra for desktop isn't running on this computer.",
  failed: "The terminal didn't open.",
};

async function requestSetup(provider: Provider, action: RequestAction): Promise<SetupResult> {
  try {
    const response = await fetch("/api/spectra/agent-runtime", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ setup: provider, action }),
    });
    const result = response.ok ? ((await response.json()) as Partial<SetupResult> | null) : null;
    if (result?.opened === true) return { opened: true };
    const reason = result && "reason" in result && result.reason && result.reason in REASON ? result.reason : "failed";
    return { opened: false, reason };
  } catch {
    return { opened: false, reason: "failed" };
  }
}

/**
 * Ask Bridge to open the terminal, and say what happened. From a menu, which closes on click, a
 * failure is told in a toast; a button shows it beside itself instead (`inline`).
 */
export async function startProviderSetup(
  provider: Provider,
  action: SetupAction,
  options: { inline?: boolean; quietStart?: boolean } = {},
): Promise<SetupResult> {
  const name = PROVIDER_LABEL[provider];
  const platform = bridgePlatform();
  const result = await requestSetup(provider, action);
  if (result.opened) {
    toast.success(options.quietStart ? `${name} is installed. Log in to finish` : `A ${terminalName(platform)} window opened`, {
      description: options.quietStart
        ? `${name}'s log-in opens in your browser (a small ${terminalName(platform)} window shows it too). Finish there and come back: Spectra checks again by itself.`
        : `${action === "install" ? `It installs ${name}, then` : "It"} opens ${name}'s log-in. Finish there and come back: Spectra checks again by itself.`,
      duration: 12_000,
    });
  } else if (!options.inline) {
    const commands = setupCommands(provider, action, platform).join("\n");
    toast.warning(REASON[result.reason], {
      description: (
        <span className="whitespace-pre-line">
          {`Open ${terminalName(platform)} and run:\n`}
          <span className="font-mono">{commands}</span>
        </span>
      ),
      duration: Infinity,
      closeButton: true,
      action: {
        label: "Copy",
        onClick: (event) => {
          event.preventDefault();
          void navigator.clipboard?.writeText(commands).then(() => toast.success("Copied"));
        },
      },
    });
  }
  return result;
}

/*
 * Installing with no terminal: Bridge runs the official installer out of
 * sight, Spectra looks every few seconds until the CLI is there, then starts
 * its log-in, which opens the browser. Shared by every place with the button.
 */
const INSTALL_LOOK_MS = 4_000;
const INSTALL_GIVE_UP_MS = 5 * 60_000;
const installing = new Set<Provider>();
const installListeners = new Set<() => void>();
const notifyInstalls = () => installListeners.forEach((listener) => listener());
const subscribeInstalls = (listener: () => void) => {
  installListeners.add(listener);
  return () => void installListeners.delete(listener);
};

export function useInstalling(provider: Provider) {
  return useSyncExternalStore(subscribeInstalls, () => installing.has(provider), () => false);
}

/** Install, then log in, without a terminal; falls back to the terminal where Bridge can't. */
export async function installProvider(provider: Provider, options: { inline?: boolean } = {}): Promise<SetupResult> {
  if (installing.has(provider)) return { opened: true };
  const name = PROVIDER_LABEL[provider];
  const quiet = await requestSetup(provider, "install-quiet");
  // An older Bridge doesn't know the quiet install: the terminal does it instead.
  if (!quiet.opened) return startProviderSetup(provider, "install", options);
  installing.add(provider);
  notifyInstalls();
  const started = Date.now();
  try {
    for (;;) {
      await new Promise((resolve) => window.setTimeout(resolve, INSTALL_LOOK_MS));
      await recheckAgentRuntime();
      const state = agentRuntimeNow()?.[provider]?.state ?? "error";
      if (state === "ready") {
        toast.success(`${name} is ready`, { description: "Spectra can run on your subscription now." });
        return { opened: true };
      }
      if (state === "signed-out") {
        // Installed: its sign-in shows in the same place.
        if ((await beginSignIn(provider)) === "older") await startProviderSetup(provider, "login", { ...options, quietStart: true });
        return { opened: true };
      }
      if (Date.now() - started > INSTALL_GIVE_UP_MS) {
        toast.warning(`${name} didn't finish installing`, { description: "Try again, or install it from a terminal." });
        return startProviderSetup(provider, "install", options);
      }
    }
  } finally {
    installing.delete(provider);
    notifyInstalls();
  }
}

/** Whose sign-in it is, in the words of the line under it. */
const MAKER: Record<Provider, string> = { codex: "OpenAI", claude: "Anthropic" };
const PLAN_OF: Record<Provider, string> = { codex: "ChatGPT", claude: "Claude" };
export const AGENTS_LEGAL_HREF = "/legal/privacy#codex-and-claude";

const linkClass = "rounded-chip text-micro text-[var(--text-tertiary)] underline-offset-2 outline-none hover:text-[var(--text-primary)] hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)] disabled:opacity-60";

function SmallLink({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" className={linkClass} onClick={onClick}>
      {children}
    </button>
  );
}

/** For when Spectra can't open a terminal: the same official commands, to run by hand. */
function ByHand({ reason, commands, platform }: { reason: string; commands: string; platform: BridgePlatform }) {
  return (
    <div className="grid gap-1 text-micro text-[var(--text-secondary)]">
      <span>
        {reason} Run this in {terminalName(platform)} instead, then come back:
      </span>
      <pre className="select-all whitespace-pre-wrap break-all rounded-control bg-[var(--bg-secondary)] px-2 py-1.5 font-mono text-[var(--text-primary)]">{commands}</pre>
      <span className="justify-self-start">
        <SmallLink onClick={() => void navigator.clipboard?.writeText(commands).then(() => toast.success("Copied"))}>Copy</SmallLink>
      </span>
    </div>
  );
}

/** One line of text to hand on, and nothing of it kept once it is given. */
function HandOver({ label, button, secret, onGive }: { label: string; button: string; secret?: boolean; onGive: (value: string) => Promise<string | null> }) {
  const [value, setValue] = useState("");
  const [trouble, setTrouble] = useState<string | null>(null);
  const [giving, setGiving] = useState(false);
  const id = useId();
  const give = async () => {
    if (!value.trim() || giving) return;
    const given = value;
    setGiving(true);
    setValue("");
    setTrouble(await onGive(given));
    setGiving(false);
  };
  return (
    <form
      className="grid gap-1.5"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        void give();
      }}
    >
      <label htmlFor={id} className="text-caption text-[var(--text-secondary)]">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <Input id={id} type={secret ? "password" : "text"} value={value} maxLength={CODE_CHARS} autoComplete="off" autoCapitalize="off" spellCheck={false} data-private onChange={(event) => setValue(event.target.value)} className="min-w-0 flex-1" />
        <Button type="submit" size="sm" disabled={!value.trim() || giving}>
          {button}
        </Button>
      </div>
      {trouble ? <p role="alert" className="text-micro text-[var(--danger)]">{trouble}</p> : null}
    </form>
  );
}

const pageButton = "inline-flex h-8 w-fit items-center gap-1.5 rounded-control bg-[var(--text-primary)] px-3 text-caption font-medium text-[var(--bg-primary)] outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)]";

/** The sign-in under way: the maker's page, then the code it gives, or a code to type there. */
function SignInSteps({ provider, step }: { provider: Provider; step: SignInStep }) {
  if (step.is === "failed")
    return (
      <div className="grid justify-items-start gap-2">
        <p role="alert" className="text-caption text-[var(--text-secondary)]">{step.message}</p>
        <Button size="sm" variant="secondary" onClick={() => void beginSignIn(provider)}>
          Try again
        </Button>
      </div>
    );
  if (step.is !== "waiting")
    return (
      <p role="status" className="flex items-center gap-2 text-caption text-[var(--text-secondary)]">
        <WorkingMark />
        {step.is === "checking" ? "Checking the code…" : "Getting the sign-in page…"}
      </p>
    );
  return (
    <div className="grid gap-3" data-sign-in={provider}>
      <a href={step.url} target="_blank" rel="noopener noreferrer" className={pageButton}>
        <Icon name="external" size={14} />
        Open the sign-in page
      </a>
      {step.show ? (
        <div className="grid gap-1 text-caption text-[var(--text-secondary)]">
          <span>Type this code there:</span>
          <span className="flex items-center gap-3">
            <span className="select-all font-mono text-title tracking-wider text-[var(--text-primary)]">{step.show}</span>
            <SmallLink onClick={() => void navigator.clipboard?.writeText(step.show ?? "").then(() => toast.success("Copied"))}>Copy</SmallLink>
          </span>
        </div>
      ) : null}
      {step.paste ? (
        <HandOver label="Paste the code you were given" button="Continue" onGive={(code) => giveCode(provider, code)} />
      ) : (
        <p role="status" className="flex items-center gap-2 text-caption text-[var(--text-secondary)]">
          <WorkingMark />
          This finishes by itself once you&apos;re done there.
        </p>
      )}
    </div>
  );
}

/**
 * What one program needs next: installing, signing in, or nothing. Every place
 * that offers Codex or Claude Code shows this.
 */
export function ProviderSetup({ provider, entry }: { provider: Provider; entry: AgentProviderStatus | undefined }) {
  const action = setupActionFor(entry?.state);
  const step = useSignIn(provider);
  const installingNow = useInstalling(provider);
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [manual, setManual] = useState<{ reason: string; commands: string } | null>(null);
  const [platform, setPlatform] = useState<BridgePlatform>("other");
  // Read after mount: the server cannot tell which computer this is.
  useEffect(() => setPlatform(bridgePlatform()), []);
  const name = PROVIDER_LABEL[provider];
  if (!action && !step && !installingNow) return null;

  const byHand = (result: SetupResult, asked: SetupAction) => setManual(result.opened ? null : { reason: REASON[result.reason], commands: setupCommands(provider, asked, platform).join("\n") });
  const inTerminal = async (asked: SetupAction) => {
    if (step) cancelSignIn(provider);
    byHand(await startProviderSetup(provider, asked, { inline: true }), asked);
  };
  const signIn = async (options?: { key?: boolean; apiKey?: string }) => {
    setNote(null);
    const began = await beginSignIn(provider, options);
    if (began === "older") await inTerminal("login");
    if (began === "away") setNote(provider === "claude" || options ? `Do this on the computer where ${name} is.` : "That computer isn't answering. Check that Spectra for desktop is open there.");
    return began;
  };
  const run = async () => {
    setBusy(true);
    if (action === "install") byHand(await installProvider(provider, { inline: true }), "install");
    else await signIn();
    setBusy(false);
  };

  return (
    <div className="grid max-w-[26rem] gap-2.5" data-provider-setup={provider}>
      {installingNow ? (
        <p role="status" className="flex items-center gap-2 text-caption text-[var(--text-secondary)]">
          <WorkingMark />
          Installing {name}. This takes a minute or two.
        </p>
      ) : step ? (
        <SignInSteps provider={provider} step={step} />
      ) : key && provider === "codex" ? (
        <HandOver
          label="Your OpenAI API key"
          button="Use it"
          secret
          onGive={async (apiKey) => {
            const began = await signIn({ apiKey });
            if (began === "done") setKey(false);
            return null;
          }}
        />
      ) : (
        <Button size="sm" className="w-fit" disabled={busy} onClick={() => void run()}>
          {action === "install" ? `Install ${name}` : `Sign in with your ${PLAN_OF[provider]} account`}
        </Button>
      )}
      {note ? <p role="status" className="text-caption text-[var(--text-secondary)]">{note}</p> : null}
      <p className="text-micro text-[var(--text-tertiary)]">
        You sign in with {MAKER[provider]}. Spectra never sees or keeps your login.{" "}
        <Link href={AGENTS_LEGAL_HREF} target="_blank" className="underline underline-offset-2 hover:text-[var(--text-primary)]">
          How this works
        </Link>
      </p>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {step || key ? (
          <SmallLink
            onClick={() => {
              cancelSignIn(provider);
              setKey(false);
            }}
          >
            Cancel
          </SmallLink>
        ) : null}
        {action === "login" && !key ? (
          <SmallLink
            onClick={() => {
              cancelSignIn(provider);
              // Claude asks for a key's account on its own page; Codex takes the key itself.
              if (provider === "claude") void signIn({ key: true });
              else setKey(true);
            }}
          >
            Use an API key instead
          </SmallLink>
        ) : null}
        {action && !installingNow ? <SmallLink onClick={() => void inTerminal(action)}>Do it in a terminal instead</SmallLink> : null}
      </div>
      {manual ? <ByHand {...manual} platform={platform} /> : null}
    </div>
  );
}

export const API_KEY_LINE = "Uses your API key, billed separately";

/** What kind of account it is signed in with. Never whose. */
export function accountLine(entry: AgentProviderStatus) {
  if (entry.apiKey) return API_KEY_LINE;
  return entry.plan ? `Signed in, ${entry.plan.charAt(0).toUpperCase()}${entry.plan.slice(1)} plan` : "Signed in";
}

/** Signing out of the program, where its sign-in is shown. */
export function ProviderSignOut({ provider }: { provider: Provider }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={linkClass}
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void signOutOf(provider)
          .then((here) => {
            if (!here) toast.info(`Sign out on the computer where ${PROVIDER_LABEL[provider]} is.`);
          })
          .catch(() => toast.warning(`${PROVIDER_LABEL[provider]} couldn't be signed out. Try again.`))
          .finally(() => setBusy(false));
      }}
    >
      {busy ? "Signing out…" : "Sign out"}
    </button>
  );
}

function ProviderRow({ provider, entry, checking, usage }: { provider: Provider; entry: AgentProviderStatus | undefined; checking: boolean; usage?: SubscriptionUsage | null }) {
  const ready = entry?.state === "ready";
  return (
    <li className="grid gap-2">
      <div className="flex min-w-0 items-center gap-3">
        <RuntimeLogo provider={provider} size={22} />
        <div className="min-w-0 flex-1">
          <div className="text-ui font-medium text-[var(--text-primary)]">{PROVIDER_LABEL[provider]}</div>
          <div className="text-micro text-[var(--text-secondary)]">{providerLine(entry, checking)}</div>
        </div>
        {ready ? <ProviderSignOut provider={provider} /> : null}
      </div>
      {ready && usage !== undefined && !entry.apiKey ? <ProviderUsage usage={usage} saidAt={usageSaidAt(provider)} /> : null}
      {ready || entry?.state === "signed-out" ? <ProgramUpdateRow provider={provider} update={entry.update} /> : null}
      {ready ? null : (
        <div className="pl-[34px]">
          <ProviderSetup provider={provider} entry={entry} />
        </div>
      )}
    </li>
  );
}

function providerLine(entry: AgentProviderStatus | undefined, checking = false) {
  if (!entry || (checking && entry.state !== "ready" && entry.state !== "signed-out")) return "Checking this computer…";
  if (entry.state === "ready") return accountLine(entry);
  if (entry.state === "not-installed") return "Not installed";
  if (entry.state === "signed-out") return "Installed, not signed in";
  if (entry.state === "no-bridge") return "Needs Spectra for desktop";
  return "Didn't answer. Try again in a moment.";
}

const SPAN = { session: "5-hour usage", week: "Weekly usage", month: "Monthly usage" } as const;
const familyName = (family: string) => `${family.charAt(0).toUpperCase()}${family.slice(1)}`;

function ProviderUsage({ usage, saidAt }: { usage: SubscriptionUsage | null; saidAt?: number }) {
  // Beside the plan's own two, the ones that count one family only, or a month.
  const more = (usage?.windows ?? []).filter((window) => window.family || window.span === "month");
  const windows = [
    { key: "fiveHour", label: SPAN.session, window: usage?.fiveHour },
    { key: "weekly", label: SPAN.week, window: usage?.weekly },
    ...more.map((window) => ({ key: `${window.span} ${window.family ?? ""}`, label: window.family ? `${SPAN[window.span]}, ${familyName(window.family)}` : SPAN[window.span], window })),
  ];
  return (
    <dl className="grid gap-2 pt-1 text-micro text-[var(--text-secondary)]">
      {windows.map(({ key, label, window }) => {
        const reset = window?.resetsAt ? new Date(window.resetsAt).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }) : null;
        return (
          <div key={key} className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
            <dt>{label}</dt>
            <dd className="text-right tabular-nums">{window ? `${Math.round(window.usedPercent)}% used` : usage ? "Unavailable" : "Checking…"}</dd>
            {reset ? <dd className="col-span-2 text-right text-[var(--text-tertiary)]">Resets {reset}</dd> : null}
          </div>
        );
      })}
      {usage && saidAt ? <div className="text-right text-[var(--text-tertiary)]">As of {formatRelativeTime(saidAt)}</div> : null}
    </dl>
  );
}

const PROVIDERS = ["codex", "claude"] as const;

/**
 * The 5-hour and weekly use of each signed-in subscription: the last numbers at
 * once, and new ones read behind them when they are more than a minute old.
 */
export function useSubscriptionUsage(enabled = true) {
  const { status, checking, recheck } = useAgentRuntime();
  const unavailable = useProgramsAway();
  useSyncExternalStore(subscribeUsage, usageVersion, () => 0);
  /* A subscription read before is read again without waiting for the status,
     which starts the same CLI: the two are asked side by side. */
  const ask = PROVIDERS.filter((provider) => enabled && !unavailable && (status ? status[provider].state === "ready" : hasKeptUsage(provider))).join(" ");
  useEffect(() => {
    for (const provider of PROVIDERS) if (ask.split(" ").includes(provider)) void measureUsage(provider);
  }, [ask, status]);
  const measuring = PROVIDERS.some((provider) => measuringUsage(provider) && !hasKeptUsage(provider));

  const usage = (provider: Provider): SubscriptionUsage | undefined => {
    const entry = status?.[provider];
    if (unavailable || (entry && entry.state !== "ready")) return;
    return keptUsage(provider, entry);
  };
  /** "12% / 40%": 5-hour, then weekly; undefined when there is nothing to show. */
  const shortUsage = (provider: Provider) => {
    const windows = usage(provider);
    const fiveHour = percentUsed(windows?.fiveHour);
    const weekly = percentUsed(windows?.weekly);
    return fiveHour || weekly ? `${fiveHour ?? "–"} / ${weekly ?? "–"}` : undefined;
  };
  return { status, checking, recheck, unavailable, measuring, usage, shortUsage };
}

/** Both connections at a glance, with the existing setup view on demand. */
export function SubscriptionStatus() {
  const { status, checking, recheck, unavailable, measuring, usage } = useSubscriptionUsage();
  const states = PROVIDERS.map((provider) => {
    const windows = usage(provider);
    return {
      provider,
      label: provider === "codex" ? "Codex" : "Claude",
      fiveHour: percentUsed(windows?.fiveHour),
      weekly: percentUsed(windows?.weekly),
      update: updateWord(status?.[provider].update),
    };
  });
  const checkingStatus = checking || measuring;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`AI subscriptions. ${states.map(({ label, fiveHour, weekly, update }) => `${label}: 5-hour ${fiveHour ?? "unavailable"}, weekly ${weekly ?? "unavailable"}${update ? `, ${update.said}` : ""}`).join(". ")}`} title="5-hour usage / weekly usage" className="flex min-h-10 items-center gap-2 rounded-control px-2.5 text-caption text-[var(--text-primary)] outline-none hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)] sm:gap-3 sm:px-3">
          {states.map(({ provider, label, fiveHour, weekly, update }) => (
            <span key={provider} className="grid justify-items-start whitespace-nowrap">
              <span>
                {label}
                {update ? <span className="text-micro font-semibold"> {update.word}</span> : null}
              </span>
              <span className="text-micro tabular-nums text-[var(--text-secondary)]">{fiveHour ?? "–"} / {weekly ?? "–"}</span>
            </span>
          ))}
          <Icon name="chevronDown" size={14} className="text-[var(--text-tertiary)]" />
        </button>
      </PopoverTrigger>
      <PopoverContent sheet closable align="end" className="max-h-[75vh] w-96 max-w-[calc(100vw-1rem)] overflow-y-auto border-0 p-4" aria-label="AI subscription details">
        <h2 className="device-slip-heading">Your AI subscription</h2>
        <div className="mt-4">
          <SubscriptionRows status={status} checking={checking} unavailable={unavailable} usage={(provider) => usage(provider) ?? (measuring ? null : {})} />
        </div>
        {!unavailable ? (
          <button
            type="button"
            className="mt-3 inline-flex items-center gap-1.5 text-micro text-[var(--text-tertiary)] underline-offset-2 enabled:hover:underline disabled:cursor-default"
            disabled={checkingStatus}
            aria-busy={checkingStatus}
            onClick={() => void recheck()}
          >
            {checkingStatus ? <WorkingMark /> : null}
            {checkingStatus ? "Checking…" : "Check again"}
          </button>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

function percentUsed(window?: SubscriptionUsage["fiveHour"]) {
  return window ? `${Math.round(window.usedPercent)}%` : undefined;
}

/** Codex and Claude Code setup in the tour. */
export function SubscriptionSetup({ compact = false }: { compact?: boolean }) {
  const { status, checking } = useAgentRuntime();
  const unavailable = useProgramsAway();
  const body = <SubscriptionRows status={status} checking={checking} unavailable={unavailable} />;
  return compact ? body : <section className="device-slip">{body}</section>;
}

function SubscriptionRows({ status, checking, unavailable, usage }: {
  status: AgentRuntimeStatus | null;
  checking: boolean;
  unavailable: string | null;
  usage?: (provider: Provider) => SubscriptionUsage | null;
}) {
  return unavailable ? (
    <p className="text-caption leading-5 text-[var(--text-secondary)]">Set up Spectra for desktop first: Codex and Claude Code run through it.</p>
  ) : (
    <ul className="grid gap-3">
      {PROVIDERS.map((provider) => <ProviderRow key={provider} provider={provider} entry={status?.[provider]} checking={checking} usage={usage?.(provider)} />)}
    </ul>
  );
}
