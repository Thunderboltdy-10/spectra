"use client";

import { useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Icon } from "@/components/icons";
import { presentNode } from "../artifacts/presentation";
import { useSpectraRouter } from "../hooks/use-spectra-router";
import type { SetWork } from "../panes/library-sets";
import { ArtifactFinder, type FoundArtifact } from "../semantic/artifact-finder";
import { continueWork, useOpenWork } from "./open-work";
import { useWorkUnitActions } from "./use-work-units";

/** Works on every page: the New work window, and the way to the Library when one is opened from elsewhere. */
export function WorkUnitsMount() {
  const asked = useOpenWork((state) => state.asked);
  const starting = useOpenWork((state) => state.starting);
  const pathname = usePathname();
  const router = useSpectraRouter();
  const there = /^\/(library|workspace)(\/|$)/.test(pathname);
  useEffect(() => {
    if (asked && !there) router.push("/library");
  }, [asked, router, there]);
  return starting ? <NewWork from={starting} onClose={() => useOpenWork.setState({ starting: null })} /> : null;
}

export const foundWork = ({ id, title, typeKey }: FoundArtifact): SetWork => ({ id, title, ...(typeKey ? { type: typeKey } : {}) });

/** A work from a goal: say it, and tick what belongs. Starting with nothing in it is fine. */
function NewWork({ from, onClose }: { from: { title?: string; artifacts: SetWork[] }; onClose: () => void }) {
  const { start } = useWorkUnitActions();
  const [title, setTitle] = useState(from.title ?? "");
  const [picked, setPicked] = useState<SetWork[]>(from.artifacts);
  const [busy, setBusy] = useState(false);
  const [key] = useState(() => crypto.randomUUID());
  const ids = useMemo(() => new Set(picked.map(({ id }) => id)), [picked]);
  const toggle = (work: SetWork) => setPicked((now) => (now.some(({ id }) => id === work.id) ? now.filter(({ id }) => id !== work.id) : [...now, work].slice(0, 24)));
  const begin = async () => {
    if (!title.trim() || busy) return;
    setBusy(true);
    const unit = await start({ title: title.trim().slice(0, 120), artifacts: picked }, key);
    setBusy(false);
    if (!unit) return;
    onClose();
    continueWork(unit.workUnitId, "overview");
  };
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="new-work" aria-describedby={undefined}>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void begin();
          }}
        >
          <DialogHeader>
            <DialogTitle>New work</DialogTitle>
          </DialogHeader>
          <input
            autoFocus
            value={title}
            maxLength={120}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="What are you trying to finish?"
            aria-label="What are you trying to finish?"
            className="new-work-title"
          />
          {picked.length ? (
            <ul className="unit-offer-list" aria-label="In this work">
              {picked.map((work) => {
                const look = presentNode(work.type, work.title);
                return (
                  <li key={work.id}>
                    <button type="button" className="unit-offer-item" aria-label={`Take out ${work.title}`} onClick={() => toggle(work)}>
                      <Icon name={look.glyph} size={15} style={{ color: look.color }} />
                      <span className="truncate">{work.title}</span>
                      <Icon name="close" size={12} />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </form>
        <ArtifactFinder
          quiet
          about={title}
          label="Add artifacts by name or by what they are about"
          picked={ids}
          onPick={(found) => toggle(foundWork(found))}
          onPickAll={(found) => setPicked((now) => [...now, ...found.filter(({ id }) => !ids.has(id)).map(foundWork)].slice(0, 24))}
        />
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!title.trim() || busy} onClick={() => void begin()}>
            Start
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
