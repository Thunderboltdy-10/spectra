"use client";

import { useEffect, useState } from "react";
import { cleanCopy } from "../rich-content/clean-copy";
import { readyPart, whenSettled } from "../shell/ready-part";

const Writing = readyPart<object>(() => import("./autocorrect-mount").then((module) => module.AutocorrectMount), () => null);

const writes = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement);

/**
 * Corrects, proofreads and completes what is written in every plain text field.
 * Its code is read once the page has settled, or as soon as a field is entered.
 */
export function AutocorrectMount() {
  const [here, setHere] = useState(false);
  // For every page: what is copied leaves without blank lines or the app's look.
  useEffect(() => {
    window.addEventListener("copy", cleanCopy);
    window.addEventListener("cut", cleanCopy);
    return () => {
      window.removeEventListener("copy", cleanCopy);
      window.removeEventListener("cut", cleanCopy);
    };
  }, []);

  useEffect(() => {
    if (here) return;
    const read = () => void Writing.prepare().then(setHere);
    const onFocus = (event: FocusEvent) => {
      if (writes(event.target)) read();
    };
    document.addEventListener("focusin", onFocus, true);
    if (writes(document.activeElement)) read();
    const cancel = whenSettled(read);
    return () => {
      document.removeEventListener("focusin", onFocus, true);
      cancel();
    };
  }, [here]);
  return here ? <Writing /> : null;
}
