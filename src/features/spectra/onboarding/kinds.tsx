import type { CSSProperties } from "react";
import { Icon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { WorkspaceMotif } from "../organization/workspace-motif";
import { CoverCounts } from "../organization/workspace-cover";

/*
 * Folder, workspace, work: what each one is for, beside its own picture. The
 * pictures are the Library's real cards drawn small, so what a person learns
 * here is what they then see. Shown in Setup, the Library's first visit and
 * its help panel.
 */

const paper = (hue: string) => ({ "--kind-hue": hue }) as CSSProperties;

function FolderPicture() {
  return (
    <span className="folder-card">
      <span className="folder-card-sheets" data-count={2}>
        <span className="folder-card-sheet" />
        <span className="folder-card-sheet" />
      </span>
      <span className="folder-card-front">
        <span className="folder-card-name">Unit 2 notes</span>
        <span className="folder-card-meta">
          <Icon name="folder" size={14} />6 artifacts
        </span>
      </span>
    </span>
  );
}

const HOLDS = { document: 14, slides: 6, spreadsheet: 4 };

function WorkspacePicture() {
  return (
    <span className="workspace-cover" style={{ "--class-ink": "var(--hue-green)" } as CSSProperties}>
      <WorkspaceMotif id="economics" name="Economics" />
      <span className="workspace-cover-name">Economics</span>
      <span className="workspace-cover-foot">
        <CoverCounts kinds={HOLDS} />
      </span>
    </span>
  );
}

const WORK_HUES = ["var(--hue-blue)", "var(--hue-orange)"] as const;

function WorkPicture() {
  return (
    <span className="unit-card kind-work" style={{ "--sleeve-a": WORK_HUES[0], "--sleeve-b": WORK_HUES[1] } as CSSProperties}>
      <span className="kind-papers">
        {WORK_HUES.map((hue) => (
          <span key={hue} style={paper(hue)}>
            <i />
            <i />
            <i />
          </span>
        ))}
      </span>
      <span className="unit-card-sleeve" />
      <span className="unit-card-title">Sugar tax essay</span>
      <span className="kind-go">
        <Icon name="play" size={14} />
        Continue
      </span>
    </span>
  );
}

const KINDS = [
  { id: "folder", name: "Folder", line: "Keeps things tidy. Put anything in it, even other folders.", Picture: FolderPicture },
  { id: "workspace", name: "Workspace", line: "A whole subject, class or group, with its own page. You can share it.", Picture: WorkspacePicture },
  { id: "work", name: "Work", line: "Something you're trying to finish. It brings together what you need, and nothing moves from where it is.", Picture: WorkPicture },
] as const;

export function Kinds({ className }: { className?: string }) {
  return (
    <ul className={cn("kinds", className)}>
      {KINDS.map(({ id, name, line, Picture }) => (
        <li key={id}>
          <span className="kinds-picture" aria-hidden>
            <Picture />
          </span>
          <span className="kinds-words">
            <strong>{name}</strong>
            <span>{line}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
