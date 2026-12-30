"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../convex/_generated/api";
import { useAuthedArgs } from "../data/use-authed-args";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { describeFailure } from "@/components/ui/truthful-state";
import type { BackendReason } from "../../../../shared/model-backend";
import { AdminSectionHeader } from "./shared";

type Scope = "ai" | "background";

const SCOPES: { scope: Scope; name: string; running: string; stopped: string }[] = [
  {
    scope: "ai",
    name: "AI",
    running: "Spectra answers, creates and runs agents as usual.",
    stopped: "No new AI turns start, and running ones end at their next heartbeat.",
  },
  {
    scope: "background",
    name: "Background work",
    running: "Indexing, memory, daily briefs, sync sweeps and Spectra for desktop's syncing run as usual.",
    stopped: "Scheduled indexing, memory, briefs and sync sweeps are paused, and Spectra for desktop holds its syncing. Changes wait on each computer.",
  },
];

function since(at: number | null) {
  if (!at) return "";
  return ` Since ${new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}.`;
}

/**
 * The platform emergency stop. Sign-in, data and this console stay up while
 * a scope is stopped, and resuming restores it exactly as it was.
 */
export function EmergencyStop() {
  const status = useQuery(api.platformControls.status, useAuthedArgs({}, "account"));
  const setStopped = useMutation(api.platformControls.setStopped);
  const [confirming, setConfirming] = useState<Scope | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<Scope | null>(null);

  async function apply(scope: Scope, stopped: boolean) {
    setBusy(scope);
    try {
      await setStopped({ scope, stopped, ...(stopped && reason.trim() ? { reason: reason.trim() } : {}) });
      toast.success(stopped ? `${scope === "ai" ? "AI" : "Background work"} stopped` : "Resumed");
      setConfirming(null);
      setReason("");
    } catch (error) {
      toast.error(describeFailure(error, { fallback: "The switch did not change. Try again." }).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="emergency-stop" aria-labelledby="emergency-stop-title">
      <AdminSectionHeader
        title="Emergency stop"
        detail="Pause AI or background work across every school. Sign-in, data and this console stay up."
      />
      <ul className="emergency-stop-list">
        {SCOPES.map(({ scope, name, running, stopped }) => {
          const state = status?.[scope];
          const isStopped = state?.stopped === true;
          return (
            <li key={scope} className="emergency-stop-row" data-stopped={isStopped || undefined}>
              <div className="min-w-0">
                <p className="text-ui font-medium text-[var(--text-primary)]">
                  {name} {isStopped ? "is stopped" : "is running"}
                </p>
                <p className="text-caption text-[var(--text-secondary)]">
                  {isStopped ? stopped + since(state?.since ?? null) : running}
                  {isStopped && state && "reason" in state && state.reason ? ` Note: ${state.reason}` : ""}
                </p>
                {confirming === scope ? (
                  <div className="emergency-stop-confirm">
                    <input
                      className="emergency-stop-reason"
                      placeholder="Why, for the audit log (optional)"
                      value={reason}
                      maxLength={500}
                      onChange={(event) => setReason(event.target.value)}
                      autoFocus
                    />
                    <Button variant="destructive" size="sm" disabled={busy === scope} onClick={() => apply(scope, true)}>
                      Stop {name === "AI" ? "AI" : "background work"} now
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setConfirming(null)}>
                      Cancel
                    </Button>
                  </div>
                ) : null}
              </div>
              {status === undefined ? null : isStopped ? (
                <Button variant="primary" size="sm" disabled={busy === scope} onClick={() => apply(scope, false)}>
                  Resume
                </Button>
              ) : confirming === scope ? null : (
                <Button variant="secondary" size="sm" onClick={() => setConfirming(scope)}>
                  Stop
                </Button>
              )}
            </li>
          );
        })}
        <FirstModel />
        <DesktopVersions />
      </ul>
    </section>
  );
}

const LEFT_ALONE: Record<BackendReason, { why: string; todo?: string }> = {
  credit: { why: "its credit is used up", todo: "Add credit in the Claude Console, then try it now." },
  spend_limit: { why: "a spending limit is reached", todo: "It starts again with the next month, or when the limit is raised in the Claude Console." },
  key: { why: "it doesn't take the key", todo: "Check ANTHROPIC_API_KEY on Vercel." },
  busy: { why: "it had too many requests" },
  outage: { why: "it is down" },
  request: { why: "it didn't take several requests in a row", todo: "The server's logs say which." },
};

/** Which model answers for Spectra AI. Nobody else is told: answers go on with the other one. Nothing to say, no row. */
function FirstModel() {
  const state = useQuery(api.modelBackends.status, useAuthedArgs({}, "account"));
  const tryNow = useMutation(api.modelBackends.tryNow);
  const [busy, setBusy] = useState(false);
  if (!state || state.open || !state.reason) return null;
  const { why, todo } = LEFT_ALONE[state.reason];

  async function apply() {
    setBusy(true);
    try {
      await tryNow({});
      toast.success("The next answer tries it");
    } catch (error) {
      toast.error(describeFailure(error, { fallback: "That didn't work. Try again." }).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="emergency-stop-row" data-stopped>
      <div className="min-w-0">
        <p className="text-ui font-medium text-[var(--text-primary)]">Spectra AI answers through OpenRouter</p>
        <p className="text-caption text-[var(--text-secondary)]">
          Anthropic is left alone because {why}.{since(state.since ?? null)}
          {state.until ? ` It is tried again after ${new Date(state.until).toLocaleTimeString(undefined, { timeStyle: "short" })}.` : ""}
          {todo ? ` ${todo}` : ""}
        </p>
      </div>
      <Button variant="secondary" size="sm" disabled={busy} onClick={apply}>
        Try now
      </Button>
    </li>
  );
}

/**
 * Which Spectra for desktop versions may sync. A computer below the minimum,
 * or on a blocked version, keeps its window and stops syncing until it updates.
 */
function DesktopVersions() {
  const policy = useQuery(api.bridgeGate.releasePolicyView, useAuthedArgs({}, "account"));
  const save = useMutation(api.bridgeGate.setReleasePolicy);
  const [editing, setEditing] = useState(false);
  const [minimum, setMinimum] = useState("");
  const [blocked, setBlocked] = useState("");
  const [busy, setBusy] = useState(false);
  if (!policy) return null;
  const held = Boolean(policy.minimumVersion || policy.blockedVersions.length);
  const summary = [
    policy.minimumVersion ? `Versions before ${policy.minimumVersion} must update.` : null,
    policy.blockedVersions.length ? `Blocked: ${policy.blockedVersions.join(", ")}.` : null,
  ].filter(Boolean).join(" ");

  function edit() {
    setMinimum(policy?.minimumVersion ?? "");
    setBlocked(policy?.blockedVersions.join(", ") ?? "");
    setEditing(true);
  }

  async function apply() {
    setBusy(true);
    try {
      await save({
        ...(minimum.trim() ? { minimumVersion: minimum.trim() } : {}),
        blockedVersions: blocked.split(/[\s,]+/).filter(Boolean),
      });
      toast.success("Desktop versions saved");
      setEditing(false);
    } catch (error) {
      toast.error(describeFailure(error, { fallback: "The versions did not save. Try again." }).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="emergency-stop-row" data-stopped={held || undefined}>
      <div className="min-w-0">
        <p className="text-ui font-medium text-[var(--text-primary)]">
          Spectra for desktop {held ? "versions are limited" : "syncs on every version"}
        </p>
        <p className="text-caption text-[var(--text-secondary)]">
          {held ? summary : "Set a minimum or block a version to stop a bad release from syncing until it updates."}
        </p>
        {editing ? (
          <div className="emergency-stop-confirm">
            <input
              className="emergency-stop-reason"
              aria-label="Minimum version"
              placeholder="Minimum version, such as 0.2.3"
              value={minimum}
              maxLength={40}
              onChange={(event) => setMinimum(event.target.value)}
              autoFocus
            />
            <input
              className="emergency-stop-reason"
              aria-label="Blocked versions"
              placeholder="Blocked versions, separated by commas"
              value={blocked}
              maxLength={500}
              onChange={(event) => setBlocked(event.target.value)}
            />
            <Button variant="primary" size="sm" disabled={busy} onClick={apply}>
              Save versions
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        ) : null}
      </div>
      {editing ? null : (
        <Button variant="secondary" size="sm" onClick={edit}>
          Change
        </Button>
      )}
    </li>
  );
}
