"use client";

import { useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/icons";
import { Segmented } from "@/components/ui/segmented";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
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

/** The largest export read: bigger zips are mostly images Spectra never opens. */
const PASSPORT_EXPORT_BYTES = 300 * 1024 * 1024;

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

/*
 * Bringing what another AI knows, three ways: a prompt that asks it for
 * everything, a prompt pasted inside one project, or the data export it
 * emails. Whatever comes back goes to the Memory agent, which reads it in the
 * background in a thread of its own.
 */

const WAYS: ReadonlyArray<{ value: PassportKind; label: string }> = [
  { value: "everything", label: "Everything it knows" },
  { value: "project", label: "One project" },
  { value: "export", label: "Export file" },
];
const APPS: ReadonlyArray<{ value: PassportApp; label: string }> = [
  { value: "ChatGPT", label: "ChatGPT" },
  { value: "Claude", label: "Claude" },
  { value: "Gemini", label: "Gemini" },
];
const SHOWN = 8;

const day = (ms: number) => (ms ? new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");

/** Hands the passport to the island, which sends it to Memory. */
function bring(kind: PassportKind, app: PassportApp, message: string, file: { name: string; text: string }) {
  return new Promise<boolean>((resolve) => {
    let answered = false;
    spectraBus.emit("passport.bring", {
      kind,
      app,
      message,
      file,
      done: (started) => {
        answered = true;
        resolve(started);
      },
    });
    // No island to take it (it is still loading): say so rather than wait.
    window.setTimeout(() => !answered && resolve(false), 15_000);
  });
}

function PromptWay({ kind, app, onSent, onProject }: { kind: "everything" | "project"; app: PassportApp; onSent: () => void; onProject: () => void }) {
  const prompt = kind === "everything" ? EVERYTHING_PROMPT : PROJECT_PROMPT;
  const [copied, setCopied] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);
  const [answer, setAnswer] = useState("");
  const [sending, setSending] = useState(false);
  const pasted = answer.trim();
  const recognised = pasted ? looksLikePassport(pasted) : true;
  const where = kind === "project" ? `inside the project or conversation you want to bring, in ${app}` : `into a new conversation in ${app}`;
  return (
    <ol className="passport-steps">
      <li>
        <div className="passport-step-text">
          <strong>Copy the prompt</strong>
          <span>It asks {app} to write out {kind === "project" ? "that one piece of work in full" : "what it knows about you and the conversations that matter most"}.</span>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            size="sm"
            variant="primary"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(prompt);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 2400);
              } catch {
                setShowPrompt(true);
                toast.error("Copying was blocked. Select the prompt below and copy it yourself.");
              }
            }}
          >
            <Icon name={copied ? "check" : "copy"} size={16} />
            {copied ? "Copied" : "Copy prompt"}
          </Button>
          <Button size="sm" variant="ghost" aria-expanded={showPrompt} onClick={() => setShowPrompt((value) => !value)}>
            {showPrompt ? "Hide prompt" : "Show prompt"}
          </Button>
        </div>
        {showPrompt ? <pre className="passport-prompt">{prompt}</pre> : null}
      </li>
      <li>
        <div className="passport-step-text">
          <strong>Paste it {where}</strong>
          <span>Let it answer in full. If it stops early, ask it to carry on.</span>
        </div>
      </li>
      <li>
        <div className="passport-step-text">
          <strong>Paste its answer here</strong>
          <span>Memory reads it in the background and keeps what still matters. You can see and change everything it keeps.</span>
        </div>
        <Textarea
          className="passport-answer"
          value={answer}
          onChange={(event) => setAnswer(event.target.value)}
          placeholder={`${app}'s answer, starting “SPECTRA PASSPORT”`}
          aria-label={`${app}'s answer`}
        />
        {!recognised ? <p className="passport-hint">This doesn’t look like an answer to the prompt. Memory can still read it.</p> : null}
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="primary"
            disabled={!pasted || sending}
            onClick={async () => {
              setSending(true);
              const body = passportBody(pasted);
              const from = passportApp(body, app);
              const title = kind === "project" ? passportTitle(body) : undefined;
              const started = await bring(kind, from, passportMessage(kind, from, { ...(title ? { title } : {}) }), {
                name: kind === "project" ? `${title ?? "Project"} from ${from}.txt` : `Passport from ${from}.txt`,
                text: body,
              });
              setSending(false);
              if (!started) return toast.error("Memory couldn’t start reading it. Try again in a moment.");
              setAnswer("");
              onSent();
            }}
          >
            {sending ? "Sending" : "Send to Memory"}
          </Button>
          {pasted ? <span className="text-micro tabular-nums text-[var(--text-tertiary)]">{pasted.length.toLocaleString()} characters</span> : null}
        </div>
      </li>
      {kind === "everything" ? (
        <li>
          <div className="passport-step-text">
            <strong>Then bring your projects</strong>
            <span>
              This prompt only sees what {app} remembers about you. For each project you have in {app}, use{" "}
              <button type="button" className="passport-inline-link" onClick={onProject}>
                One project
              </button>{" "}
              and paste the prompt inside that project.
            </span>
          </div>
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
      if (file.size > PASSPORT_EXPORT_BYTES)
        throw new Error("This export is over 300 MB. Drop conversations.json from inside the zip instead.");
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

  if (!guide)
    return (
      <p className="passport-hint passport-hint--block">
        Gemini’s export doesn’t hold your conversations in a form Spectra can read. Use “Everything it knows” or “One project” instead.
      </p>
    );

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
        <li>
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
                const started = await bring("export", parsed.app, passportMessage("export", parsed.app, { chosen: file.chosen, listed: file.listed }), {
                  name: `${parsed.app} export.txt`,
                  text: file.text,
                });
                setSending(false);
                if (!started) return toast.error("Memory couldn’t start reading it. Try again in a moment.");
                setParsed(null);
                setChosen([]);
                onSent();
              }}
            >
              {sending ? "Sending" : chosen.length ? `Bring ${chosen.length} ${chosen.length === 1 ? "conversation" : "conversations"}` : "Tick at least one"}
            </Button>
          </div>
        </li>
      ) : null}
    </ol>
  );
}

export function PassportImport() {
  const [way, setWay] = useState<PassportKind>("everything");
  const [app, setApp] = useState<PassportApp>("ChatGPT");
  const [sent, setSent] = useState(false);
  return (
    <section className="profile-section" aria-labelledby="passport-import-title">
      <div className="profile-section-head">
        <h2 id="passport-import-title">Bring what another AI knows</h2>
        <p>From ChatGPT, Claude or Gemini. Memory keeps only what still matters.</p>
      </div>
      <div className="passport-import">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented label="App" value={app} onChange={setApp} options={APPS} />
          <Segmented label="How" value={way} onChange={setWay} options={WAYS} />
        </div>
        {sent ? (
          <div className="passport-sent" role="status">
            <Icon name="memory" size={18} />
            <span>Memory is reading it. Its thread is on the rail, and you can keep working while it does.</span>
            <Button size="sm" variant="ghost" onClick={() => setSent(false)}>
              Bring another
            </Button>
          </div>
        ) : way === "export" ? (
          <ExportWay app={app} onSent={() => setSent(true)} />
        ) : (
          <PromptWay key={way} kind={way} app={app} onSent={() => setSent(true)} onProject={() => setWay("project")} />
        )}
      </div>
    </section>
  );
}
