"use client";

import { useState, type CSSProperties } from "react";
import { useMutation } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { useQuery } from "../data/use-kept-query";
import { useAuthedArgs } from "../data/use-authed-args";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/icons";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { spectraBus } from "../events";
import { reach } from "../onboarding/first-run";
import { somethingNew } from "../proposals/look-ahead";

/*
 * Passport, finished (08). Before Memory writes what a passport brought, the
 * person reads it here, topic by topic: a line can be changed or taken out,
 * then everything is saved at once with one receipt and one Undo. And the
 * reverse: what Spectra knows, as one block to paste into another AI.
 */

type DraftChange = {
  file: "about" | "preferences" | "topic";
  slug?: string;
  title?: string;
  add?: string;
  find?: string;
  replace?: string;
  rewrite?: string;
  remove?: boolean;
};
type Draft = { draftId: Id<"passportDrafts">; app: string; createdAt: number; changes: DraftChange[]; titles: Record<string, string> };

const lineText = (change: DraftChange) => change.rewrite ?? change.replace ?? change.add ?? "";
const changesSomething = (change: DraftChange) => change.add !== undefined || change.replace !== undefined || change.rewrite !== undefined;

function groupName(change: DraftChange, titles: Record<string, string>) {
  if (change.file === "about") return "About you";
  if (change.file === "preferences") return "How you like help";
  return change.title ?? (change.slug ? titles[change.slug] : undefined) ?? change.slug ?? "A topic";
}

/** The draft, grouped by where each line goes, in the order Memory wrote it. */
function groups(draft: Draft) {
  const out: { name: string; lines: { change: DraftChange; index: number }[] }[] = [];
  draft.changes.forEach((change, index) => {
    const name = groupName(change, draft.titles);
    const group = out.find((entry) => entry.name === name) ?? out[out.push({ name, lines: [] }) - 1]!;
    group.lines.push({ change, index });
  });
  return out;
}

/** The notes waiting to be checked, if any. */
export const usePassportDraft = () => useQuery(api.spectraMemory.draft, useAuthedArgs({}, "account")) as Draft | null | undefined;

export function PassportDraft() {
  const draft = usePassportDraft();
  const edit = useMutation(api.spectraMemory.editDraft);
  const save = useMutation(api.spectraMemory.saveDraft);
  const undo = useMutation(api.spectraMemory.undoDraft);
  const discard = useMutation(api.spectraMemory.discardDraft);
  const [editing, setEditing] = useState<{ index: number; text: string } | null>(null);
  const [stamping, setStamping] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!draft) return null;
  const notes = draft.changes.filter(changesSomething).length;

  const saveAll = async () => {
    setBusy(true);
    try {
      const { saved, failed } = await save({ draftId: draft.draftId });
      // The notes above are read again.
      spectraBus.emit("memory.changed", {});
      setStamping(true);
      window.setTimeout(() => setStamping(false), 900);
      reach("passport_stamped");
      if (saved) somethingNew("memory");
      const words = `Saved ${saved} ${saved === 1 ? "note" : "notes"}${failed ? `, ${failed} couldn't be saved` : ""}`;
      toast.success(words, {
        duration: 10_000,
        action: {
          label: "Undo",
          onClick: () => void undo({ draftId: draft.draftId }).then(() => {
            spectraBus.emit("memory.changed", {});
            toast("Passport notes taken back");
          }).catch(() => toast.error("That save can't be undone now.")),
        },
      });
    } catch (error) {
      toast.error(error instanceof Error && error.message.includes("MEMORY_OFF") ? "Memory is turned off in Settings." : "The notes couldn't be saved. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const commit = (index: number, text: string) => {
    setEditing(null);
    void edit({ draftId: draft.draftId, index, text }).catch(() => toast.error("That line couldn't be changed."));
  };

  return (
    <section className="passport-draft" data-stamping={stamping || undefined} aria-labelledby="passport-draft-title">
      <header className="passport-draft-head">
        <Icon name="memory" size={20} className="passport-draft-seal" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 id="passport-draft-title">From {draft.app}, to check before saving</h2>
          <p>
            {notes} {notes === 1 ? "note" : "notes"}. Change or take out anything, then save them all at once.
          </p>
        </div>
      </header>
      <div className="passport-draft-groups">
        {groups(draft).map((group, at) => (
          <div key={group.name} className="passport-draft-group" style={{ "--group-i": at } as CSSProperties}>
            <h3>{group.name}</h3>
            <ul>
              {group.lines.map(({ change, index }) => (
                <li key={index} className="passport-draft-line" data-remove={change.remove || undefined}>
                  {editing?.index === index ? (
                    <Textarea
                      autoFocus
                      className="passport-draft-edit"
                      aria-label="Change this note"
                      value={editing.text}
                      onChange={(event) => setEditing({ index, text: event.target.value })}
                      onBlur={() => commit(index, editing.text)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") setEditing(null);
                        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) commit(index, editing.text);
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className="passport-draft-text"
                      disabled={!changesSomething(change)}
                      onClick={() => setEditing({ index, text: lineText(change) })}
                      aria-label={`Change: ${lineText(change) || change.find || "this note"}`}
                    >
                      {change.remove ? <span className="passport-draft-forget">Forget</span> : null}
                      {lineText(change) || change.find || "Clears this topic"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="passport-draft-drop"
                    aria-label="Take this line out"
                    onClick={() => void edit({ draftId: draft.draftId, index, remove: true }).catch(() => toast.error("That line couldn't be taken out."))}
                  >
                    <Icon name="close" size={13} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <footer className="passport-draft-foot">
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => void discard({ draftId: draft.draftId })}>
          Don&apos;t save any
        </Button>
        <Button variant="primary" size="sm" disabled={busy || !draft.changes.length} onClick={() => void saveAll()}>
          {busy ? "Saving" : `Save ${notes} ${notes === 1 ? "note" : "notes"}`}
        </Button>
      </footer>
      <span className="passport-draft-stamp" aria-hidden>
        Saved
      </span>
    </section>
  );
}
