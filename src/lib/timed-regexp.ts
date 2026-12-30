/*
 * An expression somebody else wrote, tried on some text for a moment and no
 * longer: a short one such as (a+)+$ can take longer than the world has left,
 * and nothing in it can be told to stop. On a server it runs with a deadline.
 * In a browser it runs as any other, in the tab of the person who wrote it.
 */

export class SlowExpressionError extends Error {
  constructor() {
    super("That expression takes too long to try. Use a simpler one, or plain words.");
    this.name = "SlowExpressionError";
  }
}

const SCRIPT = "const tried = new RegExp(source, flags); texts.split(between).map((text) => (tried.test(text) ? 1 : 0)).join('')";
const BETWEEN = "\u0000\u0001";

/** Which of the texts it matches. Throws a SyntaxError for an expression that isn't one, a SlowExpressionError past the deadline. */
export function testedWithin(source: string, flags: string, texts: readonly string[], within = 400): boolean[] {
  const steady = flags.replace(/[gy]/g, "");
  const own = new RegExp(source, steady);
  if (!texts.length) return [];
  const vm = typeof window === "undefined" && typeof process !== "undefined" ? process.getBuiltinModule?.("node:vm") : undefined;
  if (!vm) return texts.map((text) => own.test(text));
  try {
    // Only the line above runs there. The expression and the texts are values in it.
    const answers = vm.runInNewContext(SCRIPT, { source, flags: steady, texts: texts.map((text) => text.replaceAll(BETWEEN, " ")).join(BETWEEN), between: BETWEEN }, { timeout: within }) as string;
    return [...answers].map((answer) => answer === "1");
  } catch (error) {
    if ((error as { code?: string }).code === "ERR_SCRIPT_EXECUTION_TIMEOUT") throw new SlowExpressionError();
    throw error;
  }
}
