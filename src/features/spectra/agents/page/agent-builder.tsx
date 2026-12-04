"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import type { FoundrySection, FoundrySectionValue } from "../foundry";
import { TOOL_CHOICES } from "../interview/section-editor";
import type { AgentDraft } from "./use-agent-draft";

/*
 * Making an agent by being asked about it. The AI asks one question at a
 * time, about this agent's own work; an open question is typed in the
 * teacher's words, a choice comes with answers worth picking and room for
 * their own. Every question takes a note and files, can be skipped, and the
 * teacher decides when it knows enough: Finish up builds its skills from
 * everything said so far.
 */

/** What each capability means, in a teacher's words. */
const TOOL_WORDS: Record<string, string> = {
  artifact_search: "Look through work the person can already see",
  artifact_read: "Open and quote that work",
  artifact_create: "Make new work (a document, a quiz)",
  artifact_edit: "Suggest edits to work",
  memory_retrieve: "Use what the person asked Spectra to remember",
  school_data: "See their timetable and results",
  web_search: "Search the web",
};


function AutoText({
  value,
  onChange,
  placeholder,
  label,
  onSubmit,
  autoFocus,
  min = 3,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  label: string;
  onSubmit?: () => void;
  autoFocus?: boolean;
  min?: number;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight + 2, 420)}px`;
  }, [value]);
  useEffect(() => {
    if (autoFocus) ref.current?.focus({ preventScroll: true });
  }, [autoFocus]);
  return (
    <textarea
      ref={ref}
      className="ap-field"
      rows={min}
      value={value}
      placeholder={placeholder}
      aria-label={label}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          onSubmit?.();
        }
      }}
    />
  );
}

/** Notes and files, which every question takes and none requires. */
function Extras({
  note,
  onNote,
  files,
  onFiles,
  reading,
  suggest,
}: {
  note: string;
  onNote: (next: string) => void;
  files: string[];
  onFiles: (files: File[]) => void;
  reading: string | null;
  suggest?: boolean;
}) {
  const [noting, setNoting] = useState(Boolean(note));
  const picker = useRef<HTMLInputElement>(null);
  return (
    <div className="ap-extras">
      {noting ? (
        <AutoText value={note} onChange={onNote} label="Note" placeholder="Anything to add: an exception, a habit of yours, context it should know" min={2} autoFocus />
      ) : null}
      {files.length || reading ? (
        <ul className="ap-chips">
          {files.map((file) => (
            <li key={file}>
              <Icon name="attach" size={12} />
              <span>{file}</span>
            </li>
          ))}
          {reading ? (
            <li data-reading="">
              <Icon name="syncing" size={12} animate />
              <span>Reading {reading}</span>
            </li>
          ) : null}
        </ul>
      ) : null}
      <div className="ap-extras-row">
        {noting ? null : (
          <button type="button" className="ap-quiet" onClick={() => setNoting(true)}>
            <Icon name="edit" size={14} />
            Add a note
          </button>
        )}
        <button type="button" className="ap-quiet" data-suggested={suggest ? "" : undefined} disabled={Boolean(reading)} onClick={() => picker.current?.click()}>
          <Icon name="attach" size={14} />
          {suggest ? "Attach a file, if you have one" : "Attach a file"}
        </button>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          accept=".pdf,.docx,.txt,.md,.csv,.pptx,.xlsx"
          onChange={(event) => {
            onFiles([...(event.target.files ?? [])]);
            event.target.value = "";
          }}
        />
      </div>
    </div>
  );
}

/**
 * A half-written answer stays on this computer until it is sent, so a reload,
 * a closed lid or a wander to another page never loses it.
 */
const KEPT_PREFIX = "spectra.agent.answer.";
const NO_FILES: Array<{ id: string; name: string }> = [];
const NOTHING_PICKED: string[] = [];

function useKept<T>(key: string, initial: T): [T, (next: T | ((current: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = window.localStorage.getItem(KEPT_PREFIX + key);
      return saved === null ? initial : (JSON.parse(saved) as T);
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      const empty = value === initial || (Array.isArray(value) && value.length === 0) || value === "" || value === false;
      if (empty) window.localStorage.removeItem(KEPT_PREFIX + key);
      else window.localStorage.setItem(KEPT_PREFIX + key, JSON.stringify(value));
    } catch {
      // A full or private store only means the half-written answer is not kept.
    }
  }, [initial, key, value]);
  return [value, setValue];
}

function forgetKept(prefix: string) {
  try {
    for (const key of Object.keys(window.localStorage)) if (key.startsWith(KEPT_PREFIX + prefix)) window.localStorage.removeItem(key);
  } catch {
    // Nothing kept to forget.
  }
}

function useAttach(draft: AgentDraft, keep: string) {
  const [files, setFiles] = useKept<Array<{ id: string; name: string }>>(`${keep}:files`, NO_FILES);
  const attach = async (picked: File[]) => {
    const added = await draft.attachFiles(picked);
    setFiles((current) => [...current, ...added.filter((source) => !current.some((file) => file.id === source.id)).map((source) => ({ id: source.id, name: source.label }))]);
  };
  return { files, attach, reset: () => setFiles([]) };
}

function Step({ number, children, busy }: { number?: number; children: ReactNode; busy?: boolean }) {
  return (
    <section className="ap-question" data-busy={busy ? "" : undefined} aria-busy={busy}>
      {number ? <p className="ap-question-step">Question {number}</p> : null}
      {children}
    </section>
  );
}

/** The first question, which every agent starts from. */
function Opening({ draft }: { draft: AgentDraft }) {
  const keep = `${draft.agentId}:opening`;
  const [text, setText] = useKept(`${keep}:text`, "");
  const [note, setNote] = useKept(`${keep}:note`, "");
  const { files, attach } = useAttach(draft, keep);
  const go = () => {
    if (text.trim().length < 10 || draft.busy) return;
    void draft.begin(text.trim(), note.trim(), files.map((file) => file.id));
    forgetKept(keep);
  };
  return (
    <Step number={1} busy={draft.busy === "foundation"}>
      <h2 className="ap-question-prompt">What should it do for you?</h2>
      <p className="ap-question-detail">Say it the way you would to a colleague taking it over: what you give it, and what you want back.</p>
      <AutoText
        value={text}
        onChange={setText}
        onSubmit={go}
        autoFocus
        min={4}
        label="What it should do"
        placeholder="For example: mark my Economics IA commentaries against the IB criteria, quoting the draft, and tell the student the one change that would gain them most."
      />
      <Extras note={note} onNote={setNote} files={files.map((file) => file.name)} onFiles={(picked) => void attach(picked)} reading={draft.reading} suggest />
      <footer className="ap-question-foot">
        <span className="flex-1" />
        <Button variant="primary" size="md" disabled={text.trim().length < 10 || Boolean(draft.busy)} onClick={go}>
          {draft.busy === "foundation" ? <Icon name="syncing" size={15} animate /> : null}
          {draft.busy === "foundation" ? "Working out its job" : "Continue"}
        </Button>
      </footer>
    </Step>
  );
}

function valueFor(section: FoundrySection, state: { text: string; picked: string[]; other: string; input: string; output: string; files: string[] }): FoundrySectionValue | null {
  if (section.kind === "permission_selection") return state.picked.length ? { kind: "permissions", toolIds: state.picked } : null;
  if (section.kind === "single_choice" || section.kind === "multi_choice") {
    const other = state.other.trim();
    return state.picked.length || other ? { kind: "choice", selected: state.picked, ...(other ? { other } : {}) } : null;
  }
  if (section.kind === "example_pair") {
    return state.input.trim() && state.output.trim()
      ? { kind: "examples", pairs: [{ id: `pair-${Date.now().toString(36)}`, input: state.input.trim(), output: state.output.trim() }] }
      : null;
  }
  if (section.kind === "file_attachment") {
    if (state.files.length) return { kind: "files", fileIds: state.files };
    return state.text.trim() ? { kind: "text", text: state.text.trim() } : null;
  }
  return state.text.trim() ? { kind: "text", text: state.text.trim() } : null;
}

/** One asked question, answered in the form it asks for. */
function Question({ draft, section, number }: { draft: AgentDraft; section: FoundrySection; number: number }) {
  const keep = `${draft.agentId}:${section.id}`;
  const [text, setText] = useKept(`${keep}:text`, "");
  const [picked, setPicked] = useKept<string[]>(`${keep}:picked`, NOTHING_PICKED);
  const [other, setOther] = useKept(`${keep}:other`, "");
  const [owning, setOwning] = useKept(`${keep}:owning`, false);
  const [input, setInput] = useKept(`${keep}:input`, "");
  const [output, setOutput] = useKept(`${keep}:output`, "");
  const [note, setNote] = useKept(`${keep}:note`, section.note ?? "");
  const { files, attach } = useAttach(draft, keep);
  const multi = section.kind === "multi_choice" || section.kind === "permission_selection" || section.multiSelect === true;
  const options =
    section.kind === "permission_selection"
      ? TOOL_CHOICES.map((tool) => ({ id: tool.id as string, label: TOOL_WORDS[tool.id] ?? tool.label, detail: undefined as string | undefined, recommended: false }))
      : (section.options ?? []).map((option) => ({ ...option, recommended: option.recommended === true }));
  const choosing = (section.kind === "single_choice" || section.kind === "multi_choice" || section.kind === "permission_selection") && options.length > 0;
  const value = valueFor(section, { text, picked, other: owning ? other : "", input, output, files: files.map((file) => file.id) });
  const busy = draft.busy === "next" || draft.busy === "reading";
  const send = () => {
    if (!value || busy) return;
    draft.answer(section, value, note, files.map((file) => file.id));
    forgetKept(keep);
  };

  return (
    <Step number={number} busy={draft.busy === "next"}>
      <h2 className="ap-question-prompt">{section.prompt}</h2>
      {section.detail ? <p className="ap-question-detail">{section.detail}</p> : null}

      {choosing ? (
        <div className="ap-options" role={multi ? "group" : "radiogroup"} aria-label={section.prompt}>
          {options.map((option) => {
            const on = picked.includes(option.id);
            return (
              <button
                key={option.id}
                type="button"
                role={multi ? "checkbox" : "radio"}
                aria-checked={on}
                className="ap-option"
                data-on={on ? "" : undefined}
                onClick={() => {
                  setPicked((current) => (multi ? (on ? current.filter((id) => id !== option.id) : [...current, option.id]) : on ? [] : [option.id]));
                  if (!multi) setOwning(false);
                }}
              >
                <span className="ap-option-mark" data-shape={multi ? "square" : "round"} aria-hidden>
                  {on ? <Icon name="check" size={12} /> : null}
                </span>
                <span className="ap-option-words">
                  <span className="ap-option-label">{option.label}</span>
                  {option.detail ? <span className="ap-option-detail">{option.detail}</span> : null}
                </span>
                {option.recommended ? <span className="ap-option-tag">Most teachers pick this</span> : null}
              </button>
            );
          })}
          {section.kind !== "permission_selection" ? (
            <div className="ap-option ap-option-own" data-on={owning ? "" : undefined}>
              <button
                type="button"
                role={multi ? "checkbox" : "radio"}
                aria-checked={owning}
                className="ap-option-own-toggle"
                onClick={() => {
                  setOwning((now) => !now);
                  if (!multi) setPicked([]);
                }}
              >
                <span className="ap-option-mark" data-shape={multi ? "square" : "round"} aria-hidden>
                  {owning ? <Icon name="check" size={12} /> : null}
                </span>
                <span className="ap-option-label">Your own answer</span>
              </button>
              {owning ? <AutoText value={other} onChange={setOther} onSubmit={send} label="Your own answer" placeholder="In your words" min={2} autoFocus /> : null}
            </div>
          ) : null}
        </div>
      ) : section.kind === "example_pair" ? (
        <div className="ap-pair">
          <label>
            <span>What it is given</span>
            <AutoText value={input} onChange={setInput} label="What it is given" placeholder="Paste a real one: a paragraph of a student's draft, a question" />
          </label>
          <label>
            <span>What it should give back</span>
            <AutoText value={output} onChange={setOutput} onSubmit={send} label="What it should give back" placeholder="What you would write back" />
          </label>
        </div>
      ) : (
        <AutoText
          value={text}
          onChange={setText}
          onSubmit={send}
          autoFocus
          min={section.kind === "text" ? 2 : 4}
          label={section.prompt}
          placeholder={section.kind === "file_attachment" ? "Attach it below, or describe it in words" : "Your answer"}
        />
      )}

      <Extras
        note={note}
        onNote={setNote}
        files={files.map((file) => file.name)}
        onFiles={(picked) => void attach(picked)}
        reading={draft.reading}
        suggest={section.suggestFiles === true || section.kind === "file_attachment"}
      />

      <footer className="ap-question-foot">
        <button type="button" className="ap-quiet" disabled={busy} onClick={() => {
            forgetKept(keep);
            draft.skip(section);
          }}>
          Ask me something else
        </button>
        <span className="flex-1" />
        <Button variant="primary" size="md" disabled={!value || busy} onClick={send}>
          {draft.busy === "next" ? <Icon name="syncing" size={15} animate /> : null}
          {draft.busy === "next" ? "Thinking of the next one" : "Continue"}
        </Button>
      </footer>
    </Step>
  );
}

function answerWords(section: FoundrySection) {
  const value = section.value;
  switch (value.kind) {
    case "text":
      return value.text;
    case "choice":
      return [...value.selected.map((id) => section.options?.find((option) => option.id === id)?.label ?? id), value.other].filter(Boolean).join("; ");
    case "examples":
      return value.pairs.map((pair) => `${pair.input.slice(0, 80)} → ${pair.output.slice(0, 80)}`).join("; ");
    case "permissions":
      return value.toolIds.map((id) => TOOL_WORDS[id] ?? id).join("; ");
    case "files":
      return `${value.fileIds.length} file${value.fileIds.length === 1 ? "" : "s"}`;
    default:
      return "";
  }
}

/** Everything the teacher has told it, oldest first: the record it is built from. */
export function ToldSoFar({ sections }: { sections: FoundrySection[] }) {
  const answered = sections.filter((section) => section.status === "answered");
  if (!answered.length) return null;
  return (
    <ol className="ap-told">
      {answered.map((section) => (
        <li key={section.id}>
          <p className="ap-told-q">{section.prompt}</p>
          <p className="ap-told-a">{answerWords(section)}</p>
          {section.note ? <p className="ap-told-note">{section.note}</p> : null}
        </li>
      ))}
    </ol>
  );
}

export function AgentBuilder({ draft, onFinished }: { draft: AgentDraft; onFinished: () => void }) {
  const agent = draft.agent!;
  const sections = agent.foundry.state.sections;
  const open = sections.filter((section) => section.status === "open").sort((one, other) => one.order - other.order)[0];
  const answered = sections.filter((section) => section.status === "answered").length;
  const established = agent.foundry.foundationEstablished;
  const asked = useRef(false);

  // An agent that knows its job but has no question waiting (a reload while one
  // was being written) asks for the next one once.
  useEffect(() => {
    if (!established || open || draft.busy || draft.enough || asked.current || draft.problem) return;
    asked.current = true;
    void draft.askNext();
  }, [draft, established, open]);

  const finish = async () => {
    if (await draft.finish()) onFinished();
  };

  return (
    <div className="ap-builder">
      <div className="ap-builder-head">
        <p className="ap-builder-lead">
          {established ? `${answered} ${answered === 1 ? "answer" : "answers"} so far. Finish up whenever it knows enough.` : "A few questions and it's ready to try."}
        </p>
        {established ? (
          <Button variant="secondary" size="sm" disabled={Boolean(draft.busy)} onClick={() => void finish()}>
            {draft.busy === "compile" ? <Icon name="syncing" size={14} animate /> : <Icon name="check" size={14} />}
            {draft.busy === "compile" ? "Building its skills" : "Finish up"}
          </Button>
        ) : null}
      </div>

      {draft.busy === "compile" ? (
        <Step>
          <h2 className="ap-question-prompt">Building its skills from what you said</h2>
          <p className="ap-question-detail">It reads every answer and file, writes down how it will do each job, and the checks it must pass. This takes a minute or two.</p>
          <div className="ap-building" aria-hidden>
            <i />
            <i />
            <i />
          </div>
        </Step>
      ) : !established ? (
        <Opening draft={draft} />
      ) : open ? (
        <Question key={open.id} draft={draft} section={open} number={answered + 1} />
      ) : draft.enough ? (
        <Step>
          <h2 className="ap-question-prompt">That&apos;s enough to build it.</h2>
          <p className="ap-question-detail">Finish up and it builds its skills from everything you said. Or keep going: more questions make it better at the hard cases.</p>
          <footer className="ap-question-foot">
            <button type="button" className="ap-quiet" disabled={Boolean(draft.busy)} onClick={() => void draft.askNext(true)}>
              Ask me more
            </button>
            <span className="flex-1" />
            <Button variant="primary" size="md" disabled={Boolean(draft.busy)} onClick={() => void finish()}>
              Finish up
            </Button>
          </footer>
        </Step>
      ) : (
        <Step busy={draft.busy === "next"}>
          <h2 className="ap-question-prompt">{draft.busy === "next" ? "Thinking of the next question" : "Ready for the next question"}</h2>
          {draft.busy === "next" ? (
            <div className="ap-building" aria-hidden>
              <i />
              <i />
              <i />
            </div>
          ) : (
            <footer className="ap-question-foot">
              <button type="button" className="ap-quiet" onClick={() => void draft.askNext(true)}>
                Ask me something general
              </button>
              <span className="flex-1" />
              <Button variant="primary" size="md" onClick={() => void draft.askNext()}>
                Ask the next question
              </Button>
            </footer>
          )}
        </Step>
      )}

      {draft.problem ? (
        <p className="ap-problem" role="alert">
          <Icon name="problem" size={15} />
          {draft.problem}
        </p>
      ) : null}

      {answered ? (
        <section className="ap-block">
          <h3 className="ap-block-title">What you&apos;ve told it</h3>
          <ToldSoFar sections={sections} />
        </section>
      ) : null}
    </div>
  );
}
