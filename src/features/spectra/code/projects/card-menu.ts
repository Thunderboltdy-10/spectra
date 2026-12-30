import type { OverflowItem } from "@/components/ui/dropdown-menu";
import type { CodeCard } from "./use-code";

export type CardAction = "backup" | "attribution" | "remove";

/** What can be done with a project, on its card and on its page. */
export const cardMenu = (card: CodeCard): OverflowItem<CardAction>[] => [
  // A backup is made where the files are.
  ...(card.projectId && !card.computer ? [{ key: "backup" as const, label: "Backup", icon: "computer" as const }] : []),
  { key: "attribution", label: "Commits and pull requests", icon: "github" },
  { key: "remove", label: card.projectId ? "Remove from Code" : "Move to the Trash", icon: "remove", divided: true },
];
