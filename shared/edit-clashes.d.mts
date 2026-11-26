export type ClashSide = { title: string; summary?: string; tags?: readonly string[]; content: unknown };
export const WHOLE_WORK_REGION: "artifact:structure";
export function same(left: unknown, right: unknown): boolean;
export function wordHunks(before: string, after: string): Array<{ from: number; to: number; text: string }>;
export function editClashes(args: {
  base?: ClashSide | null;
  ours: ClashSide | null;
  theirs: ClashSide | null;
  merged?: ClashSide | null;
}): string[];
