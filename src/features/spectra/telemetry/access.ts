"use client";

import { useCallback, useEffect, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { UsageSeriesPoint } from "@/features/spectra/administration/api";

/*
 * Dashboards read the telemetry Worker, not Convex (09, "Where the data
 * lives"): Convex signs a ten-minute token and the page asks the Worker.
 * A superadmin's token reads everything; a school's reads that school's meters.
 */

export type TelemetryAccess = { url: string; token: string; expiresAt: number };

/** The Worker's address and a token, renewed a minute before it lapses. `null` where no Worker is set. */
export function useTelemetryAccess(scope: { schoolId?: string; operatorSessionId?: string } = {}) {
  const issue = useMutation(api.telemetry.readToken);
  const [access, setAccess] = useState<TelemetryAccess | null | undefined>(undefined);
  const [failed, setFailed] = useState<string | null>(null);
  const { schoolId, operatorSessionId } = scope;
  const renew = useCallback(() => {
    setFailed(null);
    issue({
      ...(schoolId ? { schoolId: schoolId as Id<"schools"> } : {}),
      ...(operatorSessionId ? { operatorSessionId: operatorSessionId as Id<"operatorSchoolSessions"> } : {}),
    })
      .then((next) => setAccess(next))
      .catch((error: unknown) => setFailed(error instanceof Error ? error.message : "The token could not be made."));
  }, [issue, schoolId, operatorSessionId]);
  useEffect(() => {
    renew();
  }, [renew]);
  useEffect(() => {
    if (!access) return;
    const timer = window.setTimeout(renew, Math.max(5_000, access.expiresAt - Date.now() - 60_000));
    return () => window.clearTimeout(timer);
  }, [access, renew]);
  return { access, failed, renew };
}

/** One GET to the Worker with the token; the token renewing does not fetch again. */
export function useTelemetryRead<T>(access: TelemetryAccess | null | undefined, path: string | null) {
  const [state, setState] = useState<{ data?: T; error?: string; key?: string }>({});
  const key = access && path ? `${access.url}|${path}` : undefined;
  useEffect(() => {
    if (!access || !path) return;
    let live = true;
    fetch(`${access.url}${path}`, { headers: { Authorization: `Bearer ${access.token}` } })
      .then(async (response) => {
        if (!response.ok) throw new Error(response.status === 401 ? "The read token was refused." : `The telemetry service answered ${response.status}.`);
        return (await response.json()) as T;
      })
      .then((data) => live && setState({ data, key }))
      .catch((error: unknown) => live && setState({ error: error instanceof Error ? error.message : "The numbers could not be read.", key }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [access?.url, path]);
  return state.key === key ? state : {};
}

export type MeterSeries = {
  from: string;
  to: string;
  /** Only measured meters appear: a missing one is "Not measured yet". */
  totals: Record<string, number>;
  series: UsageSeriesPoint[];
  bySchool: Array<{ school: string; tokens: number }>;
  measuredFrom: string | null;
};

/**
 * A school's usage meters by day and person, or every school's (no
 * `schoolId`), from the Worker. `meters` is undefined while loading or where
 * nothing is measured, so every card says "Not measured yet", never 0.
 */
export function useMeterSeries(scope: { schoolId?: string; operatorSessionId?: string }, from: string, to: string) {
  const { access, failed } = useTelemetryAccess(scope);
  const query = new URLSearchParams({ from, to, ...(scope.schoolId ? { school: scope.schoolId } : {}) });
  const { data, error } = useTelemetryRead<MeterSeries>(access, `/meters?${query.toString()}`);
  return {
    meters: data,
    /** No Worker is set where this runs. */
    unavailable: access === null,
    error: failed ?? error,
  };
}
