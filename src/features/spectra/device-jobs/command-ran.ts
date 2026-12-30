import type { Ran } from "../../../../shared/ran";

/** A command Codex or Claude ran on the person's computer, as its line in the trace opens it. */
export function commandRan(step: { title: string; state: string }, ms: number, output?: string): Ran {
  const ok = step.state === "done";
  return {
    kind: "command",
    title: step.title.split("\n")[0]!.slice(0, 200) || "A command",
    ok,
    where: "Your computer",
    code: step.title,
    language: "shell",
    ms,
    ...(output ? { out: output } : {}),
    ...(ok ? {} : { error: "The command ended with an error." }),
  };
}
