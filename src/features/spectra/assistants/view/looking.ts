import { ConvexReactClient } from "convex/react";
import { toast } from "@/components/ui/toast";
import { LOOKING_ONLY } from "../../../../../shared/looking-only";
import { viewer } from "./session";

/*
 * Over a connection that may only read, Spectra refuses every change this page
 * sends. What a page saves by itself while it is open, such as where someone
 * was, is refused here already, without the trip and without a word. After a
 * press the person is told once, in place of whatever the page made of it.
 */
const LOOKING_WORDS = LOOKING_ONLY.replace(/^\w+: /, "");
const WORDS_AFTER_MS = 200;
/** Some saves wait a few seconds for an undo. */
const AFTER_A_PRESS_MS = 10_000;
let pressedAt = -AFTER_A_PRESS_MS;
for (const kind of ["pointerdown", "keydown"]) window.addEventListener(kind, () => (pressedAt = performance.now()), true);

function saidLookingOnly() {
  if (performance.now() - pressedAt > AFTER_A_PRESS_MS) return;
  setTimeout(() => {
    toast.dismiss();
    toast.message(LOOKING_WORDS, { id: "looking-only" });
  }, WORDS_AFTER_MS);
}

const send = ConvexReactClient.prototype.mutation as (...given: unknown[]) => Promise<never>;
ConvexReactClient.prototype.mutation = function (...given) {
  if (!viewer()?.looking) return send.apply(this, given);
  saidLookingOnly();
  return Promise.reject(new Error(LOOKING_ONLY));
};

/** The brief is asked for by the page itself, whatever was pressed last. */
const byItself = (input: RequestInfo | URL) => String(input instanceof Request ? input.url : input).endsWith("/brief");
const ask = window.fetch;
window.fetch = async (input, init) => {
  const answer = await ask(input, init);
  const sends = (init?.method ?? (input instanceof Request ? input.method : "GET")) !== "GET" && !byItself(input);
  if (sends && answer.status === 403 && viewer()?.looking && (await answer.clone().text()).includes("ASSISTANT_READ_ONLY")) saidLookingOnly();
  return answer;
};
