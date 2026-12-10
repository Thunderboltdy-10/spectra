import { shortAnswerMatches } from "../shared/quiz-answer-match";
import { QUIZ_MARK_FEEDBACK_CHARS, answered, quizMarkDigest, responseKey, type QuizMark } from "../shared/quiz-marking";
import { mutation, query } from "./functions";
import { verifyAgentBridge } from "./agents";
import { recordModelTokenUsage } from "./metering";
import { assertAiAllowance } from "./aiCost";
import { assertPlatformRunning } from "./platformControls";
import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { requireArtifactCapability } from "./spectraShared";
import {
  canRevealQuizAnswers,
  canStartQuizAttempt,
  canViewQuizResults,
  normalizeQuizExperience,
  quizAttemptHasExpired,
  quizResponsesArePersisted,
  quizTimeRemainingMs,
  type QuizExperience,
} from "@/features/spectra/quiz/experience";

type QuizQuestion = {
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
  correctAnswer?: string;
  correctAnswers?: string[];
  numericTolerance?: number;
  rubric?: string;
  matchingPairs?: Array<{ id: string; left: string; right: string }>;
  explanation?: string;
  feedback?: string;
  points: number;
  difficulty?: string;
  timeLimitSeconds?: number;
  media?: unknown;
  poolId?: string;
  poolDrawCount?: number;
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function strings(value: unknown, limit = 100) {
  return Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.slice(0, 2_000))
        .slice(0, limit)
    : [];
}

function questionsFrom(artifact: Doc<"spectraArtifacts">) {
  const content = record(artifact.content);
  return (Array.isArray(content.questions) ? content.questions : []).flatMap(
    (candidate, index): QuizQuestion[] => {
      const question = record(candidate);
      if (typeof question.id !== "string") return [];
      const type = [
        "multiple_choice",
        "short_answer",
        "true_false",
        "select_all",
        "ordering",
        "numeric",
        "fill_blank",
        "long_response",
        "matching",
      ].includes(String(question.type))
        ? (question.type as QuizQuestion["type"])
        : "short_answer";
      return [
        {
          id: question.id.slice(0, 180),
          prompt:
            typeof question.prompt === "string"
              ? question.prompt.slice(0, 8_000)
              : `Question ${index + 1}`,
          type,
          options: strings(question.options, 100),
          ...(typeof question.correctAnswer === "string"
            ? { correctAnswer: question.correctAnswer.slice(0, 4_000) }
            : {}),
          ...(Array.isArray(question.correctAnswers)
            ? { correctAnswers: strings(question.correctAnswers, 100) }
            : {}),
          ...(typeof question.numericTolerance === "number" &&
          Number.isFinite(question.numericTolerance)
            ? { numericTolerance: Math.max(0, question.numericTolerance) }
            : {}),
          ...(typeof question.rubric === "string"
            ? { rubric: question.rubric.slice(0, 8_000) }
            : {}),
          ...(Array.isArray(question.matchingPairs)
            ? {
                matchingPairs: question.matchingPairs
                  .map((candidate, pairIndex) => {
                    const pair = record(candidate);
                    return {
                      id:
                        typeof pair.id === "string"
                          ? pair.id.slice(0, 180)
                          : `pair-${pairIndex + 1}`,
                      left:
                        typeof pair.left === "string"
                          ? pair.left.slice(0, 4_000)
                          : "",
                      right:
                        typeof pair.right === "string"
                          ? pair.right.slice(0, 4_000)
                          : "",
                    };
                  })
                  .filter((pair) => pair.left && pair.right)
                  .slice(0, 100),
              }
            : {}),
          ...(typeof question.explanation === "string"
            ? { explanation: question.explanation.slice(0, 8_000) }
            : {}),
          ...(typeof question.feedback === "string"
            ? { feedback: question.feedback.slice(0, 8_000) }
            : {}),
          points:
            typeof question.points === "number" &&
            Number.isFinite(question.points)
              ? Math.max(0, Math.min(100, question.points))
              : 1,
          ...(typeof question.difficulty === "string"
            ? { difficulty: question.difficulty.slice(0, 40) }
            : {}),
          ...(typeof question.timeLimitSeconds === "number"
            ? { timeLimitSeconds: Math.max(0, question.timeLimitSeconds) }
            : {}),
          ...(question.media !== undefined ? { media: question.media } : {}),
          ...(typeof question.poolId === "string" && question.poolId.trim()
            ? { poolId: question.poolId.trim().slice(0, 180) }
            : {}),
          ...(typeof question.poolDrawCount === "number" &&
          Number.isFinite(question.poolDrawCount)
            ? {
                poolDrawCount: Math.max(
                  1,
                  Math.min(100, Math.floor(question.poolDrawCount)),
                ),
              }
            : {}),
        },
      ];
    },
  );
}

function hash(value: string) {
  let result = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return (result >>> 0).toString(16).padStart(8, "0");
}

function randomUnit(seed: { value: number }) {
  seed.value = (Math.imul(seed.value, 1664525) + 1013904223) >>> 0;
  return seed.value / 0x100000000;
}

function shuffled<T>(items: readonly T[], seed: { value: number }) {
  const next = [...items];
  for (let index = next.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(randomUnit(seed) * (index + 1));
    [next[index], next[swap]] = [next[swap]!, next[index]!];
  }
  return next;
}

function pooledQuestions(
  questions: readonly QuizQuestion[],
  seed: { value: number },
) {
  const pools = new Map<string, QuizQuestion[]>();
  for (const question of questions) {
    if (!question.poolId) continue;
    pools.set(question.poolId, [
      ...(pools.get(question.poolId) ?? []),
      question,
    ]);
  }
  const selectedIds = new Set(
    [...pools.values()].flatMap((pool) => {
      const count = Math.min(
        pool.length,
        Math.max(1, pool[0]?.poolDrawCount ?? 1),
      );
      return shuffled(pool, seed)
        .slice(0, count)
        .map((question) => question.id);
    }),
  );
  return questions.filter(
    (question) => !question.poolId || selectedIds.has(question.id),
  );
}

function safeQuestion(question: QuizQuestion, optionOrder: string[]) {
  return {
    id: question.id,
    prompt: question.prompt,
    type: question.type,
    options: optionOrder,
    ...(question.type === "matching"
      ? {
          matchingPairs: (question.matchingPairs ?? []).map((pair) => ({
            id: pair.id,
            left: pair.left,
          })),
          matchingChoices: optionOrder,
        }
      : {}),
    points: question.points,
    difficulty: question.difficulty,
    timeLimitSeconds: question.timeLimitSeconds,
    media: question.media,
  };
}

/**
 * Whether a verdict may accompany each response. Only an "immediate" reveal
 * policy releases an answer mid-attempt; everything else waits.
 */
function immediateFeedback(experience: QuizExperience) {
  return experience.revealAnswers === "immediate";
}

function cleanResponse(value: unknown) {  if (typeof value === "string") return value.slice(0, 12_000);
  if (Array.isArray(value))
    return value
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.slice(0, 2_000))
      .slice(0, 100);
  return "";
}

/** A number someone wrote: blank is no answer, not zero (Number("") is 0). */
function writtenNumber(value: unknown) {
  if (typeof value === "number") return value;
  if (typeof value !== "string" || !value.trim()) return Number.NaN;
  return Number(value.trim());
}

function normalized(value: unknown) {
  return String(value ?? "")
    .trim()
    .toLocaleLowerCase();
}

/**
 * A written answer the Marker marks: a long response, and a short answer that
 * does not match the expected one word for word (it may still be right).
 */
function writtenAnswer(question: QuizQuestion, exactlyRight: boolean | null) {
  return question.type === "long_response" || (question.type === "short_answer" && exactlyRight !== true);
}

function questionResult(question: QuizQuestion, response: unknown, storedMark?: QuizMark) {
  const actualArray = Array.isArray(response) ? response.map(normalized) : [];
  const expectedArray = (
    question.correctAnswers?.length
      ? question.correctAnswers
      : question.type === "ordering"
        ? question.options
        : []
  ).map(normalized);
  const matchingExpected = (question.matchingPairs ?? []).map(
    (pair) => `${pair.id}:${normalized(pair.right)}`,
  );
  const correct: boolean | null =
    question.type === "long_response"
      ? null
      : question.type === "numeric"
        ? (() => {
            const actual = writtenNumber(response);
            const expected = writtenNumber(question.correctAnswer);
            return (
              Number.isFinite(actual) &&
              Number.isFinite(expected) &&
              Math.abs(actual - expected) <= (question.numericTolerance ?? 0)
            );
          })()
        : question.type === "fill_blank"
          ? [question.correctAnswer, ...(question.correctAnswers ?? [])]
              .map(normalized)
              .filter(Boolean)
              .includes(normalized(response))
          : question.type === "matching"
            ? actualArray.length === matchingExpected.length &&
              [...actualArray].sort().join("\u0000") ===
                [...matchingExpected].sort().join("\u0000")
            : question.type === "select_all"
              ? [...actualArray].sort().join("\u0000") ===
                [...expectedArray].sort().join("\u0000")
              : question.type === "ordering"
                ? actualArray.length === expectedArray.length &&
                  actualArray.every(
                    (value, index) => value === expectedArray[index],
                  )
                : shortAnswerMatches(response, question.correctAnswer);
  const written = writtenAnswer(question, correct) && answered(response);
  // A mark counts only for the answer it marked.
  const mark = written && storedMark && storedMark.responseKey === responseKey(response) ? storedMark : undefined;
  if (mark) {
    const awarded = Math.max(0, Math.min(question.points, mark.awarded));
    return {
      questionId: question.id,
      // Full marks is right, none is wrong; in between is part-way.
      correct: awarded >= question.points ? true : awarded <= 0 ? false : null,
      ...(awarded > 0 && awarded < question.points ? { partial: true } : {}),
      awardedPoints: awarded,
      maxPoints: question.points,
      response,
      expected: question.correctAnswer ?? "",
      explanation: question.explanation,
      marking: { awarded, max: question.points, feedback: mark.feedback, agentId: mark.agentId, agentTitle: mark.agentTitle },
    };
  }
  return {
    questionId: question.id,
    correct,
    ...(written ? { needsMarking: true } : {}),
    awardedPoints: correct === true ? question.points : 0,
    maxPoints: correct === null ? 0 : question.points,
    response,
    expected:
      question.type === "matching"
        ? (question.matchingPairs?.map(
            (pair) => `${pair.left} → ${pair.right}`,
          ) ?? [])
        : question.type === "select_all" || question.type === "ordering"
          ? question.correctAnswers?.length
            ? question.correctAnswers
            : question.options
          : (question.correctAnswer ?? ""),
    explanation: question.explanation,
    advisoryFeedback:
      question.feedback ||
      (question.type === "long_response"
        ? question.rubric ||
          "Review your response against the explanation."
        : undefined) ||
      undefined,
  };
}

async function attemptProjection(
  ctx: Parameters<typeof requireArtifactCapability>[0],
  attempt: Doc<"quizPracticeAttempts">,
) {
  const snapshot = record(attempt.quizSnapshot);
  const experience = normalizeQuizExperience(record(snapshot.settings));
  const questions = Array.isArray(snapshot.questions)
    ? (snapshot.questions as QuizQuestion[])
    : [];
  const _manifestByQuestion = new Map(
    attempt.presentationManifest.map((entry) => [entry.questionId, entry]),
  );
  const responses = await ctx.db
    .query("quizPracticeResponses")
    .withIndex("by_attempt", (q) => q.eq("attemptId", attempt._id))
    .collect();
  const responseByQuestion = new Map(
    responses.map((entry) => [entry.questionId, entry.response]),
  );
  const markByQuestion = new Map(
    responses.flatMap((entry) => (entry.mark ? [[entry.questionId, entry.mark] as const] : [])),
  );
  const ordered = attempt.presentationManifest.flatMap((entry) => {
    const question = questions.find(
      (candidate) => candidate.id === entry.questionId,
    );
    return question ? [safeQuestion(question, entry.optionOrder)] : [];
  });
  // Answers are withheld here, not in the browser. An answer that has not been
  // released never leaves the server, so no client, export or model can reach
  // it early (§11C).
  const now = Date.now();
  const revealed = canRevealQuizAnswers(experience, {
    attempt: {
      status: attempt.status === "submitted" ? "submitted" : "in_progress",
      ...(attempt.submittedAt ? { submittedAt: attempt.submittedAt } : {}),
    },
    viewer: "learner",
    now,
  });
  const result =
    attempt.status === "submitted" && revealed
      ? questions.map((question) =>
          questionResult(question, responseByQuestion.get(question.id) ?? "", markByQuestion.get(question.id)),
        )
      : undefined;
  return {
    attemptId: attempt._id,
    artifactId: attempt.artifactId,
    artifactVersionId: attempt.artifactVersionId,
    contentHash: attempt.contentHash,
    status: attempt.status,
    questions: ordered,
    responses: Object.fromEntries(responseByQuestion),
    score: attempt.score,
    maxScore: attempt.maxScore,
    percentage: attempt.percentage,
    startedAt: attempt.startedAt,
    submittedAt: attempt.submittedAt,
    elapsedMs: attempt.elapsedMs,
    ...(attempt.timeElapsed ? { timeElapsed: true } : {}),
    settings: record(snapshot.settings),
    experience,
    // The clock is derived from the server's startedAt, so a refresh resumes
    // the same attempt with the time that has actually passed (§11C).
    timeRemainingMs: quizTimeRemainingMs(experience, attempt, now),
    answersRevealed: revealed,
    instructions:
      typeof record(snapshot.settings).instructions === "string"
        ? String(record(snapshot.settings).instructions)
        : "",
    ...(result ? { results: result } : {}),
  };
}

/**
 * The attempt's score from its answers and the marks written answers have.
 * A written answer counts once it is marked, so a mark that arrives after
 * submitting raises the score it belongs to.
 */
function scoreOf(attempt: Doc<"quizPracticeAttempts">, responses: readonly Doc<"quizPracticeResponses">[]) {
  const snapshot = record(attempt.quizSnapshot);
  const questions = Array.isArray(snapshot.questions) ? (snapshot.questions as QuizQuestion[]) : [];
  const byQuestion = new Map(responses.map((entry) => [entry.questionId, entry]));
  const results = questions.map((question) =>
    questionResult(question, byQuestion.get(question.id)?.response ?? "", byQuestion.get(question.id)?.mark),
  );
  const score = results.reduce((total, result) => total + result.awardedPoints, 0);
  const maxScore = results.reduce((total, result) => total + result.maxPoints, 0);
  return { score, maxScore, percentage: maxScore ? Math.round((score / maxScore) * 10_000) / 100 : 0 };
}

export const start = mutation({
  args: {
    artifactId: v.id("spectraArtifacts"),
    clientAttemptId: v.string(),
    /** The questions of a quiz kept on the owner's computer, which Spectra doesn't hold. */
    deviceContent: v.optional(v.any()),
    /** Trying your own quiz where it is shown, before it has been published. */
    ownDraft: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { actor, artifact: stored } = await requireArtifactCapability(
      ctx,
      args.artifactId,
      "use",
    );
    if (stored.blueprintKey !== "quiz" || stored.status !== "active")
      throw new Error("QUIZ_PRACTICE_UNAVAILABLE");
    const own = stored.ownerAccountId === actor.accountId;
    const onDevice = stored.storageHome === "device";
    if (onDevice && !own) throw new Error("QUIZ_PRACTICE_UNAVAILABLE");
    // An expected answer rather than a failure: the caller reads the quiz from Bridge and asks again.
    if (onDevice && args.deviceContent === undefined) return { keptOnDevice: true as const };
    const artifact = onDevice ? { ...stored, content: args.deviceContent } : stored;
    if (!onDevice && record(artifact.content).published !== true && !(own && args.ownDraft))
      throw new Error("QUIZ_PRACTICE_NOT_PUBLISHED: This quiz is still publishing. Try again in a moment.");
    const clientAttemptId = args.clientAttemptId.trim().slice(0, 180);
    if (clientAttemptId.length < 8) throw new Error("QUIZ_ATTEMPT_ID_INVALID");
    const existing = await ctx.db
      .query("quizPracticeAttempts")
      .withIndex("by_account_client", (q) =>
        q
          .eq("accountId", actor.accountId)
          .eq("clientAttemptId", clientAttemptId),
      )
      .unique();
    if (existing) return attemptProjection(ctx, existing);
    const questions = questionsFrom(artifact);
    if (!questions.length) throw new Error("QUIZ_HAS_NO_QUESTIONS");
    const settings = record(record(artifact.content).settings);
    const experience: QuizExperience = normalizeQuizExperience(settings);
    // One decision covers attempt limits and the closing deadline, so the
    // server and the surface can never disagree about whether a person may
    // start (§11C).
    const existingAttempts = await ctx.db
      .query("quizPracticeAttempts")
      .withIndex("by_account_artifact_started", (q) =>
        q.eq("accountId", actor.accountId).eq("artifactId", artifact._id),
      )
      .collect();
    const decision = canStartQuizAttempt(experience, {
      attemptsUsed: existingAttempts.length,
      now: Date.now(),
    });
    if (!decision.allowed)
      throw new Error(`QUIZ_PRACTICE_UNAVAILABLE: ${decision.reason}`);
    const seed = { value: Number.parseInt(hash(clientAttemptId), 16) >>> 0 };
    const selectedQuestions = pooledQuestions(questions, seed);
    const snapshot = {
      title: artifact.title,
      settings,
      questions: selectedQuestions,
    };
    const encoded = JSON.stringify(snapshot);
    const orderedQuestions =
      settings.shuffleQuestions === true
        ? shuffled(selectedQuestions, seed)
        : selectedQuestions;
    const presentationManifest = orderedQuestions.map((question) => ({
      questionId: question.id,
      optionOrder:
        question.type === "matching"
          ? shuffled(
              (question.matchingPairs ?? []).map((pair) => pair.right),
              seed,
            )
          : question.type === "ordering" || settings.shuffleOptions === true
            ? shuffled(question.options, seed)
            : question.options,
    }));
    const now = Date.now();
    const attemptId = await ctx.db.insert("quizPracticeAttempts", {
      accountId: actor.accountId,
      schoolId: actor.schoolId,
      artifactId: artifact._id,
      artifactVersionId: artifact.currentVersionId,
      clientAttemptId,
      status: "in_progress",
      quizSnapshot: snapshot,
      contentHash: hash(encoded),
      presentationManifest,
      startedAt: now,
      updatedAt: now,
    });
    const attempt = await ctx.db.get(attemptId);
    if (!attempt) throw new Error("QUIZ_ATTEMPT_UNAVAILABLE");
    return attemptProjection(ctx, attempt);
  },
});

export const saveResponse = mutation({
  args: {
    attemptId: v.id("quizPracticeAttempts"),
    questionId: v.string(),
    response: v.any(),
    clientMutationId: v.string(),
  },
  handler: async (ctx, args) => {
    const attempt = await ctx.db.get(args.attemptId);
    if (!attempt) throw new Error("QUIZ_ATTEMPT_UNAVAILABLE");
    const { actor } = await requireArtifactCapability(
      ctx,
      attempt.artifactId,
      "use",
    );
    if (
      attempt.accountId !== actor.accountId ||
      attempt.status !== "in_progress"
    )
      throw new Error("QUIZ_ATTEMPT_NOT_EDITABLE");
    const snapshot = record(attempt.quizSnapshot);
    const experience = normalizeQuizExperience(record(snapshot.settings));
    // A timed attempt stops accepting responses when its own clock runs out,
    // whatever the tab believes the remaining time to be.
    if (quizAttemptHasExpired(experience, attempt, Date.now()))
      throw new Error("QUIZ_ATTEMPT_TIME_ELAPSED");
    const questions = Array.isArray(snapshot.questions)
      ? (snapshot.questions as QuizQuestion[])
      : [];
    const questionId = args.questionId.trim();
    if (!questions.some((question) => question.id === questionId))
      throw new Error("QUIZ_QUESTION_UNAVAILABLE");
    const clientMutationId = args.clientMutationId.trim().slice(0, 180);
    if (clientMutationId.length < 8)
      throw new Error("QUIZ_RESPONSE_ID_INVALID");
    const duplicate = await ctx.db
      .query("quizPracticeResponses")
      .withIndex("by_account_mutation", (q) =>
        q
          .eq("accountId", actor.accountId)
          .eq("clientMutationId", clientMutationId),
      )
      .unique();
    if (duplicate) {
      const snapshot = record(attempt.quizSnapshot);
      const questions = Array.isArray(snapshot.questions)
        ? (snapshot.questions as QuizQuestion[])
        : [];
      const question = questions.find(
        (candidate) => candidate.id === args.questionId.trim(),
      );
      return {
        responseId: duplicate._id,
        reused: true,
        timeRemainingMs: quizTimeRemainingMs(experience, attempt, Date.now()),
        ...(question && immediateFeedback(experience)
          ? { result: questionResult(question, duplicate.response, duplicate.mark) }
          : {}),
      };
    }
    const current = await ctx.db
      .query("quizPracticeResponses")
      .withIndex("by_attempt_question", (q) =>
        q.eq("attemptId", attempt._id).eq("questionId", questionId),
      )
      .unique();
    const now = Date.now();
    const response = cleanResponse(args.response);
    const responseId = current
      ? (await ctx.db.patch(current._id, {
          response,
          clientMutationId,
          // A changed answer needs marking again; the same one keeps its mark.
          ...(current.mark && current.mark.responseKey !== responseKey(response) ? { mark: undefined } : {}),
          updatedAt: now,
        }),
        current._id)
      : await ctx.db.insert("quizPracticeResponses", {
          attemptId: attempt._id,
          accountId: actor.accountId,
          questionId,
          response,
          clientMutationId,
          updatedAt: now,
        });
    await ctx.db.patch(attempt._id, { updatedAt: now });
    const question = questions.find((candidate) => candidate.id === questionId);
    return {
      responseId,
      reused: false,
      // The clock travels back with every saved answer, so a tab that has been
      // asleep, throttled or offline re-anchors on the server rather than
      // drifting further from it (§11C).
      timeRemainingMs: quizTimeRemainingMs(experience, attempt, now),
      ...(question && immediateFeedback(experience)
        ? { result: questionResult(question, response, current?.mark) }
        : {}),
    };
  },
});

export const submit = mutation({
  args: {
    attemptId: v.id("quizPracticeAttempts"),
    clientSubmissionId: v.string(),
  },
  handler: async (ctx, args) => {
    const attempt = await ctx.db.get(args.attemptId);
    if (!attempt) throw new Error("QUIZ_ATTEMPT_UNAVAILABLE");
    const { actor } = await requireArtifactCapability(
      ctx,
      attempt.artifactId,
      "use",
    );
    if (attempt.accountId !== actor.accountId)
      throw new Error("QUIZ_ATTEMPT_UNAVAILABLE");
    if (attempt.status === "submitted") return attemptProjection(ctx, attempt);
    const clientSubmissionId = args.clientSubmissionId.trim().slice(0, 180);
    if (clientSubmissionId.length < 8)
      throw new Error("QUIZ_SUBMISSION_ID_INVALID");
    const responses = await ctx.db
      .query("quizPracticeResponses")
      .withIndex("by_attempt", (q) => q.eq("attemptId", attempt._id))
      .collect();
    const snapshot = record(attempt.quizSnapshot);
    const experience = normalizeQuizExperience(record(snapshot.settings));
    const { score, maxScore } = scoreOf(attempt, responses);
    const now = Date.now();
    // A submission after the clock ran out is still recorded, and the elapsed
    // time is capped at the time that was allowed rather than the wall clock —
    // a late network round trip is not extra time the learner took.
    const expired = quizAttemptHasExpired(experience, attempt, now);
    const allowedMs =
      experience.timing === "countdown" && experience.countdownSeconds
        ? experience.countdownSeconds * 1000
        : undefined;
    await ctx.db.patch(attempt._id, {
      status: "submitted",
      score,
      maxScore,
      percentage: maxScore ? Math.round((score / maxScore) * 10_000) / 100 : 0,
      clientSubmissionId,
      submittedAt: now,
      elapsedMs: Math.max(
        0,
        Math.min(now - attempt.startedAt, allowedMs ?? Number.MAX_SAFE_INTEGER),
      ),
      ...(expired ? { timeElapsed: true } : {}),
      updatedAt: now,
    });
    const submitted = await ctx.db.get(attempt._id);
    if (!submitted) throw new Error("QUIZ_ATTEMPT_UNAVAILABLE");
    return attemptProjection(ctx, submitted);
  },
});

export const listMine = query({
  args: { artifactId: v.id("spectraArtifacts"), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const { actor, artifact } = await requireArtifactCapability(
      ctx,
      args.artifactId,
      "use",
    );
    if (artifact.blueprintKey !== "quiz")
      throw new Error("QUIZ_PRACTICE_UNAVAILABLE");
    const attempts = await ctx.db
      .query("quizPracticeAttempts")
      .withIndex("by_account_artifact_started", (q) =>
        q.eq("accountId", actor.accountId).eq("artifactId", artifact._id),
      )
      .order("desc")
      .take(Math.max(1, Math.min(args.limit ?? 20, 100)));
    return Promise.all(
      attempts
        .filter((attempt) => {
          if (attempt.status === "submitted") return true;
          const snapshot = record(attempt.quizSnapshot);
          return record(snapshot.settings).allowResume !== false;
        })
        .map((attempt) => attemptProjection(ctx, attempt)),
    );
  },
});

/**
 * What the owner is allowed to know about everyone's attempts (§11C).
 *
 * This reports on the cohort, never on a person: no account is named and no
 * individual response is returned, so a quiz configured for anonymous responses
 * is served by exactly the same code path as an assigned one. The quiz's own
 * configuration decides whether there is anything to report at all — a quiz that
 * keeps nothing has nothing to aggregate, and one whose results belong to the
 * learner is not the owner's to read.
 */
export const aggregateForOwner = query({
  args: { artifactId: v.id("spectraArtifacts") },
  handler: async (ctx, args) => {
    const { artifact } = await requireArtifactCapability(
      ctx,
      args.artifactId,
      "modify",
    );
    if (artifact.blueprintKey !== "quiz")
      throw new Error("QUIZ_PRACTICE_UNAVAILABLE");
    const experience = normalizeQuizExperience(
      record(record(artifact.content).settings),
    );
    if (!quizResponsesArePersisted(experience))
      return {
        available: false as const,
        reason:
          "This quiz does not keep responses, so there is nothing to report.",
      };
    if (!canViewQuizResults(experience, "teacher"))
      return {
        available: false as const,
        reason: "Results for this quiz belong to the learner.",
      };
    const attempts = await ctx.db
      .query("quizPracticeAttempts")
      .withIndex("by_artifact_started", (q) => q.eq("artifactId", artifact._id))
      .order("desc")
      .take(1_000);
    const submitted = attempts.filter(
      (attempt) => attempt.status === "submitted",
    );
    const questions = questionsFrom(artifact);
    const perQuestion = new Map(
      questions.map((question) => [
        question.id,
        {
          questionId: question.id,
          prompt: question.prompt.slice(0, 400),
          answered: 0,
          correct: 0,
          // How often each distinct answer was given. Options are the quiz's own
          // words, so this shows which distractor is doing the work.
          responses: new Map<string, number>(),
        },
      ]),
    );
    for (const attempt of submitted) {
      const responses = await ctx.db
        .query("quizPracticeResponses")
        .withIndex("by_attempt", (q) => q.eq("attemptId", attempt._id))
        .collect();
      const snapshot = record(attempt.quizSnapshot);
      const pinned = Array.isArray(snapshot.questions)
        ? (snapshot.questions as QuizQuestion[])
        : [];
      for (const entry of responses) {
        const bucket = perQuestion.get(entry.questionId);
        if (!bucket) continue;
        const question = pinned.find(
          (candidate) => candidate.id === entry.questionId,
        );
        if (!question) continue;
        bucket.answered += 1;
        if (questionResult(question, entry.response, entry.mark).correct === true)
          bucket.correct += 1;
        const label = Array.isArray(entry.response)
          ? entry.response.map((value) => String(value)).join(", ")
          : String(entry.response ?? "");
        const key = label.slice(0, 200);
        if (key)
          bucket.responses.set(key, (bucket.responses.get(key) ?? 0) + 1);
      }
    }
    const scores = submitted.flatMap((attempt) =>
      typeof attempt.percentage === "number" ? [attempt.percentage] : [],
    );
    return {
      available: true as const,
      // Cohort size, not a roster. Anonymity is a property of the data returned,
      // not of what the surface chooses to draw.
      attemptCount: attempts.length,
      submittedCount: submitted.length,
      inProgressCount: attempts.length - submitted.length,
      timeElapsedCount: submitted.filter((attempt) => attempt.timeElapsed)
        .length,
      averagePercentage: scores.length
        ? Math.round(
            (scores.reduce((total, value) => total + value, 0) /
              scores.length) *
              10,
          ) / 10
        : undefined,
      questions: [...perQuestion.values()].map((bucket) => ({
        questionId: bucket.questionId,
        prompt: bucket.prompt,
        answered: bucket.answered,
        correct: bucket.correct,
        commonResponses: [...bucket.responses.entries()]
          .sort((left, right) => right[1] - left[1])
          .slice(0, 5)
          .map(([response, count]) => ({ response, count })),
      })),
    };
  },
});

const signedArgs = {
  timestamp: v.number(),
  nonce: v.string(),
  signature: v.string(),
};

/**
 * The written answers in an attempt that still need the Marker, with what it
 * marks against (the question, its answer and rubric). Only the marking route
 * can ask: it is signed by the server, because the answers are in it. An
 * answer is marked once it can be shown: straight away when the quiz gives
 * feedback on each answer, otherwise once the attempt is submitted (and its
 * marks wait for the quiz's own reveal).
 */
export const beginMarking = mutation({
  args: {
    attemptId: v.id("quizPracticeAttempts"),
    questionIds: v.optional(v.array(v.string())),
    ...signedArgs,
  },
  handler: async (ctx, args) => {
    const attempt = await ctx.db.get(args.attemptId);
    if (!attempt) throw new Error("QUIZ_ATTEMPT_UNAVAILABLE");
    const { actor, artifact } = await requireArtifactCapability(ctx, attempt.artifactId, "use");
    if (attempt.accountId !== actor.accountId) throw new Error("QUIZ_ATTEMPT_UNAVAILABLE");
    await verifyAgentBridge(ctx, actor, "quiz-mark-begin", attempt._id, {
      payloadDigest: (args.questionIds ?? []).join("|"),
      timestamp: args.timestamp,
      nonce: args.nonce,
      signature: args.signature,
    });
    const snapshot = record(attempt.quizSnapshot);
    const experience = normalizeQuizExperience(record(snapshot.settings));
    if (attempt.status !== "submitted" && !immediateFeedback(experience)) return { questions: [], quiz: null };
    await assertPlatformRunning(ctx, "ai");
    await assertAiAllowance(ctx, actor.accountId, Date.now());
    const questions = Array.isArray(snapshot.questions) ? (snapshot.questions as QuizQuestion[]) : [];
    const wanted = args.questionIds?.length ? new Set(args.questionIds) : null;
    const responses = await ctx.db
      .query("quizPracticeResponses")
      .withIndex("by_attempt", (q) => q.eq("attemptId", attempt._id))
      .collect();
    const byQuestion = new Map(responses.map((entry) => [entry.questionId, entry]));
    const pending = questions.flatMap((question, index) => {
      if (wanted && !wanted.has(question.id)) return [];
      const entry = byQuestion.get(question.id);
      if (!entry) return [];
      const result = questionResult(question, entry.response, entry.mark);
      if (!("needsMarking" in result) || !result.needsMarking) return [];
      return [{
        questionId: question.id,
        number: index + 1,
        type: question.type,
        prompt: question.prompt,
        points: question.points,
        ...(question.correctAnswer ? { answer: question.correctAnswer } : {}),
        ...(question.rubric ? { rubric: question.rubric } : {}),
        ...(question.explanation ? { explanation: question.explanation } : {}),
        response: entry.response,
        responseKey: responseKey(entry.response),
      }];
    });
    const workspaceId = artifact.createdFrom?.workspaceId;
    return {
      questions: pending.slice(0, 20),
      quiz: {
        title: typeof snapshot.title === "string" ? snapshot.title : artifact.title,
        ...(workspaceId ? { workspaceId: String(workspaceId) } : {}),
      },
    };
  },
});

/**
 * Keep the Marker's mark for one answer, as the marking route reports it
 * (signed, so a browser cannot award marks), and meter what it spent. A mark
 * for an answer changed since is dropped. A submitted attempt's score is
 * worked out again with it.
 */
export const recordMark = mutation({
  args: {
    attemptId: v.id("quizPracticeAttempts"),
    questionId: v.string(),
    responseKey: v.string(),
    awarded: v.number(),
    feedback: v.string(),
    agentId: v.string(),
    agentTitle: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    ...signedArgs,
  },
  handler: async (ctx, args) => {
    const attempt = await ctx.db.get(args.attemptId);
    if (!attempt) throw new Error("QUIZ_ATTEMPT_UNAVAILABLE");
    const { actor } = await requireArtifactCapability(ctx, attempt.artifactId, "use");
    if (attempt.accountId !== actor.accountId) throw new Error("QUIZ_ATTEMPT_UNAVAILABLE");
    await verifyAgentBridge(ctx, actor, "quiz-mark", attempt._id, {
      payloadDigest: quizMarkDigest(args),
      timestamp: args.timestamp,
      nonce: args.nonce,
      signature: args.signature,
    });
    const now = Date.now();
    await recordModelTokenUsage(ctx, {
      ...(actor.schoolId ? { schoolId: actor.schoolId } : {}),
      accountId: actor.accountId,
      inputTokens: Math.max(0, Math.round(args.inputTokens)),
      outputTokens: Math.max(0, Math.round(args.outputTokens)),
      sourceType: "quiz_marking",
      sourceId: attempt._id,
      idempotencyPrefix: `quiz-mark:${args.nonce}`,
      occurredAt: now,
    });
    const snapshot = record(attempt.quizSnapshot);
    const experience = normalizeQuizExperience(record(snapshot.settings));
    const questions = Array.isArray(snapshot.questions) ? (snapshot.questions as QuizQuestion[]) : [];
    const question = questions.find((candidate) => candidate.id === args.questionId);
    const entry = await ctx.db
      .query("quizPracticeResponses")
      .withIndex("by_attempt_question", (q) => q.eq("attemptId", attempt._id).eq("questionId", args.questionId))
      .unique();
    if (!question || !entry || responseKey(entry.response) !== args.responseKey) return { stale: true as const };
    const mark: QuizMark = {
      responseKey: args.responseKey,
      awarded: Math.max(0, Math.min(question.points, Math.round(args.awarded * 2) / 2)),
      max: question.points,
      feedback: args.feedback.slice(0, QUIZ_MARK_FEEDBACK_CHARS),
      agentId: args.agentId.slice(0, 200),
      agentTitle: args.agentTitle.slice(0, 120),
      markedAt: now,
    };
    await ctx.db.patch(entry._id, { mark });
    if (attempt.status === "submitted") {
      const responses = await ctx.db
        .query("quizPracticeResponses")
        .withIndex("by_attempt", (q) => q.eq("attemptId", attempt._id))
        .collect();
      await ctx.db.patch(attempt._id, { ...scoreOf(attempt, responses), updatedAt: now });
      const updated = await ctx.db.get(attempt._id);
      return { attempt: updated ? await attemptProjection(ctx, updated) : undefined };
    }
    return immediateFeedback(experience) ? { result: questionResult(question, entry.response, mark) } : {};
  },
});
