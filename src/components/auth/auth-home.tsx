"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { HOME_NAME, HOME_PATH, HOME_READY } from "@/app/landing/home/messages";
import { AppWindow } from "@/app/landing/kit/app-window";
import { Scaled } from "@/app/landing/spectra/window";

/*
 * Spectra's own Home beside the form: whose it is changes with the page.
 * Signing in shows a student's morning, signing up a teacher's afternoon, and
 * an invitation the first day of someone who has just joined, with their
 * classes arriving. It is the app's component on a page of its own
 * (src/app/landing/home), framed here so its stand-in world never answers for
 * this page. It is a picture and takes no input.
 */

export type AuthHomeKind = "student" | "teacher" | "joining";

const WIDTH = 1160;

const titleCase = (word: string) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();

/** A teacher's address often starts with one; it is not a name to greet anyone by. */
const TITLES = new Set(["mr", "mrs", "ms", "miss", "mx", "dr", "prof", "sr", "sra"]);

/** A first name from what is typed: the name fields, or the start of an email's local part. */
function nameFrom(fields: { first: string; last: string; identifier: string }) {
  const first = fields.first.trim();
  if (first) return { short: titleCase(first.split(/\s+/)[0]!), full: [first, fields.last.trim()].filter(Boolean).join(" ") };
  const local = fields.identifier.trim().split("@")[0] ?? "";
  const word = local.split(/[._\-+\d]+/).find((part) => part && !TITLES.has(part.toLowerCase()));
  return word && word.length > 1 ? { short: titleCase(word), full: titleCase(word) } : null;
}

/**
 * The name being typed into the form beside the picture, read from Clerk's own
 * fields as they change, so the Home becomes the reader's as they sign in.
 */
function useTypedName() {
  const [typed, setTyped] = useState<{ short: string; full: string } | null>(null);
  useEffect(() => {
    const fields = { first: "", last: "", identifier: "" };
    const onInput = (event: Event) => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement)) return;
      if (input.name === "firstName") fields.first = input.value;
      else if (input.name === "lastName") fields.last = input.value;
      else if (input.name === "identifier" || input.name === "emailAddress") fields.identifier = input.value;
      else return;
      setTyped(nameFrom(fields));
    };
    document.addEventListener("input", onInput, true);
    return () => document.removeEventListener("input", onInput, true);
  }, []);
  return typed;
}

/** The window is drawn with the page; its Home comes once the form has had its turn to load. A narrow screen has neither. */
function usePicture() {
  const [picture, setPicture] = useState<"none" | "window" | "home">("window");
  useEffect(() => {
    const wide = window.matchMedia("(min-width: 1024px)");
    const look = () => setPicture((was) => (wide.matches ? "home" : was === "home" ? was : "none"));
    if (!wide.matches) setPicture("none");
    // Safari has no idle callback.
    const idle = typeof requestIdleCallback === "function" ? requestIdleCallback(look, { timeout: 900 }) : null;
    const timer = idle === null ? window.setTimeout(look, 300) : undefined;
    wide.addEventListener("change", look);
    return () => {
      if (idle !== null) cancelIdleCallback(idle);
      window.clearTimeout(timer);
      wide.removeEventListener("change", look);
    };
  }, []);
  return picture;
}

/** As tall as the column has room for, between a laptop's shape and a taller screen's. */
function useHeight(ref: RefObject<HTMLDivElement | null>, drawn: boolean) {
  const [height, setHeight] = useState(WIDTH * 0.7);
  useEffect(() => {
    const home = ref.current;
    if (!home) return;
    const read = () => {
      const width = ref.current?.clientWidth;
      if (width) setHeight(WIDTH * Math.min(0.78, Math.max(0.56, (window.innerHeight - 112) / width)));
    };
    read();
    const sized = new ResizeObserver(read);
    sized.observe(home);
    window.addEventListener("resize", read);
    return () => {
      sized.disconnect();
      window.removeEventListener("resize", read);
    };
  }, [ref, drawn]);
  return height;
}

export function AuthHome({ kind }: { kind: AuthHomeKind }) {
  const typed = useTypedName();
  const picture = usePicture();
  const homeRef = useRef<HTMLDivElement>(null);
  const height = useHeight(homeRef, picture !== "none");
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const hear = (event: MessageEvent) => {
      if (event.origin === location.origin && event.source === frameRef.current?.contentWindow && event.data?.type === HOME_READY) setReady(true);
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, []);

  const name = typed?.short ?? "";
  useEffect(() => {
    if (ready) frameRef.current?.contentWindow?.postMessage({ type: HOME_NAME, name }, location.origin);
  }, [name, ready]);

  if (picture === "none") return null;
  return (
    <div ref={homeRef} className="auth-home" inert aria-hidden>
      <Scaled width={WIDTH} height={height} className="auth-home-window">
        <AppWindow at="home" rail="slim" who={typed?.full ?? null} label="Home in Spectra">
          <div className="auth-home-wait" data-over={ready || undefined}>
            <i /><i /><i /><i /><i />
          </div>
          {picture === "home" ? <iframe ref={frameRef} className="auth-home-frame" data-ready={ready || undefined} src={`${HOME_PATH}?as=${kind}`} title="Home in Spectra" tabIndex={-1} /> : null}
        </AppWindow>
      </Scaled>
    </div>
  );
}
