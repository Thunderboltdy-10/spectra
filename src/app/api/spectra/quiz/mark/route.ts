import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { callSpectraModel } from "@/features/spectra/ai/harness/model";
import { ProviderUnavailableError } from "@/features/spectra/ai/harness/types";
import { countedSideWork } from "@/features/spectra/ai/side-usage";
import { convexMutation } from "@/lib/convex-server";
import { readConvexError } from "../../../../../../shared/convex-error.mjs";
import { quizMarkDigest } from "../../../../../../shared/quiz-marking";
import { signAgentBridge, turnTokens } from "../../agents/model-work";
import { chooseMarker, courseTerms, markingMessages, parseMarks, record, studentNotes, type MarkingInput } from "./marking";

/*
 * Marks the written answers in a quiz attempt with Spectra's Marker: the
 * Marker for the quiz's class when it has one, otherwise the class Marker
 * whose subject the quiz is plainly about, otherwise the general one. It is
 * the same Marker as in a conversation, told it is marking inside a quiz so
 * it keeps to the shortest write-up. Marks are signed by the server when they
 * are kept, so a browser cannot award its own.
 */

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request) {
  try {
    const session = await auth();
    if (!session.userId) throw new Error("AUTH_NOT_SIGNED_IN");
    const userId = session.userId;
    const body = record(await request.json().catch(() => null));
    const attemptId = typeof body.attemptId === "string" ? body.attemptId : "";
    if (!attemptId) throw new Error("QUIZ_ATTEMPT_UNAVAILABLE");
    const questionIds = Array.isArray(body.questionIds)
      ? body.questionIds.filter((id): id is string => typeof id === "string").slice(0, 50)
      : [];

    const input = await convexMutation<Record<string, unknown>, MarkingInput>("quizPractice:beginMarking", {
      attemptId,
      ...(questionIds.length ? { questionIds } : {}),
      ...signAgentBridge("quiz-mark-begin", userId, attemptId, questionIds.join("|")),
    });
    if (!input.questions.length) return NextResponse.json({ ok: true, marked: [] });

    const { agent, place } = await chooseMarker(userId, input);
    const [terms, notes] = await Promise.all([courseTerms(place), studentNotes(input.quiz?.workspaceId)]);
    const messages = markingMessages(agent, input.questions, terms, input.quiz?.title ?? "Quiz", notes);
    const turn = await countedSideWork(() => callSpectraModel({
      messages,
      signal: request.signal,
      reasoning: "low",
      maxTokens: Math.min(6_000, 500 + input.questions.length * 450),
      title: "Spectra quiz marking",
      job: "answer",
    }));
    const spent = turnTokens(turn.usage);
    const marks = parseMarks(turn.text, input.questions);
    let result: Record<string, unknown> = {};
    const results: unknown[] = [];
    for (const [index, mark] of marks.entries()) {
      // What the call spent is reported once, with the first mark.
      const tokens = index === 0 ? spent : { inputTokens: 0, outputTokens: 0 };
      const report = {
        questionId: mark.question.questionId,
        responseKey: mark.question.responseKey,
        awarded: mark.awarded,
        feedback: mark.feedback,
        agentId: agent.id,
        inputTokens: Math.round(tokens.inputTokens),
        outputTokens: Math.round(tokens.outputTokens),
      };
      result = await convexMutation<Record<string, unknown>, Record<string, unknown>>("quizPractice:recordMark", {
        attemptId,
        ...report,
        agentTitle: agent.title,
        ...signAgentBridge("quiz-mark", userId, attemptId, quizMarkDigest(report)),
      });
      if (result.result) results.push(result.result);
    }
    return NextResponse.json({
      ok: true,
      marked: marks.map((mark) => mark.question.questionId),
      unmarked: input.questions.filter((question) => !marks.some((mark) => mark.question === question)).map((question) => question.questionId),
      results,
      ...(result.attempt ? { attempt: result.attempt } : {}),
    });
  } catch (error) {
    const { code, message } = readConvexError(error);
    const status = /AUTH_NOT_SIGNED_IN/.test(message)
      ? 401
      : /AUTH_RESOURCE_FORBIDDEN|permission/i.test(message)
        ? 403
        : error instanceof ProviderUnavailableError
          ? 503
          : 400;
    const sentence = code ? message.slice(code.length).replace(/^:\s*/, "") : "";
    return NextResponse.json(
      {
        ok: false,
        error: {
          code,
          message:
            error instanceof ProviderUnavailableError
              ? "Spectra could not reach the AI model. Try again in a moment."
              : sentence || "Spectra could not mark this answer. Try again.",
        },
      },
      { status },
    );
  }
}
