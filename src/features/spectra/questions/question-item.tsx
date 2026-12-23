"use client";

import { Folder } from "@/components/icons/glyph-icons";
import type { QuestionChoice } from "../../../../shared/questions";
import { ARTIFACT_TYPE_KEYS, type ArtifactTypeKey } from "../artifacts/types";
import { presentWork } from "../artifacts/presentation";

const WORK_TYPES = new Set<string>(ARTIFACT_TYPE_KEYS);

function itemLook(type: string) {
  if (type === "folder") return { label: "Folder", icon: Folder, color: "var(--text-secondary)" };
  if (type === "thread") return presentWork("thread_reference");
  return WORK_TYPES.has(type) ? presentWork(type as ArtifactTypeKey) : undefined;
}

/** An answer that is a thing in Spectra shows its type's mark. */
export function QuestionGlyph({ option }: { option: QuestionChoice }) {
  const look = option.item ? itemLook(option.item.type) : undefined;
  const Glyph = look?.icon;
  if (!Glyph) return null;
  return (
    <span aria-hidden title={look.label} data-question-item={option.item?.type} className="flex size-5 shrink-0 items-center justify-center" style={{ color: look.color }}>
      <Glyph className="size-[16px]" />
    </span>
  );
}
