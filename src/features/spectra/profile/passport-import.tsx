"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/icons";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { RuntimeLogo } from "../ai/runtime-logo";
import { useQuery } from "../data/use-kept-query";
import { useAuthedArgs } from "../data/use-authed-args";
import { startPassportRead } from "../data/api";
import { spectraBus } from "../events";
import { setupScene } from "../onboarding/setup-scene";
import { keepTold } from "../onboarding/setup-told";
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
import { GuidePick, GuideSteps } from "./guide-steps";
import { PassportDraft, usePassportDraft } from "./passport-draft";

/*
 * Bringing what another AI knows, one step at a time: choose where from, copy
 * the question, paste its answer, see what was learned. A pasted answer goes to
 * Memory at once, which reads it out of sight and leaves its notes as a draft
 * to check, here in the last step. The same steps bring one project, and a
 * data export does the work of the middle two. What was typed is kept, so
 * leaving at any point costs nothing. Setup uses it too (08).
 */

/** The largest export read: bigger zips are mostly images Spectra never opens. */
const PASSPORT_EXPORT_BYTES = 300 * 1024 * 1024;
const FLOW_KEY = "spectra.passport.flow.v2";
const SHOWN = 8;
/** An answer shorter than this may be a slip of the clipboard, so it waits for a press. */
const WHOLE_ANSWER = 400;

const AIS: readonly { app: PassportApp; name: string; logo?: "codex" | "claude"; opens?: string }[] = [
  { app: "ChatGPT", name: "ChatGPT", logo: "codex", opens: "https://chatgpt.com/" },
  { app: "Claude", name: "Claude", logo: "claude", opens: "https://claude.ai/new" },
  { app: "Gemini", name: "Gemini", opens: "https://gemini.google.com/app" },
  { app: "Other", name: "Another AI" },
];
/** Said in the middle of a sentence. */
/** Notes from more than one wait together: "ChatGPT and Claude". */
const draftFrom = (apps: string) => apps.split(", ").map((app) => (app === "Other" ? "another AI" : app)).join(" and ");
const appName = (app: string) => (app === "Other" ? "your AI" : app);
const day = (ms: number) => (ms ? new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");

type Brought = { kind: PassportKind; app: string; title?: string; at: number; state: "reading" | "done" | "stopped" };
type What = "everything" | "project";
/** Where the steps are: `read` once an answer has gone to Memory. */
type Flow = { app?: PassportApp; what: What; at: "copy" | "paste" | "read"; answer: string };
const START: Flow = { what: "everything", at: "copy", answer: "" };

function readFlow(): Flow {
  try {
    const kept = JSON.parse(window.localStorage.getItem(FLOW_KEY) ?? "null") as Partial<Flow> | null;
    const app = AIS.find((entry) => entry.app === kept?.app)?.app;
    if (!app) return START;
    return { app, what: kept?.what === "project" ? "project" : "everything", at: kept?.at === "paste" || kept?.at === "read" ? kept.at : "copy", answer: typeof kept?.answer === "string" ? kept.answer : "" };
  } catch {
    return START;
  }
}

function useFlow(only: PassportApp | undefined) {
  const [flow, setFlow] = useState<Flow>({ ...START, ...(only ? { app: only } : {}) });
  // One already picked starts from its own beginning, unless this is where it was left.
  useEffect(() => {
    const kept = readFlow();
    setFlow(only && (kept.app !== only || kept.what === "project" || kept.at === "read") ? { ...START, app: only } : kept);
  }, [only]);
  const update = (next: Partial<Flow>) =>
    setFlow((current) => {
      const value = { ...current, ...next };
      try {
        window.localStorage.setItem(FLOW_KEY, JSON.stringify(value));
      } catch {
        // Private mode: the steps still work, they only forget on reload.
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

/* ── the steps ───────────────────────────────────────────────────────── */

function OpenIt({ app }: { app: PassportApp }) {
  const ai = AIS.find((entry) => entry.app === app);
  if (!ai?.opens) return null;
  return (
    <Button asChild variant="secondary" size="sm">
      <a href={ai.opens} target="_blank" rel="noopener noreferrer">
        Open {ai.name}
        <Icon name="external" size={14} />
      </a>
    </Button>
  );
}

/** One press takes the question; it can be read before, and copied by hand where the browser blocks it. */
function CopyQuestion({ app, what, onCopied }: { app: PassportApp; what: What; onCopied: () => void }) {
  const [shown, setShown] = useState(false);
  const body = useRef<HTMLPreElement>(null);
  const prompt = what === "project" ? PROJECT_PROMPT : EVERYTHING_PROMPT;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      onCopied();
    } catch {
      setShown(true);
      toast.error("Your browser blocked copying. Select the question below, copy it, then press Copied it myself.");
    }
  };
  return (
    <>
      <p>{what === "project" ? `It asks ${appName(app)} to hand over one project, with its files and decisions.` : `It asks ${appName(app)} to write down what it knows about you.`}</p>
      <div className="guide-row">
        <Button size="sm" variant="primary" className="guide-go" onClick={() => void copy()}>
          <Icon name="copy" size={15} />
          Copy the question
        </Button>
        <Button size="sm" variant="ghost" aria-expanded={shown} onClick={() => setShown((open) => !open)}>
          {shown ? "Hide it" : "Read it first"}
        </Button>
        {shown ? (
          <Button size="sm" variant="ghost" onClick={onCopied}>
            Copied it myself
          </Button>
        ) : null}
      </div>
      {shown ? (
        <pre ref={body} className="guide-question" tabIndex={0} aria-label={`The question for ${appName(app)}`}>
          {prompt}
        </pre>
      ) : null}
    </>
  );
}

function PasteAnswer({ app, what, value, onChange, onBring }: { app: PassportApp; what: What; value: string; onChange: (value: string) => void; onBring: (body: string) => Promise<boolean> }) {
  const [sending, setSending] = useState(false);
  const pasted = value.trim();
  const send = async (text: string) => {
    if (sending || !text.trim()) return;
    setSending(true);
    const sent = await onBring(passportBody(text.trim()));
    setSending(false);
    if (sent) onChange("");
  };
  return (
    <>
      <p>
        {what === "project" ? `Paste the question into a new chat inside that project in ${appName(app)}.` : `Paste the question into a new chat in ${appName(app)}.`} It answers in one block with a copy button. Copy that, and paste it here.
      </p>
      <div className="guide-row">
        <OpenIt app={app} />
      </div>
      <textarea
        className="guide-answer"
        value={value}
        rows={value ? 8 : 3}
        disabled={sending}
        placeholder={`Paste ${app === "Other" ? "the" : `${app}’s`} answer`}
        aria-label={`The answer from ${appName(app)}`}
        onChange={(event) => onChange(event.target.value)}
        onPaste={(event) => {
          const text = event.clipboardData.getData("text/plain");
          // The whole answer in one go: nothing more to press.
          if (pasted || text.length < WHOLE_ANSWER || !looksLikePassport(text)) return;
          event.preventDefault();
          onChange(text);
          void send(text);
        }}
      />
      {pasted ? (
        <div className="guide-row">
          <Button size="sm" variant="primary" className="guide-go" disabled={sending} onClick={() => void send(value)}>
            {sending ? "Bringing it in" : "Bring it in"}
          </Button>
          {looksLikePassport(pasted) ? null : <span className="passport-hint">This doesn’t look like the answer to that question, but it can still be read.</span>}
        </div>
      ) : null}
    </>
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
          <span>It’s read on this computer. Only what you tick is sent, with the titles and dates of the rest.</span>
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
          <span>{reading ? "Reading the export" : parsed ? `${parsed.conversations.length} ${parsed.conversations.length === 1 ? "conversation" : "conversations"} from ${parsed.app}` : "Drop the zip, or choose it"}</span>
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
            <span>The longest and latest come first. Those you tick become threads here.</span>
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

/* ── the whole of it ─────────────────────────────────────────────────── */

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

/** The steps themselves, for the Passport and for Setup. */
export function MemoryGuide({ only, setup = false }: { /** One AI, already picked: nothing asks which. */ only?: PassportApp; /** Setup goes on by itself once an answer is in. */ setup?: boolean }) {
  const read = useRead();
  const draft = usePassportDraft();
  const saveApps = useMutation(api.spectraMemory.setAiApps);
  const [flow, setFlow] = useFlow(only);
  const [exporting, setExporting] = useState(false);
  const app = only ?? flow.app;
  const brought = useMemo(() => read?.passports ?? [], [read]);
  if (read === undefined) return <div aria-busy="true" />;

  const latest = brought.find((item) => (app === "Other" ? item.app !== "ChatGPT" && item.app !== "Claude" : item.app === app));
  // Notes waiting to be checked come first, whichever AI they are from and wherever the steps were left.
  const waiting = !setup && Boolean(draft) && !flow.answer.trim() && flow.at !== "paste";
  const reading = flow.at === "read" || waiting;
  const now = reading ? "learned" : !app ? "where" : flow.at === "paste" ? "paste" : "copy";
  // An export has nothing to copy or paste: its conversations are ticked in one step.
  const byExport = exporting || (reading && latest?.kind === "export");
  const ai = AIS.find((entry) => entry.app === app);
  const guide = EXPORT_GUIDES.some((entry) => entry.app === app);

  const remember = (picked: PassportApp) => {
    const apps = read?.apps ?? [];
    if (!apps.includes(picked)) void saveApps({ apps: [...apps.filter((name) => name !== "None"), picked] }).catch(() => undefined);
  };
  const pick = (picked: PassportApp) => {
    setExporting(false);
    setFlow({ ...START, app: picked });
  };
  const again = (what: What) => {
    setExporting(false);
    setFlow({ ...START, what, ...(app ? { app } : {}) });
  };
  const bringAnswer = async (picked: PassportApp, body: string) => {
    const said = passportApp(body, picked);
    // Where one was picked for these steps it is looked for under that one.
    const from = !only || (only === "Other" && said !== "ChatGPT" && said !== "Claude") ? said : only;
    const kind = flow.what;
    const title = kind === "project" ? passportTitle(body) : undefined;
    const sent = await bring({
      kind,
      app: from,
      ...(title ? { title } : {}),
      message: passportMessage(kind, from, { ...(title ? { title } : {}) }),
      file: { name: kind === "project" ? `${title ?? "Project"} from ${from}.txt` : `Passport from ${from}.txt`, text: body },
    });
    if (!sent) return false;
    // Setup looks through it at its end, before Memory has finished reading.
    if (setupScene().on) keepTold(body);
    setFlow({ at: "read", answer: "", ...(only ? {} : { app: from }) });
    remember(picked);
    return true;
  };

  // Saving takes the notes there are, so they wait until the last one is written.
  const still = brought.some((item) => item.state === "reading");
  const learned = draft && !still ? (
    <PassportDraft />
  ) : latest?.state === "stopped" ? (
    <>
      <p>It couldn’t be read to the end.</p>
      <div className="guide-row">
        <Button size="sm" variant="secondary" onClick={() => setFlow({ at: "paste" })}>
          Paste it again
        </Button>
      </div>
    </>
  ) : !latest || latest.state === "reading" ? (
    <p role="status">Reading it now. {setup ? "It goes on while we do the rest." : "It takes a minute or two, and goes on if you leave this page. What was learned shows here, for you to check."}</p>
  ) : (
    <p role="status">All of it is read. What you kept is in your notes.</p>
  );

  const steps = [
    ...(only ? [] : [{
      key: "where",
      title: "Choose where from",
      done: waiting && draft ? `From ${draftFrom(draft.app)}` : app === "Other" ? "From another AI" : `From ${ai?.name ?? "another AI"}`,
      onChange: () => setFlow({ ...START, app: undefined }),
      body: <GuidePick label="The AI to bring from" options={AIS.map((entry) => ({ value: entry.app, label: entry.name, ...(entry.logo ? { mark: <RuntimeLogo provider={entry.logo} size={18} /> } : {}) }))} onPick={pick} />,
    }]),
    {
      key: "copy",
      title: exporting ? "Find your data export" : flow.what === "project" ? "Copy the question for a project" : "Copy a question",
      done: byExport ? "Conversations brought in" : "Question copied",
      ...(reading ? {} : { onChange: () => setFlow({ at: "copy" }) }),
      body: app ? (
        exporting ? (
          <ExportWay
            app={app}
            onSent={() => {
              setExporting(false);
              setFlow({ at: "read" });
              remember(app);
            }}
          />
        ) : (
          <CopyQuestion key={flow.what} app={app} what={flow.what} onCopied={() => setFlow({ at: "paste" })} />
        )
      ) : null,
    },
    ...(byExport ? [] : [{
      key: "paste",
      title: "Paste the answer",
      done: "Answer brought in",
      body: app ? <PasteAnswer app={app} what={flow.what} value={flow.answer} onChange={(answer) => setFlow({ answer })} onBring={(body) => bringAnswer(app, body)} /> : null,
    }]),
    { key: "learned", title: "See what was learned", body: learned },
  ];

  return (
    <>
      {draft && !still && !reading && !setup ? <PassportDraft /> : null}
      <GuideSteps label="Bringing in what another AI knows" steps={steps} at={steps.findIndex((step) => step.key === now)} />
      {guide && now === "copy" ? (
        <button type="button" className="passport-inline-link guide-other" onClick={() => setExporting((value) => !value)}>
          {exporting ? "Use the question instead" : `Have a data export from ${app}? Use that instead`}
        </button>
      ) : null}
      {reading && !setup && !draft && latest?.state !== "stopped" ? (
        <div className="guide-row guide-more">
          {app && app !== "Other" ? (
            <Button size="sm" variant="secondary" onClick={() => again("project")}>
              Bring a project from {app}
            </Button>
          ) : null}
          {only ? null : (
            <Button size="sm" variant="ghost" onClick={() => setFlow({ ...START, app: undefined })}>
              Bring from another AI
            </Button>
          )}
        </div>
      ) : null}
      {setup ? null : <History brought={brought} />}
    </>
  );
}
