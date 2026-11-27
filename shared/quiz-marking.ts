/*
 * Written quiz answers are marked by Spectra's Marker. A multiple-choice (or
 * any closed) answer is corrected on the spot; a long response, and a short
 * answer that does not match the answer word for word, goes to the Marker,
 * which awards marks against the question's answer and rubric. The mark is
 * kept with the response it marked: an answer changed afterwards needs a new
 * one. The route signs what it records (convex/quizPractice.ts recordMark),
 * so a browser cannot award itself marks.
 */

/** What the Marker said about one answer. */
export type QuizMark = {
  /** The response this mark belongs to (responseKey). */
  responseKey: string;
  awarded: number;
  max: number;
  feedback: string;
  agentId: string;
  agentTitle: string;
  markedAt: number;
};

/** A short, stable key for a response, so a mark is only ever shown with the answer it marked. */
export function responseKey(response: unknown) {
  const value = JSON.stringify(response ?? "");
  let result = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return `${(result >>> 0).toString(16).padStart(8, "0")}${value.length.toString(36)}`;
}

/** Whether an answer is worth giving the Marker at all. */
export function answered(response: unknown) {
  if (typeof response === "string") return response.trim().length > 0;
  return Array.isArray(response) && response.some((item) => typeof item === "string" && item.trim());
}

/** The feedback the Marker may write, at most. */
export const QUIZ_MARK_FEEDBACK_CHARS = 1_600;

/** What the route signs for a mark; recordMark checks the same string. */
export function quizMarkDigest(input: {
  questionId: string;
  responseKey: string;
  awarded: number;
  feedback: string;
  agentId: string;
  inputTokens: number;
  outputTokens: number;
}) {
  return [
    input.questionId,
    input.responseKey,
    input.awarded,
    responseKey(input.feedback),
    input.agentId,
    input.inputTokens,
    input.outputTokens,
  ].join(":");
}
