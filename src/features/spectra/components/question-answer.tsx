"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { IconButton } from "@/components/ui/icon-button";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { InlineEmphasis } from "./inline-emphasis";
import { readCommandAttachment, type CommandAttachment } from "./command-attachments";

/*
 * How a question from Spectra is answered, wherever it is asked (the island's
 * card, the thread): the likely answers as rows to pick, and one box under
 * them. With nothing picked the box is the answer; with an answer picked it is
 * a note to go with it. Files can always go along, never required. The box
 * wraps and grows instead of scrolling sideways.
 */

export type AnswerOption = { key: string; label: string; description?: string; glyph?: ReactNode };

export type AnswerSubmit =
  | { kind: "choice"; key: string; label: string; note?: string; attachments?: CommandAttachment[] }
  | { kind: "text"; text: string; attachments?: CommandAttachment[] };

export function QuestionAnswer({
  questionKey,
  options,
  allowText,
  allowFiles = false,
  busy,
  placeholder,
  onSubmit,
  className,
}: {
  /** A new question starts empty. */
  questionKey: string;
  options: AnswerOption[];
  allowText: boolean;
  allowFiles?: boolean;
  busy: boolean;
  placeholder?: string;
  onSubmit: (answer: AnswerSubmit) => void;
  className?: string;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<CommandAttachment[]>([]);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setPicked(null);
    setText("");
    setFiles([]);
  }, [questionKey]);

  // The box grows with what is written, up to a point, then scrolls down (never sideways).
  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${Math.min(field.scrollHeight, 220)}px`;
  }, [text]);

  const choice = options.find((option) => option.key === picked);
  const showBox = allowText || Boolean(choice);
  const clean = text.trim();
  const ready = Boolean(choice) || (allowText && Boolean(clean));

  const submit = () => {
    if (busy || !ready) return;
    const attachments = files.length ? files : undefined;
    if (choice) onSubmit({ kind: "choice", key: choice.key, label: choice.label, ...(clean ? { note: clean } : {}), ...(attachments ? { attachments } : {}) });
    else onSubmit({ kind: "text", text: clean, ...(attachments ? { attachments } : {}) });
  };

  return (
    <div className={cn("spectra-answer", className)} data-question-answer="">
      {options.length ? (
        <div role="radiogroup" aria-label="Answers" className="spectra-answer-options">
          {options.map((option) => {
            const on = option.key === picked;
            return (
              <button
                key={option.key}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={busy}
                data-on={on || undefined}
                onClick={() => {
                  setPicked(on ? null : option.key);
                  if (!on) window.requestAnimationFrame(() => fieldRef.current?.focus({ preventScroll: true }));
                }}
                onDoubleClick={() => {
                  if (busy) return;
                  onSubmit({ kind: "choice", key: option.key, label: option.label, ...(files.length ? { attachments: files } : {}) });
                }}
                className="spectra-answer-option"
              >
                <span aria-hidden className="spectra-answer-mark" />
                {option.glyph}
                <span className="min-w-0 flex-1">
                  <span className="spectra-answer-label">
                    <InlineEmphasis text={option.label} />
                  </span>
                  {option.description ? <span className="spectra-answer-description">{option.description}</span> : null}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      {showBox ? (
        <div className="spectra-answer-box">
          <textarea
            ref={fieldRef}
            rows={1}
            value={text}
            disabled={busy}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                submit();
              }
            }}
            placeholder={choice ? "Add a note (optional)" : placeholder ?? (options.length ? "Or write your own answer" : "Write your answer")}
            aria-label={choice ? "Note" : "Your answer"}
            className="spectra-answer-field"
          />
          <div className="spectra-answer-tools">
            {allowFiles ? (
              <>
                <input
                  ref={fileRef}
                  type="file"
                  hidden
                  multiple
                  onChange={async (event) => {
                    const chosen = [...(event.target.files ?? [])];
                    event.target.value = "";
                    const read: CommandAttachment[] = [];
                    for (const file of chosen) {
                      const attachment = await readCommandAttachment(file);
                      if (attachment.error) toast.error(`${file.name}: ${attachment.error}`);
                      else read.push(attachment);
                    }
                    if (read.length) setFiles((current) => [...current, ...read].slice(0, 6));
                  }}
                />
                <IconButton icon="attach" label="Add files (optional)" size="compact" disabled={busy} onClick={() => fileRef.current?.click()} />
              </>
            ) : null}
            <span className="flex-1" />
            <button type="button" className="spectra-answer-send" aria-label="Send answer" disabled={busy || !ready} onClick={submit}>
              <Icon name={busy ? "syncing" : "send"} size={14} className={busy ? "animate-spin" : undefined} />
            </button>
          </div>
          {files.length ? (
            <ul className="spectra-answer-files" aria-label="Files to send">
              {files.map((file, index) => (
                <li key={`${file.name}-${index}`}>
                  <Icon name="attach" size={12} />
                  <span className="min-w-0 truncate">{file.name}</span>
                  <button type="button" aria-label={`Remove ${file.name}`} onClick={() => setFiles((current) => current.filter((_, at) => at !== index))}>
                    <Icon name="close" size={12} />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
