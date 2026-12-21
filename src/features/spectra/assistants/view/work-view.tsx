import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Toaster } from "sonner";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Icon } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { setDocumentDark } from "@/lib/document-theme";
import type { SpectraArtifact } from "../../data/api";
import { ContinueCard } from "../../work/continue-card";
import { revealPlace } from "../../work/place";
import type { ViewPayload } from "../contract";
import { app, fillPanel, keepPlace, keptPlace, openInSpectra, roomNow, tellAssistant, type Room } from "./host";
import { closeView, openView, whenEnded } from "./session";

const ArtifactStudio = lazy(() => import("../../components/artifact-studio").then((module) => ({ default: module.ArtifactStudio })));

type DocumentView = Extract<ViewPayload, { view: "document" }>;
type ListView = Exclude<ViewPayload, DocumentView>;
type Screen =
  | { at: "waiting" }
  | { at: "list"; list: ListView; opening?: string }
  | { at: "opening"; title: string }
  | { at: "document"; payload: DocumentView; artifact: SpectraArtifact; opened: number }
  | { at: "ended"; sentence: string; target?: { artifactId: string } };

const noop = () => undefined;
const NO_TABS: never[] = [];

/** Spectra beside a chat: the work to continue, or the document itself, live. */
export function WorkView() {
  const [screen, setScreen] = useState<Screen>({ at: "waiting" });
  const [room, setRoom] = useState<Room>({ theme: "light", mode: "inline", canFill: false, bottom: 0 });
  const [connected, setConnected] = useState(false);
  const target = useRef<string | null>(null);
  const list = useRef<ListView | null>(null);

  const show = useCallback(async (asked: { artifactId?: string; workUnitId?: string }, title: string, region?: string) => {
    target.current = asked.artifactId ?? null;
    setScreen({ at: "opening", title });
    try {
      const { payload, view } = await openView(asked);
      target.current = payload.document.artifactId;
      setScreen({ at: "document", payload, artifact: view.artifact as unknown as SpectraArtifact, opened: Date.now() });
      keepPlace({ artifactId: payload.document.artifactId });
      tellAssistant(payload);
      const place = region ?? payload.anchor;
      if (place) revealPlace(place);
    } catch (error) {
      setScreen({ at: "ended", sentence: error instanceof Error ? error.message : "That couldn't be opened.", ...(target.current ? { target: { artifactId: target.current } } : {}) });
    }
  }, []);

  const receive = useCallback(
    (payload: ViewPayload | undefined) => {
      if (!payload?.view) return;
      if (payload.view === "document") {
        void fillPanel();
        return void show({ artifactId: payload.document.artifactId }, payload.document.title, payload.anchor);
      }
      list.current = payload;
      const kept = keptPlace()?.artifactId;
      if (payload.view === "home" && kept) return void show({ artifactId: kept }, "your work");
      setScreen({ at: "list", list: payload });
    },
    [show],
  );

  useEffect(() => {
    const refresh = () => setRoom(roomNow());
    app.ontoolresult = (result) => receive(result.structuredContent as ViewPayload | undefined);
    app.onhostcontextchanged = refresh;
    whenEnded((sentence) => setScreen({ at: "ended", sentence, ...(target.current ? { target: { artifactId: target.current } } : {}) }));
    if (!started) started = app.connect();
    void started.then(() => {
      setConnected(true);
      refresh();
    });
    window.addEventListener("resize", refresh);
    return () => window.removeEventListener("resize", refresh);
  }, [receive]);

  useEffect(() => setDocumentDark(room.theme === "dark"), [room.theme]);

  const title = screen.at === "document" ? screen.payload.document.title : "Spectra";
  useEffect(() => {
    document.title = title;
  }, [title]);

  // In the chat itself the view is as tall as its cards, or a fair window onto the page.
  const filled = room.mode === "fullscreen";
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!connected || filled || !page.current) return;
    const measured = new ResizeObserver(() => {
      const height = Math.ceil(page.current?.getBoundingClientRect().height ?? 0);
      if (height) void app.sendSizeChanged({ height });
    });
    measured.observe(page.current);
    return () => measured.disconnect();
  }, [connected, filled]);

  const back = async () => {
    closeView();
    keepPlace({});
    if (list.current) return setScreen({ at: "list", list: list.current });
    setScreen({ at: "waiting" });
    const result = await app.callServerTool({ name: "open_spectra", arguments: {} }).catch(() => null);
    const home = result?.structuredContent as ViewPayload | undefined;
    if (!home || home.view === "document") return setScreen({ at: "ended", sentence: "Your work couldn't be read just now." });
    list.current = home;
    setScreen({ at: "list", list: home });
  };

  return (
    <div ref={page} className="assistant-view" data-filled={filled || undefined} data-at={screen.at} style={{ "--host-foot": `${room.bottom}px` } as React.CSSProperties}>
      {screen.at === "document" ? (
        <OpenDocument key={screen.opened} payload={screen.payload} artifact={screen.artifact} onBack={() => void back()} onFill={!filled && room.canFill ? () => void fillPanel() : undefined} />
      ) : screen.at === "list" ? (
        <WorkList
          list={screen.list}
          onContinue={(card) => {
            void fillPanel();
            void show({ workUnitId: card.workUnitId }, card.title);
          }}
        />
      ) : screen.at === "ended" ? (
        <div className="assistant-view-note" role="alert">
          <h1>This page is closed</h1>
          <p>{screen.sentence}</p>
          <div className="-ml-3 mt-2 flex">
            {screen.target ? (
              <Button variant="primary" onClick={() => void show(screen.target!, "your work")}>
                Open it again
              </Button>
            ) : null}
            <Button variant="ghost" onClick={() => void back()}>
              See your work
            </Button>
          </div>
        </div>
      ) : (
        <div className="assistant-view-ghost" role="status" aria-label={screen.at === "opening" ? `Opening ${screen.title}` : "Opening Spectra"}>
          <Skeleton bar className="h-8 w-2/3" />
          <Skeleton bar className="h-4 w-full" />
          <Skeleton bar className="h-4 w-11/12" />
          <Skeleton bar className="h-4 w-4/5" />
        </div>
      )}
      <Toaster position="top-center" />
    </div>
  );
}

let started: Promise<void> | null = null;

function WorkList({ list, onContinue }: { list: ListView; onContinue: (card: ListView["cards"][number]) => void }) {
  const heading = list.view === "choose" ? "Which one?" : "Continue";
  return (
    <main className="assistant-view-list">
      <h1>{heading}</h1>
      {list.cards.length ? (
        <div className="continue-list">
          {list.cards.map((card) => (
            <ContinueCard key={card.workUnitId} card={card} onContinue={() => onContinue(card)} />
          ))}
        </div>
      ) : (
        <p className="assistant-view-empty">Nothing in progress yet. What you start in Spectra appears here.</p>
      )}
    </main>
  );
}

function OpenDocument({ payload, artifact, onBack, onFill }: { payload: DocumentView; artifact: SpectraArtifact; onBack: () => void; onFill?: () => void }) {
  const artifacts = useMemo(() => [artifact], [artifact]);
  const dirty = useMemo(() => new Set<string>(), []);
  const { work } = payload;
  return (
    <>
      <header className="assistant-view-bar">
        <IconButton label="Your work" icon={<Icon name="arrowLeft" size={16} />} onClick={onBack} />
        <p className="assistant-view-work">
          <span className="assistant-view-name">{work.title}</span>
          {work.next && work.status === "active" ? <span className="assistant-view-next">{work.next}</span> : null}
        </p>
        {onFill ? <IconButton label="Open beside the chat" icon={<Icon name="expand" size={16} />} onClick={onFill} /> : null}
        <IconButton label="Open in Spectra" icon={<Icon name="external" size={16} />} onClick={() => openInSpectra(`/library/${encodeURIComponent(artifact._id)}`)} />
      </header>
      <div className="assistant-view-studio">
        <Suspense fallback={null}>
          <ArtifactStudio
            mode="tab"
            compact
            instanceKey="assistant-view"
            artifact={artifact}
            artifacts={artifacts}
            tabs={NO_TABS}
            dirtyIds={dirty}
            sourceLabel={work.title}
            onClose={onBack}
            onCloseTab={noop}
            onExpand={noop}
            onActivateTab={noop}
            onDirtyChange={noop}
          />
        </Suspense>
      </div>
    </>
  );
}
