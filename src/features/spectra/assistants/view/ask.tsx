import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQueries, useQuery } from "convex/react";
import { Providers } from "@/components/providers";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { answersLine, partsOf, SKIP_QUESTION } from "../../../../../shared/questions";
import type { HarnessAnswerValue } from "../../ai/harness-exchange";
import { AnsweredInputs, HarnessInputPanel } from "../../components/harness-run-parts";
import { InlineEmphasis } from "../../components/inline-emphasis";
import type { StepOutcome } from "../actions";
import { ProposalList } from "../../proposals/proposal-list";
import { addedWords, answeredWords } from "../../proposals/proposal-words";
import { placeAddress } from "../../proposals/use-proposals";
import type { AskedInput, ViewPayload } from "../contract";
import { answerChat, tellQuietly } from "./host";
import { askSpectra, openView } from "./session";

/*
 * Something only the person can answer, asked in the conversation. Their press
 * goes straight to Spectra as them; the assistant only hears what came of it.
 */
export function AskCard({ ask }: { ask: AskedInput }) {
  return (
    <Signed line={ask.question}>
      <Asked ask={ask} />
    </Signed>
  );
}

/** A card that acts as the person: its words first, its controls once Spectra is open. */
function Signed({ line, children }: { line: string; children: ReactNode }) {
  const [state, setState] = useState<"opening" | "open" | { failed: string }>("opening");
  const [round, setRound] = useState(0);
  useEffect(() => {
    let current = true;
    openView().then(
      () => current && setState("open"),
      (error: unknown) => current && setState({ failed: error instanceof Error ? error.message : "Spectra couldn't be opened." }),
    );
    return () => {
      current = false;
    };
  }, [round]);
  if (state === "open") return <Providers>{children}</Providers>;
  return (
    <div className="host-asked" aria-busy={state === "opening"}>
      <p>
        <InlineEmphasis text={line} />
      </p>
      {state === "opening" ? null : (
        <p role="alert">
          {state.failed}{" "}
          <button
            type="button"
            className="spectra-answer-press"
            onClick={() => {
              setState("opening");
              setRound((now) => now + 1);
            }}
          >
            Try again
          </button>
        </p>
      )}
    </div>
  );
}

type ProposalPayload = Extract<ViewPayload, { view: "proposal" }>;

/** Something the assistant would make or tidy: Spectra's own drawing of it, answered here. */
export function ProposalView({ payload, onOpen }: { payload: ProposalPayload; onOpen: (payload: ViewPayload) => void }) {
  return (
    <Signed line={payload.title}>
      <Proposed payload={payload} onOpen={onOpen} />
    </Signed>
  );
}

function Proposed({ payload, onOpen }: { payload: ProposalPayload; onOpen: (payload: ViewPayload) => void }) {
  const proposal = useQuery(api.proposals.get, { proposalId: payload.proposalId });
  // One declined right here keeps its line; one settled earlier, or somewhere else, says so.
  const [answered, setAnswered] = useState(false);
  if (proposal === undefined) return <div className="host-snippet-wait" role="status" aria-label="Opening" />;
  if (!answered && (!proposal || proposal.status === "declined" || proposal.status === "replaced" || (proposal.status === "offered" && !proposal.alive)))
    return <p className="proposal-done">{proposal?.status === "declined" ? proposal.setUp ? "Nothing was added. Ask for it whenever you like." : "Left as it is. Spectra won't suggest it again." : proposal?.status === "replaced" ? "Spectra has suggested something newer since." : "Nothing is left of this suggestion: things have moved since."}</p>;
  return (
    <ProposalList
      proposals={proposal ? [proposal] : []}
      onOpen={(done, title) => onOpen({ view: "page", title, at: done.nodeId ? placeAddress(done.nodeId) : "/library", ...(done.workUnitId && !done.nodeId ? { workUnitId: done.workUnitId } : {}) })}
      onAnswered={(given) => {
        setAnswered(true);
        if (given.setUp)
          return void tellQuietly(
            given.accepted
              ? `The user added what you drew to Spectra: ${addedWords(given.done?.added ?? { subjects: 0, works: 0, dates: 0, facts: 0 })}. File new things in those subjects from now on.`
              : "The user put the setup away for now. Nothing was added. Don't bring it up again unless they ask.",
          );
        tellQuietly(given.accepted ? `The user accepted the proposal "${given.title}" in Spectra. ${answeredWords(given)}` : `The user declined the proposal "${given.title}". Nothing changed. Don't suggest it again.`);
      }}
      onUndone={() => {
        setAnswered(false);
        tellQuietly(`The user took back their answer to the proposal "${proposal?.title ?? payload.title}". It waits again.`);
      }}
    />
  );
}

const lineOf = (ask: AskedInput, value: HarnessAnswerValue) => {
  if (value.kind === "approval") return value.allowed ? "Allowed" : "Not allowed";
  if (value.parts?.length) return answersLine(partsOf(ask), value.parts);
  return value.text === SKIP_QUESTION ? "Skipped" : (value.text ?? "Answered");
};

function Asked({ ask }: { ask: AskedInput }) {
  const [said, setSaid] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // Answered in another window, or on an earlier visit to this chat: the card says so instead of asking again.
  const queries = useMemo(() => ({ request: { query: api.assistantGrants.requestOf, args: { runId: ask.runId as Id<"spectraAiRuns"> } } }), [ask.runId]);
  const { request } = useQueries(queries) as { request?: { state: string } | null | Error };
  const over = request === null || (request && !(request instanceof Error) && request.state !== "waiting");

  const answer = async (value: HarnessAnswerValue) => {
    setFailed(null);
    const response = await askSpectra(
      "/run",
      new Request("https://spectra/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "answer", runId: ask.runId, executionId: ask.executionId, toolCallId: ask.toolCallId, answer: value, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      }),
    ).catch(() => null);
    if (!response?.ok) {
      setFailed((await response?.text().catch(() => "")) || "That didn't reach Spectra. Try again.");
      return false;
    }
    const outcome = (await response.json()) as StepOutcome;
    const line = lineOf(ask, value);
    setSaid(line);
    // It may have one more thing to ask, which the assistant has to show.
    const result =
      outcome.state === "done"
        ? `The user answered "${ask.question}": ${line}. ${outcome.text}`
        : outcome.state === "waiting"
          ? `The user answered "${ask.question}": ${line}. Spectra has one more thing to ask: call show_question with id "${outcome.ask.runId}".`
          : `The user answered "${ask.question}": ${line}. Spectra can't tell whether it went through, so look before you say anything about it.`;
    await answerChat(line, result);
    return true;
  };

  if (said || over) return <AnsweredInputs answers={[{ key: ask.toolCallId, question: ask.question, label: said ?? "Answered" }]} />;
  return (
    <>
      <HarnessInputPanel input={ask} onAnswer={answer} />
      {failed ? <p role="alert" className="host-asked-failed">{failed}</p> : null}
    </>
  );
}
