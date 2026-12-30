import type { QuizQuestion } from "../components/artifact-content-model";

/** The answers that count as right, in order, wherever a question keeps them. A matching question's are its pairs. */
export function rightAnswers(question: QuizQuestion): string[] {
  const { type, correctAnswer, correctAnswers, options } = question;
  const list = type === "ordering" ? (correctAnswers?.length ? correctAnswers : options)
    : type === "fill_blank" ? [correctAnswer ?? "", ...(correctAnswers ?? [])]
    : type === "select_all" ? (correctAnswers?.length ? correctAnswers : [correctAnswer ?? ""])
    : [correctAnswer || correctAnswers?.[0] || ""];
  return [...new Set(list.filter((answer) => answer.trim()))];
}
