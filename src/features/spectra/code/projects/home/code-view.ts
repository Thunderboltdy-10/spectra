"use client";

import { useCallback, useMemo } from "react";
import { arrangeSections, type PageSection } from "@/components/ui/arrange-sections";
import { useSpectraPreferences } from "../../../settings/preference-store";

/* What the home of Code shows, and in what order (Edit view, as on Home). */

export type CodeSectionId = "use" | "projects" | "models";

export const CODE_SECTIONS: readonly PageSection<CodeSectionId>[] = [
  { id: "use", label: "Tokens and cost", detail: "A bar for each day, in the colours of your projects", shown: true },
  { id: "projects", label: "Projects", detail: "Everything you are building", shown: true },
  { id: "models", label: "What was used", detail: "Which models did it, and on which days", shown: true },
];

export function useCodeView() {
  const { preferences, update } = useSpectraPreferences();
  const saved = preferences.appearance.codeSections;
  const sections = useMemo(() => arrangeSections(CODE_SECTIONS, saved), [saved]);
  const save = useCallback((next: readonly PageSection[]) => void update("appearance", { codeSections: next.map(({ id, shown }) => ({ id, shown })) }), [update]);
  return {
    sections,
    customised: saved.length > 0,
    toggle: useCallback((id: CodeSectionId, shown: boolean) => save(sections.map((section) => (section.id === id ? { ...section, shown } : section))), [save, sections]),
    reorder: useCallback((ids: readonly string[]) => save(ids.flatMap((id) => sections.filter((section) => section.id === id))), [save, sections]),
    reset: useCallback(() => void update("appearance", { codeSections: [] }), [update]),
  };
}
export type CodeView = ReturnType<typeof useCodeView>;
