import {
  normalizeQuizExperience,
  type QuizExperience,
} from "../quiz/experience";

export type DeckCard = {
  id: string;
  variant?: "basic" | "cloze" | "image_occlusion";
  front: string;
  back: string;
  hint?: string;
  explanation?: string;
  acceptedAlternatives?: string[];
  section?: string;
  confidence?: "unknown" | "weak" | "medium" | "strong";
  difficulty?: "easy" | "medium" | "hard";
  learningObjective?: string;
  language?: string;
  bidirectional?: boolean;
  media?: {
    assetId: string;
    name: string;
    mediaType: string;
    altText?: string;
    placement?: "front" | "back";
  };
  occlusions?: Array<{
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
    label?: string;
  }>;
  sourceRefs?: string[];
  tags?: string[];
  review?: {
    state?: "new" | "learning" | "review" | "mastered";
    correctStreak?: number;
    lastReviewedAt?: number | null;
    nextReviewAt?: number | null;
  };
};

export type DeckStudyDirection = "forward" | "reverse";
export type DeckStudyItem = { cardId: string; direction: DeckStudyDirection };

export function deckStudyKey(cardId: string, direction: DeckStudyDirection) {
  return `${cardId}:${direction}`;
}

export function clozeParts(value: string) {
  return [...value.matchAll(/\{\{c(\d+)::([\s\S]*?)(?:::(.*?))?\}\}/gi)].map(
    (match) => ({
      index: Number(match[1]),
      answer: match[2] ?? "",
      hint: match[3] ?? "",
      source: match[0],
    }),
  );
}

export function clozePrompt(value: string) {
  return value.replace(
    /\{\{c\d+::([\s\S]*?)(?:::(.*?))?\}\}/gi,
    (_source, _answer: string, hint: string | undefined) =>
      hint?.trim() ? `[${hint.trim()}]` : "[…]",
  );
}

export function clozeAnswer(value: string) {
  return value.replace(
    /\{\{c\d+::([\s\S]*?)(?:::(.*?))?\}\}/gi,
    (_source, answer: string) => answer,
  );
}

export type QuizQuestion = {
  id: string;
  prompt: string;
  type:
    | "multiple_choice"
    | "short_answer"
    | "true_false"
    | "select_all"
    | "ordering"
    | "numeric"
    | "fill_blank"
    | "long_response"
    | "matching";
  options: string[];
  optionIds: string[];
  correctAnswer?: string;
  correctAnswers?: string[];
  numericTolerance?: number;
  rubric?: string;
  matchingPairs?: Array<{ id: string; left: string; right?: string }>;
  matchingChoices?: string[];
  explanation?: string;
  difficulty?: "easy" | "medium" | "hard";
  points?: number;
  timeLimitSeconds?: number;
  sourceRefs?: string[];
  feedback?: string;
  bloomLevel?:
    "remember" | "understand" | "apply" | "analyze" | "evaluate" | "create";
  standards?: string[];
  tags?: string[];
  poolId?: string;
  poolDrawCount?: number;
  section?: string;
  media?: {
    assetId: string;
    name: string;
    mediaType: string;
    altText?: string;
  };
};

export type QuizSettings = {
  instructions: string;
  showAnswersImmediately: boolean;
  feedbackRelease: "after_submission" | "on_each_response";
  timed: boolean;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  targetScore: number;
  maxAttempts?: number;
  allowResume: boolean;
  defaultTimeMultiplier: number;
  experience: QuizExperience;
};

export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

export function arrayOfRecords(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> =>
          item !== null && typeof item === "object",
      )
    : [];
}

export function id(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

export function quizSettingsFromContent(content: unknown): QuizSettings {
  const settings = record(record(content).settings);
  const experience = normalizeQuizExperience(settings);
  return {
    instructions:
      typeof settings.instructions === "string" ? settings.instructions : "",
    showAnswersImmediately: experience.revealAnswers === "immediate",
    feedbackRelease:
      experience.revealAnswers === "immediate"
        ? "on_each_response"
        : "after_submission",
    timed: experience.timing !== "untimed",
    shuffleQuestions: settings.shuffleQuestions === true,
    shuffleOptions: settings.shuffleOptions === true,
    targetScore:
      typeof settings.targetScore === "number"
        ? settings.targetScore
        : typeof settings.passingScore === "number"
          ? settings.passingScore
          : 70,
    maxAttempts:
      experience.attempts === "unlimited" ? undefined : experience.attempts,
    allowResume: settings.allowResume !== false,
    defaultTimeMultiplier:
      typeof settings.defaultTimeMultiplier === "number"
        ? Math.max(1, Math.min(3, settings.defaultTimeMultiplier))
        : 1,
    experience,
  };
}

export function deckCards(content: unknown): DeckCard[] {
  const cards = arrayOfRecords(record(content).cards).map(
    (card, index): DeckCard => ({
      id: typeof card.id === "string" ? card.id : `card-${index + 1}`,
      variant:
        card.variant === "cloze" || card.variant === "image_occlusion"
          ? card.variant
          : "basic",
      front: typeof card.front === "string" ? card.front : "",
      back: typeof card.back === "string" ? card.back : "",
      hint: typeof card.hint === "string" ? card.hint : "",
      explanation: typeof card.explanation === "string" ? card.explanation : "",
      acceptedAlternatives: Array.isArray(card.acceptedAlternatives)
        ? card.acceptedAlternatives.filter(
            (item): item is string => typeof item === "string",
          )
        : [],
      section: typeof card.section === "string" ? card.section : "Section 1",
      confidence: (card.confidence === "weak" ||
      card.confidence === "medium" ||
      card.confidence === "strong"
        ? card.confidence
        : "unknown") as DeckCard["confidence"],
      difficulty:
        card.difficulty === "easy" || card.difficulty === "hard"
          ? card.difficulty
          : "medium",
      learningObjective:
        typeof card.learningObjective === "string"
          ? card.learningObjective
          : "",
      language: typeof card.language === "string" ? card.language : "",
      bidirectional: card.bidirectional === true,
      media:
        typeof record(card.media).assetId === "string" &&
        typeof record(card.media).name === "string" &&
        typeof record(card.media).mediaType === "string"
          ? {
              assetId: String(record(card.media).assetId),
              name: String(record(card.media).name),
              mediaType: String(record(card.media).mediaType),
              altText:
                typeof record(card.media).altText === "string"
                  ? String(record(card.media).altText)
                  : "",
              placement:
                record(card.media).placement === "back" ? "back" : "front",
            }
          : undefined,
      occlusions: arrayOfRecords(card.occlusions).flatMap((mask, maskIndex) => {
        const x = Number(mask.x);
        const y = Number(mask.y);
        const width = Number(mask.width);
        const height = Number(mask.height);
        if (
          ![x, y, width, height].every(Number.isFinite) ||
          width <= 0 ||
          height <= 0
        )
          return [];
        const normalizedX = Math.max(0, Math.min(0.99, x));
        const normalizedY = Math.max(0, Math.min(0.99, y));
        return [
          {
            id:
              typeof mask.id === "string"
                ? mask.id
                : `mask-${index + 1}-${maskIndex + 1}`,
            x: normalizedX,
            y: normalizedY,
            width: Math.max(0.01, Math.min(1 - normalizedX, width)),
            height: Math.max(0.01, Math.min(1 - normalizedY, height)),
            label: typeof mask.label === "string" ? mask.label : "",
          },
        ];
      }),
      sourceRefs: Array.isArray(card.sourceRefs)
        ? card.sourceRefs.filter(
            (item): item is string => typeof item === "string",
          )
        : [],
      tags: Array.isArray(card.tags)
        ? card.tags.filter((item): item is string => typeof item === "string")
        : [],
      review: record(card.review) as DeckCard["review"],
    }),
  );
  return cards.length > 0
    ? cards
    : [
        {
          id: "card-1",
          front: "",
          back: "",
          hint: "",
          section: "Section 1",
          confidence: "unknown",
        },
      ];
}
