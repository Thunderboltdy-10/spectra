"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { EmptyState, LoadingRows } from "@/components/ui/page-state";
import { useAppAddress } from "./afar/use-app-address";
import { appWords, placeOfApp, type Running } from "./run-app";

/*
 * A project's app, running (docs/workspace/12-code.md, "Running the app"): the
 * thing itself with its address, reload, open in the browser and Stop. Before
 * that, one button.
 */

export function AppView({ run, title, large = false }: { run: Running; title: string; /** Its Library page: the button is what the page is about. */ large?: boolean }) {
  const { app, about, live, computer } = run;
  // On another computer it is seen through an address of its own, for as long as this page shows it.
  const afar = useAppAddress(computer?.id ?? null, run.projectId, Boolean(live && app?.address));
  const [ownTab, setOwnTab] = useState(false);
  const [turn, setTurn] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    if (afar.now.is !== "here") return;
    const { address, key } = afar.now;
    const { origin } = new URL(address);
    let given = false;
    const asked = (event: MessageEvent<{ spectraApp?: string } | null>) => {
      if (!frame.current || event.source !== frame.current.contentWindow || event.origin !== origin) return;
      if (event.data?.spectraApp === "own-tab") setOwnTab(true);
      // Once, to the frame this page opened, and to nothing it may have become.
      if (event.data?.spectraApp !== "key" || given) return;
      given = true;
      frame.current.contentWindow!.postMessage({ spectraKey: key }, origin);
    };
    window.addEventListener("message", asked);
    return () => window.removeEventListener("message", asked);
  }, [afar.now]);
  if (live && app) {
    const address = !computer ? app.address : app.address && afar.now.is === "here" ? afar.now.address : null;
    const framed = computer ? !ownTab : app.framed;
    const inTab = () => (computer ? afar.inTab() : void window.open(address!, "_blank", "noreferrer"));
    // Each address opens once, so another look at it is a new one.
    const reload = () => (computer ? afar.again() : setTurn((now) => now + 1));
    return (
      <div className="code-app" data-state={app.state}>
        <div className="code-app-bar">
          <span className="code-app-state" role="status"><i aria-hidden />{computer && app.address ? `Running on ${computer.name}` : address ? placeOfApp(app) : appWords(app)}</span>
          {address && framed ? <IconButton icon="retry" size="compact" label="Reload" onClick={reload} /> : null}
          {address ? <IconButton icon="external" size="compact" label="Open in the browser" onClick={inTab} /> : null}
          <Button size="sm" variant="ghost" disabled={run.busy} onClick={() => void run.stop()}>Stop</Button>
        </div>
        {address && framed ? (
          <iframe
            ref={frame}
            key={`${afar.now.is === "here" ? afar.now.key : address}:${turn}`}
            src={address}
            title={`${title}, running`}
            className="code-app-frame"
            // Its own address keeps it apart from Spectra. It can't lead this page anywhere.
            sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads allow-pointer-lock"
            allow="fullscreen; gamepad; autoplay; clipboard-write; local-network-access"
            // A game listens to the keys from the first moment.
            onLoad={() => document.activeElement === document.body && frame.current?.focus()}
          />
        ) : computer && app.address && !address ? (
          afar.now.is === "outside" ? <EmptyState icon="computer" title={`It runs on ${computer.name}`} detail="To use it from here, say yes to this device on that computer, once." action={<Button variant="primary" onClick={afar.letIn}>Let this device in</Button>} />
            : afar.now.is === "trouble" ? <EmptyState icon="computer" title={afar.now.again ? "It can’t be shown right now" : `It runs on ${computer.name}`} detail={afar.now.said} action={afar.now.again ? <Button onClick={afar.again}>Try again</Button> : undefined} />
            : <LoadingRows count={2} label={`Opening it from ${computer.name}`} />
        ) : address && computer ? (
          <EmptyState icon="external" title="It opens in its own tab" detail="This browser doesn’t show it inside Spectra." action={<Button variant="primary" onClick={inTab}>Open it</Button>} />
        ) : address ? (
          <EmptyState icon="external" title="It opens in the browser" detail="This app doesn’t let itself be shown inside another page." action={<Button asChild variant="primary"><a href={address} target="_blank" rel="noreferrer">Open in the browser</a></Button>} />
        ) : (
          <Tail text={app.tail} waiting={app.state === "starting" ? "Starting it. The first time can take a minute." : "It runs without a page of its own. What it writes shows here."} />
        )}
      </div>
    );
  }
  const ended = app?.state === "failed" || app?.state === "ended";
  return (
    <div className="code-app" data-state={app?.state ?? "off"} data-large={large || undefined}>
      <div className="code-app-start">
        {run.startable ? (
          <>
            <Button variant="primary" className="code-app-button" disabled={run.busy} onClick={() => void run.start()}><Icon name="play" size={large ? 18 : 15} />{run.busy ? "Starting" : ended ? "Start again" : "Start"}</Button>
            <p>{ended ? appWords(app) : about?.page != null ? "It opens right here." : <>Runs <code>{app?.command ?? about?.start}</code></>}</p>
          </>
        ) : about ? (
          <EmptyState compact icon="play" title="Nothing to start yet" detail="Once there is something to run, it starts here. You can also say in the chat how it starts." />
        ) : null}
      </div>
      {ended && app.tail.trim() ? <Tail text={app.tail} /> : null}
    </div>
  );
}

/** The last of what it wrote, kept at its end as more comes. */
function Tail({ text, waiting }: { text: string; waiting?: string }) {
  const box = useRef<HTMLPreElement>(null);
  useEffect(() => {
    const element = box.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [text]);
  return (
    <div className="code-app-tail">
      {waiting ? <p>{waiting}</p> : null}
      {text.trim() ? <pre ref={box} tabIndex={0} aria-label="What it wrote">{text}</pre> : null}
    </div>
  );
}
