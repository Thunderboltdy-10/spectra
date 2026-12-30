/*
 * What a new project is called when its first message is all there is: the
 * thing asked for, without the asking around it.
 */

const ASKING = /^(?:(?:please|hey|hi|hello|ok|okay|so)[,\s]+)*(?:(?:can|could|would|will) you\s+|i(?:'d| would) (?:like|love)(?: you)? to\s+|i (?:want|need)(?: you)? to\s+|i (?:want|need)\s+|i'd like\s+|let's\s+|help me(?: to)?\s+)?(?:please\s+)?/i;
const MAKING = /^(?:make|build|create|write|code|develop|program|design|start|set up|add|do)(?:\s+me)?\s+/i;
const ARTICLE = /^(?:an?|the|some|my|another|new|a new|a simple|simple|a small|small|a little)\s+/i;
/** Where the thing ends and what it must be like begins. */
const REST = /\s+(?:that|which|where|with|using|so that|for me|please|and (?:make|add|then|it)|in (?:python|javascript|typescript|react|html|java|rust|c\+\+))\b/i;

export function projectNameFrom(words: string): string {
  let name = words.replaceAll("’", "'").split(/[\n.!?:;]/).find((line) => line.trim())?.trim() ?? "";
  name = name.replace(ASKING, "").replace(MAKING, "");
  for (let times = 0; times < 3; times += 1) name = name.replace(ARTICLE, "");
  const end = name.search(REST);
  if (end > 2) name = name.slice(0, end);
  name = name.replace(/[<>"/\\|*`#]/g, " ").replace(/\s+/g, " ").replace(/[\s,'-]+$/, "").trim();
  if (name.length > 40) name = name.slice(0, 41).replace(/\s+\S*$/, "");
  return name ? name[0]!.toUpperCase() + name.slice(1) : "New project";
}
