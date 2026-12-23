"use client";

import { readyPart } from "../shell/ready-part";
import { StudioSplitPlaceholder } from "./artifact-studio-shell";

/** An open artifact, on every page that shows one. Read apart, since most pages open without it. */
export const ArtifactStudio = readyPart(() => import("./artifact-studio").then((module) => module.ArtifactStudio), () => <StudioSplitPlaceholder />);

/** Reads what opening an artifact of this kind takes, side by side and not one after another. */
export async function prepareStudio(blueprintKey = "document") {
  await ArtifactStudio.prepare();
  await import("./artifact-studio").then((module) => module.prepareEditor(blueprintKey)).catch(() => undefined);
}
