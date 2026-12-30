/*
 * What a kept conversation has been told of the environment. Codex and Claude
 * remember the messages before, so each new one brings only what is different
 * now. What was told is kept with the thread as a short mark for each line.
 */

function mark(line: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < line.length; index += 1) hash = Math.imul(hash ^ line.charCodeAt(index), 0x01000193);
  return (hash >>> 0).toString(36);
}

/** What a line is about, when it can stop being true: "Open", "Selection". */
function about(line: string) {
  if (/^(You are working as|This conversation uses the user's agent)\b/.test(line)) return "Agent";
  return /^([A-Z][A-Za-z@' ]{2,40}?)(?: \(|: | in )/.exec(line)?.[1] ?? "";
}

const lines = (environment: string) => [...new Set(environment.split("\n").map((line) => line.trimEnd()).filter((line) => line.trim() && !line.startsWith("#")))];
const markOf = (line: string) => `${about(line)}|${mark(line)}`;
/** Always said: the time moves on by itself. */
const ALWAYS = /^Now: /;
const MOST = 400;

/** The marks to keep once this environment has been told. */
export const toldOf = (environment: string) => lines(environment).filter((line) => !ALWAYS.test(line)).map(markOf).slice(0, MOST);

/** What to say of the environment to a conversation that was told these lines before. Nothing told: all of it. */
export function environmentNews(environment: string, told: readonly string[] | undefined) {
  if (!told?.length) return environment;
  const known = new Set(told);
  const now = lines(environment);
  const fresh = now.filter((line) => ALWAYS.test(line) || !known.has(markOf(line)));
  const still = new Set(now.map(about));
  const gone = [...new Set(told.map((entry) => entry.slice(0, entry.lastIndexOf("|"))))].filter((name) => name && !still.has(name));
  return [
    "# Environment now",
    "Only what is different since you were last told. A line here takes the place of the earlier one that begins the same way.",
    ...fresh,
    gone.includes("Agent") ? "The agent you were working as is no longer in this conversation: you are Spectra again." : "",
    gone.some((name) => name !== "Agent") ? `No longer so: ${gone.filter((name) => name !== "Agent").join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
