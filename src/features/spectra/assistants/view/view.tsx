import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { holdDocumentDark } from "@/lib/document-theme";
import { LayoutPlace } from "../../shell/layout-profile";
import { readyPart } from "../../shell/ready-part";
import { ContinueCard } from "../../work/continue-card";
import { presentWork, type PresentedWorkType } from "../../artifacts/presentation";
import { askForTiles } from "../../panes/library-sets";
import { continueWork } from "../../work-units/open-work";
import type { ViewPayload } from "../contract";
import { go, setReload, startAt } from "./address";
import { app, callTool, fillPanel, leavePanel, keptPlace, openInSpectra, roomNow, wearHost, type Room } from "./host";
import { onCopies, openElsewhere, openInOther, sitBeside } from "./copies";
import { closeView, openView, whenEnded } from "./session";
import { ACCOUNT_SCOPE_KEY, accountScopeOf } from "@/lib/account-storage-scope";

const spectra = () => import("./app");
const SpectraApp = readyPart(() => spectra().then((module) => module.SpectraApp), Opening);

const AskCard = lazy(() => import("./ask").then((module) => ({ default: module.AskCard })));

const ProposalView = lazy(() => import("./ask").then((module) => ({ default: module.ProposalView })));

const Snippet = lazy(() => import("./snippet").then((module) => ({ default: module.Snippet })));

type SnippetView = Extract<ViewPayload, { view: "snippet" }>;
type OpenedView = Extract<ViewPayload, { view: "document" | "page" }>;
type WorksView = Extract<ViewPayload, { cards: unknown }>;

/** Where in Spectra an answer leads. */
/** What is read, answered or picked in the conversation, where it was asked for. */
const isCard = ({ view }: ViewPayload) => view === "ask" || view === "snippet" || view === "proposal" || view === "choose";

const addressOf = (payload: ViewPayload | null) =>
  payload?.view === "document" || payload?.view === "snippet" ? `/library/${encodeURIComponent(payload.document.artifactId)}` : payload?.view === "proposal" ? "/library" : payload?.view === "page" ? payload.at : (keptPlace()?.at ?? "/home");

/** Reads Spectra, and the page this leads to. */
function readFor(payload: ViewPayload | null) {
  void SpectraApp.prepare();
  const reading = spectra();
  void reading.then((module) => module.preparePage(addressOf(payload))).catch(() => undefined);
  return reading;
}

let connecting: Promise<void> | null = null;

/** Spectra in a chat: a few lines of it in the conversation, or all of it beside. */
export function View() {
  const [payload, setPayload] = useState<ViewPayload | null>(null);
  /** The answer had only words, which the chat says itself. */
  const [empty, setEmpty] = useState(false);
  const [room, setRoom] = useState<Room>({ theme: "light", mode: "inline", canFill: false, bottom: 0 });
  const [connected, setConnected] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [ended, setEnded] = useState<string | null>(null);
  const [place, setPlace] = useState<{ artifactId: string; region: string } | null>(null);
  const [round, setRound] = useState(0);
  const started = useRef(false);
  // The answer can come while Spectra is still signing in, so the latest one is read when it opens.
  const latest = useRef<ViewPayload | null>(null);

  const open = useCallback((next: ViewPayload) => {
    setPayload((now) => (now?.view === "snippet" || now?.view === "proposal" ? now : next));
    // A host that opened it wide at first is asked to put it back. Made wide by the person later, it is Spectra, where the card points.
    if (isCard(next)) void leavePanel();
    if (next.view === "ask" || next.view === "snippet" || next.view === "proposal") {
      if (!latest.current) latest.current = next;
      if (next.view === "snippet") setPlace({ artifactId: next.document.artifactId, region: next.region });
      return;
    }
    latest.current = next;
    const here = () => {
      if (started.current) go(addressOf(next));
      if (next.view === "page" && next.beside) askForTiles(next.beside);
      if (next.view === "page" && next.workUnitId) continueWork(next.workUnitId, "overview");
      if (next.view === "document" && next.anchor) setPlace({ artifactId: next.document.artifactId, region: next.anchor });
    };
    if (next.view !== "document" && next.view !== "page") return here();
    // Spectra is open beside this chat already, from another answer: it opens there, next to what is open.
    void openInOther(next).then((took) => {
      if (took) return;
      here();
      // Both take longer than the host needs to make room.
      readFor(next);
      void openView().catch(() => undefined);
      void fillPanel();
    });
  }, []);

  useEffect(() => {
    const refresh = () => {
      wearHost();
      setRoom(roomNow());
    };
    app.ontoolresult = (result) => {
      const next = result.structuredContent as ViewPayload | undefined;
      setEmpty(!next?.view);
      if (next?.view) open(next);
    };
    app.onhostcontextchanged = refresh;
    whenEnded(setEnded);
    setReload(() => setRound((now) => now + 1));
    connecting ??= app.connect();
    void connecting.then(() => {
      setConnected(true);
      refresh();
    });
    window.addEventListener("resize", refresh);
    return () => window.removeEventListener("resize", refresh);
  }, [open]);

  useEffect(() => {
    window.localStorage.setItem("ai-school-theme", room.theme);
    holdDocumentDark(room.theme === "dark");
    window.dispatchEvent(new Event("ai-school:consent-updated"));
  }, [room.theme]);
  useEffect(() => document.documentElement.style.setProperty("--host-foot", `${room.bottom}px`), [room.bottom]);

  const filled = room.mode === "fullscreen";
  useEffect(() => sitBeside(connected && filled && ended === null, open), [connected, ended, filled, open]);
  useEffect(() => {
    if (!connected || !filled || ended !== null) return;
    let current = true;
    // Spectra is read while its sign-in is on the way, and what it opens at is asked for the moment that holds.
    const reading = readFor(latest.current);
    openView().then(
      ({ accountId }) => {
        if (!current) return;
        // The sign-in says whose account this is, so the pages need not ask before they are drawn.
        window.localStorage.setItem(ACCOUNT_SCOPE_KEY, accountScopeOf(accountId, accountId));
        if (!started.current) {
          startAt(addressOf(latest.current));
          const opens = latest.current;
          if (opens?.view === "document") void reading.then((module) => module.readArtifactAhead(opens.document.artifactId, window.fetch)).catch(() => undefined);
        }
        started.current = true;
        setSignedIn(true);
      },
      (error: unknown) => current && setEnded(error instanceof Error ? error.message : "Spectra couldn't be opened."),
    );
    return () => {
      current = false;
    };
  }, [connected, ended, filled]);

  // In the conversation the view is as tall as what it says.
  const inline = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!connected || filled || !inline.current) return;
    const measured = new ResizeObserver(() => {
      const height = Math.ceil(inline.current?.getBoundingClientRect().height ?? 0);
      if (height) void app.sendSizeChanged({ height });
    });
    measured.observe(inline.current);
    return () => measured.disconnect();
  }, [connected, filled]);

  if (filled && ended !== null)
    return (
      <Ended
        sentence={ended}
        onAgain={() => {
          closeView();
          setSignedIn(false);
          setEnded(null);
        }}
      />
    );
  if (filled)
    return signedIn ? (
      <SpectraApp key={round} place={place} />
    ) : (
      <Opening />
    );
  return (
    <LayoutPlace place="host-inline" window>
      <div ref={inline} className="host-inline">
        {payload === null && empty ? (
          <div style={{ height: 1 }} />
        ) : payload === null ? (
          <Opening />
        ) : payload.view === "ask" ? (
          <Suspense fallback={<Opening />}>
            <AskCard key={payload.ask.toolCallId} ask={payload.ask} />
          </Suspense>
        ) : payload.view === "proposal" ? (
          <Suspense fallback={<Opening />}>
            <ProposalView payload={payload} onOpen={open} />
          </Suspense>
        ) : payload.view === "snippet" ? (
          <SnippetCard payload={payload} room={room} onOpen={open} />
        ) : payload.view === "document" || payload.view === "page" ? (
          <OpenedLine payload={payload} room={room} />
        ) : (
          <Works payload={payload} onOpen={open} />
        )}
      </div>
    </LayoutPlace>
  );
}

function Opening() {
  return (
    <div className="host-opening" role="status" aria-label="Opening Spectra">
      <Skeleton bar className="h-6 w-1/2" />
      <Skeleton bar className="h-4 w-full" />
      <Skeleton bar className="h-4 w-4/5" />
    </div>
  );
}

function Ended({ sentence, onAgain }: { sentence: string; onAgain: () => void }) {
  return (
    <div className="host-note" role="alert">
      <h1>Spectra closed here</h1>
      <p>{sentence}</p>
      <Button variant="primary" onClick={onAgain}>
        Open it again
      </Button>
    </div>
  );
}

const WORKS_FOLDED = 3;

function Works({ payload, onOpen }: { payload: WorksView; onOpen: (payload: ViewPayload) => void }) {
  const [failed, setFailed] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const title = payload.view !== "choose" ? "Continue" : payload.cards.length === 1 ? "This one?" : "Which one?";
  // In the conversation, only what there is something to go on with, and the first few of those.
  const cards = payload.view === "home" ? payload.cards.filter((card) => card.canOpen) : payload.cards;
  const folded = payload.view === "home" && !all && cards.length > WORKS_FOLDED;
  return (
    <section className="host-works" aria-label={title}>
      <h1>{title}</h1>
      {cards.length ? (
        <div className="continue-list">
          {(folded ? cards.slice(0, WORKS_FOLDED) : cards).map((card) => (
            <ContinueCard
              key={card.workUnitId}
              card={card}
              onContinue={() => {
                setFailed(null);
                void fillPanel();
                callTool<ViewPayload>("resume_work", { reference: card.workUnitId }).then(onOpen, (error: Error) => setFailed(error.message));
              }}
            />
          ))}
        </div>
      ) : (
        <p>Nothing in progress yet. What you start in Spectra appears here.</p>
      )}
      {folded ? (
        <Button variant="ghost" size="sm" className="self-start" onClick={() => setAll(true)}>
          Show {cards.length - WORKS_FOLDED} more
        </Button>
      ) : null}
      {failed ? <p role="alert">{failed}</p> : null}
    </section>
  );
}

/** A passage shown where it was asked for. It stays, also while Spectra is open beside; its arrow folds it. */
function SnippetCard({ payload, room, onOpen }: { payload: SnippetView; room: Room; onOpen: (payload: ViewPayload) => void }) {
  const beside = useSyncExternalStore(onCopies, openElsewhere, () => false);
  const [failed, setFailed] = useState<string | null>(null);
  const [shown, setShown] = useState(true);
  const [whole, setWhole] = useState(false);
  const [cut, setCut] = useState(false);
  const part = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    const look = () => setCut(element.scrollHeight > element.clientHeight + 1);
    const watch = new ResizeObserver(look);
    for (const each of [element, element.firstElementChild!]) watch.observe(each);
    return () => watch.disconnect();
  }, []);
  const { artifactId, title, type } = payload.document;
  const Kind = presentWork(type as PresentedWorkType, title).icon;
  const openIt = () =>
    room.canFill || beside ? onOpen({ view: "document", document: payload.document, anchor: payload.region }) : openInSpectra(`/library/${encodeURIComponent(artifactId)}`);
  return (
    <section className="host-snippet" aria-label={title}>
      <header>
        <button type="button" className="host-snippet-title" onClick={openIt}>
          <Kind size={18} />
          <span className="host-opened-title">{title}</span>
          <span className="host-opened-does">{room.canFill || beside ? "Open" : "Open in Spectra"}</span>
        </button>
        <button type="button" className="host-snippet-fold" aria-expanded={shown} aria-label={shown ? "Hide the passage" : "Show the passage"} onClick={() => setShown(!shown)}>
          <Icon name="chevronDown" size={16} />
        </button>
      </header>
      {shown ? (
        <div ref={part} className="host-snippet-part" data-whole={whole || undefined} data-cut={cut || undefined}>
          <div>
            {failed ? (
              <p role="alert">{failed}</p>
            ) : (
              <Suspense fallback={<div className="host-snippet-wait" role="status" aria-label="Opening" />}>
                <Snippet payload={payload} onFailed={setFailed} />
              </Suspense>
            )}
          </div>
          <button type="button" className="host-snippet-open" aria-label={`Open ${title} here`} tabIndex={-1} onClick={openIt} />
        </div>
      ) : null}
      {shown && (cut || whole) ? (
        <button type="button" className="host-snippet-more" aria-expanded={whole} onClick={() => setWhole(!whole)}>
          {whole ? "Show less" : "Show all"}
        </button>
      ) : null}
    </section>
  );
}

/** What was opened, folded to one line while it is open beside the chat. */
function OpenedLine({ payload, room }: { payload: OpenedView; room: Room }) {
  const Kind = payload.view === "document" ? presentWork(payload.document.type as PresentedWorkType, payload.document.title).icon : null;
  const title = payload.view === "document" ? payload.document.title : (payload.beside?.map((each) => each.title).join(", ") ?? payload.title);
  return (
    <button type="button" className="host-opened" onClick={() => (room.canFill ? void fillPanel() : openInSpectra(addressOf(payload)))}>
      {Kind ? <Kind size={18} /> : <Icon name="library" size={18} />}
      <span className="host-opened-title">{title}</span>
      <span className="host-opened-does">{room.canFill ? "Open" : "Open in Spectra"}</span>
    </button>
  );
}
