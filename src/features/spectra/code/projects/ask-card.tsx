"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { RuntimeLogo } from "../../ai/runtime-logo";
import { SpectraRichContent } from "../../components/spectra-rich-content";
import { parseSpectraRichContent } from "../../rich-content";
import { AGENT_NAMES } from "./choices";
import { DiffView } from "./diff-view";
import { localOnly } from "./local-markdown";
import { askCode, type CodeAgent, type CodeDecision, type CodeItem, type CodeQuestion } from "./protocol";

/*
 * An agent that wants to do something, or to know something. It waits on this
 * computer until the person answers here; nothing else can answer for them.
 */

function wants(agent: CodeAgent, item: CodeItem) {
  const name = AGENT_NAMES[agent];
  const files = item.files?.length ?? 0;
  switch (item.ask?.what) {
    case "command": return `${name} wants to run this`;
    case "edit": return files > 1 ? `${name} wants to change ${files} files` : `${name} wants to change ${item.files?.[0]?.path ?? item.title ?? "a file"}`;
    case "plan": return `${name} has a plan`;
    case "question": return `${name} asks`;
    default: return `${name} wants to use this`;
  }
}

/** What was answered, once it is: one quiet line. */
function answered(item: CodeItem) {
  const allowed = item.state === "allowed";
  const about = item.ask?.what === "edit" ? (item.files?.map((file) => file.path).join(", ") || item.title) : item.title;
  if (item.ask?.what === "question") return allowed ? (item.text ?? "Answered") : "Not answered";
  if (item.ask?.what === "plan") return allowed ? "You agreed to the plan" : "You didn’t agree to the plan";
  return `${allowed ? "You allowed" : "Not allowed:"} ${about?.split("\n")[0] ?? "this"}`;
}

function Questions({ questions, busy, onAnswer }: { questions: readonly CodeQuestion[]; busy: boolean; onAnswer: (decision: CodeDecision, answers?: Record<string, string>) => void }) {
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [own, setOwn] = useState<Record<string, string>>({});
  const said = (asked: CodeQuestion) => own[asked.question]?.trim() || (picked[asked.question] ?? []).join(", ");
  const ready = questions.every(said);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) onAnswer("allow", Object.fromEntries(questions.map((asked) => [asked.question, said(asked)])));
      }}
    >
      {questions.map((asked) => (
        <fieldset key={asked.question} className="code-question">
          <legend>{asked.question}</legend>
          {asked.choices.map((choice) => {
            const on = !own[asked.question]?.trim() && (picked[asked.question] ?? []).includes(choice.label);
            return (
              <label key={choice.label} className="code-choice" data-on={on || undefined}>
                <input
                  type={asked.several ? "checkbox" : "radio"}
                  name={asked.question}
                  checked={on}
                  onChange={() => {
                    setOwn((now) => ({ ...now, [asked.question]: "" }));
                    setPicked((now) => {
                      const before = now[asked.question] ?? [];
                      const next = !asked.several ? [choice.label] : before.includes(choice.label) ? before.filter((label) => label !== choice.label) : [...before, choice.label];
                      return { ...now, [asked.question]: next };
                    });
                  }}
                />
                <span>
                  {choice.label}
                  {choice.about ? <span className="block text-caption text-[var(--text-secondary)]">{choice.about}</span> : null}
                </span>
              </label>
            );
          })}
          <Input aria-label={`Your own answer to: ${asked.question}`} placeholder="Or write your own answer" value={own[asked.question] ?? ""} onChange={(event) => setOwn((now) => ({ ...now, [asked.question]: event.target.value }))} />
        </fieldset>
      ))}
      <div className="code-ask-actions">
        <Button type="submit" variant="primary" disabled={!ready || busy}>Answer</Button>
        <Button variant="ghost" disabled={busy} onClick={() => onAnswer("deny")}>Skip</Button>
      </div>
    </form>
  );
}

export function AskCard({ item, agent, threadId }: { item: CodeItem; agent: CodeAgent; threadId: string }) {
  const [busy, setBusy] = useState(false);
  const answer = async (decision: CodeDecision, answers?: Record<string, string>) => {
    setBusy(true);
    try {
      await askCode("answer", { threadId, askId: item.id, decision, ...(answers ? { answers } : {}) });
    } catch (error) {
      setBusy(false);
      toast.error("Your answer didn’t arrive", { description: error instanceof Error ? error.message : undefined });
    }
  };
  if (item.state !== "waiting")
    return (
      <p className="code-step-line">
        <Icon name={item.state === "allowed" ? "check" : "close"} size={16} className="shrink-0 text-[var(--text-tertiary)]" />
        <span className="min-w-0 truncate">{answered(item)}</span>
      </p>
    );
  const what = item.ask?.what;
  return (
    <section className="code-ask" aria-label={wants(agent, item)}>
      <h3 className="code-ask-head"><RuntimeLogo provider={agent} size={16} />{wants(agent, item)}</h3>
      {item.ask?.reason ? <p className="text-caption text-[var(--text-secondary)]">{item.ask.reason}</p> : null}
      {what === "plan" ? <SpectraRichContent ast={localOnly(parseSpectraRichContent(item.text ?? ""))} /> : null}
      {what === "command" || what === "other" ? <pre className="code-output" tabIndex={0}>{item.title}</pre> : null}
      {what === "edit" ? (item.files ?? []).map((file) => (
        <div key={file.path}>
          {(item.files?.length ?? 0) > 1 ? <p className="code-file-name">{file.path}</p> : null}
          <DiffView diff={file.diff} label={file.path} />
        </div>
      )) : null}
      {what === "question" ? <Questions questions={item.ask?.questions ?? []} busy={busy} onAnswer={(decision, answers) => void answer(decision, answers)} /> : (
        <div className="code-ask-actions">
          <Button variant="primary" disabled={busy} onClick={() => void answer("allow")}>{what === "plan" ? "Start" : "Allow"}</Button>
          {item.ask?.keep ? <Button disabled={busy} onClick={() => void answer("allow-thread")}>Allow in this thread</Button> : null}
          <Button variant="ghost" disabled={busy} onClick={() => void answer("deny")}>{what === "plan" ? "Not yet" : "Don’t allow"}</Button>
        </div>
      )}
    </section>
  );
}
