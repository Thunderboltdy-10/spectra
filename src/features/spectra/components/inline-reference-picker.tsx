"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { layerRoot } from "@/components/ui/layer-root";
import { motion } from "framer-motion";
import { ChevronRight, FileQuestion, Loader2, Search } from "@/components/icons/glyph-icons";
import { describeFailure } from "@/components/ui/truthful-state";
import { toast } from "@/components/ui/toast";
import { GhostLines } from "@/components/ui/skeleton";
import { getSpectraArtifact, type SpectraArtifact } from "../data/api";
import type { ArtifactTypeKey } from "../artifacts/types";
import type { CompatibilityProfile } from "../commands/types";
import { presentArtifact } from "../artifacts/presentation";
import { workCardStyle } from "./work-card";
import { rankEmbedCandidates } from "./embed-candidates";
import { useAddReference } from "./use-add-reference";
import { useFindableArtifacts } from "./use-findable-artifacts";
import { EmbedShowChooser, hasChoice } from "./embed-show-chooser";
import type { EmbedShown } from "../../../../shared/embed-sections";
import { useRelated, useSemanticSearch } from "../semantic/use-semantic";
import type { SemanticAnchor } from "../../../../shared/semantic-types";
import { useSpectraMotion } from "../motion/motion-level";
import { transitionFor } from "../motion/grammar";

const SHOWN = 8;
const WIDTH = 380;
/** Room for the live picture beside what there is to choose. */
const WIDTH_CHOOSING = 640;
const GAP = 8;

/** A search or related hit names its work by the anchor; other kinds never match a work id. */
function workIdOf(result: { itemId: string; anchor: SemanticAnchor }) {
  return result.anchor.kind === "artifact" ? result.anchor.artifactId : result.itemId;
}

/**
 * Showing an artifact in a page, in two steps: a small search at the caret
 * (related and recent first, then what the words find), and then, for one with
 * parts, what of it stands here, beside a live picture of it. Enter twice shows
 * it whole. One with nothing to choose goes in at once.
 */
export function InlineReferencePicker({
  at,
  stackOnto,
  containerId,
  containerWorkType,
  compatibilityProfile,
  artifacts,
  initialId,
  place: dropped,
  onDismiss,
  onClose,
}: {
  at: { x: number; y: number };
  /** Lay the chosen work on this embed's card as a tab, rather than as a card of its own. */
  stackOnto?: string;
  containerId: string;
  containerWorkType?: ArtifactTypeKey;
  compatibilityProfile?: CompatibilityProfile;
  artifacts: SpectraArtifact[];
  /** Already chosen: on to what of it to show, or straight in when it only shows whole. */
  initialId?: string;
  /** Goes there, not where the caret is. */
  place?: { x: number; y: number };
  /** Left without choosing, with the words typed to find it; null when they were taken back too. */
  onDismiss?: (typed: string | null) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [adding, setAdding] = useState<string | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number }>({ left: at.x, top: at.y + GAP });
  const [parts, setParts] = useState<SpectraArtifact | null>(() => artifacts.find((artifact) => artifact._id === initialId && hasChoice(artifact)) ?? null);
  const [finding, setFinding] = useState(Boolean(initialId) && !parts);
  const placed = useRef(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const motionLevel = useSpectraMotion();
  const addReference = useAddReference({ containerId, containerWorkType, compatibilityProfile });
  const semantic = useSemanticSearch(query, { kinds: ["artifact"], limit: 20, openItemIds: [containerId] });
  const related = useRelated(containerId, { limit: 12 });
  const findable = useFindableArtifacts(artifacts, query, semantic.results);
  const candidates = useMemo(
    () =>
      rankEmbedCandidates({
        artifacts: findable,
        containerId,
        query,
        searchIds: semantic.results.map(workIdOf),
        relatedIds: related.results.map(workIdOf),
      }).slice(0, SHOWN),
    [findable, containerId, query, semantic.results, related.results],
  );
  const searching = semantic.status === "loading" && candidates.length === 0;

  // Below the caret when it fits, above it when it does not; always on screen.
  useLayoutEffect(() => {
    const height = rootRef.current?.offsetHeight ?? 320;
    const wide = rootRef.current?.offsetWidth ?? WIDTH;
    const left = Math.max(12, Math.min(at.x - 18, window.innerWidth - wide - 12));
    const below = at.y + GAP;
    const top = below + height > window.innerHeight - 12 ? Math.max(12, at.y - 28 - GAP - height) : below;
    setPlace({ left, top });
  }, [at.x, at.y, candidates.length, finding, parts]);

  useEffect(() => setActive(0), [query]);

  const arrived = useRef((_source: SpectraArtifact) => undefined as void);
  arrived.current = (source) => {
    if (hasChoice(source)) {
      setParts(source);
      setFinding(false);
    } else if (!placed.current) {
      placed.current = true;
      void choose(source).then((done) => { if (!done) onClose(); });
    }
  };

  // One that isn't among those already read (someone else's, just shared) is read now.
  const known = finding ? artifacts.find((artifact) => artifact._id === initialId) : undefined;
  useEffect(() => {
    if (!finding || !initialId || placed.current) return;
    if (known) return arrived.current(known);
    let live = true;
    getSpectraArtifact(initialId)
      .then(({ artifact }) => { if (live && artifact) arrived.current(artifact); else if (live) setFinding(false); })
      .catch(() => {
        if (!live) return;
        toast.error("That artifact couldn't be opened. It may have been deleted, or not be shared with you.");
        setFinding(false);
      });
    return () => { live = false; };
  }, [finding, initialId, known]);

  const dismiss = useRef((_typed?: null) => undefined as void);
  dismiss.current = (typed) => {
    if (adding) return;
    onDismiss?.(typed === null ? null : query);
    onClose();
  };

  useEffect(() => {
    const away = (event: PointerEvent) => {
      const target = event.target as Element;
      // A suggestion list or a menu opened from here lies outside it.
      if (rootRef.current?.contains(target) || target.closest("[role='listbox'], [role='menu']")) return;
      dismiss.current();
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, []);

  async function choose(source: SpectraArtifact | undefined, shown?: EmbedShown) {
    if (!source || adding) return false;
    setAdding(source._id);
    try {
      await addReference(source, { stackOnto, shown, at: dropped });
      onClose();
      return true;
    } catch (error) {
      toast.error(describeFailure(error, { fallback: "Could not embed this artifact." }).message);
      setAdding(null);
      return false;
    }
  }

  /** On to what of it to show, or straight in when it only shows whole. */
  function pick(source: SpectraArtifact | undefined) {
    if (source && hasChoice(source)) setParts(source);
    else void choose(source);
  }

  return createPortal(
    <motion.div
      ref={rootRef}
      role="dialog"
      aria-label="Embed an artifact"
      className="inline-reference-picker"
      style={{ left: place.left, top: place.top, width: parts ? WIDTH_CHOOSING : WIDTH }}
      initial={motionLevel.disabled ? false : { opacity: 0, y: -4, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={motionLevel.disabled ? undefined : transitionFor("reveal", motionLevel.level)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          if (parts && !initialId) setParts(null);
          else dismiss.current();
        } else if (parts) {
          return;
        } else if (event.key === "Backspace" && !query) {
          event.preventDefault();
          dismiss.current(null);
        } else if (event.key === "ArrowDown") {
          event.preventDefault();
          setActive((value) => Math.min(candidates.length - 1, value + 1));
        } else if (event.key === "ArrowUp") {
          event.preventDefault();
          setActive((value) => Math.max(0, value - 1));
        } else if (event.key === "Enter") {
          event.preventDefault();
          pick(candidates[active]);
        }
      }}
    >
      {parts ? (
        <EmbedShowChooser
          work={parts}
          busy={adding === parts._id}
          onBack={initialId ? undefined : () => setParts(null)}
          onEmbed={(shown) => void choose(parts, shown)}
        />
      ) : finding ? (
        <GhostLines className="p-4" />
      ) : (
      <>
      <label className="inline-reference-search">
        <Search className="size-4" aria-hidden />
        <input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Find an artifact to embed"
          aria-label="Find an artifact to embed"
          role="combobox"
          aria-expanded="true"
          aria-controls="inline-reference-results"
          aria-activedescendant={candidates[active] ? `inline-reference-${candidates[active]._id}` : undefined}
        />
      </label>
      <ul id="inline-reference-results" role="listbox" className="inline-reference-results">
        {candidates.map((artifact, index) => {
          const meta = presentArtifact(artifact);
          const Icon = meta?.icon ?? FileQuestion;
          return (
            <li
              key={artifact._id}
              id={`inline-reference-${artifact._id}`}
              role="option"
              aria-selected={index === active}
              data-active={index === active || undefined}
              style={workCardStyle(artifact.blueprintKey)}
              onPointerEnter={() => setActive(index)}
              onClick={() => pick(artifact)}
            >
              <span className="inline-reference-icon">
                {adding === artifact._id ? <Loader2 className="size-3.5 animate-spin" /> : <Icon className="size-3.5" />}
              </span>
              <span className="inline-reference-name">{artifact.title || "Untitled"}</span>
              <span className="inline-reference-kind">{meta?.label}</span>
              {hasChoice(artifact) ? <ChevronRight className="inline-reference-parts" aria-hidden /> : null}
            </li>
          );
        })}
        {candidates.length === 0 ? (
          <li className="inline-reference-none">{searching ? "Looking…" : "Nothing matches. Try other words."}</li>
        ) : null}
      </ul>
      </>
      )}
    </motion.div>,
    layerRoot(),
  );
}
