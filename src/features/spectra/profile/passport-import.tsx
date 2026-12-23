"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/icons";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { RuntimeLogo } from "../ai/runtime-logo";
import { useQuery } from "../data/use-kept-query";
import { useAuthedArgs } from "../data/use-authed-args";
import { startPassportRead } from "../data/api";
import { spectraBus } from "../events";
import {
  EVERYTHING_PROMPT,
  EXPORT_GUIDES,
  PROJECT_PROMPT,
  looksLikePassport,
  passportApp,
  passportBody,
  passportMessage,
  passportTitle,
  type PassportApp,
  type PassportKind,
} from "../../../../shared/passport/prompts";
import { condenseExport, readExportFile, suggestedPicks, type ParsedExport } from "../../../../shared/passport/exports";

/*
 * Bringing what another AI knows, one step at a time: which AIs the person
 * uses, then for each one the prompt that asks it for everything, then its
 * projects one by one, each with the prompt pasted inside that project. Only
 * the step in hand is open; the ones done are a line each. Leaving at any
 * point keeps what was brought, and coming back opens where it stopped.
 * Whatever is pasted goes to Memory, which reads it out of sight and puts its
 * notes in a draft to check above.
 */

/** The largest export read: bigger zips are mostly images Spectra never opens. */
const PASSPORT_EXPORT_BYTES = 300 * 1024 * 1024;
const FLOW_KEY = "spectra.passport.flow.v1";
const SHOWN = 8;

const APPS: ReadonlyArray<{ value: PassportApp; label: string }> = [
  { value: "ChatGPT", label: "ChatGPT" },
  { value: "Claude", label: "Claude" },
  { value: "Gemini", label: "Gemini" },
  { value: "Other", label: "Another AI" },
];
const NONE = "None";

const appName = (app: string) => (app === "Other" ? "the other AI" : app);
const day = (ms: number) => (ms ? new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");
const list = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

type Brought = { kind: PassportKind; app: string; title?: string; at: number; state: "reading" | "done" | "stopped" };
type Flow = { app?: PassportApp; finished: PassportApp[]; answer?: string };

function readFlow(): Flow {
  try {
    const value = JSON.parse(window.localStorage.getItem(FLOW_KEY) ?? "null") as Partial<Flow> | null;
    return { finished: Array.isArray(value?.finished) ? value.finished : [], ...(value?.app ? { app: value.app } : {}), ...(value?.answer ? { answer: value.answer } : {}) };
  } catch {
    return { finished: [] };
  }
}

function useFlow() {
  const [flow, setFlow] = useState<Flow>({ finished: [] });
  useEffect(() => setFlow(readFlow()), []);
  const update = (next: (current: Flow) => Flow) =>
    setFlow((current) => {
      const value = next(current);
      try {
        window.localStorage.setItem(FLOW_KEY, JSON.stringify(value));
      } catch {
        // Private mode: the flow still works, it only forgets on reload.
      }
      return value;
    });
  return [flow, update] as const;
}

/** Parses in a worker where the browser has one; the page thread only as a fallback. */
async function readOffPage(file: File): Promise<ParsedExport | null> {
  const bytes = await file.arrayBuffer();
  if (typeof Worker === "undefined") return readExportFile(file.name, new Uint8Array(bytes));
  const worker = new Worker(new URL("./passport-export.worker.ts", import.meta.url), { type: "module", name: "spectra-passport-export" });
  try {
    return await new Promise<ParsedExport | null>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<{ ok: true; parsed: ParsedExport | null } | { ok: false; syntax: boolean; message: string }>) => {
        const data = event.data;
        if (data.ok) resolve(data.parsed);
        else reject(data.syntax ? new SyntaxError(data.message) : new Error(data.message || "This file couldn’t be read."));
      };
      worker.onerror = () => reject(new Error("This file couldn’t be read."));
      worker.postMessage({ name: file.name, bytes }, [bytes]);
    });
  } finally {
    worker.terminate();
  }
}

/** Hands it to Memory; false when it could not start. */
async function bring(input: Parameters<typeof startPassportRead>[0]) {
  try {
    await startPassportRead(input);
    spectraBus.emit("memory.changed", {});
    return true;
  } catch (error) {
    toast.error(error instanceof Error && error.message ? error.message : "Memory couldn’t start reading it. Try again in a moment.");
    return false;
  }
}

/* ── the pieces of one step ─────────────────────────────────────────── */

/** The prompt in a box of its own, ready to copy: the whole of it readable, one press to take it. */
function CopyPrompt({ app, prompt, onCopied }: { app: PassportApp; prompt: string; onCopied: () => void }) {
  const [copied, setCopied] = useState(false);
  const body = useRef<HTMLPreElement>(null);
  const maker = app === "Claude" ? "claude" : app === "ChatGPT" ? "codex" : null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      onCopied();
      window.setTimeout(() => setCopied(false), 2400);
    } catch {
      // Blocked: the prompt is on screen, selected, ready to copy by hand.
      const range = document.createRange();
      if (body.current) range.selectNodeContents(body.current);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
      onCopied();
      toast.error("Copying was blocked. The prompt is selected: press Ctrl+C to copy it.");
    }
  };
  return (
    <div className="passport-copybox" data-copied={copied || undefined}>
      <div className="passport-copybox-head">
        <span className="passport-copybox-label">
          {maker ? <RuntimeLogo provider={maker} size={14} /> : null}
          For {appName(app)}
        </span>
        <Button size="sm" variant={copied ? "secondary" : "primary"} onClick={() => void copy()}>
          <Icon name={copied ? "check" : "copy"} size={15} />
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <pre ref={body} className="passport-copybox-body" tabIndex={0} aria-label={`The prompt for ${appName(app)}`}>
        {prompt}
      </pre>
    </div>
  );
}

function PasteAnswer({
  app,
  kind,
  value,
  onChange,
  onBring,
}: {
  app: PassportApp;
  kind: "everything" | "project";
  value: string;
  onChange: (value: string) => void;
  onBring: (body: string) => Promise<boolean>;
}) {
  const [sending, setSending] = useState(false);
  const pasted = value.trim();
  const recognised = pasted ? looksLikePassport(pasted) : true;
  return (
    <>
      <Textarea
        className="passport-answer"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={`${appName(app)}’s answer, starting “SPECTRA PASSPORT”`}
        aria-label={`${appName(app)}’s answer`}
      />
      {!recognised ? <p className="passport-hint">This doesn’t look like an answer to the prompt. Memory can still read it.</p> : null}
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="primary"
          disabled={!pasted || sending}
          onClick={async () => {
            setSending(true);
            const sent = await onBring(passportBody(pasted));
            setSending(false);
            if (sent) onChange("");
          }}
        >
          {sending ? "Bringing it" : kind === "project" ? "Bring this project" : "Bring it to Spectra"}
        </Button>
        {pasted ? <span className="text-micro tabular-nums text-[var(--text-tertiary)]">{pasted.length.toLocaleString()} characters</span> : null}
      </div>
    </>
  );
}

/** The prompt, where to paste it, and the answer back: each part opens once the one before it is done. */
function PromptSteps({
  app,
  kind,
  answer,
  onAnswer,
  onBring,
}: {
  app: PassportApp;
  kind: "everything" | "project";
  answer: string;
  onAnswer: (value: string) => void;
  onBring: (body: string) => Promise<boolean>;
}) {
  const [copied, setCopied] = useState(Boolean(answer.trim()));
  const where = kind === "project" ? `Start a new chat inside that project in ${appName(app)} and paste it there.` : `Paste it into a new chat in ${appName(app)}.`;
  return (
    <ol className="passport-steps">
      <li>
        <div className="passport-step-text">
          <strong>Copy this into {appName(app)}</strong>
          <span>
            {kind === "project"
              ? `It asks ${appName(app)} to hand over that one piece of work, files and decisions included.`
              : `It asks ${appName(app)} to write down what it knows about you, and the conversations that mattered most.`}
          </span>
        </div>
        <CopyPrompt app={app} prompt={kind === "project" ? PROJECT_PROMPT : EVERYTHING_PROMPT} onCopied={() => setCopied(true)} />
      </li>
      {copied ? (
        <li className="passport-step-in">
          <div className="passport-step-text">
            <strong>Bring back its answer</strong>
            <span>{where} It replies in a single block: copy it with that block’s copy button and paste it here. If it stops partway, ask it to continue.</span>
          </div>
          <PasteAnswer app={app} kind={kind} value={answer} onChange={onAnswer} onBring={onBring} />
        </li>
      ) : null}
    </ol>
  );
}

function ExportWay({ app, onSent }: { app: PassportApp; onSent: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [parsed, setParsed] = useState<ParsedExport | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [sending, setSending] = useState(false);
  const [dragging, setDragging] = useState(false);
  const guide = EXPORT_GUIDES.find((item) => item.app === app);

  const open = async (file: File) => {
    setReading(true);
    setProblem(null);
    try {
      if (file.size > PASSPORT_EXPORT_BYTES) throw new Error("This export is over 300 MB. Drop conversations.json from inside the zip instead.");
      const read = await readOffPage(file);
      if (!read || !read.conversations.length) throw new Error("No conversations were found in this file.");
      setParsed(read);
      setChosen(suggestedPicks(read.conversations));
      setAll(false);
    } catch (error) {
      setParsed(null);
      setProblem(error instanceof SyntaxError ? "This file isn’t a ChatGPT or Claude export." : error instanceof Error ? error.message : "This file couldn’t be read.");
    } finally {
      setReading(false);
    }
  };

  const shown = useMemo(() => (parsed ? (all ? parsed.conversations : parsed.conversations.slice(0, SHOWN)) : []), [parsed, all]);
  const toggle = (id: string) => setChosen((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  if (!guide) return null;

  return (
    <ol className="passport-steps">
      <li>
        <div className="passport-step-text">
          <strong>Ask {app} for your data</strong>
          <span>{guide.steps.slice(0, 2).join(" ")}</span>
        </div>
      </li>
      <li>
        <div className="passport-step-text">
          <strong>Drop the zip here</strong>
          <span>It’s read on this computer. Only the conversations you tick are sent, shortened where they’re long, with the titles and dates of the rest.</span>
        </div>
        <div
          className={cn("passport-drop", dragging && "passport-drop--over")}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            const file = event.dataTransfer.files[0];
            if (file) void open(file);
          }}
        >
          <Icon name="upload" size={18} />
          <span>{reading ? "Reading the export" : parsed ? `${parsed.conversations.length} conversations from ${parsed.app}` : "Drop the zip, or choose it"}</span>
          <Button size="sm" variant="secondary" disabled={reading} onClick={() => input.current?.click()}>
            {parsed ? "Choose another" : "Choose file"}
          </Button>
          <input
            ref={input}
            type="file"
            accept=".zip,.json,application/zip,application/json"
            className="sr-only"
            tabIndex={-1}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void open(file);
              event.target.value = "";
            }}
          />
        </div>
        {problem ? <p className="passport-hint passport-hint--problem">{problem}</p> : null}
      </li>
      {parsed ? (
        <li className="passport-step-in">
          <div className="passport-step-text">
            <strong>Tick the conversations to bring</strong>
            <span>The longest and most recent come first. The ones you tick become threads here; the rest are only listed by title so Memory knows they existed.</span>
          </div>
          <ul className="passport-conversations">
            {shown.map((conversation) => {
              const exchanges = conversation.turns.filter((turn) => turn.role === "user").length;
              return (
                <li key={conversation.id}>
                  <label>
                    <input type="checkbox" checked={chosen.includes(conversation.id)} onChange={() => toggle(conversation.id)} />
                    <span className="passport-conversation-title">{conversation.title}</span>
                    <span className="passport-conversation-meta">
                      {conversation.project ? "Project" : `${exchanges} ${exchanges === 1 ? "message" : "messages"}`}
                      {conversation.updatedAt ? `, ${day(conversation.updatedAt)}` : ""}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          {parsed.conversations.length > SHOWN ? (
            <Button size="sm" variant="ghost" onClick={() => setAll((value) => !value)}>
              {all ? "Show fewer" : `Show all ${parsed.conversations.length}`}
            </Button>
          ) : null}
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="primary"
              disabled={!chosen.length || sending}
              onClick={async () => {
                setSending(true);
                const file = condenseExport(parsed, chosen);
                const started = await bring({
                  kind: "export",
                  app: parsed.app,
                  message: passportMessage("export", parsed.app, { chosen: file.chosen, listed: file.listed }),
                  file: { name: `${parsed.app} export.txt`, text: file.text },
                });
                setSending(false);
                if (!started) return;
                setParsed(null);
                setChosen([]);
                onSent();
              }}
            >
              {sending ? "Bringing them" : chosen.length ? `Bring ${chosen.length} ${chosen.length === 1 ? "conversation" : "conversations"}` : "Tick at least one"}
            </Button>
          </div>
        </li>
      ) : null}
    </ol>
  );
}

/* ── the journey ─────────────────────────────────────────────────────── */

/** A step already done: one line, and a way back into it. */
function Done({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="passport-done">
      <span className="passport-done-mark" aria-hidden>
        <Icon name="check" size={13} />
      </span>
      <span className="passport-done-text">{children}</span>
      {action}
    </div>
  );
}

function WhichApps({ initial, onChosen }: { initial: string[]; onChosen: (apps: string[]) => void }) {
  const [picked, setPicked] = useState<string[]>(initial.filter((app) => app !== NONE));
  const toggle = (app: string) => setPicked((current) => (current.includes(app) ? current.filter((item) => item !== app) : [...current, app]));
  return (
    <div className="passport-stage">
      <div className="passport-step-text">
        <strong>Which AIs do you talk to?</strong>
        <span>Pick every one. Spectra brings over what each already knows, so you don’t start from zero.</span>
      </div>
      <div className="passport-apps" role="group" aria-label="The AI you use">
        {APPS.map((app) => (
          <button key={app.value} type="button" className="passport-app" aria-pressed={picked.includes(app.value)} onClick={() => toggle(app.value)}>
            {picked.includes(app.value) ? <Icon name="check" size={14} /> : null}
            {app.label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="primary" disabled={!picked.length} onClick={() => onChosen(picked)}>
          Continue
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onChosen([NONE])}>
          I don’t use any
        </Button>
      </div>
    </div>
  );
}

function History({ brought }: { brought: Brought[] }) {
  if (!brought.length) return null;
  return (
    <div className="passport-history">
      <h3>Brought before</h3>
      <ul>
        {brought.map((item, index) => (
          <li key={`${item.at}-${index}`}>
            <span className="passport-history-what">
              {item.kind === "project" ? (item.title ? `${item.title}, a project` : "A project") : item.kind === "export" ? "Data export" : "What it knew about you"}
              <span> from {appName(item.app)}</span>
            </span>
            <span className="passport-history-state" data-state={item.state}>
              {item.state === "reading" ? "Reading now" : item.state === "stopped" ? "Didn’t finish" : day(item.at)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const useRead = () => useQuery(api.spectraMemory.passports, useAuthedArgs({}, "account")) as { passports: Brought[]; apps: string[] | null } | null | undefined;

/** Whether what an AI knew has come over yet. */
export function useBrought() {
  const read = useRead();
  return (app: PassportApp) => {
    // "Another AI" is whichever one its answer said it was.
    const from = (item: Brought) => (app === "Other" ? item.app !== "ChatGPT" && item.app !== "Claude" : item.app === app);
    const states = (read?.passports ?? []).filter((item) => from(item) && item.kind !== "project" && item.state !== "stopped").map((item) => item.state);
    return states.includes("reading") ? ("reading" as const) : states.length ? ("done" as const) : null;
  };
}

export function PassportImport({ setup = false, only }: { setup?: boolean; /** One AI, already picked: nothing asks which. */ only?: PassportApp }) {
  const read = useRead();
  const saveApps = useMutation(api.spectraMemory.setAiApps);
  const [flow, setFlow] = useFlow();
  const [changingApps, setChangingApps] = useState(false);
  const [exporting, setExporting] = useState(false);
  const brought = useMemo(() => read?.passports ?? [], [read]);
  const apps = read?.apps ?? null;
  const using = only ? [only] : (apps ?? []).filter((app): app is PassportApp => APPS.some((entry) => entry.value === app));
  const knewAll = (app: string) => brought.some((item) => item.app === app && item.kind !== "project" && item.state !== "stopped");
  const current = (flow.app && using.includes(flow.app) && !flow.finished.includes(flow.app) ? flow.app : undefined) ?? using.find((app) => !flow.finished.includes(app));
  const projects = current ? brought.filter((item) => item.app === current && item.kind === "project") : [];
  const answer = flow.answer ?? "";
  const setAnswer = (value: string) => setFlow((state) => ({ ...state, answer: value }));

  const chooseApps = async (next: string[]) => {
    setChangingApps(false);
    await saveApps({ apps: next }).catch(() => toast.error("That couldn’t be saved. Try again."));
    setFlow((state) => ({ ...state, finished: state.finished.filter((app) => next.includes(app)), app: next.find((app): app is PassportApp => APPS.some((entry) => entry.value === app)) }));
  };
  const finishApp = (app: PassportApp) => setFlow((state) => ({ ...state, finished: [...new Set([...state.finished, app])], answer: "" }));
  const reopenApp = (app: PassportApp) => setFlow((state) => ({ ...state, app, finished: state.finished.filter((item) => item !== app) }));

  /** Brought without being asked which AIs they use: this is one of them. */
  const remember = (app: PassportApp) => {
    if (only && !apps?.includes(app)) void saveApps({ apps: [...(apps ?? []).filter((name) => name !== NONE), app] }).catch(() => undefined);
  };

  const bringPrompt = async (app: PassportApp, kind: "everything" | "project", body: string) => {
    const from = passportApp(body, app);
    const title = kind === "project" ? passportTitle(body) : undefined;
    const sent = await bring({
      kind,
      app: from,
      ...(title ? { title } : {}),
      message: passportMessage(kind, from, { ...(title ? { title } : {}) }),
      file: { name: kind === "project" ? `${title ?? "Project"} from ${from}.txt` : `Passport from ${from}.txt`, text: body },
    });
    if (sent) {
      setFlow((state) => ({ ...state, app, answer: "" }));
      remember(app);
    }
    return sent;
  };

  if (read === undefined) return <div className="passport-import" aria-busy="true" />;

  return (
    <section className={cn("profile-section", setup && "profile-section--setup")} aria-labelledby="passport-import-title">
      {setup ? null : (
        <div className="profile-section-head">
          <h2 id="passport-import-title">Bring your AI’s memory with you</h2>
          <p>ChatGPT, Claude and Gemini already know a lot about you. Bring it over in a couple of minutes: Spectra keeps what still matters, and nothing is saved until you’ve checked it.</p>
        </div>
      )}
      <div className="passport-import">
        {/* Which AI they use. */}
        {only ? null : apps === null || changingApps ? (
          <WhichApps initial={apps ?? [...new Set(brought.map((item) => item.app))]} onChosen={(next) => void chooseApps(next)} />
        ) : (
          <Done
            action={
              <Button size="sm" variant="ghost" onClick={() => setChangingApps(true)}>
                Change
              </Button>
            }
          >
            {apps.includes(NONE) || !using.length ? "You don’t use another AI. Spectra learns about you as you work." : `You use ${list(using.map((app) => (app === "Other" ? "another AI" : app)))}.`}
          </Done>
        )}

        {/* What each one knew, and its projects. */}
        {!changingApps && (only || apps !== null)
          ? using.map((app) => {
              if (app !== current) {
                if (!flow.finished.includes(app)) return null;
                const count = brought.filter((item) => item.app === app && item.kind === "project").length;
                return (
                  <Done
                    key={app}
                    action={
                      <Button size="sm" variant="ghost" onClick={() => reopenApp(app)}>
                        Bring more
                      </Button>
                    }
                  >
                    {knewAll(app) ? `Brought from ${appName(app)}` : `Skipped ${appName(app)}`}
                    {count ? `, with ${count} ${count === 1 ? "project" : "projects"}` : ""}.
                  </Done>
                );
              }
              if (!knewAll(app))
                return (
                  <div key={app} className="passport-stage passport-stage--in">
                    {/* The row it sits in has already said it. */}
                    {only ? null : (
                      <div className="passport-stage-head">
                        <div className="passport-step-text">
                          <strong>Bring what {appName(app)} knows</strong>
                          <span>Who you are, how you like to be helped and what you’re in the middle of, in one answer.</span>
                        </div>
                        <Button size="sm" variant="ghost" onClick={() => finishApp(app)}>
                          Skip {app === "Other" ? "it" : app}
                        </Button>
                      </div>
                    )}
                    {exporting && EXPORT_GUIDES.some((guide) => guide.app === app) ? (
                      <ExportWay app={app} onSent={() => {
                          setExporting(false);
                          remember(app);
                        }} />
                    ) : (
                      <PromptSteps key={`${app}-everything`} app={app} kind="everything" answer={answer} onAnswer={setAnswer} onBring={(body) => bringPrompt(app, "everything", body)} />
                    )}
                    {EXPORT_GUIDES.some((guide) => guide.app === app) ? (
                      <button type="button" className="passport-inline-link passport-alt" onClick={() => setExporting((value) => !value)}>
                        {exporting ? "Use the prompt instead" : `Have ${app}’s data export? Use that instead`}
                      </button>
                    ) : null}
                  </div>
                );
              return (
                <div key={app} className="passport-stage-group">
                  <Done>
                    What {appName(app)} knew {brought.find((item) => item.app === app && item.kind !== "project")?.state === "reading" ? "is being read now. Its notes wait for you above when it’s done." : "is brought."}
                  </Done>
                  <div className="passport-stage passport-stage--in">
                    <div className="passport-stage-head">
                      <div className="passport-step-text">
                        <strong>{projects.length ? `Another project from ${appName(app)}?` : `Your projects in ${appName(app)}`}</strong>
                        <span>
                          {projects.length
                            ? `Brought ${list(projects.map((item) => item.title ?? "a project"))}. Bring each one you’re still working on.`
                            : `A project keeps files and chats the first prompt can’t see. Bring each one you’re still working on, so you can carry on here.`}
                        </span>
                      </div>
                      <Button size="sm" variant={projects.length ? "secondary" : "ghost"} onClick={() => finishApp(app)}>
                        {projects.length ? `That’s all from ${app === "Other" ? "it" : app}` : "I have none"}
                      </Button>
                    </div>
                    <PromptSteps key={`${app}-project-${projects.length}`} app={app} kind="project" answer={answer} onAnswer={setAnswer} onBring={(body) => bringPrompt(app, "project", body)} />
                  </div>
                </div>
              );
            })
          : null}

        {!only && !changingApps && apps !== null && using.length && !current ? (
          <p className="passport-hint passport-hint--block">
            All set. Spectra keeps learning as you work, and you can bring more whenever you like.
          </p>
        ) : null}

        {setup ? null : <History brought={brought} />}
      </div>
    </section>
  );
}
