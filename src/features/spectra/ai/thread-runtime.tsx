"use client";

import { useMutation, useQuery } from "convex/react";
import { Icon } from "@/components/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { bridgeUnavailableReason, useBridgeAvailability } from "../bridge/availability";
import { useAuthedArgs } from "../data/use-authed-args";
import { useSpectraPreferences } from "../settings/preference-store";
import { isPracticeId } from "../data/practice";
import { PROVIDER_LABEL, providerProblem, useAgentRuntime } from "./use-agent-runtime";
import { isRuntimeId, type RuntimeId } from "./thread-runtime-marks";
import { RuntimeLogo } from "./runtime-logo";

export { isRuntimeId, runtimeMarks } from "./thread-runtime-marks";

/**
 * A conversation keeps its runtime (07, "Switching runtime"): the account
 * default starts it, the chip in its header or the composer's Model menu
 * changes it between turns, and a quiet divider marks where it changed hands.
 */
export type { RuntimeId };
export type ThreadRuntime = { provider: RuntimeId; model?: string };

export const RUNTIME_LABEL: Record<RuntimeId, string> = { spectra: "Spectra", ...PROVIDER_LABEL };

/** The conversation's runtime, or the account default it will start with. */
export function useThreadRuntime(threadId: string | undefined) {
  const { ai } = useSpectraPreferences().preferences;
  const live = useQuery(
    api.spectraThreads.liveName,
    useAuthedArgs(threadId && !isPracticeId(threadId) ? { threadId: threadId as Id<"spectraThreads"> } : "skip", "account"),
  );
  const write = useMutation(api.spectraThreads.setRuntime).withOptimisticUpdate((store, args) => {
    const current = store.getQuery(api.spectraThreads.liveName, { threadId: args.threadId });
    if (current)
      store.setQuery(api.spectraThreads.liveName, { threadId: args.threadId }, {
        ...current,
        runtime: { provider: args.provider, ...(args.model ? { model: args.model } : {}) },
      });
  });
  const fallback: ThreadRuntime = {
    provider: ai.runtime,
    ...(ai.runtime === "codex" && ai.codexModel ? { model: ai.codexModel } : {}),
    ...(ai.runtime === "claude" && ai.claudeModel ? { model: ai.claudeModel } : {}),
  };
  const stored = live && live._id === threadId && live.runtime ? (live.runtime as ThreadRuntime) : undefined;
  // A runtime chosen without a model uses the person's preferred one for it, as the run does.
  const preferred = (provider: RuntimeId) => (provider === "codex" ? ai.codexModel : provider === "claude" ? ai.claudeModel : undefined) || undefined;
  const own = stored ? { provider: stored.provider, ...((stored.model ?? preferred(stored.provider)) ? { model: stored.model ?? preferred(stored.provider) } : {}) } : undefined;
  return {
    runtime: own ?? fallback,
    /** The thread has its own runtime (every thread does after its first reply). */
    own: Boolean(own),
    choose: (provider: RuntimeId, model?: string) =>
      threadId
        ? write({ threadId: threadId as Id<"spectraThreads">, provider, ...(provider !== "spectra" && model ? { model } : {}) }).catch(() => null)
        : Promise.resolve(null),
  };
}

/** Why a runtime can't answer from this computer right now: a short line for the chip and the whole reason. */
export function useRuntimeProblem(provider: RuntimeId): { short: string; reason: string } | null {
  const { status, checking } = useAgentRuntime();
  const away = bridgeUnavailableReason(useBridgeAvailability());
  if (provider === "spectra") return null;
  const name = PROVIDER_LABEL[provider];
  if (away) return { short: `${name} needs Spectra for desktop`, reason: away };
  const entry = status?.[provider];
  if (!entry || checking || entry.state === "ready") return null;
  const reason = providerProblem(provider, entry.state);
  if (!reason) return null;
  const short =
    entry.state === "signed-out" ? `${name} is logged out` : entry.state === "not-installed" ? `${name} isn't installed here` : `${name} didn't answer`;
  return { short, reason };
}

/** The runtime's maker, by its mark; it empties and turns amber when it can't answer from here. */
function RuntimeDot({ provider, problem }: { provider: RuntimeId; problem?: boolean }) {
  return (
    <span key={provider} aria-hidden className="runtime-dot runtime-dot--mark" data-runtime={provider} data-problem={problem ? "" : undefined}>
      <RuntimeLogo provider={provider} size={14} problem={problem} />
    </span>
  );
}

function RuntimeOption({ provider, current }: { provider: RuntimeId; current: boolean }) {
  const problem = useRuntimeProblem(provider);
  return (
    <DropdownMenuRadioItem value={provider} disabled={Boolean(problem) && !current}>
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <RuntimeDot provider={provider} />
        <span className="flex-1 whitespace-nowrap">{RUNTIME_LABEL[provider]}</span>
        {problem ? (
          <Tooltip label={problem.reason} side="right">
            <span className="max-w-[10rem] truncate text-micro text-[var(--text-tertiary)]">{problem.short.replace(`${RUNTIME_LABEL[provider]} `, "")}</span>
          </Tooltip>
        ) : null}
      </span>
    </DropdownMenuRadioItem>
  );
}

/**
 * The thread header's runtime chip. When the runtime can't answer from here,
 * the chip says why and that Spectra answers meanwhile: a run falls back to
 * Spectra on its own, so there is nothing to press. The menu picks another.
 */
export function ThreadRuntimeChip({ threadId }: { threadId: string }) {
  const { runtime, choose } = useThreadRuntime(threadId);
  const problem = useRuntimeProblem(runtime.provider);
  const label = RUNTIME_LABEL[runtime.provider];
  return (
    <span className="runtime-chip-group">
      <DropdownMenu>
        <Tooltip label={problem ? `${problem.reason} Spectra answers here until it's back.` : `This conversation answers with ${label}. Change it for the next message.`}>
          <DropdownMenuTrigger
            aria-label={problem ? `${problem.short}, Spectra answers. Change runtime` : `Runtime: ${label}. Change runtime`}
            className={cn("runtime-chip", problem && "runtime-chip--problem")}
          >
            <RuntimeDot provider={runtime.provider} problem={Boolean(problem)} />
            {/* The mark says which; words only when Spectra stands in for it. */}
            {problem ? <span className="runtime-chip-name truncate">Spectra answers</span> : null}
            <Icon name="chevronDown" size={14} className="shrink-0 text-[var(--text-tertiary)]" />
          </DropdownMenuTrigger>
        </Tooltip>
        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuLabel>Answers in this conversation</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={runtime.provider} onValueChange={(next) => isRuntimeId(next) && void choose(next)}>
            {(["spectra", "claude", "codex"] as const).map((provider) => (
              <RuntimeOption key={provider} provider={provider} current={provider === runtime.provider} />
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

/**
 * Where the conversation changed hands between runtimes: a rule that opens
 * from the runtime's dot, and what the new runtime has to go on.
 */
export function RuntimeMark({ provider, fresh }: { provider: RuntimeId; fresh?: boolean }) {
  const words = `Continued with ${RUNTIME_LABEL[provider]}`;
  const detail = "It has the whole conversation, your files and what was done so far.";
  return (
    <div className="runtime-mark" data-fresh={fresh ? "" : undefined} role="note" aria-label={`${words}. ${detail}`}>
      <div className="runtime-mark__line">
        <span className="runtime-mark__rule" aria-hidden />
        <span className="runtime-mark__label">
          Continued with
          <RuntimeDot provider={provider} />
        </span>
        <span className="runtime-mark__rule" aria-hidden />
      </div>
      <p className="runtime-mark__detail">{detail}</p>
    </div>
  );
}

