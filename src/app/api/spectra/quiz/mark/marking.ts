import type { HarnessMessage } from "@/features/spectra/ai/harness/types";
import { convexQuery } from "@/lib/convex-server";
import {
  MARKER_AGENT_ID,
  builtinAgent,
  classMarker,
  type BuiltinAgent,
  type MarkerClass,
} from "../../../../../../shared/agents/builtin";
import { replaceTextEmbeds, wordsWithoutEmbeds } from "../../../../../../shared/text-embeds";
import { QUIZ_MARK_FEEDBACK_CHARS } from "../../../../../../shared/quiz-marking";
import type { MemoryHead } from "../../../../../../shared/memory-files";
import { readPlaces } from "../../run/harness/environment";
import { readAgentCandidates, routeRequest } from "../../run/harness/agents";

/** What the quiz marking route asks the Marker, and how it reads the marks back. */

export type PendingQuestion = {
  questionId: string;
  number: number;
  type: string;
  prompt: string;
  points: number;
  answer?: string;
  rubric?: string;
  explanation?: string;
  response: unknown;
  responseKey: string;
};
export type MarkingInput = { questions: PendingQuestion[]; quiz: { title: string; workspaceId?: string } | null };

export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

const clip = (value: string, limit: number) => (value.length > limit ? `${value.slice(0, limit)}…` : value);

function responseText(response: unknown) {
  if (typeof response === "string") return response;
  if (Array.isArray(response)) return response.filter((item) => typeof item === "string").join("\n");
  return "";
}

/** The Marker for this quiz: its class's, one whose subject it is plainly about, or the general one. */
export async function chooseMarker(userId: string, input: MarkingInput): Promise<{ agent: BuiltinAgent; place?: MarkerClass }> {
  const { places } = await readPlaces(userId).catch(() => ({ places: [] as Awaited<ReturnType<typeof readPlaces>>["places"] }));
  const classes = places
    .filter((place) => place.isClass)
    .map((place): MarkerClass => ({ id: place.id, title: place.title, ...(place.syllabus ? { syllabus: place.syllabus } : {}) }));
  const home = input.quiz?.workspaceId ? classes.find((place) => place.id === input.quiz!.workspaceId) : undefined;
  if (home) return { agent: classMarker(home), place: home };
  if (classes.length) {
    const markers = (await readAgentCandidates(userId, classes)).filter((candidate) => candidate.place);
    const about = [input.quiz?.title ?? "", ...input.questions.slice(0, 3).map((question) => wordsWithoutEmbeds(question.prompt))].join("\n");
    const { pick } = await routeRequest(markers, `Mark my answer: ${about}`).catch(() => ({ pick: null }));
    const place = pick?.place ? classes.find((entry) => entry.id === pick.place) : undefined;
    if (place) return { agent: classMarker(place), place };
  }
  return { agent: builtinAgent(MARKER_AGENT_ID)! };
}

/** The course's command terms, which say what each kind of question asks for. */
export async function courseTerms(place: MarkerClass | undefined) {
  if (!place?.syllabus) return "";
  const read = await convexQuery<Record<string, unknown>, { text?: string } | null>("syllabusGuides:read", {
    courseId: place.syllabus.id,
    ...(place.syllabus.level ? { level: place.syllabus.level } : {}),
    section: "Command terms",
  }).catch(() => null);
  return read?.text ? clip(read.text, 3_000) : "";
}

/**
 * What Spectra knows about the student that bears on marking: who they are
 * (level, exams) and how they want feedback. Nothing when memory is off.
 */
export async function studentNotes(workspaceId?: string) {
  const head = await convexQuery<object, MemoryHead | null>("spectraMemory:head", workspaceId ? { placeId: workspaceId } : {}).catch(() => null);
  if (!head?.enabled) return "";
  return [
    head.about.trim() ? `About the student:\n${clip(head.about.trim(), 1_200)}` : "",
    head.preferences.trim() ? `How they want Spectra to work (follow the lines that apply to feedback or marking):\n${clip(head.preferences.trim(), 1_000)}` : "",
    ...(head.loaded ?? []).filter((topic) => topic.load === "place").map((topic) => `${topic.title}:\n${clip(topic.content, 800)}`),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function markingMessages(agent: BuiltinAgent, questions: readonly PendingQuestion[], terms: string, title: string, notes = ""): HarnessMessage[] {
  const system = [
    agent.instructions,
    "",
    "You are marking inside a quiz in Spectra. The student sees your mark beside their answer, so write the shortest form:",
    "- Do not repeat the mark; it is shown above your feedback.",
    "- The mark scheme points as a short list, each with ✓ or ✗ and a few words.",
    "- Then one line starting \"Went well:\" and one starting \"To improve:\", pointing at their words.",
    "- At most about 80 words per answer. Plain Markdown, no headings.",
    "Award whole or half marks, between 0 and the question's marks. Mark against the question's answer and rubric when given; they are the scheme. A short answer that says the same as the expected answer in other words is right.",
    "Reply with JSON only: {\"marks\":[{\"question\":<number>,\"awarded\":<number>,\"feedback\":\"<markdown>\"}]}, one entry per question.",
    terms ? `\nThe course's command terms, for what each question asks:\n${terms}` : "",
    notes ? `\nSpectra's notes about this student. Mark against the scheme whatever they say; use them only for how you word feedback:\n${notes}` : "",
  ].join("\n");
  const body = questions
    .map((question) =>
      [
        `Question ${question.number} (${question.points} mark${question.points === 1 ? "" : "s"}, ${question.type.replace("_", " ")}):`,
        clip(replaceTextEmbeds(question.prompt, () => "(Another artifact is shown here.)"), 4_000),
        question.answer ? `Expected answer: ${clip(question.answer, 3_000)}` : "",
        question.rubric ? `Rubric: ${clip(question.rubric, 3_000)}` : "",
        question.explanation ? `Explanation: ${clip(wordsWithoutEmbeds(question.explanation), 2_000)}` : "",
        `Student's answer:\n${clip(responseText(question.response), 8_000)}`,
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n---\n\n");
  return [
    { role: "system", content: system },
    { role: "user", content: `Quiz: ${title}\n\n${body}` },
  ];
}

/** The marks the model gave, by question number; anything it left out is not marked. */
export function parseMarks(text: string, questions: readonly PendingQuestion[]) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  let parsed: unknown = null;
  try {
    parsed = start >= 0 && end > start ? JSON.parse(text.slice(start, end + 1)) : null;
  } catch {
    parsed = null;
  }
  const marks = Array.isArray(record(parsed).marks) ? (record(parsed).marks as unknown[]) : [];
  return questions.flatMap((question) => {
    const entry = marks.map(record).find((candidate) => Number(candidate.question) === question.number);
    const awarded = Number(entry?.awarded);
    const feedback = typeof entry?.feedback === "string" ? entry.feedback.trim() : "";
    if (!entry || !Number.isFinite(awarded) || !feedback) return [];
    return [{
      question,
      awarded: Math.max(0, Math.min(question.points, Math.round(awarded * 2) / 2)),
      feedback: feedback.slice(0, QUIZ_MARK_FEEDBACK_CHARS),
    }];
  });
}

