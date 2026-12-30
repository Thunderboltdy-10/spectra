"use client";

import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { ArrowUpRight, Layers, Pencil } from "@/components/icons/glyph-icons";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { GhostLines } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { describeFailure } from "@/components/ui/truthful-state";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { embedShown, type EmbedShown } from "../../../../shared/embed-sections";
import { presentWork } from "../artifacts/presentation";
import { useBridgeAvailability } from "../bridge/availability";
import { sealedBrowser } from "../devices/this-mac";
import { keptOnComputerWords } from "./kept-on-words";
import type { SpectraArtifact, SpectraArtifactEmbed } from "../data/api";
import { useQuery } from "../data/use-kept-query";
import { spectraBus } from "../events";
import { embeddedFileKind } from "../files/file-kind";
import { linkedWorkId } from "../files/slide-embeds";
import { EMBEDDED } from "../presentation/embed-object";
import { EmbedFace } from "./artifact-embed-faces";
import { DEEPEST_EMBED, EmbedDepth } from "./embed-depth";
import { EmbedShowChooser, hasChoice, pretendEmbed } from "./embed-show-chooser";
import { useStudioContextItems } from "./studio-context-menu";
import { useEmbedContent, useWorkContent } from "./use-embed-content";
import { useEmbedFromDevice } from "./use-embed-from-device";
import { useOwnWidth } from "./use-own-width";
import { workCardStyle } from "./work-card";

/*
 * An embed where its place gives it a box: on a slide, and on a board drawn
 * inside something else. The real thing, drawn at the box's own size in the
 * page's units and scaled with the page, so it looks the same on a thumbnail,
 * in the studio and on a projector.
 */

export type EmbedLife =
  /** A thumbnail: looks right, does nothing, starts nothing. */
  | "still"
  /** Presenting and reading: usable at once. */
  | "alive"
  /** On the page being edited: a box to move first, used after a double-click. */
  | "edit";

/** Smaller than this it can't be read, so what is longer scrolls instead. */
const SMALLEST = 0.6;

const without = (state: SpectraArtifactEmbed["state"]) => ({ embedId: "", state, mode: "compact", interaction: "read", versionPolicy: "live" }) as unknown as SpectraArtifactEmbed;
const NOWHERE = without("removed");
const UNREAD = without("no_access");

/** Why nothing of it shows, in one plain line. */
function reasonOf(embed: SpectraArtifactEmbed) {
  switch (embed.state) {
    case "no_access": return "It can't be read here. It may have been deleted, or not be shared with you.";
    case "deleted": return "This artifact was deleted.";
    case "version_unavailable": return "The saved version it shows is missing.";
    case "removed": return "This place isn't connected to an artifact any more.";
    default: return null;
  }
}

/** Fills the box by itself, whatever its shape, so it is never made smaller to fit. */
function fills(type: string, shown: EmbedShown, file: string | null) {
  return Boolean(shown.chart) || type === "code" || file === "image";
}

function Fitted({ width, height, fill, children }: { width: number; height: number; fill: boolean; children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null);
  const [tall, setTall] = useState(0);
  useLayoutEffect(() => {
    const element = inner.current;
    if (!element || fill) return;
    const measure = () => setTall(element.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [fill]);
  if (fill) return <div className="embed-box-fitted" data-fill="" style={{ width, height }}>{children}</div>;
  const scale = tall > height ? Math.max(SMALLEST, height / tall) : 1;
  return (
    <div className="embed-box-fitted" style={{ width, height }}>
      <div style={{ height: tall ? Math.max(tall * scale, 0) : undefined, marginBlock: tall * scale < height ? "auto" : undefined }}>
        <div ref={inner} style={{ width, transform: scale < 1 ? `scale(${scale})` : undefined, transformOrigin: "50% 0" }}>{children}</div>
      </div>
    </div>
  );
}

type Place = {
  /** The box, in the page's own units. */
  width: number;
  height: number;
  life: EmbedLife;
  /** It is the one chosen on the page, so it can be used until something else is. */
  selected?: boolean;
  /** What to call it before it is read, or when it can't be. */
  label?: string;
};

/** Everything after the record is known: reads the work and draws it. */
function Boxed({ embed: reference, width, height, life, selected, label, canChoose }: Place & { embed: SpectraArtifactEmbed; canChoose: boolean }) {
  const { embed, reading } = useEmbedFromDevice(reference);
  const availability = useBridgeAvailability();
  const content = useEmbedContent(embed);
  const depth = useContext(EmbedDepth);
  const [frame, room] = useOwnWidth();
  const [using, setUsing] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const update = useMutation(api.artifactEmbeds.update);
  useEffect(() => { if (!selected) setUsing(false); }, [selected]);

  const source = embed.source;
  const type = source?.blueprintKey ?? "";
  const shown = embedShown(embed.displayPreferences);
  const file = type === "resource" ? embeddedFileKind(source?.title ?? "", source?.nativeFormat) : null;
  const meta = source ? presentWork(source.blueprintKey, source.title, source.nativeFormat) : null;
  const kept = embed.keptOn && !reading ? keptOnComputerWords(meta?.label ?? "artifact", embed.keptOn, availability, sealedBrowser()) : null;
  const reason = reasonOf(embed) ?? (kept ? `${kept.title}. ${kept.how}` : null);
  const Icon = meta?.icon;
  const open = () => source && void spectraBus.command("work.open", { workId: source.artifactId, surface: "panel" });
  const choose = canChoose && life === "edit" && !reason && source && hasChoice(source);

  useStudioContextItems(({ target }) => {
    if (life !== "edit" || !source || target.closest("[data-embed-box]") !== frame.current) return null;
    return [[
      { key: "embed-use", label: "Use it here", icon: Pencil, hint: "Double-click", onSelect: () => setUsing(true) },
      ...(choose ? [{ key: "embed-show", label: "Choose what shows here", icon: Layers, onSelect: () => setChoosing(true) }] : []),
      { key: "embed-open", label: "Open", icon: ArrowUpRight, onSelect: open },
    ]];
  });

  // A visual isn't started for a thumbnail, and an embed deep inside others is named.
  const named = depth >= DEEPEST_EMBED || (life === "still" && type === "code");
  const alive = life === "alive" || using;
  const stop = using ? (event: { stopPropagation: () => void }) => event.stopPropagation() : undefined;
  return (
    <div
      ref={frame}
      data-embed-box=""
      data-using={using || undefined}
      data-bare={shown.chart || type === "code" || file || type === "presentation" ? "" : undefined}
      className="embed-box"
      style={source ? workCardStyle(source.blueprintKey, null, source.title, source.nativeFormat) : undefined}
      onDoubleClick={life === "edit" && !reason ? (event) => { event.stopPropagation(); setUsing(true); } : undefined}
      onPointerDown={stop}
      onClick={stop}
      onKeyDown={using ? (event) => { event.stopPropagation(); if (event.key === "Escape") setUsing(false); } : undefined}
    >
      {reason || named ? (
        <p className="embed-box-said">
          {Icon ? <Icon className="size-4" aria-hidden /> : null}
          {/* Older slides hold its name as their label: not for someone who can't open it. */}
          <strong>{source?.title || (embed.state !== "no_access" && label) || EMBEDDED}</strong>
          {reason ? <span>{reason}</span> : null}
        </p>
      ) : reading || !room ? (
        <GhostLines className="p-4" />
      ) : (
        <div className="embed-box-page" style={{ width, height, transform: `scale(${room / width})` }} inert={!alive}>
          <EmbedDepth.Provider value={depth + 1}>
            <Fitted width={width} height={height} fill={fills(type, shown, file)}>
              <EmbedFace embed={embed} content={content} fill />
            </Fitted>
          </EmbedDepth.Provider>
        </div>
      )}
      {choose ? (
        <Dialog open={choosing} onOpenChange={setChoosing}>
          <DialogContent className="embed-show-dialog">
            <DialogTitle className="sr-only">Choose what shows here</DialogTitle>
            <DialogDescription className="sr-only">Pick the part of {source.title} this place shows.</DialogDescription>
            <EmbedShowChooser
              work={{ _id: source.artifactId, blueprintKey: source.blueprintKey, title: source.title, updatedAt: source.updatedAt ?? 0, nativeFormat: source.nativeFormat }}
              initial={shown}
              action="Show this"
              onEmbed={(next) => {
                setChoosing(false);
                void update({ embedId: embed.embedId as Id<"artifactEmbeds">, shown: next }).catch((error) =>
                  toast.error(describeFailure(error, { fallback: "What this embed shows could not be changed." }).message));
              }}
            />
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

function Recorded({ embedId, ...place }: Place & { embedId: string }) {
  const found = useQuery(api.artifactEmbeds.getProjection, { embedId: embedId as Id<"artifactEmbeds"> }) as SpectraArtifactEmbed | null | undefined;
  const restore = useMutation(api.artifactEmbeds.restore);
  // Deleting it from the page let go of its record; it is on the page again, so an undo brought it back.
  const back = place.life === "edit" && found?.state === "removed" && found.canConfigure;
  useEffect(() => {
    if (!back) return;
    // A moment later, so a page somebody else is deleting it from has caught up.
    const timer = window.setTimeout(() => void restore({ embedId: embedId as Id<"artifactEmbeds"> }).catch(() => undefined), 1_500);
    return () => window.clearTimeout(timer);
  }, [back, embedId, restore]);
  if (found === undefined) return <div className="embed-box"><GhostLines className="p-4" /></div>;
  return <Boxed embed={found ?? NOWHERE} canChoose={Boolean(found?.canConfigure)} {...place} />;
}

const WHOLE: EmbedShown = { show: "one", sections: [] };

/** One that only names its work (an older deck, or one an assistant linked): the whole of it. */
function Linked({ workId, work, ...place }: Place & { workId: string; work?: SpectraArtifact }) {
  const content = useWorkContent(work ?? { _id: workId, updatedAt: 0 });
  const embed = useMemo(() => work && content ? pretendEmbed(work, WHOLE, content) : UNREAD, [content, work]);
  if (content === null) return <div className="embed-box"><GhostLines className="p-4" /></div>;
  return <Boxed embed={embed} canChoose={false} {...place} />;
}

/** The embed a slide holds, by its record or by the work it links to. */
export default function EmbedInBox({ embedId, artifacts = [], ...place }: Place & { embedId: string; artifacts?: readonly SpectraArtifact[] }) {
  const workId = linkedWorkId(embedId);
  return workId
    ? <Linked workId={workId} work={artifacts.find((artifact) => artifact._id === workId)} {...place} />
    : <Recorded embedId={embedId} {...place} />;
}
