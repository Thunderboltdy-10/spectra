"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

/*
 * Sampled page timings (docs/workspace/06-data.md, "Everything else"): one in
 * ten page visits sends its load time, its worst interaction delay and its slow
 * renders to the telemetry Worker. Only with analytics consent, and pages are
 * named by route with ids taken out, so nothing says what a person opened.
 */

const SAMPLE_SHARE = 0.1;
/** A frame this long is a slow render. */
const SLOW_MS = 100;
const SEGMENTS = 4;

/** `/library/k57abc…/edit` → `/library/:id/edit`. */
export function pageName(pathname: string) {
  const parts = pathname.split("/").filter(Boolean).slice(0, SEGMENTS);
  const named = parts.map((part) => (/^[a-z][a-z-]{0,30}$/.test(part) ? part : ":id"));
  return `/${named.join("/")}`;
}

export function deviceClass(nav: { deviceMemory?: number; hardwareConcurrency?: number }) {
  const memory = nav.deviceMemory ?? 8;
  const cores = nav.hardwareConcurrency ?? 8;
  if (memory <= 4 || cores <= 4) return "low" as const;
  if (memory <= 8 || cores <= 8) return "mid" as const;
  return "high" as const;
}

const release = (process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA ?? process.env.NEXT_PUBLIC_SPECTRA_RELEASE ?? "local").slice(0, 12);

function consented() {
  return document.documentElement.dataset.consentAnalytics === "granted";
}

type Visit = { page: string; loadMs: number; inpMs: number; slowRenders: number; longTaskMs: number; sent: boolean };

function send(url: string, visit: Visit) {
  if (visit.sent) return;
  visit.sent = true;
  const body = JSON.stringify({
    page: visit.page,
    device: deviceClass(navigator as Navigator & { deviceMemory?: number }),
    release,
    loadMs: visit.loadMs,
    inpMs: visit.inpMs,
    slowRenders: visit.slowRenders,
    longTaskMs: visit.longTaskMs,
  });
  // Plain text needs no preflight; the Worker reads the body as JSON.
  if (!navigator.sendBeacon?.(`${url}/pages`, new Blob([body], { type: "text/plain" })))
    void fetch(`${url}/pages`, { method: "POST", body, keepalive: true }).catch(() => undefined);
}

/** The first visit's load: the largest paint, or the load event where that is not measured. */
function firstLoad(): Promise<number> {
  return new Promise((resolve) => {
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    const fallback = () => resolve(Math.round(navigation?.loadEventEnd || performance.now()));
    if (!PerformanceObserver.supportedEntryTypes?.includes("largest-contentful-paint")) return fallback();
    let largest = 0;
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) largest = Math.max(largest, entry.startTime);
    });
    observer.observe({ type: "largest-contentful-paint", buffered: true });
    // The largest paint is final at the first input or after a few seconds.
    window.setTimeout(() => {
      observer.disconnect();
      if (largest) resolve(Math.round(largest));
      else fallback();
    }, 5_000);
  });
}

export function PageTimings() {
  const pathname = usePathname();
  const url = process.env.NEXT_PUBLIC_TELEMETRY_URL?.replace(/\/$/, "");
  const visit = useRef<Visit | null>(null);
  const first = useRef(true);

  useEffect(() => {
    if (!url || !pathname) return;
    const isFirst = first.current;
    first.current = false;
    if (Math.random() >= SAMPLE_SHARE || !consented()) return;
    const current: Visit = { page: pageName(pathname), loadMs: 0, inpMs: 0, slowRenders: 0, longTaskMs: 0, sent: false };
    visit.current = current;
    const started = performance.now();
    const observers: PerformanceObserver[] = [];
    const watch = (type: string, read: (entry: PerformanceEntry) => void, extra: Record<string, unknown> = {}) => {
      if (!PerformanceObserver.supportedEntryTypes?.includes(type)) return;
      const observer = new PerformanceObserver((list) => list.getEntries().forEach(read));
      observer.observe({ type, ...extra } as PerformanceObserverInit);
      observers.push(observer);
    };
    watch("event", (entry) => (current.inpMs = Math.max(current.inpMs, Math.round(entry.duration))), { durationThreshold: 40 });
    watch("longtask", (entry) => {
      current.longTaskMs += Math.round(entry.duration);
      if (entry.duration >= SLOW_MS) current.slowRenders += 1;
    });
    if (isFirst) void firstLoad().then((ms) => (current.loadMs = ms));
    else
      // A visit within the app: until the next frames have painted.
      requestAnimationFrame(() => requestAnimationFrame(() => (current.loadMs = Math.round(performance.now() - started))));
    const hidden = () => document.visibilityState === "hidden" && send(url, current);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      observers.forEach((observer) => observer.disconnect());
      send(url, current);
    };
  }, [pathname, url]);

  return null;
}
