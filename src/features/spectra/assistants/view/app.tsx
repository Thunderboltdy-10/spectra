import { useEffect, useMemo, type ReactNode } from "react";
import { useMutation, useQueries, useQuery } from "convex/react";
import { AppShell } from "@/components/layout/app-shell";
import { Providers } from "@/components/providers";
import { LayoutPlace } from "../../shell/layout-profile";
import { useShallow } from "zustand/react/shallow";
import { useSpectraContextStore } from "@/stores/spectra-context-store";
import { useLibrarySets } from "../../panes/library-sets";
import { frontBeside, isNamed } from "../../panes/pane-model";
import { useOpenWork } from "../../work-units/open-work";
import { usePanes } from "../../panes/pane-store";
import { revealPlace } from "../../work/place";
import { expectLanding } from "../../anchors/open-anchor";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { go, listen, pathNow, searchNow } from "./address";
import { ChatBesideProvider } from "../beside-chat";
import { publishDeviceState } from "../../bridge/device-works";
import { WorkHomeQuestion } from "../../bridge/work-home-question";
import { spectraBus } from "../../events";
import { askForThreads } from "../../chat/use-thread-column";
import { passedOn } from "../pass-on";
import { toast } from "@/components/ui/toast";
import { assistantSees, keepPlace, openInSpectra, sayInChat, tellAssistant, tellQuietly } from "./host";
import { Pages, preparePage } from "./pages";
import { readArtifactAhead } from "../../data/api";
import { endView, viewer } from "./session";
import "./looking";

export { preparePage, readArtifactAhead };

/** Spectra itself, arranged for the space beside a chat. */
export function SpectraApp({ place }: { /** Where to land, new each time something is opened. */ place: { artifactId: string; region: string } | null }) {
  useEffect(() => {
    if (!place) return;
    expectLanding(place.artifactId, place.region);
    return revealPlace(place.region);
  }, [place]);
  return (
    <LayoutPlace place="host-panel" window>
      <Providers>
        <Connected />
        <NewWorkHome />
        <Beside>
          <AppShell onOpenElsewhere={openInSpectra} seenBy={assistantSees() ? viewer()?.assistantName : undefined}>
            <Pages />
          </AppShell>
        </Beside>
      </Providers>
    </LayoutPlace>
  );
}

/** This connection as Spectra keeps it, live. */
function useGrant() {
  const grantId = viewer()?.grantId;
  const asked = useMemo(() => {
    const queries: Parameters<typeof useQueries>[0] = {};
    if (grantId) queries.grant = { query: api.assistantGrants.current, args: { grantId: grantId as Id<"assistantGrants"> } };
    return queries;
  }, [grantId]);
  return useQueries(asked).grant as { setUp: "due" | "open" | "over" } | Error | undefined;
}

/** What a page may hand to the chat it stands beside. */
function Beside({ children }: { children: ReactNode }) {
  const grant = useGrant();
  const skip = useMutation(api.assistantGrants.skipSetUp);
  const setUp = grant && !(grant instanceof Error) ? grant.setUp : "over";
  const chat = useMemo(() => {
    const who = viewer();
    return who ? { assistantName: who.assistantName, setUp, say: (text: string) => void sayInChat(text), skipSetUp: () => void skip({ grantId: who.grantId as Id<"assistantGrants"> }).catch(() => undefined) } : null;
  }, [setUp, skip]);
  // There is no island here: what a page would write in it goes to the chat, and every thread is on the chat page.
  useEffect(() => {
    const composed = spectraBus.on("island.compose", (given) => {
      const passed = passedOn(given);
      if (!passed) return;
      if ("say" in passed) return void sayInChat(passed.say);
      if ("note" in passed && assistantSees()) {
        void tellQuietly(passed.note);
        toast.message(`${viewer()?.assistantName ?? "The chat"} has it. Ask your question in the chat.`);
        return;
      }
      toast.message("Ask in the chat beside this.");
    });
    const threads = spectraBus.on("threads.open", ({ query }) => {
      if (pathNow() === "/home") return;
      askForThreads(query);
      go("/home");
    });
    return () => {
      composed();
      threads();
    };
  }, []);
  return <ChatBesideProvider value={chat}>{children}</ChatBesideProvider>;
}

/** Where something new is kept. What the app learns from Spectra for desktop, this page asks Spectra for. */
function NewWorkHome() {
  const settings = useQuery(api.deviceWorks.settings, {});
  const looking = viewer()?.looking;
  useEffect(() => {
    // Nothing is made over a connection that only reads, so there is nothing to ask first.
    if (looking || settings) publishDeviceState({ storage: looking ? "cloud" : settings!.storage, storageKnown: true });
  }, [looking, settings]);
  return <WorkHomeQuestion />;
}

/** Follows the connection, and lets the host and its assistant know what is open. */
function Connected() {
  const grant = useGrant();
  useEffect(() => {
    if (grant instanceof Error && /ASSISTANT_GRANT/.test(grant.message)) endView("This connection was ended in Spectra. Connect again from the chat to go on.");
  }, [grant]);

  // Beside a page, what is open there is what the person is looking at; an artifact or a thread of its own stays the one.
  const front = usePanes((state) => {
    const main = state.main.find((tab) => tab.id === state.mainActive);
    return (main?.kind === "page" && !state.sideTucked && frontBeside(state, state.page)) || main;
  });
  const { kind, ref, title } = front ?? {};
  const set = useLibrarySets(({ sets, front: shown }) => sets.find((entry) => entry.id === shown));
  const work = useOpenWork((state) => state.front);
  const onOverview = useOpenWork((state) => Boolean(state.front && state.overview[state.front.id]));
  const tiled = useSpectraContextStore(useShallow((state) => state.tileArtifactIds.flatMap((id) => state.openObjects.find((row) => row.type === "artifact" && row.id === id) ?? [])));
  useEffect(() => {
    // A work's own page covers what is tiled behind it.
    const seen = onOverview ? [] : tiled;
    if (set && (work || seen.length)) {
      document.title = work?.title ?? set.label;
      tellAssistant({ kind: "set", work, artifacts: seen });
      return;
    }
    if (!kind || !ref || !title || !isNamed({ kind, title })) return;
    document.title = title;
    tellAssistant({ kind, ref, title });
  }, [kind, onOverview, ref, set, tiled, title, work]);

  useEffect(() => {
    const keep = () => keepPlace({ at: `${pathNow()}${searchNow()}` });
    keep();
    return listen(keep);
  }, []);
  return null;
}
