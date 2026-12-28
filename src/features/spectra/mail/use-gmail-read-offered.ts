"use client";

import { useEffect, useState } from "react";

let asked: Promise<boolean> | null = null;

const ask = () =>
  (asked ??= fetch("/api/spectra/mail/offers", { cache: "no-store" })
    .then((response) => (response.ok ? (response.json() as Promise<{ gmailRead?: boolean }>) : Promise.reject(new Error("unanswered"))))
    .then((offers) => offers.gmailRead === true)
    .catch(() => {
      asked = null;
      return false;
    }));

/** Whether signing in to Gmail again would let Spectra read it; asked once, and only when a Gmail can't be read. */
export function useGmailReadOffered(wanted: boolean) {
  const [offered, setOffered] = useState(false);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    void ask().then((answer) => {
      if (live) setOffered(answer);
    });
    return () => {
      live = false;
    };
  }, [wanted]);
  return offered;
}
