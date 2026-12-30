"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";
import { toast } from "@/components/ui/toast";
import { describeFailure } from "@/components/ui/truthful-state";
import { normalizeCodeContent } from "../../code/model";
import { projectHref } from "../../code/projects/available";
import { getSpectraArtifactForDeepLink, type SpectraArtifact } from "../../data/api";
import { useSpectraRouter } from "../../hooks/use-spectra-router";
import { useTreeActions } from "../../organization/tree-client";
import { WorkbarMenuAction } from "../artifact-workbar";

/** What a project made from a visual begins with: its file, and nothing that says it is only to look at. */
export function projectFromVisual(content: unknown) {
  const code = normalizeCodeContent(content);
  return normalizeCodeContent({ ...code, visualisation: { ...code.visualisation, enabled: true, openMode: undefined } });
}

/** In a visual's menu: a code project that begins with it. The visual stays as it is. */
export function TurnIntoProject({ artifact }: { artifact: SpectraArtifact }) {
  const router = useSpectraRouter();
  const { createWorkHere } = useTreeActions();
  const [busy, setBusy] = useState(false);
  const turn = async () => {
    setBusy(true);
    try {
      const { artifact: whole } = await getSpectraArtifactForDeepLink(artifact._id);
      if (!whole) throw new Error("The visual can’t be read.");
      const made = await createWorkHere({ blueprintKey: "code", title: whole.title, summary: `Begun from the visual ${whole.title}`.slice(0, 200), content: projectFromVisual(whole.content), parentId: null });
      router.push(projectHref(String(made.artifactId)));
    } catch (error) {
      toast.error("The project wasn’t made", { description: describeFailure(error, { fallback: "Try again in a moment." }).message });
    }
    setBusy(false);
  };
  return (
    <WorkbarMenuAction disabled={busy} onSelect={() => void turn()}>
      <Icon name="code" size={16} /> Turn into a code project
    </WorkbarMenuAction>
  );
}
