"use client";

import { readyPart, readInSteps } from "../shell/ready-part";
import { StudioSplitPlaceholder } from "./artifact-studio-shell";

/** An open artifact, on every page that shows one. Read apart, since most pages open without it. */
export const ArtifactStudio = readyPart(() => import("./artifact-studio").then((module) => module.ArtifactStudio), () => <StudioSplitPlaceholder />);

/** What an artifact's editor stands on, in an order where each leaves less for the next. */
const GROUND = [
  () => import("../artifacts/registry"),
  () => import("../lenses/document-projection"),
  () => import("../editor/field-extensions"),
  () => import("../commands"),
];

/** Reads ahead what the next artifact will take. Opening one meanwhile reads the rest at once. */
export const readStudioAhead = () => readInSteps([...GROUND, () => ArtifactStudio.prepare(), () => prepareStudio()]);

/** Reads what opening an artifact of this kind takes, side by side and not one after another. */
export async function prepareStudio(blueprintKey = "document") {
  await ArtifactStudio.prepare();
  await import("./artifact-studio").then((module) => module.prepareEditor(blueprintKey)).catch(() => undefined);
}
