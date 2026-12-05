"use client";

import { useEffect, useMemo, useState } from "react";
import { fetchMyClassCandidates, type ClassShelfCandidate } from "../components/class-shelf-picker";
import { selectSpectraManageBacClasses } from "../data/api";
import { sentenceOf } from "./school-model";

/*
 * Which classes sync: every class ManageBac lists for the student, ticked or
 * not on its tile in Classes. Ticks wait until Save, so several can change at
 * once. A class left out keeps what Spectra already has and brings in nothing
 * more; its workspace stays in the Library.
 */

type Candidates = { classes: ClassShelfCandidate[]; revision?: number };

export function useClassSelection(onNotice: (message: string) => void) {
  const [candidates, setCandidates] = useState<Candidates | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    void fetchMyClassCandidates()
      .then((result) => {
        if (!live) return;
        setCandidates({ classes: result.classes, revision: result.selectionRevision });
        setChosen(new Set(result.classes.filter((entry) => entry.selected).map((entry) => entry.recordId)));
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  const saved = useMemo(() => new Set((candidates?.classes ?? []).filter((entry) => entry.selected).map((entry) => entry.recordId)), [candidates]);
  const changed = chosen.size !== saved.size || [...chosen].some((id) => !saved.has(id));
  const known = useMemo(() => new Set((candidates?.classes ?? []).map((entry) => entry.recordId)), [candidates]);

  function toggle(recordId: string) {
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(recordId)) next.delete(recordId);
      else next.add(recordId);
      return next;
    });
  }

  function setAll(on: boolean) {
    setChosen(on ? new Set(known) : new Set());
  }

  async function save() {
    if (!candidates || typeof candidates.revision !== "number") return;
    setSaving(true);
    try {
      const result = await selectSpectraManageBacClasses({ recordIds: [...chosen], expectedRevision: candidates.revision, retention: "keep_in_spectra" });
      setCandidates({
        revision: result.selectionRevision,
        classes: candidates.classes.map((entry) => ({ ...entry, selected: result.selectedRecordIds.includes(entry.recordId) })),
      });
      setChosen(new Set(result.selectedRecordIds));
      const count = result.selectedRecordIds.length;
      onNotice(
        count === candidates.classes.length
          ? `All ${count} classes sync.`
          : `${count} of ${candidates.classes.length} classes sync. The others keep what's already here.`,
      );
    } catch (error) {
      onNotice(/SELECTION_CONFLICT/.test(String(error)) ? "Your classes changed elsewhere. Open Classes again, then choose." : sentenceOf(error, "That didn't save. Try again."));
    } finally {
      setSaving(false);
    }
  }

  return {
    candidates: candidates?.classes ?? null,
    ready: Boolean(candidates) && typeof candidates?.revision === "number",
    failed,
    chosen,
    known,
    changed,
    saving,
    toggle,
    setAll,
    undo: () => setChosen(saved),
    save,
  };
}
