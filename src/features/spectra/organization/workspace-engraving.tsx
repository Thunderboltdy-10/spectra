"use client";

import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { useAction } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { MOTIF_GROUPS, WORKSPACE_MOTIFS, motifOfName, type WorkspaceMotifKey } from "../../../../shared/workspace-motifs";
import { workspaceInk } from "./node-identity";
import { Engraving } from "./workspace-motif";

/*
 * How a workspace is given its looks: its own cover, with its name written
 * straight on it, and every engraving to choose from. One is always chosen:
 * left alone, the one the name says, which follows the name as it is typed.
 */

const ASK_AFTER_MS = 500;
/** The rosette of a workspace that has no id yet. */
const NEW_SEED = "new workspace";

export const coverInk = (color: string) => ({ "--class-ink": workspaceInk(color) }) as CSSProperties;

/** The engraving a name gets by itself: its words, or else what it means. */
export function useEngravingFor(name: string): WorkspaceMotifKey {
  const said = motifOfName(name);
  const [meant, setMeant] = useState<{ name: string; motif: WorkspaceMotifKey | null } | null>(null);
  const ask = useAction(api.workspaceMotifs.forName);
  const trimmed = name.trim();
  useEffect(() => {
    if (said || trimmed.length < 3) return;
    let current = true;
    const timer = window.setTimeout(() => {
      ask({ name: trimmed }).then(
        (motif) => current && setMeant({ name: trimmed, motif }),
        // Not reachable: it keeps the rosette, and the server asks again once it exists.
        () => undefined,
      );
    }, ASK_AFTER_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [ask, said, trimmed]);
  // The last meaning stays until the next one is known, so the cover doesn't blink while typing.
  return said ?? (trimmed.length >= 3 ? meant?.motif : null) ?? "rosette";
}

export function CoverNameField({ value, onChange, color, motif, seed = NEW_SEED, inputRef, placeholder }: {
  value: string;
  onChange: (name: string) => void;
  color: string;
  motif: WorkspaceMotifKey;
  seed?: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  placeholder?: string;
}) {
  return (
    <label className="workspace-cover workspace-cover--field" style={coverInk(color)}>
      <Engraving key={motif} motif={motif} seed={seed} />
      <input ref={inputRef} autoFocus aria-label="Workspace name" placeholder={placeholder} value={value} maxLength={120} onChange={(event) => onChange(event.target.value)} className="workspace-cover-name" />
    </label>
  );
}

export function EngravingPicker({ value, automatic, color, seed = NEW_SEED, onChange }: {
  /** The person's own choice; null while the name chooses. */
  value: WorkspaceMotifKey | null;
  /** What the name gets by itself. */
  automatic: WorkspaceMotifKey;
  color: string;
  seed?: string;
  onChange: (motif: WorkspaceMotifKey | null) => void;
}) {
  const chosen = value ?? automatic;
  const picker = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  // The chosen one is in view, also when typing the name moves the choice; one just pressed already is.
  useEffect(() => {
    const box = picker.current;
    const tile = box?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!box || !tile || pressed.current) {
      pressed.current = false;
      return;
    }
    const top = tile.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    box.scrollTop = top - (box.clientHeight - tile.offsetHeight) / 2;
  }, [chosen]);
  const tile = (motif: WorkspaceMotifKey, label: string) => (
    <button
      key={motif}
      type="button"
      role="radio"
      aria-checked={chosen === motif}
      title={label}
      aria-label={label}
      className="engraving-tile"
      onClick={() => {
        pressed.current = motif !== chosen;
        // The name's own engraving picked again goes back to following the name.
        onChange(motif === automatic ? null : motif);
      }}
    >
      <Engraving motif={motif} seed={seed} />
    </button>
  );
  return (
    <div ref={picker} role="radiogroup" aria-label="Engraving" className="engraving-picker" style={coverInk(color)}>
      {MOTIF_GROUPS.map((group) => (
        <div key={group} role="group" aria-label={group}>
          <p className="engraving-group">{group}</p>
          <div className="engraving-row">{WORKSPACE_MOTIFS.filter((motif) => motif.group === group).map((motif) => tile(motif.key, motif.label))}</div>
        </div>
      ))}
    </div>
  );
}
