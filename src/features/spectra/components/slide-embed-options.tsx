"use client";

import { useMutation } from "convex/react";
import { useState } from "react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { embedSections, embedShown, sectionNoun, sheetGraph, type EmbedShown } from "../../../../shared/embed-sections";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { describeFailure } from "@/components/ui/truthful-state";
import type { SpectraArtifact, SpectraArtifactEmbed } from "../data/api";
import { useQuery } from "../data/use-kept-query";
import { spectraBus } from "../events";
import { slideEmbedObject } from "../presentation/embed-object";
import type { PresentationObject } from "../presentation/model";
import { EmbedShowChooser, hasChoice } from "./embed-show-chooser";
import { useAddReference } from "./use-add-reference";

/** What a place shows of its artifact, in a few words. */
export function shownWords(type: string, content: unknown, shown: EmbedShown) {
  if (shown.chart) return sheetGraph(content, shown.chart)?.name ?? "One graph";
  if (shown.range) return shown.range;
  if (shown.show === "section" && shown.sections.length === 1)
    return embedSections(type, content).find((section) => section.id === shown.sections[0])?.name ?? `One ${sectionNoun(type)}`;
  if (shown.show === "section" && shown.sections.length) return `${shown.sections.length} ${sectionNoun(type, true)}`;
  return "All of it";
}

/** The inspector's part for an artifact on a slide: which one, what of it, and the way to it. */
export function SlideEmbedOptions({ object, artifactId, artifacts, readOnly, onUpdate }: {
  object: PresentationObject;
  artifactId: string;
  artifacts: SpectraArtifact[];
  readOnly: boolean;
  onUpdate: (recipe: (object: PresentationObject) => void) => void;
}) {
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const held = (object.content as { embedId?: unknown } | null)?.embedId;
  const embedId = typeof held === "string" && held ? held : null;
  const embed = useQuery(api.artifactEmbeds.getProjection, embedId ? { embedId: embedId as Id<"artifactEmbeds"> } : "skip") as SpectraArtifactEmbed | null | undefined;
  const update = useMutation(api.artifactEmbeds.update);
  const addReference = useAddReference({ containerId: artifactId });
  const linked = object.sourceBinding?.artifactId;
  const work = artifacts.find((artifact) => artifact._id === (embed?.source?.artifactId ?? linked));
  if (!work) return null;
  const shown = embedShown(embed?.displayPreferences);

  async function show(next: EmbedShown) {
    setChoosing(false);
    setBusy(true);
    try {
      if (embedId) await update({ embedId: embedId as Id<"artifactEmbeds">, shown: next });
      else {
        // One that only named its artifact gets a place of its own to keep the choice in.
        await addReference(work!, {
          shown: next,
          containerRegionId: object.id,
          place: (reference) => onUpdate((candidate) => { candidate.content = slideEmbedObject(reference, undefined, candidate, 0).content; }),
        });
      }
    } catch (error) {
      toast.error(describeFailure(error, { fallback: "What this embed shows could not be changed." }).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="presentation-source-binding">
      <p className="slide-embed-shows"><strong>{work.title || "Untitled"}</strong><span>{shownWords(work.blueprintKey, embed?.source?.snapshot?.content, shown)}</span></p>
      <div className="flex flex-wrap gap-2">
        {hasChoice(work) ? <Button variant="secondary" size="sm" disabled={readOnly || busy || (Boolean(embedId) && !embed?.canConfigure)} onClick={() => setChoosing(true)}>Choose what shows</Button> : null}
        <Button variant="ghost" size="sm" onClick={() => void spectraBus.command("work.open", { workId: work._id, surface: "panel" })}>Open</Button>
      </div>
      <Dialog open={choosing} onOpenChange={setChoosing}>
        <DialogContent className="embed-show-dialog">
          <DialogTitle className="sr-only">Choose what shows here</DialogTitle>
          <DialogDescription className="sr-only">Pick the part of {work.title} this slide shows.</DialogDescription>
          <EmbedShowChooser work={work} initial={shown} action="Show this" onEmbed={(next) => void show(next)} />
        </DialogContent>
      </Dialog>
    </div>
  );
}
