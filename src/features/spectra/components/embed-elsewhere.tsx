"use client";

import { useMutation } from "convex/react";
import { useEffect, useMemo, useState } from "react";
import { Loader2, Plus } from "@/components/icons/glyph-icons";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { SearchField } from "@/components/ui/search-field";
import { GhostLines } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { describeFailure } from "@/components/ui/truthful-state";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { EmbedShown } from "../../../../shared/embed-sections";
import { presentArtifact } from "../artifacts/presentation";
import { createKeptWork } from "../bridge/device-works";
import { getSpectraArtifact, getSpectraArtifacts, type SpectraArtifact } from "../data/api";
import { spectraBus } from "../events";
import { rankEmbedCandidates } from "./embed-candidates";
import { EmbedShowChooser, hasChoice } from "./embed-show-chooser";
import { embedInto } from "./pending-embeds";
import { HOLDS_EMBEDS } from "./use-add-reference";
import { useFindableArtifacts } from "./use-findable-artifacts";
import { workCardStyle } from "./work-card";

const NONE: SpectraArtifact[] = [];

/** Where an artifact can be shown: the documents, boards and slides this person may write in. */
export function embedHosts(artifacts: readonly SpectraArtifact[], sourceId: string, query: string) {
  return rankEmbedCandidates({
    artifacts: artifacts.filter((artifact) => HOLDS_EMBEDS.has(artifact.blueprintKey) && artifact.accessLevel !== "read" && artifact.compatibilityProfile !== "strict-native"),
    containerId: sourceId,
    query,
  });
}

/**
 * "Show in another artifact", from the artifact's own menu: what of it, then
 * where. The page it goes into opens beside, at the place it stands.
 */
export function EmbedElsewhereMount() {
  const [source, setSource] = useState<SpectraArtifact | null>(null);
  const [shown, setShown] = useState<EmbedShown | null>(null);
  const [hosts, setHosts] = useState<SpectraArtifact[] | null>(null);
  const [query, setQuery] = useState("");
  const [making, setMaking] = useState(false);
  const createWork = useMutation(api.spectraArtifacts.create);

  useEffect(() => spectraBus.handle("reference.showElsewhere", async ({ artifactId }) => {
    setShown(null);
    setQuery("");
    setHosts(null);
    const [{ artifact }, all] = await Promise.all([getSpectraArtifact(artifactId), getSpectraArtifacts().catch(() => null)]);
    if (!artifact) throw new Error("That artifact couldn't be opened.");
    setHosts(all?.artifacts ?? []);
    setSource(artifact);
    if (!hasChoice(artifact)) setShown({ show: "one", sections: [] });
    return { status: "completed", message: "Choose where to show it." };
  }), []);

  const findable = useFindableArtifacts(hosts ?? NONE, query);
  const found = useMemo(() => (source && hosts ? embedHosts(findable, source._id, query) : []), [findable, hosts, query, source]);
  const close = () => { if (!making) setSource(null); };

  function put(hostId: string) {
    if (!source || !shown) return;
    embedInto(hostId, [{ artifactId: source._id, shown }]);
    setSource(null);
  }
  async function inNewDocument() {
    if (!source) return;
    setMaking(true);
    try {
      const args = { blueprintKey: "document" as const, title: source.title || "Untitled" };
      const made = await createKeptWork(args, (home) => createWork({ ...args, source: "manual", besideArtifactId: source._id as Id<"spectraArtifacts">, ...home }));
      put(String(made.artifactId));
    } catch (error) {
      toast.error(describeFailure(error, { fallback: "The document could not be made." }).message);
    } finally {
      setMaking(false);
    }
  }

  return (
    <Dialog open={Boolean(source)} onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent className="embed-show-dialog">
        <DialogTitle className={shown ? "embed-elsewhere-title" : "sr-only"}>Show {source?.title || "it"} in</DialogTitle>
        <DialogDescription className="sr-only">It stays live there: when the artifact changes, so does what shows.</DialogDescription>
        {!source ? null : !shown ? (
          <EmbedShowChooser work={source} action="Choose where" onEmbed={setShown} />
        ) : (
          <div className="embed-elsewhere">
            <SearchField label="Where to show it" value={query} onChange={setQuery} placeholder="Find a document, slides or a board" autoFocus />
            <ul className="inline-reference-results" aria-label="Where to show it">
              <li>
                <button type="button" disabled={making} onClick={() => void inNewDocument()}>
                  <span className="inline-reference-icon">{making ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}</span>
                  <span className="inline-reference-name">A new document</span>
                </button>
              </li>
              {found.map((host) => {
                const meta = presentArtifact(host);
                const Icon = meta.icon;
                return (
                  <li key={host._id} style={workCardStyle(host.blueprintKey)}>
                    <button type="button" disabled={making} onClick={() => put(host._id)}>
                      <span className="inline-reference-icon"><Icon className="size-3.5" /></span>
                      <span className="inline-reference-name">{host.title || "Untitled"}</span>
                      <span className="inline-reference-kind">{meta.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {hosts === null ? <GhostLines className="p-3" /> : query && !found.length ? <p className="inline-reference-none">Nothing matches. Try other words.</p> : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
