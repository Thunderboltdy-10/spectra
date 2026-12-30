"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useConvexAuth, useMutation } from "convex/react";
import { spectraDesktop } from "@/features/spectra/desktop/desktop";
import { api } from "../../../../convex/_generated/api";
import { ACTIVITY_AREAS, ACTIVITY_BEAT_MS, areaBit, type ActivityArea } from "../../../../shared/activity";

/*
 * An open page that is being used says so every few minutes, with which parts
 * of Spectra were used since. Hidden or left alone, it says nothing.
 */

let used = 0;

/** This part of Spectra was used. Sent with the next beat, never on its own. */
export function noteActivity(area: string) {
  if ((ACTIVITY_AREAS as readonly string[]).includes(area)) used |= areaBit(area as ActivityArea);
}

const PAGES = ["home", "library", "calendar", "school"];
/** Coming back after this long away from the page counts as opening Spectra again. */
const BACK_AFTER_MS = 10 * 60_000;
/** The last beat, shared by every tab of this browser. */
const LAST_KEY = "spectra-activity-beat";

export function ActivityBeat() {
  const { isAuthenticated } = useConvexAuth();
  const beat = useMutation(api.activity.beat);
  const opened = useMutation(api.backgroundWork.opened);
  const pathname = usePathname() ?? "";

  useEffect(() => {
    const page = pathname.split("/")[1] ?? "";
    if (PAGES.includes(page)) noteActivity(page);
  }, [pathname]);

  // Opening Spectra wakes what rested, and runs at once what waited for them.
  useEffect(() => {
    if (!isAuthenticated) return;
    let left = document.visibilityState === "visible" ? 0 : Date.now();
    let said = !left;
    const say = () => void opened({ timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }).catch(() => undefined);
    if (said) say();
    const changed = () => {
      if (document.visibilityState !== "visible") {
        left = Date.now();
        return;
      }
      if (Date.now() - left >= BACK_AFTER_MS || !said) say();
      said = true;
    };
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, [opened, isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) return;
    if (spectraDesktop()) noteActivity("desktop");
    let touched = Date.now();
    const touch = () => {
      touched = Date.now();
    };
    const say = () => {
      if (document.visibilityState !== "visible" || Date.now() - touched > ACTIVITY_BEAT_MS) return;
      const last = Number(localStorage.getItem(LAST_KEY)) || 0;
      if (Date.now() - last < ACTIVITY_BEAT_MS - 20_000 && Date.now() >= last) return;
      localStorage.setItem(LAST_KEY, String(Date.now()));
      const areas = used;
      used = spectraDesktop() ? areaBit("desktop") : 0;
      void beat({ areas }).catch(() => {
        used |= areas;
      });
    };
    // Opening a page is being here; what it was opened for is known a moment later.
    const first = setTimeout(say, 15_000);
    const timer = setInterval(say, 60_000);
    for (const event of ["pointerdown", "keydown", "wheel"] as const) window.addEventListener(event, touch, { passive: true });
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      for (const event of ["pointerdown", "keydown", "wheel"] as const) window.removeEventListener(event, touch);
    };
  }, [beat, isAuthenticated]);

  return null;
}
