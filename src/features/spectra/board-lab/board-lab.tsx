"use client";

import { useState } from "react";
import { WhiteboardStudio } from "../components/whiteboard-studio";
import { StudioContractProvider, useStudioContractValue } from "../components/artifact-studio-shell";

/*
 * The board lab (/dev/board). A two-page notebook, its subpage read-only, in
 * the real board studio with nothing saved: where ink, pages and the
 * read-only layer are checked by hand and by the browser tests.
 */

const LAB_ARTIFACT = "dev-board-lab";
const NO_INSPECTOR = { open: null, show: () => undefined, hide: () => undefined };
const SYNC = { state: "saved" as const, label: "Lab copy, not saved" };

const NOTEBOOK = {
  viewport: { x: 0, y: 0, zoom: 1, pageId: "pg_lecture" },
  pages: [
    { id: "pg_lecture", name: "Lecture 4: Photosynthesis" },
    { id: "pg_handout", name: "Shared handout", level: 2 },
  ],
  layers: [
    { id: "ly_lecture", pageId: "pg_lecture", name: "OneNote", visible: true, locked: false, origin: "native" },
    { id: "ly_handout", pageId: "pg_handout", name: "OneNote", visible: true, locked: true, origin: "native" },
    { id: "ly_handout_mine", pageId: "pg_handout", name: "My notes", visible: true, locked: false },
  ],
  nodes: [
    {
      id: "on_title", type: "text", pageId: "pg_lecture", layerId: "ly_lecture", x: 48, y: 64, width: 560, height: 120, rotation: 0, zIndex: 1,
      content: { text: "Photosynthesis turns light into sugar\n- Light reactions happen in the thylakoids\n- The Calvin cycle happens in the stroma" },
      style: { color: "var(--text-primary)", fontSize: 15, fontWeight: 400 },
      provenance: { source: "onenote", sourceId: "lab-1" },
    },
    {
      id: "on_handout", type: "text", pageId: "pg_handout", layerId: "ly_handout", x: 48, y: 64, width: 520, height: 60, rotation: 0, zIndex: 1,
      content: { text: "Chlorophyll absorbs red and blue light" },
      style: { color: "var(--text-primary)", fontSize: 15, fontWeight: 400 },
      provenance: { source: "onenote", sourceId: "lab-2" },
    },
  ],
  edges: [],
  zOrder: ["on_title", "on_handout"],
};

export function BoardLab() {
  const [content, setContent] = useState<unknown>(NOTEBOOK);
  const contract = useStudioContractValue({
    artifactId: LAB_ARTIFACT,
    type: "whiteboard",
    role: "edit",
    surface: "full",
    sync: SYNC,
    density: "comfortable",
    inspector: NO_INSPECTOR,
    compatibilityProfile: "strict-native",
  });
  return (
    <main className="flex h-dvh flex-col bg-[var(--bg-desk)]">
      <div className="flex min-h-0 flex-1 flex-col">
        <StudioContractProvider value={contract}>
          <WhiteboardStudio artifactId={LAB_ARTIFACT} artifacts={[]} content={content} onChange={setContent} readOnly={false} />
        </StudioContractProvider>
      </div>
    </main>
  );
}
