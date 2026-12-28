"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { IconButton } from "@/components/ui/icon-button";
import { RuntimeLogo } from "../../ai/runtime-logo";
import type { AgentRuntimeStatus } from "../../ai/use-agent-runtime";
import { AGENT_NAMES, effortLabel, effortsOf, modelLabel, modeLabel, MODES } from "./choices";
import type { CodeAgent, CodePlace, CodeSettings } from "./protocol";

/*
 * Where a thread is written to. It looks like the island's composer and is not
 * it: what is typed here goes to the agent on this computer and nowhere else.
 */

function Choice({ label, mark, children, content }: { label: string; mark: ReactNode; children: ReactNode; content: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={label} className="code-choice-button">
          {mark}
          <span className="truncate">{children}</span>
          <Icon name="chevronDown" size={14} className="!size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="max-w-[320px]">{content}</DropdownMenuContent>
    </DropdownMenu>
  );
}

const DEFAULT = "";

export function CodeComposer({
  agent, settings, status, working, placeholder, place, focusKey, onAgent, onSettings, onPlace, onSend, onStop,
}: {
  agent: CodeAgent;
  settings: CodeSettings;
  status: AgentRuntimeStatus | null;
  working: boolean;
  placeholder: string;
  /** Where a new thread works; undefined once it has begun, or where there is nothing to choose. */
  place?: CodePlace;
  /** Changes when another thread is in front: its field starts empty and focused. */
  focusKey: string;
  /** Only before a thread has begun. */
  onAgent?: (agent: CodeAgent) => void;
  onSettings: (settings: CodeSettings) => void;
  onPlace?: (place: CodePlace) => void;
  /** False when it didn't arrive: the words come back. */
  onSend: (text: string) => Promise<boolean>;
  onStop: () => void;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    setText("");
    field.current?.focus({ preventScroll: true });
  }, [focusKey]);
  useLayoutEffect(() => {
    const box = field.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${Math.min(box.scrollHeight, 220)}px`;
    box.style.overflowY = box.scrollHeight > 220 ? "auto" : "hidden";
  }, [text]);

  const can = Boolean(text.trim()) && !sending;
  const send = async () => {
    if (!can) return;
    const words = text;
    setText("");
    setSending(true);
    const arrived = await onSend(words.trim());
    setSending(false);
    if (!arrived) setText((now) => now || words);
  };
  const models = status?.[agent]?.models ?? [];
  const modeGlyph: Record<CodeSettings["mode"], IconName> = { ask: "shield", edits: "edit", plan: "checklist" };

  return (
    <div className="code-composer">
      <textarea
        ref={field}
        rows={1}
        value={text}
        aria-label={`Message ${AGENT_NAMES[agent]}`}
        placeholder={placeholder}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          void send();
        }}
        className="composer-field code-composer-field"
      />
      <div className="code-composer-foot">
        <div className="code-composer-choices">
          <Choice
            label="Model"
            mark={<RuntimeLogo provider={agent} size={16} />}
            content={
              <>
                {onAgent ? (
                  <>
                    <DropdownMenuRadioGroup value={agent} onValueChange={(next) => onAgent(next as CodeAgent)}>
                      {(["claude", "codex"] as const).map((one) => (
                        <DropdownMenuRadioItem key={one} value={one} onSelect={(event) => event.preventDefault()}><RuntimeLogo provider={one} size={16} />{AGENT_NAMES[one]}</DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                    <DropdownMenuSeparator />
                  </>
                ) : null}
                <DropdownMenuLabel>Model</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={settings.model ?? DEFAULT} onValueChange={(model) => onSettings({ ...settings, model: model || null })}>
                  <DropdownMenuRadioItem value={DEFAULT}>{`${AGENT_NAMES[agent]}’s own choice`}</DropdownMenuRadioItem>
                  {models.map((model) => <DropdownMenuRadioItem key={model.id} value={model.id}>{model.label}</DropdownMenuRadioItem>)}
                </DropdownMenuRadioGroup>
              </>
            }
          >
            {modelLabel(status, agent, settings.model)}
          </Choice>
          <Choice
            label="Effort"
            mark={<Icon name="gauge" size={16} />}
            content={
              <DropdownMenuRadioGroup value={settings.effort ?? DEFAULT} onValueChange={(effort) => onSettings({ ...settings, effort: effort || null })}>
                <DropdownMenuRadioItem value={DEFAULT}>Usual effort</DropdownMenuRadioItem>
                {effortsOf(agent).map((effort) => <DropdownMenuRadioItem key={effort.value} value={effort.value}>{effort.label}</DropdownMenuRadioItem>)}
              </DropdownMenuRadioGroup>
            }
          >
            {effortLabel(settings.effort) ?? "Effort"}
          </Choice>
          <Choice
            label="What it may do"
            mark={<Icon name={modeGlyph[settings.mode]} size={16} />}
            content={
              <DropdownMenuRadioGroup value={settings.mode} onValueChange={(mode) => onSettings({ ...settings, mode: mode as CodeSettings["mode"] })}>
                {MODES.map((mode) => (
                  <DropdownMenuRadioItem key={mode.value} value={mode.value}>
                    <span><span className="block">{mode.label}</span><span className="block text-caption text-[var(--text-secondary)]">{mode.about}</span></span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            }
          >
            {modeLabel(settings.mode)}
          </Choice>
          {place && onPlace ? (
            <Choice
              label="Where it works"
              mark={<Icon name={place === "copy" ? "layers" : "folder"} size={16} />}
              content={
                <DropdownMenuRadioGroup value={place} onValueChange={(next) => onPlace(next as CodePlace)}>
                  <DropdownMenuRadioItem value="folder"><span><span className="block">In this folder</span><span className="block text-caption text-[var(--text-secondary)]">Changes the files you have open</span></span></DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="copy"><span><span className="block">In a separate copy</span><span className="block text-caption text-[var(--text-secondary)]">On a branch of its own, from your last commit</span></span></DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              }
            >
              {place === "copy" ? "Separate copy" : "This folder"}
            </Choice>
          ) : null}
        </div>
        {working && !text.trim() ? (
          <IconButton icon={<span className="size-2.5 rounded-sm bg-current" />} label="Stop" onClick={onStop} className="composer-send size-10 rounded-full" />
        ) : (
          <IconButton icon="send" label="Send" shortcut="Enter" onClick={() => void send()} disabled={!can} data-ready={can ? true : undefined} className="composer-send size-10 rounded-full" />
        )}
      </div>
    </div>
  );
}
