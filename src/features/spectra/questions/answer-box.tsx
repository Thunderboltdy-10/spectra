"use client";

import { useLayoutEffect, useRef, type Ref } from "react";
import { Icon } from "@/components/icons";
import { IconButton } from "@/components/ui/icon-button";
import { toast } from "@/components/ui/toast";
import { readCommandAttachment, type CommandAttachment } from "../components/command-attachments";

/** The box under a question: the answer itself, or a note to go with what was picked. It grows instead of scrolling sideways. */
export function AnswerBox({
  value,
  onChange,
  onSend,
  ready,
  busy,
  label,
  placeholder,
  files,
  onFiles,
  fieldRef,
}: {
  value: string;
  onChange: (text: string) => void;
  onSend: () => void;
  ready: boolean;
  busy: boolean;
  label: string;
  placeholder: string;
  /** Files that go along. Left out where files cannot. */
  files?: readonly CommandAttachment[];
  onFiles?: (files: CommandAttachment[]) => void;
  fieldRef?: Ref<HTMLTextAreaElement>;
}) {
  const own = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const field = own.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${Math.min(field.scrollHeight, 220)}px`;
  }, [value]);
  const takesFiles = files && onFiles;
  return (
    <div className="spectra-answer-box">
      <textarea
        ref={(node) => {
          own.current = node;
          if (typeof fieldRef === "function") fieldRef(node);
          else if (fieldRef) fieldRef.current = node;
        }}
        rows={1}
        value={value}
        disabled={busy}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            onSend();
          }
        }}
        placeholder={placeholder}
        aria-label={label}
        className="spectra-answer-field"
      />
      <div className="spectra-answer-tools">
        {takesFiles ? (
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
                if (read.length) onFiles([...files, ...read].slice(0, 6));
              }}
            />
            <IconButton icon="attach" label="Add files (optional)" size="compact" disabled={busy} onClick={() => fileRef.current?.click()} />
          </>
        ) : null}
        <span className="flex-1" />
        <button type="button" className="spectra-answer-send" aria-label="Send answer" disabled={busy || !ready} onClick={onSend}>
          <Icon name={busy ? "syncing" : "send"} size={14} className={busy ? "animate-spin" : undefined} />
        </button>
      </div>
      {takesFiles && files.length ? (
        <ul className="spectra-answer-files" aria-label="Files to send">
          {files.map((file, index) => (
            <li key={`${file.name}-${index}`}>
              <Icon name="attach" size={12} />
              <span className="min-w-0 truncate">{file.name}</span>
              <button type="button" aria-label={`Remove ${file.name}`} onClick={() => onFiles(files.filter((_, at) => at !== index))}>
                <Icon name="close" size={12} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
