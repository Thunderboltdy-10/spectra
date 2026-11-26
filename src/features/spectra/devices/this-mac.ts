"use client";

import { useCallback, useEffect, useState } from "react";
import { BRIDGE_PORT } from "../../../../shared/bridge-port";
import type { CloudDevice } from "./devices-model";

/*
 * Which of the person's computers this is, in Safari on a Mac. Safari lets no
 * https page reach an app on its own computer, so the Bridge that names this
 * computer everywhere else can't be asked. Newer Safari loads a picture from
 * it, which is enough to recognise it; otherwise the person says so once.
 */

// "spectra.bridge." is cleared with the account (lib/account-storage.ts).
const KEY = "spectra.bridge.this-mac";
const HOSTS = [`http://127.0.0.1:${BRIDGE_PORT}`, `http://localhost:${BRIDGE_PORT}`];

/** Safari on a Mac: not Spectra's own app, not an iPad asking for desktop pages. */
export function sealedBrowser() {
  if (typeof window === "undefined" || typeof navigator === "undefined" || "spectraDesktop" in window) return false;
  return (
    navigator.vendor.startsWith("Apple") &&
    /Macintosh/.test(navigator.userAgent) &&
    navigator.maxTouchPoints === 0 &&
    window.location.protocol === "https:"
  );
}

function remembered() {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function picture(src: string) {
  return new Promise<boolean>((resolve) => {
    const image = new Image();
    const cut = window.setTimeout(() => resolve(false), 4_000);
    const done = (found: boolean) => {
      window.clearTimeout(cut);
      resolve(found);
    };
    image.onload = () => done(true);
    image.onerror = () => done(false);
    image.src = src;
  });
}

async function recognise(ids: string[], cancelled: () => boolean) {
  for (const host of HOSTS)
    for (const id of ids) {
      if (cancelled()) return null;
      if (await picture(`${host}/v1/here?device=${encodeURIComponent(id)}`)) return id;
    }
  return null;
}

export type ThisMac = {
  sealed: boolean;
  /** The device this browser stands on, when its Bridge can't say. */
  id: string | null;
  /** Says "this is it", or that it isn't. Absent where Bridge answers for itself. */
  choose?: (id: string | null) => void;
};

/** `reached`: this browser reaches the Bridge itself, so nothing is guessed. */
export function useThisMac(devices: CloudDevice[] | undefined, reached: boolean): ThisMac {
  const [sealed, setSealed] = useState(false);
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    setSealed(sealedBrowser());
    setId(remembered());
  }, []);

  const macs = (devices ?? []).filter((device) => device.state === "active" && /^(mac|darwin)/i.test(device.platform)).map((device) => device._id);
  const asked = macs.join(",");
  const choose = useCallback((next: string | null) => {
    setId(next);
    try {
      if (next) window.localStorage.setItem(KEY, next);
      else window.localStorage.removeItem(KEY);
    } catch {
      // Only remembered for this visit.
    }
  }, []);
  useEffect(() => {
    if (!sealed || reached || !asked || remembered()) return;
    let over = false;
    void recognise(asked.split(","), () => over).then((found) => {
      if (found && !over) choose(found);
    });
    return () => {
      over = true;
    };
  }, [asked, choose, reached, sealed]);

  if (!sealed || reached) return { sealed: false, id: null };
  return { sealed, id: id && macs.includes(id) ? id : null, choose: macs.length ? choose : undefined };
}
