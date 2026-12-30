"use client";

import type { QuizQuestion } from "../components/artifact-content-model";
import { SpectraStoredText } from "../components/spectra-rich-content";
import { rightAnswers } from "../quiz/right-answers";

/*
 * A quiz on paper: every question with room to answer it, and the answers on a
 * page of their own at the end.
 */

const address = (assetId: string) => `/api/spectra/assets/content?assetId=${encodeURIComponent(assetId)}`;
export const letterOf = (index: number) => String.fromCharCode(65 + (index % 26));

/** The same jumble each time, and never the order the answer is in. */
export function jumbled<T>(list: readonly T[], seed: string): T[] {
  let state = 7;
  for (const letter of seed) state = (state * 31 + letter.charCodeAt(0)) >>> 0;
  const mixed = [...list];
  for (let at = mixed.length - 1; at > 0; at -= 1) {
    state = (state * 1_103_515_245 + 12_345) >>> 0;
    const other = state % (at + 1);
    [mixed[at], mixed[other]] = [mixed[other]!, mixed[at]!];
  }
  return mixed.length > 1 && mixed.every((item, index) => item === list[index]) ? [...mixed.slice(1), mixed[0]!] : mixed;
}

const optionsOf = (question: QuizQuestion) => (question.type === "true_false" && !question.options.length ? ["True", "False"] : question.type === "ordering" ? jumbled(question.options, question.id) : question.options);
const rightsOf = (question: QuizQuestion) => question.matchingChoices ?? jumbled((question.matchingPairs ?? []).flatMap((pair) => (pair.right ? [pair.right] : [])), question.id);
const Lines = ({ count }: { count: number }) => <div className="paper-lines">{Array.from({ length: count }, (_, index) => <i key={index} />)}</div>;

export function PaperQuestion({ question, number }: { question: QuizQuestion; number: number }) {
  const points = question.points ?? 1;
  return (
    <div className="paper-question" data-paper-item="">
      <span className="paper-question-number">{number}</span>
      <div>
        <SpectraStoredText value={question.prompt} fallback="Empty question" className="work-embed-question-prompt" />
        {question.media?.mediaType.startsWith("image/") ? (
          // eslint-disable-next-line @next/next/no-img-element -- read behind the person's sign-in
          <img className="paper-question-picture" src={address(question.media.assetId)} alt={question.media.altText || question.media.name} />
        ) : null}
        {question.type === "matching" ? (
          <div className="paper-matching">
            <ol>{(question.matchingPairs ?? []).map((pair) => <li key={pair.id}><i /><SpectraStoredText value={pair.left} inline /></li>)}</ol>
            <ol>{rightsOf(question).map((right, index) => <li key={index}><b>{letterOf(index)}</b><SpectraStoredText value={right} inline /></li>)}</ol>
          </div>
        ) : question.type === "short_answer" || question.type === "numeric" || question.type === "fill_blank" ? <Lines count={1} />
        : question.type === "long_response" ? <Lines count={7} />
        : (
          <ol className="paper-options" data-kind={question.type}>
            {optionsOf(question).map((option, index) => <li key={index}><b>{question.type === "ordering" ? "" : letterOf(index)}</b><SpectraStoredText value={option} inline /></li>)}
          </ol>
        )}
      </div>
      <small>{points === 1 ? "1 point" : `${points} points`}</small>
    </div>
  );
}

/** The answer as it is written on the answers' page: its letter, and its words. */
function Answer({ question, number }: { question: QuizQuestion; number: number }) {
  const options = optionsOf(question);
  const right = rightAnswers(question);
  const choice = question.type === "multiple_choice" || question.type === "true_false" || question.type === "select_all";
  return (
    <div className="paper-answer" data-paper-item="">
      <span className="paper-question-number">{number}</span>
      <div>
        {question.type === "matching" ? (question.matchingPairs ?? []).map((pair) => (
          <p key={pair.id}><SpectraStoredText value={pair.left} inline /> <b>{letterOf(Math.max(0, rightsOf(question).indexOf(pair.right ?? "")))}</b> <SpectraStoredText value={pair.right ?? ""} inline /></p>
        )) : right.map((answer, index) => (
          <p key={index}>{choice && options.includes(answer) ? <b>{letterOf(options.indexOf(answer))}</b> : question.type === "ordering" ? <b>{index + 1}</b> : null} <SpectraStoredText value={answer} inline /></p>
        ))}
        {question.type === "numeric" && question.numericTolerance ? <p>Within {question.numericTolerance}</p> : null}
        {question.type === "long_response" && question.rubric ? <SpectraStoredText value={question.rubric} /> : null}
        {question.explanation ? <small><SpectraStoredText value={question.explanation} /></small> : null}
      </div>
    </div>
  );
}

export function PaperQuiz({ title, instructions, questions }: { title: string; instructions?: string; questions: readonly QuizQuestion[] }) {
  if (!questions.length) return <><h1 data-paper-item="" data-keep="">{title}</h1><p data-paper-item="" className="paper-empty">No questions yet</p></>;
  let section: string | undefined;
  return (
    <>
      <h1 data-paper-item="" data-keep="">{title}</h1>
      {instructions ? <div data-paper-item="" className="paper-instructions"><SpectraStoredText value={instructions} /></div> : null}
      {questions.flatMap((question, index) => {
        const starts = question.section && question.section !== section;
        section = question.section ?? section;
        return [...(starts ? [<h2 key={`section-${question.id}`} data-paper-item="" data-keep="">{question.section}</h2>] : []), <PaperQuestion key={question.id} question={question} number={index + 1} />];
      })}
      <h1 data-paper-item="" data-keep="" data-new-page="">Answers</h1>
      {questions.map((question, index) => <Answer key={question.id} question={question} number={index + 1} />)}
    </>
  );
}
