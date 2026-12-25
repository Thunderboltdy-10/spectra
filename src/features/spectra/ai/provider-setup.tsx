"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { WorkingMark } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { bridgePlatform, type BridgePlatform } from "../bridge/client";
import { bridgeUnavailableReason, useBridgeAvailability } from "../bridge/availability";
import { PROVIDER_LABEL, agentRuntimeNow, recheckAgentRuntime, useAgentRuntime, type AgentProviderStatus, type AgentRuntimeStatus, type SubscriptionUsage } from "./use-agent-runtime";

/*
 * Getting Codex or Claude Code onto this computer, for someone who pays for
 * ChatGPT or Claude. Bridge opens a terminal that runs the official installer
 * and then the CLI's own log-in; where it can't, the person gets the commands.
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
        await startProviderSetup(provider, "login", { ...options, quietStart: true });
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

/** The button for one provider: Install or Log in, with what to do by hand when Bridge can't. */
export function ProviderSetupButton({ provider, state, size = "sm" }: { provider: Provider; state: AgentProviderStatus["state"] | undefined; size?: "sm" | "md" }) {
  const action = setupActionFor(state);
  const installingNow = useInstalling(provider);
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState<{ reason: string; commands: string } | null>(null);
  const [platform, setPlatform] = useState<BridgePlatform>("other");
  // Read after mount: the server cannot tell which computer this is.
  useEffect(() => setPlatform(bridgePlatform()), []);
  if (!action) return null;
  const run = async () => {
    setBusy(true);
    const result = action === "install" ? await installProvider(provider, { inline: true }) : await startProviderSetup(provider, action, { inline: true });
    setBusy(false);
    setManual(result.opened ? null : { reason: REASON[result.reason], commands: setupCommands(provider, action, platform).join("\n") });
  };
  return (
    <div className="grid max-w-[22rem] justify-items-start gap-2">
      <Button size={size} variant="secondary" disabled={busy || installingNow} onClick={() => run()}>
        {installingNow ? (
          <>
            <WorkingMark />
            Installing…
          </>
        ) : busy ? (
          "Opening…"
        ) : action === "install" ? (
          `Install ${PROVIDER_LABEL[provider]}`
        ) : (
          "Log in"
        )}
      </Button>
      {manual ? (
        <div className="grid gap-1 text-micro text-[var(--text-secondary)]">
          <span>
            {manual.reason} Run this in {terminalName(platform)} instead, then come back:
          </span>
          <pre className="select-all whitespace-pre-wrap break-all rounded-control bg-[var(--bg-secondary)] px-2 py-1.5 font-mono text-[var(--text-primary)]">{manual.commands}</pre>
          <button
            type="button"
            className="justify-self-start underline-offset-2 hover:underline"
            onClick={() => void navigator.clipboard?.writeText(manual.commands).then(() => toast.success("Copied"))}
          >
            Copy
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** What each CLI's own log-in asks, so the browser page that opens isn't a surprise. */
const LOGIN_STEPS: Record<Provider, { account: string; choose: string; finish: string }> = {
  codex: {
    account: "the ChatGPT account that has your Plus, Pro, Business or Edu plan",
    choose: "Choose Sign in with ChatGPT and continue.",
    finish: "When the page says you're signed in, close it.",
  },
  claude: {
    account: "the Claude account that has your Pro or Max plan",
    choose: "Choose your Claude subscription (not the API console) and select Authorize.",
    finish: "If the page shows a code instead, paste it into the small window that opened, then press Enter.",
  },
};

/** The log-in, step by step: shown while it is the next thing to do. */
export function ProviderLoginSteps({ provider, platform }: { provider: Provider; platform: BridgePlatform }) {
  const steps = LOGIN_STEPS[provider];
  return (
    <ol className="bridge-install-steps mt-2" aria-label={`Logging in to ${PROVIDER_LABEL[provider]}`}>
      <li>
        <strong>Select Log in</strong>
        <span>Your browser opens {PROVIDER_LABEL[provider]}&apos;s sign-in, with a small {terminalName(platform)} window beside it.</span>
      </li>
      <li>
        <strong>Sign in with {steps.account}</strong>
        <span>{steps.choose}</span>
      </li>
      <li>
        <strong>Come back here</strong>
        <span>{steps.finish} Spectra checks again by itself.</span>
      </li>
    </ol>
  );
}

function ProviderRow({ provider, entry, checking, usage }: { provider: Provider; entry: AgentProviderStatus | undefined; checking: boolean; usage?: SubscriptionUsage | null }) {
  const installingNow = useInstalling(provider);
  const [platform, setPlatform] = useState<BridgePlatform>("other");
  useEffect(() => setPlatform(bridgePlatform()), []);
  const loginNext = installingNow || entry?.state === "signed-out";
  return (
    <li className="grid gap-1">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <div className="text-ui font-medium text-[var(--text-primary)]">{PROVIDER_LABEL[provider]}</div>
          <div className="text-micro text-[var(--text-secondary)]">{providerLine(entry, checking)}</div>
        </div>
        <ProviderSetupButton provider={provider} state={entry?.state} />
      </div>
      {entry?.state === "ready" && usage !== undefined ? <ProviderUsage usage={usage} /> : null}
      {loginNext ? <ProviderLoginSteps provider={provider} platform={platform} /> : null}
    </li>
  );
}

function providerLine(entry: AgentProviderStatus | undefined, checking = false) {
  if (!entry || (checking && entry.state !== "ready")) return "Checking this computer…";
  if (entry.state === "ready") {
    const plan = entry.plan ? ` (${entry.plan.charAt(0).toUpperCase()}${entry.plan.slice(1)})` : "";
    return entry.account ? `Signed in as ${entry.account}${plan}` : `Ready${plan}`;
  }
  if (entry.state === "not-installed") return "Not installed";
  if (entry.state === "signed-out") return "Installed, not signed in";
  if (entry.state === "no-bridge") return "Needs Spectra for desktop";
  return "Didn't answer. Try again in a moment.";
}

function ProviderUsage({ usage }: { usage: SubscriptionUsage | null }) {
  const windows = [["fiveHour", "5-hour usage"], ["weekly", "Weekly usage"]] as const;
  return (
    <dl className="grid gap-2 pt-1 text-micro text-[var(--text-secondary)]">
      {windows.map(([key, label]) => {
        const window = usage?.[key];
        const reset = window?.resetsAt ? new Date(window.resetsAt).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }) : null;
        return (
          <div key={key} className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
            <dt>{label}</dt>
            <dd className="text-right tabular-nums">{window ? `${Math.round(window.usedPercent)}% used` : usage ? "Unavailable" : "Checking…"}</dd>
            {reset ? <dd className="col-span-2 text-right text-[var(--text-tertiary)]">Resets {reset}</dd> : null}
          </div>
        );
      })}
    </dl>
  );
}

const PROVIDERS = ["codex", "claude"] as const;

/** One measurement shared by every place that shows usage, fresh for a minute: opening a menu twice asks once. */
const USAGE_FRESH_MS = 60_000;
let usageCache: { key: string; at: number; result: Promise<AgentRuntimeStatus | null> } | null = null;

function measureUsage(key: string): Promise<AgentRuntimeStatus | null> {
  if (usageCache && usageCache.key === key && Date.now() - usageCache.at < USAGE_FRESH_MS) return usageCache.result;
  const result = fetch("/api/spectra/agent-runtime?usage=1", { cache: "no-store" })
    .then((response) => (response.ok ? (response.json() as Promise<AgentRuntimeStatus>) : null))
    .catch(() => null);
  usageCache = { key, at: Date.now(), result };
  return result;
}

/**
 * The 5-hour and weekly use of each signed-in subscription, measured once when
 * shown (and again after a minute, when shown again). `null` while measuring.
 */
export function useSubscriptionUsage(enabled = true) {
  const { status, checking, recheck } = useAgentRuntime();
  const unavailable = bridgeUnavailableReason(useBridgeAvailability());
  const [measurement, setMeasurement] = useState<{ forStatus: AgentRuntimeStatus; result: AgentRuntimeStatus | null }>();
  const canMeasure = enabled && status && !unavailable && PROVIDERS.some((provider) => status[provider].state === "ready");
  const measuring = Boolean(canMeasure && measurement?.forStatus !== status);

  useEffect(() => {
    if (!status || !canMeasure) return;
    let live = true;
    const key = PROVIDERS.map((provider) => `${provider}:${status[provider].state}:${status[provider].account ?? ""}`).join("|");
    void measureUsage(key).then((result) => {
      if (live) setMeasurement({ forStatus: status, result });
    });
    return () => {
      live = false;
    };
  }, [canMeasure, status]);

  const usage = (provider: Provider): SubscriptionUsage | undefined => {
    const entry = status?.[provider];
    const measured = measurement?.result?.[provider];
    if (unavailable || entry?.state !== "ready" || measured?.state !== "ready") return;
    if (entry.account === measured.account && entry.plan === measured.plan) return measured.usage;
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
    };
  });
  const checkingStatus = checking || measuring;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`AI subscriptions. ${states.map(({ label, fiveHour, weekly }) => `${label}: 5-hour ${fiveHour ?? "unavailable"}, weekly ${weekly ?? "unavailable"}`).join(". ")}`} title="5-hour usage / weekly usage" className="flex min-h-10 items-center gap-2 rounded-control px-2.5 text-caption text-[var(--text-primary)] outline-none hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)] sm:gap-3 sm:px-3">
          {states.map(({ provider, label, fiveHour, weekly }) => (
            <span key={provider} className="grid justify-items-start whitespace-nowrap">
              {label}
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
  const unavailable = bridgeUnavailableReason(useBridgeAvailability());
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
