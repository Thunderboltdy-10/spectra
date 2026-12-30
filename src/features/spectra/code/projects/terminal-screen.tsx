"use client";

import "@xterm/xterm/css/xterm.css";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type ITheme } from "@xterm/xterm";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { BRIDGE_WS_ORIGIN } from "../../../../../shared/bridge-port";
import { loadBridgeSession } from "../../bridge/client";
import { computerLineUrl, freshRelayTicket, keepTicketFresh, RELAY_PROTOCOL } from "../../bridge/device-relay";
import { proveDevice } from "./afar/device-key";
import { TouchKeys } from "./afar/touch-keys";

/*
 * One of the person's terminals on the screen (xterm.js). The shell runs in
 * Spectra for desktop and keeps what it wrote: this can go and come back.
 * Nothing but the person's keys is ever sent to it.
 */

const COLOURS: Array<[keyof ITheme, string]> = [
  ["background", "var(--bg-primary)"], ["foreground", "var(--text-primary)"], ["cursor", "var(--text-primary)"], ["cursorAccent", "var(--bg-primary)"],
  ["selectionBackground", "color-mix(in srgb, var(--accent-cyan) 32%, var(--bg-primary))"],
  ["black", "color-mix(in srgb, var(--text-primary) 75%, var(--bg-primary))"], ["red", "var(--ink-red)"], ["green", "var(--ink-green)"], ["yellow", "var(--ink-orange)"],
  ["blue", "var(--ink-blue)"], ["magenta", "var(--ink-violet)"], ["cyan", "color-mix(in srgb, var(--accent-cyan) 60%, var(--text-primary))"], ["white", "var(--text-secondary)"],
  ["brightBlack", "var(--text-tertiary)"], ["brightRed", "var(--ink-red)"], ["brightGreen", "var(--ink-green)"], ["brightYellow", "var(--ink-orange)"],
  ["brightBlue", "var(--ink-blue)"], ["brightMagenta", "var(--ink-violet)"], ["brightCyan", "color-mix(in srgb, var(--accent-cyan) 60%, var(--text-primary))"], ["brightWhite", "var(--text-primary)"],
];

function themeOf(element: HTMLElement): ITheme {
  const probe = element.appendChild(document.createElement("span"));
  const paper = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const theme = Object.fromEntries(COLOURS.map(([name, colour]) => {
    probe.style.color = colour;
    const said = getComputedStyle(probe).color;
    if (!paper) return [name, said];
    // Whatever way the browser writes a colour, one dot of it is plain red, green and blue.
    paper.clearRect(0, 0, 1, 1);
    paper.fillStyle = said;
    paper.fillRect(0, 0, 1, 1);
    const [r, g, b] = paper.getImageData(0, 0, 1, 1).data;
    return [name, `rgb(${r}, ${g}, ${b})`];
  }));
  probe.remove();
  return theme;
}

type Told = { is: "hello"; computer: string; nonce: string } | { is: "start"; first: boolean; upto: number } | { is: "ended"; code: number } | { is: "gone" };

/** On another computer the line is tried this often, and then the person says when. */
const AFAR_TRIES = 4;

export default function TerminalScreen({ id, computer = null, on, onEnded }: { id: string; /** The other computer it runs on, or null for this one. */ computer?: string | null; on?: string; onEnded: (code: number | null) => void }) {
  const frame = useRef<HTMLDivElement>(null);
  const ended = useRef(onEnded);
  const [broken, setBroken] = useState(false);
  const keysOf = useRef<{ type: (text: string) => void; again: () => void } | null>(null);
  useEffect(() => void (ended.current = onEnded), [onEnded]);

  useEffect(() => {
    const element = frame.current!;
    const web = (_: MouseEvent, address: string) => {
      if (/^https?:\/\//i.test(address)) window.open(address, "_blank", "noopener,noreferrer");
    };
    // xterm measures one letter as it opens. Until the font is there that is another's, twice as wide: plain monospace first, and it measures again after.
    const letters = getComputedStyle(element).fontFamily;
    const term = new Terminal({
      fontFamily: "monospace", fontSize: 13, lineHeight: 1.25, scrollback: 5000, cursorBlink: false, minimumContrastRatio: 4.5,
      theme: themeOf(element), linkHandler: { activate: web }, screenReaderMode: false,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(element);
    fit.fit();
    void document.fonts.load(`13px ${letters}`).catch(() => undefined).then(() => {
      if (over) return;
      term.options.fontFamily = letters;
      fit.fit();
    });
    term.focus();
    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== "keydown" || !(event.ctrlKey || event.metaKey) || event.altKey) return true;
      const key = event.key.toLowerCase();
      if (key === "c" && term.hasSelection()) {
        void navigator.clipboard.writeText(term.getSelection()).catch(() => undefined);
        term.clearSelection();
        event.preventDefault();
        return false;
      }
      // The browser pastes, and xterm takes it from there.
      return key !== "v";
    });

    let socket: WebSocket | null = null;
    let over = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** Old output is being drawn again: what it asks a terminal was answered long ago. */
    let quiet = false;
    let total = 0;
    let whole = false;
    const say = (words: object) => socket?.readyState === WebSocket.OPEN && socket.send(JSON.stringify(words));
    const keys = new TextEncoder();
    const send = (bytes: Uint8Array<ArrayBuffer>) => {
      if (!quiet && socket?.readyState === WebSocket.OPEN) for (let at = 0; at < bytes.length; at += 32_768) socket.send(bytes.slice(at, at + 32_768));
    };
    term.onData((text) => send(keys.encode(text)));
    term.onBinary((text) => send(Uint8Array.from(text, (letter) => letter.charCodeAt(0))));
    term.onResize(({ cols, rows }) => say({ size: [cols, rows] }));

    const connect = () => {
      if (computer) return void freshRelayTicket().catch(() => null).then((ticket) => {
        if (over) return;
        if (!ticket) return again();
        listen(new WebSocket(computerLineUrl(ticket, "terminal", computer), [RELAY_PROTOCOL, ticket.ticket]));
      });
      const session = loadBridgeSession();
      if (!session) return again();
      const mine = new WebSocket(`${BRIDGE_WS_ORIGIN}/v1/code/terminal`);
      mine.onopen = () => mine.send(JSON.stringify({ session, terminal: id }));
      listen(mine);
    };
    const listen = (mine: WebSocket) => {
      socket = mine;
      let stopFresh = () => {};
      mine.binaryType = "arraybuffer";
      mine.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
        if (typeof data !== "string") {
          total = whole ? total : total + data.byteLength;
          whole = false;
          const upto = total;
          term.write(new Uint8Array(data), () => {
            quiet = false;
            say({ drawn: upto });
          });
          return;
        }
        const told = JSON.parse(data) as Told;
        if (told.is === "hello") {
          // This device shows that it is the one that was let in.
          void proveDevice(computer!, told.nonce).then((prove) => {
            if (mine.readyState !== WebSocket.OPEN) return;
            if (!prove) return mine.close();
            mine.send(JSON.stringify({ prove, terminal: id }));
            stopFresh = keepTicketFresh(mine);
          });
        } else if (told.is === "start") {
          tries = 0;
          setBroken(false);
          term.reset();
          quiet = !told.first;
          total = told.upto;
          whole = true;
          say({ size: [term.cols, term.rows] });
        } else {
          over = true;
          // The last of what it wrote is drawn before it goes.
          term.write("", () => ended.current(told.is === "ended" ? told.code : null));
        }
      };
      mine.onclose = () => {
        stopFresh();
        if (socket === mine && !over) again();
      };
    };
    const again = () => {
      tries += 1;
      if (computer && tries > AFAR_TRIES) return setBroken(true);
      timer = setTimeout(connect, Math.min(10_000, 300 * 2 ** tries));
    };
    connect();
    keysOf.current = {
      type: (text) => { send(keys.encode(text)); term.focus(); },
      again: () => { tries = 0; setBroken(false); clearTimeout(timer); connect(); },
    };
    // Back in front, or online again: a phone lets go of its lines while it is away.
    const back = () => {
      if (computer && document.visibilityState === "visible" && tries > AFAR_TRIES) keysOf.current?.again();
    };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", back);

    let drawing = 0;
    const fits = new ResizeObserver(() => {
      cancelAnimationFrame(drawing);
      drawing = requestAnimationFrame(() => element.clientHeight > 20 && fit.fit());
    });
    fits.observe(element);
    const themes = new MutationObserver(() => void (term.options.theme = themeOf(element)));
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "style"] });
    return () => {
      over = true;
      clearTimeout(timer);
      cancelAnimationFrame(drawing);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("online", back);
      keysOf.current = null;
      fits.disconnect();
      themes.disconnect();
      const last = socket;
      socket = null;
      last?.close();
      term.dispose();
    };
  }, [id, computer]);
  // The space around it is another element's: xterm fills the one it is in, edge to edge.
  return (
    <>
      {broken ? <p className="code-terminal-note code-terminal-broken" role="status"><span>The line to {on ?? "that computer"} broke. What runs there goes on.</span><Button size="sm" variant="ghost" onClick={() => keysOf.current?.again()}>Try again</Button></p> : null}
      <div className="code-screen"><div ref={frame} /></div>
      <TouchKeys onKey={(text) => keysOf.current?.type(text)} />
    </>
  );
}
