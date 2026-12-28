import { thinkingHeading } from "../../../../shared/thinking";

/** A step caption as one line while it works: "Reading Physics progress…". */
export function workingLine(caption: string) {
  const clean = caption.replace(/\*/g, "").replace(/\s+/g, " ").trim().replace(/[\s.…:;,]+$/, "");
  return clean ? `${clean}…` : "Working…";
}

/** What a step is about right now: thinking goes by the heading it is under. */
export function doingNow(step: { kind?: string; title: string; summary?: string } | undefined) {
  if (!step) return undefined;
  return (step.kind === "thinking" && step.summary && thinkingHeading(step.summary)) || step.title;
}
