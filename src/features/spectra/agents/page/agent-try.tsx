"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "@/components/icons";
import { IconButton } from "@/components/ui/icon-button";
import { readCommandAttachment, type CommandAttachment } from "../../components/command-attachments";
import { SpectraRichContent } from "../../components/spectra-rich-content";
import { BenchError, streamAgentBench } from "../../data/agent-bench";
import type { AgentFoundryContent } from "../foundry";

/*
 * Try it: a real conversation with the agent as it is right now (its saved
 * draft), beside everything it knows. It carries the earlier turns and any
 * files sent, so a teacher can hand it a student's draft and then argue with
 * the mark it gave. The conversation stays on this computer and comes back on
 * reload; Start over clears it.
 */

type Turn = { id: string; role: "user" | "assistant"; content: string; files?: string[]; failed?: boolean; stopped?: boolean };

const MAX_FILES = 4;

function storageKey(agentId: string) {
  return `spectra.agent.try.${agentId}`;
}

function restore(agentId: string): Turn[] {
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey(agentId)) ?? "[]");
    return Array.isArray(saved) ? (saved as Turn[]).filter((turn) => typeof turn?.content === "string").slice(-40) : [];
  } catch {
    return [];
  }
}

export function AgentTry({
  agentId,
  agent,
  name,
  ready,
  onHide,
}: {
  agentId: string;
  onHide?: () => void;
  agent: AgentFoundryContent | null;
  name: string;
  /** It knows its job; before that there is nothing to try. */
  ready: boolean;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<CommandAttachment[]>([]);
  const [streaming, setStreaming] = useState(false);
  const stop = useRef<AbortController | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => setTurns(restore(agentId)), [agentId]);
  useEffect(() => {
    try {
      const kept = turns.filter((turn) => !turn.failed).slice(-40);
      if (kept.length) window.localStorage.setItem(storageKey(agentId), JSON.stringify(kept));
      else window.localStorage.removeItem(storageKey(agentId));
    } catch {
      // A full or private store only means the conversation is not kept.
    }
  }, [agentId, turns]);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" });
  }, [turns]);
  useEffect(() => () => stop.current?.abort(), []);

  // The box grows with what is written, up to a third of the panel; it never scrolls sideways.
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 220)}px`;
  }, [draft]);

  const examples = (agent?.routing.examples ?? []).filter((example) => example.trim()).slice(0, 3);

  async function addFiles(picked: File[]) {
    const room = Math.max(0, MAX_FILES - files.length);
    const read = await Promise.all(picked.slice(0, room).map((file) => readCommandAttachment(file)));
    setFiles((current) => [...current, ...read]);
  }

  async function send(text = draft) {
    const prompt = text.trim();
    if (!prompt || streaming || !ready) return;
    const sending = files.filter((file) => !file.error && file.data);
    // A reply stopped before its first words said nothing, and isn't part of the conversation.
    const history = turns.filter((turn) => !turn.failed && (turn.role === "user" || turn.content.trim())).map((turn) => ({ role: turn.role, content: turn.content }));
    const asked: Turn = { id: crypto.randomUUID(), role: "user", content: prompt, ...(sending.length ? { files: sending.map((file) => file.name) } : {}) };
    const reply: Turn = { id: crypto.randomUUID(), role: "assistant", content: "" };
    setTurns((current) => [...current, asked, reply]);
    setDraft("");
    setFiles([]);
    setStreaming(true);
    const controller = new AbortController();
    stop.current = controller;
    const update = (change: Partial<Turn>) =>
      setTurns((current) => current.map((turn) => (turn.id === reply.id ? { ...turn, ...change } : turn)));
    try {
      const run = await streamAgentBench({
        agentId,
        prompt,
        target: "draft",
        history,
        attachments: sending.map((file) => ({ name: file.name, mimeType: file.mimeType, size: file.size, handling: file.handling, data: file.data, ...(file.words ? { words: file.words } : {}) })),
        signal: controller.signal,
        onText: (written) => update({ content: written }),
      });
      update({ content: run.output, ...(run.stopped ? { stopped: true } : {}) });
    } catch (error) {
      if (controller.signal.aborted) update({ stopped: true });
      else
        update({
          failed: true,
          content: error instanceof BenchError && error.message ? error.message : "It couldn't answer. Try again.",
        });
    } finally {
      setStreaming(false);
      stop.current = null;
    }
  }

  function onKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  }

  return (
    <div className="ap-try">
      <header className="ap-try-head">
        <h2>Try it</h2>
        <span className="flex-1" />
        {turns.length ? (
          <button
            type="button"
            className="ap-quiet"
            disabled={streaming}
            onClick={() => {
              setTurns([]);
              box.current?.focus();
            }}
          >
            Start over
          </button>
        ) : null}
        {onHide ? <IconButton icon="close" label="Hide Try it" onClick={onHide} /> : null}
      </header>

      <div className="ap-try-list" ref={list} aria-live="polite">
        {!turns.length ? (
          <div className="ap-try-empty">
            {ready ? (
              <>
                <p>Send it something it will really get: a student&apos;s draft, a question, a task sheet. It answers from what it knows right now.</p>
                {examples.length ? (
                  <ul className="ap-try-examples">
                    {examples.map((example) => (
                      <li key={example}>
                        <button type="button" onClick={() => void send(example)}>
                          {example}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </>
            ) : (
              <p>Once it knows its job you can try it here, as you teach it.</p>
            )}
          </div>
        ) : (
          turns.map((turn) =>
            turn.role === "user" ? (
              <div key={turn.id} className="ap-turn-user">
                <p>{turn.content}</p>
                {turn.files?.length ? (
                  <span className="ap-turn-files">
                    {turn.files.map((file) => (
                      <span key={file}>
                        <Icon name="attach" size={12} />
                        {file}
                      </span>
                    ))}
                  </span>
                ) : null}
              </div>
            ) : (
              <div key={turn.id} className="ap-turn-agent" data-failed={turn.failed ? "" : undefined}>
                {turn.content ? (
                  turn.failed ? (
                    <p>{turn.content}</p>
                  ) : (
                    <SpectraRichContent content={turn.content} streaming={streaming && turn === turns.at(-1)} />
                  )
                ) : turn.stopped ? null : (
                  <span className="ap-thinking" aria-label="Writing">
                    <i />
                    <i />
                    <i />
                  </span>
                )}
                {turn.stopped ? <span className="ap-turn-note">Stopped</span> : null}
              </div>
            ),
          )
        )}
      </div>

      <form
        className="ap-try-box"
        data-disabled={ready ? undefined : ""}
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          if (ready) void addFiles([...event.dataTransfer.files]);
        }}
      >
        {files.length ? (
          <ul className="ap-chips">
            {files.map((file) => (
              <li key={file.id} data-error={file.error ? "" : undefined} title={file.error}>
                <Icon name={file.error ? "problem" : "attach"} size={12} />
                <span>{file.name}</span>
                <button type="button" aria-label={`Remove ${file.name}`} onClick={() => setFiles((current) => current.filter((entry) => entry.id !== file.id))}>
                  <Icon name="close" size={12} />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <textarea
          ref={box}
          rows={1}
          value={draft}
          disabled={!ready}
          placeholder={ready ? `Ask ${name || "it"}, or give it a file` : "Not ready to try yet"}
          aria-label={`Message ${name || "the agent"}`}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKey}
        />
        <div className="ap-try-actions">
          <button type="button" className="ap-icon-button" aria-label="Attach files" disabled={!ready || files.length >= MAX_FILES} onClick={() => picker.current?.click()}>
            <Icon name="attach" size={17} />
          </button>
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              void addFiles([...(event.target.files ?? [])]);
              event.target.value = "";
            }}
          />
          <span className="flex-1" />
          {streaming ? (
            <button type="button" className="ap-send" aria-label="Stop" onClick={() => stop.current?.abort()}>
              <Icon name="stop" size={15} />
            </button>
          ) : (
            <button type="submit" className="ap-send" aria-label="Send" disabled={!ready || !draft.trim()}>
              <Icon name="arrowUp" size={16} />
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
