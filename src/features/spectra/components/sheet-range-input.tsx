"use client";

import type { InputHTMLAttributes } from "react";
import { SuggestInput } from "@/components/ui/suggest-input";
import type { SpectraArtifact } from "../data/api";
import { useSheetRanges } from "./use-embed-content";

/** Cells of a spreadsheet, offering each of its sheets and tables by name. */
export function SheetRangeInput({
  work,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value"> & {
  work: Pick<SpectraArtifact, "_id" | "blueprintKey" | "updatedAt"> | null | undefined;
  value: string;
  onChange: (value: string) => void;
}) {
  return <SuggestInput {...props} options={useSheetRanges(work?.blueprintKey === "sheets" ? work : null)} />;
}
