"use client";

import { useMutation } from "convex/react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { useAuthedArgs } from "../../data/use-authed-args";
import { useSideQuery } from "../../data/use-kept-query";
import { sentence, type CodeCard } from "./use-code";

/** Whether Spectra is named beside the person in commits and pull requests: for this project, and for all of them. */
export function AttributionDialog({ card, onClose }: { card: CodeCard; onClose: () => void }) {
  const settings = useSideQuery(api.github.attribution, useAuthedArgs({ artifactId: card.artifactId }));
  const setAll = useMutation(api.github.setAttribution);
  const setOne = useMutation(api.codeProjects.set);
  const failed = (error: unknown) => void toast.error("That couldn’t be changed", { description: sentence(error) });
  const everywhere = settings?.everywhere ?? true;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-[440px]">
        <DialogHeader>
          <DialogTitle>Commits and pull requests</DialogTitle>
          <DialogDescription>You are the author of every commit. Spectra can be named beside you as co-author, and at the end of a pull request. A project with a rule against it is never signed.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 text-ui">
          <label className="flex items-center justify-between gap-4">
            In {card.title}
            <Switch checked={everywhere && (settings?.here ?? true)} disabled={!settings || !everywhere} onCheckedChange={(on) => void setOne({ artifactId: card.artifactId as Id<"spectraArtifacts">, coauthor: on ? null : false }).catch(failed)} />
          </label>
          <label className="flex items-center justify-between gap-4">
            In all projects
            <Switch checked={everywhere} disabled={!settings} onCheckedChange={(on) => void setAll({ on }).catch(failed)} />
          </label>
        </div>
        <DialogFooter><Button variant="primary" onClick={onClose}>Done</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
