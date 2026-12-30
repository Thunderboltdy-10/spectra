import type { PartAnswer, QuestionPart } from "../../../../shared/questions";

/*
 * Spectra asking for an OK, as the question it is: a few rows to press, and
 * room to say what to do instead (question-form.tsx draws it like any other).
 */

export const INSTEAD_WORDS = "Or say what to do instead";

type Always = string | { label: string; description?: string };

/** "Allow Library changes in this thread" is a short row with what it covers under it. */
export function threadRow(label: string) {
  const covers = label.replace(/^(always )?allow\s*/i, "").replace(/\s*in this thread$/i, "").trim();
  return { label: "Allow in this thread", description: covers ? covers[0]!.toUpperCase() + covers.slice(1) : "This kind of step" };
}

/** `said`: the two answers in the question's own words, such as Send and Don't send. */
export function approvalPart(prompt: string, always?: Always, said?: ReadonlyArray<{ key: string; label: string }>): QuestionPart {
  const word = (key: string, usual: string) => ({ key, label: said?.find((option) => option.key === key)?.label ?? usual });
  return {
    id: "q1",
    kind: "confirm",
    prompt,
    options: [
      word("allow", "Allow"),
      ...(always ? [{ key: "always", ...(typeof always === "string" ? threadRow(always) : always) }] : []),
      word("deny", "Don't allow"),
    ],
  };
}

/** What was pressed. Only the two rows that say so allow anything. */
export function approvalAnswer(answer: PartAnswer | undefined): { kind: "allow"; always?: boolean } | { kind: "deny"; text?: string } {
  const key = answer?.keys?.[0];
  if (key === "allow") return { kind: "allow" };
  if (key === "always") return { kind: "allow", always: true };
  const text = answer?.text?.trim();
  return { kind: "deny", ...(text ? { text } : {}) };
}
