"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { WorkingMark } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { PROVIDER_LABEL, updateProgram, type ProgramUpdate } from "./use-agent-runtime";

/*
 * The version of Codex or Claude Code on that computer, and its update.
 * Spectra for desktop updates them by itself while nothing runs; this says when
 * there is something newer, when that didn't work and why, and lets the person
 * press Update instead of waiting.
 */

/** What there is to say of it, in one line. */
export function updateLine({ is, version, newest, why }: ProgramUpdate) {
  const here = version ? `Version ${version}` : "";
  const to = newest ? ` to ${newest}` : "";
  if (is === "updating") return `Updating${to}…`;
  if (is === "waiting") return `Updates${to} as soon as its work is done.`;
  if (is === "failed") return `${here}. The update${to} didn't work. ${why ?? ""}`.trim();
  if (is === "behind" && newest) return `${here}. ${newest} is out, and comes by itself when nothing is running.`;
  return here;
}

/** Update was pressed. It goes on by itself on that computer. */
export async function pressUpdate(provider: "codex" | "claude") {
  if (!(await updateProgram(provider))) toast.warning("That computer isn't answering. Check that Spectra for desktop is open there.");
}

/** The same where there is only room for a word. */
export function updateWord(update: ProgramUpdate | undefined) {
  if (update?.is === "updating" || update?.is === "waiting") return { word: "Updating…", said: "being updated" };
  return update?.can && (update.is === "behind" || update.is === "failed") ? { word: "Update", said: "has an update" } : undefined;
}

export function ProgramUpdateRow({ provider, update }: { provider: "codex" | "claude"; update: ProgramUpdate | undefined }) {
  const [asking, setAsking] = useState(false);
  if (!update?.version) return null;
  const going = update.is === "updating" || update.is === "waiting";
  const offers = update.can && (update.is === "behind" || update.is === "failed");
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-micro text-[var(--text-secondary)]" data-program-update={update.is}>
      <p role={going || update.is === "failed" ? "status" : undefined} className="flex min-w-0 flex-1 basis-48 items-center gap-2 [overflow-wrap:anywhere]">
        {going ? <WorkingMark /> : null}
        {updateLine(update)}
      </p>
      {offers ? (
        <Button
          size="sm"
          variant="secondary"
          disabled={asking}
          aria-label={`Update ${PROVIDER_LABEL[provider]}`}
          onClick={() => {
            setAsking(true);
            void pressUpdate(provider).finally(() => setAsking(false));
          }}
        >
          {update.is === "failed" ? "Try again" : "Update"}
        </Button>
      ) : null}
    </div>
  );
}
