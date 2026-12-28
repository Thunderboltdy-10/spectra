"use client";

import { claudeModelAlias } from "../ai/model-config";
import { RuntimeLogo } from "../ai/runtime-logo";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type HTMLAttributes,
} from "react";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { PrismLoader } from "@/components/spectra-prism-optic";
import { IconButton } from "@/components/ui/icon-button";
import { Tooltip } from "@/components/ui/tooltip";
import { commandTarget } from "@/components/ui/spectra-targets";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuDisclosure,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { SpectraRunPointer } from "../ai/use-spectra-run";
import { presentArtifact, presentById, type PresentedWorkType } from "../artifacts/presentation";
import { addAttachments, attachmentsToSend, MAX_ATTACHMENTS, wordsForFiles, type CommandAttachment } from "../components/command-attachments";
import { getSpectraInstalledAgents, searchSpectra, type SpectraArtifact, type SpectraInstalledAgent } from "../data/api";
import { BUILTIN_AGENTS } from "../../../../shared/agents/builtin";
import { agentFill, agentInk, isSpectra } from "../agents/agent-identity";
import { useLifeArrival, useLifeDeparture } from "../life/use-life";
import { useDictation } from "./dictation";
import { IslandUnread } from "./island-seal";
import { PROVIDER_LABEL, providerProblem, recheckAgentRuntimeIfStale, useAgentRuntime, warmAgentRuntime } from "../ai/use-agent-runtime";
import { useSpectraPreferences } from "../settings/preference-store";
import { applyRuntimeChoice } from "../settings/ui/runtime-settings";
import { isRuntimeId, useThreadRuntime } from "../ai/thread-runtime";
import { bridgeUnavailableReason, useBridgeAvailability } from "../bridge/availability";
import { DEVICES_HREF } from "../bridge/client";
import { pastedFiles } from "../rich-content/clipboard";
import { installProvider, setupActionFor, startProviderSetup, useSubscriptionUsage } from "../ai/provider-setup";

/*
 * The island's composer (ISLAND.md, "The composer"): Spectra's only one.
 * Enter sends, Shift+Enter breaks the line, the field grows upward to eight
 * lines. Files come by the attach button, by dropping or by pasting. @ picks
 * an artifact to point at. The agent switch at the left is the prism (Auto)
 * until the user picks an agent: one of Spectra's own (Memory, the Marker) or
 * one of theirs. Whoever the next message goes to tints the composer's edge in
 * its colour; Spectra's edge is the ordinary one.
 */

/** An agent the switch offers. */
type AgentChoice = { agentId: string; title: string; summary?: string; builtin?: boolean };

/** Spectra's own agents, which everyone has, come first. */
const OWN_AGENTS: AgentChoice[] = BUILTIN_AGENTS.map((agent) => ({ agentId: agent.id, title: agent.title, summary: agent.description, builtin: true }));

export type ComposerSend = {
  text: string;
  attachments: CommandAttachment[];
  references: SpectraRunPointer[];
  /** Undefined keeps the thread's agent; null is Auto. */
  agentId?: string | null;
  /** Where the words were on screen, for the field to carry them. */
  wordsRect: DOMRect | null;
  lineCount: number;
};

export type ComposerHandle = {
  focus(): void;
  hasContent(): boolean;
  /** Pick an agent for the thread being written (Use in chat on Agents). */
  pickAgent(agentId: string): void;
  element(): HTMLDivElement | null;
  /** Start the message written: a suggestion the student can still change before sending. */
  prefill(text: string, references?: SpectraRunPointer[]): void;
};

const MAX_LINES = 5;
const LINE = 22;
/** The island's resting width, and how wide a long line may stretch it before it wraps. */
let measurer: CanvasRenderingContext2D | null = null;
const drafts = new Map<string, string>();

let agentsCache: Promise<SpectraInstalledAgent[]> | null = null;
let agentsReadAt = 0;
function loadAgents() {
  // Read again after a minute, so an agent released since then is offered
  // without reloading the page.
  if (agentsCache && Date.now() - agentsReadAt > 60_000) agentsCache = null;
  if (!agentsCache) agentsReadAt = Date.now();
  agentsCache ??= getSpectraInstalledAgents()
    .then((result) => result.agents)
    .catch(() => {
      agentsCache = null;
      return [];
    });
  return agentsCache;
}

export const IslandComposer = forwardRef<
  ComposerHandle,
  {
    /** The thread it writes into, for its draft and placeholder. */
    draftKey: string;
    /** The open thread, whose runtime the Model menu changes. None: a new chat, which starts on the account default. */
    threadId?: string;
    placeholder: string;
    /** What the empty field says once it has the keyboard, when that differs. */
    focusedPlaceholder?: string;
    /** A run started from here is still going, out of sight. */
    working?: boolean;
    /** Threads with something new to read. */
    unread?: number;
    visible: boolean;
    busy?: boolean;
    /** The agent the thread being written in is with, when it is not Spectra. */
    threadAgentId?: string;
    /** The agent a new thread on this page starts with (Memory on the profile), until another is picked. */
    pageAgentId?: string;
    /** Resolves false when Spectra refused the message: the field gets it back. */
    onSend: (send: ComposerSend) => void | Promise<boolean>;
    /** Only these words may go (Setup's first message): anything else stays in the field. */
    accepts?: (text: string) => boolean;
    onStop?: () => void;
    onCancel: () => void;
  }
>(function IslandComposer({ draftKey, threadId, placeholder: restingPlaceholder, focusedPlaceholder, visible, busy, working, unread = 0, threadAgentId, pageAgentId, onSend, accepts, onStop, onCancel }, forwarded) {
  const [fieldFocused, setFieldFocused] = useState(false);
  const placeholder = fieldFocused && focusedPlaceholder ? focusedPlaceholder : restingPlaceholder;
  const rootRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Someone on their own Codex or Claude Code gets a fresh answer about it as they start to type.
  const chosenRuntime = useThreadRuntime(threadId).runtime.provider;
  const ownRuntime = chosenRuntime !== "spectra";
  const [text, setText] = useState(() => drafts.get(draftKey) ?? "");
  const [attachments, setAttachments] = useState<CommandAttachment[]>([]);
  const [references, setReferences] = useState<SpectraRunPointer[]>([]);
  const [installed, setInstalled] = useState<SpectraInstalledAgent[]>([]);
  const agents = useMemo<AgentChoice[]>(
    () => [...OWN_AGENTS, ...installed.map((item) => ({ agentId: item.agentId, title: item.title, ...(item.summary ? { summary: item.summary } : {}) }))],
    [installed],
  );
  /** An agent's id, or null for Auto. Undefined: the thread's own (or the page's), untouched. */
  // A pick belongs to the thread it was made in: another thread starts from its own agent again.
  const [agentPick, setAgentPick] = useState<{ key: string; agentId: string | null } | null>(null);
  const picked = agentPick?.key === draftKey ? agentPick.agentId : undefined;
  const setPicked = useCallback((agentId: string | null) => setAgentPick({ key: draftKey, agentId }), [draftKey]);
  // A new thread on a page with its own agent starts with it; a thread keeps its own.
  const fresh = draftKey === "new";
  const choice = picked !== undefined ? picked : fresh ? pageAgentId : undefined;
  // A new thread sent with an agent goes on with it: the pick follows the message into the thread it started.
  const sentFresh = useRef(false);
  const lastKey = useRef(draftKey);
  useEffect(() => {
    const was = lastKey.current;
    lastKey.current = draftKey;
    if (was !== "new" || draftKey === "new") return;
    if (sentFresh.current) setAgentPick((current) => (current?.key === "new" ? { key: draftKey, agentId: current.agentId } : current));
    sentFresh.current = false;
  }, [draftKey]);
  const [picker, setPicker] = useState<{ query: string; results: SpectraArtifact[]; active: number } | null>(null);

  useImperativeHandle(forwarded, () => ({
    focus: () => fieldRef.current?.focus({ preventScroll: true }),
    hasContent: () => Boolean(fieldRef.current?.value.trim()) || attachments.length > 0,
    pickAgent: (agentId) => {
      setPicked(agentId);
      // One just released may not be in the switch yet: read the list again and keep it offered.
      agentsCache = null;
      void loadAgents().then((list) => {
        const found = list.find((item) => item.agentId === agentId);
        setInstalled((current) => (found && !current.some((item) => item.agentId === agentId) ? [found, ...current].slice(0, 6) : current));
      });
    },
    element: () => rootRef.current,
    prefill: (next, pointers) => {
      setText(next);
      // An empty list clears the field's work too; a list adds to it.
      if (pointers && !pointers.length) setReferences([]);
      else if (pointers?.length) setReferences((current) => [...current, ...pointers.filter((pointer) => !current.some((existing) => existing.id === pointer.id))]);
      requestAnimationFrame(() => {
        const field = fieldRef.current;
        field?.focus({ preventScroll: true });
        field?.setSelectionRange(next.length, next.length);
      });
    },
  }));

  // Each thread keeps its own unsent words.
  useEffect(() => {
    setText(drafts.get(draftKey) ?? "");
  }, [draftKey]);
  useEffect(() => {
    if (text) drafts.set(draftKey, text);
    else drafts.delete(draftKey);
  }, [draftKey, text]);

  useEffect(() => {
    if (!visible) return;
    let live = true;
    void loadAgents().then((list) => live && setInstalled(list.slice(0, 5)));
    return () => {
      live = false;
    };
  }, [visible]);

  // The island keeps its width. Words that no longer fit beside the buttons take the whole width
  // above them, and the field grows upward line by line, scrolling only past five lines. Empty, it is
  // as tall as the line it shows.
  const [stacked, setStacked] = useState(false);
  /** The room the words have on the buttons' line, read while they share it. */
  const inlineRoom = useRef(0);
  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    if (!stacked) inlineRoom.current = field.clientWidth - 12;
    let longest = 0;
    measurer ??= document.createElement("canvas").getContext("2d");
    if (measurer && text) {
      measurer.font = getComputedStyle(field).font;
      for (const line of text.split("\n")) longest = Math.max(longest, measurer.measureText(line).width);
    }
    const wraps = text.includes("\n") || (inlineRoom.current > 0 && longest > inlineRoom.current);
    if (wraps !== stacked) {
      setStacked(wraps);
      return;
    }
    const max = LINE * MAX_LINES + 8;
    field.style.height = "auto";
    const hint = text ? 0 : rootRef.current?.querySelector<HTMLElement>("[data-placeholder-current]")?.offsetHeight ?? 0;
    const wanted = Math.max(field.scrollHeight, hint);
    field.style.height = `${Math.min(wanted, max)}px`;
    field.style.overflowY = wanted > max ? "auto" : "hidden";
  }, [text, visible, placeholder, stacked]);

  // @ opens the picker of the user's things.
  useEffect(() => {
    if (!picker) return;
    const query = picker.query;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void searchSpectra(query || "", { signal: controller.signal })
        .then((result) => setPicker((current) => (current && current.query === query ? { ...current, results: result.artifacts.slice(0, 6), active: 0 } : current)))
        .catch(() => undefined);
    }, 140);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // Only the query drives a search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picker?.query]);

  const addFiles = useCallback(async (files: FileList | File[] | null) => {
    if (!files) return;
    const list = Array.from(files);
    if (list.length) await addAttachments(list, attachmentsNow.current, setAttachments);
  }, []);
  const attachmentsNow = useRef(attachments);
  useEffect(() => {
    attachmentsNow.current = attachments;
  }, [attachments]);
  const ready = attachments.filter((attachment) => !attachment.error && !attachment.reading);
  const reading = attachments.some((attachment) => attachment.reading);
  // Files alone are a message too; one still being read is waited for.
  const canSend = !reading && Boolean(text.trim() || ready.length);

  // Untouched, the switch shows who the thread is already with: going on in it keeps that agent.
  const ownAgent = !fresh && choice === undefined && threadAgentId && !isSpectra(threadAgentId) ? threadAgentId : undefined;
  const shown = choice !== undefined ? choice : ownAgent;
  const agent = typeof shown === "string" ? agents.find((item) => item.agentId === shown) ?? null : null;
  const agentLabel = agent?.title ?? "Auto agent";
  // Who the next message goes to: the one picked, else the thread's own.
  const edgeAgent = choice === null ? null : agent?.agentId ?? (fresh ? null : threadAgentId ?? null);
  const edgeInk = edgeAgent && !isSpectra(edgeAgent) ? agentInk(edgeAgent) : null;

  const [refused, setRefused] = useState(0);
  useEffect(() => {
    if (!refused || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    rootRef.current?.animate(
      [{ translate: "0 0" }, { translate: "-7px 0" }, { translate: "6px 0" }, { translate: "-4px 0" }, { translate: "2px 0" }, { translate: "0 0" }],
      { duration: 380, easing: "ease-out" },
    );
  }, [refused]);
  const sending = useRef(false);
  // Each send turns the prism once: the message has gone to Spectra.
  const [sends, setSends] = useState(0);
  const departs = useCallback(() => !sending.current, []);
  const [heardTrouble, setHeardTrouble] = useState<string | null>(null);
  const dictation = useDictation({ text, onText: setText, onFailure: setHeardTrouble });

  const send = () => {
    dictation.stop();
    if (!canSend) return;
    const clean = text.trim() || wordsForFiles(ready);
    if (accepts && !accepts(clean)) {
      // Not the words asked for: the field shakes once and keeps them to fix.
      setRefused((count) => count + 1);
      return;
    }
    const field = fieldRef.current;
    const wordsRect = field?.getBoundingClientRect() ?? null;
    const lineCount = Math.max(1, Math.round((field?.scrollHeight ?? LINE) / LINE));
    sentFresh.current = fresh;
    const sentText = text;
    const sentAttachments = attachments;
    const sentReferences = references;
    const taken = onSend({
      text: clean,
      attachments: attachmentsToSend(attachments),
      references,
      agentId: choice === undefined ? undefined : choice,
      wordsRect,
      lineCount,
    });
    // A refused message comes back to an untouched field, so nothing typed is lost.
    void taken?.then((accepted) => {
      if (accepted) return;
      setText((current) => (current ? current : sentText));
      setAttachments((current) => (current.length ? current : sentAttachments));
      setReferences((current) => (current.length ? current : sentReferences));
    });
    // What was sent goes into the prism with the words; it does not part here.
    sending.current = true;
    requestAnimationFrame(() => (sending.current = false));
    setSends((count) => count + 1);
    setText("");
    setAttachments([]);
    setReferences([]);
    setPicker(null);
  };

  const pick = (artifact: SpectraArtifact) => {
    setReferences((current) =>
      current.some((item) => item.id === artifact._id) ? current : [...current, { id: artifact._id, type: artifact.blueprintKey, title: artifact.title }],
    );
    setText((current) => current.replace(/@([^\s@]*)$/, ""));
    setPicker(null);
    fieldRef.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (picker && picker.results.length) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setPicker({ ...picker, active: (picker.active + step + picker.results.length) % picker.results.length });
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        pick(picker.results[picker.active]);
        return;
      }
    }
    if (event.key === "Escape") {
      event.preventDefault();
      if (picker) setPicker(null);
      else onCancel();
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  };

  const onChange = (value: string) => {
    setText(value);
    const mention = /(?:^|\s)@([^\s@]*)$/.exec(value);
    setPicker(mention ? (current) => ({ query: mention[1], results: current?.results ?? [], active: 0 }) : null);
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    // Pasted files attach; pasted text, however long, stays text. Word and
    // other Office apps add a picture of what was copied: the text wins.
    const files = pastedFiles(event.clipboardData);
    if (files.length) {
      event.preventDefault();
      void addFiles(files);
    }
  };

  const onDrop = (event: DragEvent) => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    void addFiles(event.dataTransfer.files);
  };

  const chips = useMemo(
    () => [
      ...references.map((reference) => ({ id: reference.id, label: reference.title, glyph: presentById(reference.id, reference.type as PresentedWorkType).glyph, error: undefined as string | undefined, reading: false, image: undefined as string | undefined, kind: "reference" as const })),
      ...attachments.map((attachment) => ({ id: attachment.id, label: attachment.name, glyph: attachment.handling === "image" ? ("image" as const) : ("attach" as const), error: attachment.error, reading: Boolean(attachment.reading), image: attachment.handling === "image" ? attachment.data : undefined, kind: "file" as const })),
    ],
    [attachments, references],
  );

  return (
    <div
      ref={rootRef}
      data-island-composer
      {...commandTarget("conversation.send")}
      onDragOver={(event) => event.dataTransfer.types.includes("Files") && event.preventDefault()}
      onDrop={onDrop}
      data-agent={edgeAgent ?? undefined}
      style={edgeInk ? ({ "--composer-edge": `color-mix(in oklab, ${edgeInk} 62%, var(--card-border))` } as CSSProperties) : undefined}
      className="relative box-border flex w-[min(var(--island-width,680px),calc(100vw-var(--spectra-rail-width,0px)-var(--spectra-lead-width,0px)-var(--spectra-side-width,0px)-32px))] flex-col rounded-surface border border-[var(--composer-edge,var(--card-border))] bg-[var(--card-paper)] shadow-[var(--shadow-lg)] transition-[border-color,width] duration-300 ease-[var(--ease-standard)] motion-reduce:transition-none"
    >
      {chips.length ? (
        <div className="flex flex-wrap gap-1.5 px-3 pt-2.5">
          {chips.map((chip) => (
            <ComposerChip
              key={chip.id}
              id={chip.id}
              departs={departs}
              title={chip.label}
              aria-busy={chip.reading || undefined}
              className={cn(
                "inline-flex min-h-7 max-w-[300px] items-center gap-1.5 rounded-chip border pl-1.5 pr-1 text-caption",
                chip.error ? "border-[var(--danger)] text-[var(--danger)]" : "border-[var(--border-default)] text-[var(--text-secondary)]",
              )}
            >
              {chip.reading ? (
                <span aria-label="Reading" className="size-3.5 animate-spin rounded-full border-2 border-[var(--border-strong)] border-t-transparent" />
              ) : chip.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={chip.image} alt="" className="size-5 rounded-chip object-cover" />
              ) : (
                <Icon name={chip.glyph} size={14} />
              )}
              <span className={cn("min-w-0", chip.error ? "py-1 leading-4" : "truncate")}>
                {chip.kind === "reference" ? `@${chip.label}` : chip.label}
                {chip.error ? <span className="block text-micro">{chip.error}</span> : null}
              </span>
              <IconButton
                icon="close"
                label={`Remove ${chip.label}`}
                size="compact"
                className="size-5"
                onClick={() =>
                  chip.kind === "reference"
                    ? setReferences((current) => current.filter((item) => item.id !== chip.id))
                    : setAttachments((current) => current.filter((item) => item.id !== chip.id))
                }
              />
            </ComposerChip>
          ))}
        </div>
      ) : null}
      {/* Spectra's mark stays in the middle of the field as it grows; the actions stay by the last line. */}
      <div
        data-stacked={stacked || undefined}
        className={cn("flex items-end gap-1.5 p-2", stacked ? "flex-wrap" : "[&>[data-agent-switch]]:self-center")}
      >
        <AgentSwitch label={agentLabel} agent={agent} chosen={shown ?? null} agents={agents} sends={sends} working={working} unread={unread} threadId={threadId} onChoose={setPicked} />
        <div className={cn("relative grid min-w-0", stacked ? "order-first basis-full" : "flex-1")}>
          {!text ? <PlaceholderLine text={placeholder} /> : null}
          <textarea
            ref={fieldRef}
            data-composer-text
            rows={1}
            value={text}
            aria-label="Message Spectra"
            // Read out as the field's hint; the line drawn under it crossfades as it changes.
            aria-placeholder={placeholder}
            onChange={(event) => onChange(event.target.value)}
            onBlur={() => setFieldFocused(false)}
            onFocus={() => {
              setFieldFocused(true);
              if (ownRuntime) void recheckAgentRuntimeIfStale().then(() => warmAgentRuntime(chosenRuntime));
            }}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            className="composer-field col-start-1 row-start-1 min-h-9 w-full min-w-0 resize-none overflow-y-hidden bg-transparent px-1.5 py-[7px] text-ui leading-[22px] text-[var(--text-primary)] outline-none"
          />
        </div>
        <input ref={fileRef} type="file" multiple hidden onChange={(event) => void addFiles(event.target.files).then(() => (event.target.value = ""))} />
        <IconButton
          icon={<Icon name="attach" size={21} />}
          label="Attach files"
          onClick={() => fileRef.current?.click()}
          disabled={ready.length >= MAX_ATTACHMENTS}
          className={cn("size-10 rounded-full", stacked && "ml-auto")}
        />
        {dictation.available ? (
          <IconButton
            icon={<Icon name="mic" size={21} />}
            label={dictation.listening ? "Stop listening" : "Speak your message"}
            pressed={dictation.listening}
            data-listening={dictation.listening || undefined}
            onClick={() => {
              setHeardTrouble(null);
              dictation.toggle();
            }}
            className="composer-mic size-10 rounded-full"
          />
        ) : null}
        {busy && !text.trim() && !attachments.length && onStop ? (
          <IconButton icon={<span className="size-2.5 rounded-sm bg-current" />} label="Stop" onClick={onStop} className="composer-send size-10 rounded-full" />
        ) : (
          <IconButton
            icon="send"
            label="Send"
            shortcut="Enter"
            onClick={send}
            disabled={!canSend}
            data-ready={canSend ? true : undefined}
            className="composer-send size-10 rounded-full"
          />
        )}
      </div>
      {heardTrouble || dictation.listening ? (
        <p role="status" className="composer-heard">
          {heardTrouble ?? "Listening. Speak, then press the microphone or send."}
        </p>
      ) : null}
      {picker && picker.results.length ? (
        <div role="listbox" aria-label="Point Spectra at" className="absolute inset-x-2 bottom-[calc(100%+6px)] rounded-card border border-[var(--border-default)] bg-[var(--bg-elevated)] p-1 shadow-[var(--shadow-lg)]">
          {picker.results.map((artifact, index) => {
            const meta = presentArtifact(artifact);
            return (
              <button
                key={artifact._id}
                type="button"
                role="option"
                aria-selected={index === picker.active}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pick(artifact)}
                className={cn("flex h-9 w-full items-center gap-2 rounded-control px-2 text-left text-caption", index === picker.active ? "bg-[var(--bg-hover)]" : "hover:bg-[var(--bg-hover)]")}
              >
                <Icon name={meta.glyph} size={16} accent={meta.color} />
                <span className="min-w-0 flex-1 truncate text-[var(--text-primary)]">{artifact.title}</span>
                <span className="shrink-0 text-micro text-[var(--text-tertiary)]">{meta.label}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
});

function AgentOption({ item }: { item: AgentChoice }) {
  return (
    <DropdownMenuRadioItem value={item.agentId}>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5 font-medium">
          <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ background: agentFill(item.agentId) ?? "var(--text-tertiary)" }} />
          <span className="truncate">{item.title}</span>
        </span>
        {item.summary ? <span className="line-clamp-1 text-micro text-[var(--text-tertiary)]">{item.summary}</span> : null}
      </span>
    </DropdownMenuRadioItem>
  );
}

function AgentSwitch({
  label,
  agent,
  chosen,
  agents,
  sends,
  working,
  unread,
  threadId,
  onChoose,
}: {
  label: string;
  threadId?: string;
  working?: boolean;
  unread: number;
  agent: AgentChoice | null;
  /** The chosen agent's id; null is Auto. */
  chosen: string | null;
  agents: AgentChoice[];
  /** Messages sent so far; each one spins the mark once. */
  sends: number;
  onChoose: (agentId: string | null) => void;
}) {
  // Auto is Spectra itself: the live prism, which turns toward the pointer and round once for each message sent.
  const face = agent ? (
    <span key={sends} className="composer-mark grid place-items-center" data-sent={sends ? "" : undefined}>
      <span
        className="grid size-6 place-items-center rounded-full"
        style={{
          background: `color-mix(in oklab, ${agentFill(agent.agentId) ?? "var(--text-tertiary)"} 16%, transparent)`,
          color: agentInk(agent.agentId) ?? "var(--text-secondary)",
        }}
      >
        <Icon name="agent" size={15} />
      </span>
    </span>
  ) : (
    <PrismLoader size={24} optics={working ? "working" : "dormant"} interactive turns={sends} />
  );
  const value = chosen ?? "auto";
  // The list starts folded: Auto and the chosen agent stay in view, every other agent waits behind one row.
  const theirs = agents.filter((item) => !item.builtin);
  const shownAgents = agents.filter((item) => item.agentId === chosen);
  const foldedAgents = agents.filter((item) => item.agentId !== chosen);
  // The mark is the switch: pressing it opens the agents to choose from, Auto first.
  return (
    <DropdownMenu>
      <Tooltip label={`${label}. Choose an agent.`}>
        <DropdownMenuTrigger
          data-agent-switch
          data-island-home
          aria-label={`${label}. Choose an agent`}
          className="relative grid size-9 shrink-0 place-items-center rounded-control outline-none hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)]"
        >
          {face}
          <IslandUnread count={unread} />
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="start" side="top" layer="toast" className="min-w-[16rem] max-w-[min(22rem,calc(100vw-24px))]">
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => onChoose(next === "auto" ? null : next)}>
          <div className="flex items-center justify-between gap-2">
            <DropdownMenuLabel>Agent</DropdownMenuLabel>
            <DropdownMenuItem asChild className="w-auto gap-1 px-1.5 py-1 text-micro text-[var(--text-secondary)]">
              <Link href="/agents">
                <Icon name="agents" size={12} />
                {theirs.length ? "More agents" : "Find or make an agent"}
              </Link>
            </DropdownMenuItem>
          </div>
          <DropdownMenuRadioItem value="auto">
            <span className="min-w-0 flex-1 font-medium">Auto agent</span>
            <span className="text-micro text-[var(--text-tertiary)]">Spectra picks</span>
          </DropdownMenuRadioItem>
          {shownAgents.map((item) => (
            <AgentOption key={item.agentId} item={item} />
          ))}
        </DropdownMenuRadioGroup>
        {foldedAgents.length ? (
          // Every other agent opens to the side, the way Model does, so the menu keeps its height.
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Icon name="agents" size={14} />
              <span className="flex-1">{shownAgents.length ? "Other agents" : "Agents"}</span>
              <span className="text-micro text-[var(--text-tertiary)]">{foldedAgents.length}</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent layer="toast" className="max-h-[min(24rem,calc(100vh-24px))] min-w-[15rem] max-w-[min(22rem,calc(100vw-24px))] overflow-y-auto">
              <DropdownMenuRadioGroup value={value} onValueChange={(next) => onChoose(next === "auto" ? null : next)}>
                {foldedAgents.map((item) => (
                  <AgentOption key={item.agentId} item={item} />
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : null}
        <DropdownMenuSeparator />
        <RuntimeControls threadId={threadId} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The model and how hard it thinks. In a thread the model is that thread's; in a new chat it is the default new chats start with. */
function RuntimeControls({ threadId }: { threadId?: string }) {
  const { preferences, update } = useSpectraPreferences();
  const { status, checking, recheck } = useAgentRuntime();
  // Each subscription's 5-hour / weekly use beside its name, measured as the menu opens.
  const { shortUsage } = useSubscriptionUsage();
  // The menu opening is a good moment to look again when nothing was found last time:
  // someone who just installed Codex or Claude Code sees it here without reloading.
  const nothingFound = status !== null && status.codex.state !== "ready" && status.claude.state !== "ready";
  useEffect(() => {
    if (nothingFound) void recheck();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the menu opens.
  }, []);
  const ai = preferences.ai;
  const patch = (next: Partial<typeof ai>) => update("ai", next);
  const thread = useThreadRuntime(threadId);
  const current = thread.runtime;
  const unavailable = bridgeUnavailableReason(useBridgeAvailability());
  const models = (provider: "codex" | "claude") => status?.[provider]?.models ?? [];
  const chosenModel = current.provider === "codex" ? current.model ?? "" : current.provider === "claude" ? claudeModelAlias(current.model ?? "", models("claude")) : "";
  // With Bridge away a run answers on Spectra's model, so the menu says that. The
  // choice itself is untouched: it applies again as soon as Bridge is back.
  const standingIn = current.provider !== "spectra" && Boolean(unavailable);
  const value = current.provider === "spectra" || standingIn ? "spectra" : `${current.provider}:${chosenModel}`;
  const modelLabel = current.provider === "spectra"
    ? "Spectra AI"
    : standingIn
      ? "Spectra for now"
      : models(current.provider).find((item) => item.id === chosenModel)?.label ?? (chosenModel || "Preferred");
  const choose = (next: string) => {
    const [provider, ...rest] = next.split(":");
    const model = rest.join(":");
    // In a thread the choice is that conversation's, from its next message.
    if (threadId) return void (isRuntimeId(provider) && thread.choose(provider, model || undefined));
    if (next === "spectra") return applyRuntimeChoice("spectra", patch);
    // One write, so the model and the runtime land together.
    if (provider === "codex") applyRuntimeChoice("codex", (next) => patch({ ...next, codexModel: model }));
    else if (provider === "claude") applyRuntimeChoice("claude", (next) => patch({ ...next, claudeModel: model }));
  };
  return (
    <>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <span className="flex-1">Model</span>
          <span className="inline-flex min-w-0 max-w-[10rem] items-center gap-1.5 text-micro text-[var(--text-tertiary)]">
            <RuntimeLogo provider={standingIn ? "spectra" : current.provider} size={13} className="shrink-0" />
            <span className="truncate">{modelLabel}</span>
          </span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent layer="toast">
          <DropdownMenuRadioGroup value={value} onValueChange={choose}>
            {(["codex", "claude"] as const).map((provider) => {
              const entry = status?.[provider];
              const problem = !entry || (checking && entry.state !== "ready") ? "Checking this computer…" : providerProblem(provider, entry.state);
              const providerChosen = current.provider === provider && !standingIn;
              return (
                <div key={provider} className="mb-1.5 border-b border-[var(--border-subtle)] pb-1.5">
                  {unavailable ? (
                    <>
                      <div className="flex items-center gap-1.5 px-2 pb-1 text-micro font-medium text-[var(--text-tertiary)]"><RuntimeLogo provider={provider} size={13} />{PROVIDER_LABEL[provider]}</div>
                      <Tooltip label={unavailable} className="flex" side="right">
                        <DropdownMenuItem asChild>
                          <Link href={DEVICES_HREF} className="text-[var(--text-secondary)]">
                            Open Spectra for desktop to use it
                          </Link>
                        </DropdownMenuItem>
                      </Tooltip>
                    </>
                  ) : problem ? (
                    <>
                      <div className="flex items-center gap-1.5 px-2 pb-1 text-micro font-medium text-[var(--text-tertiary)]"><RuntimeLogo provider={provider} size={13} />{PROVIDER_LABEL[provider]}</div>
                      <p className="px-2 pb-1 text-micro leading-[18px] text-[var(--text-secondary)]">{problem}</p>
                      {setupActionFor(entry?.state) ? (
                        <DropdownMenuItem
                          onSelect={() =>
                            void (setupActionFor(entry?.state) === "install" ? installProvider(provider) : startProviderSetup(provider, setupActionFor(entry?.state)!))
                          }
                        >
                          <Icon name={setupActionFor(entry?.state) === "install" ? "download" : "signIn"} size={14} />
                          {setupActionFor(entry?.state) === "install" ? `Install ${PROVIDER_LABEL[provider]}` : "Log in"}
                        </DropdownMenuItem>
                      ) : null}
                    </>
                  ) : (
                    <DropdownMenuDisclosure
                      heading
                      label={
                        <span className="inline-flex items-center gap-1.5">
                          <RuntimeLogo provider={provider} size={13} />
                          {PROVIDER_LABEL[provider]}
                          {shortUsage(provider) ? (
                            <span className="runtime-usage" title="Used: 5-hour limit / weekly limit" aria-label={`5-hour and weekly use: ${shortUsage(provider)}`}>
                              {shortUsage(provider)}
                            </span>
                          ) : null}
                        </span>
                      }
                      hint={providerChosen ? modelLabel : "Ready"}
                      defaultOpen={providerChosen}
                    >
                      <DropdownMenuRadioItem value={`${provider}:`}>Preferred</DropdownMenuRadioItem>
                      {entry?.models.map((item) => (
                        <DropdownMenuRadioItem key={item.id} value={`${provider}:${item.id}`}>{item.label}</DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuDisclosure>
                  )}
                </div>
              );
            })}
            <DropdownMenuRadioItem value="spectra"><span className="inline-flex items-center gap-2"><RuntimeLogo provider="spectra" size={14} />Spectra AI</span></DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <div className="flex items-center justify-between gap-3 px-2 py-1.5 text-caption" onKeyDown={(event) => event.stopPropagation()}>
        <span className="text-[var(--text-primary)]">Thinking</span>
        <span role="radiogroup" aria-label="Thinking" className="inline-flex rounded-control bg-[var(--bg-secondary)] p-0.5">
          {(["low", "medium", "high"] as const).map((level) => (
            <button
              key={level}
              type="button"
              role="radio"
              aria-checked={ai.thinking === level}
              onClick={() => patch({ thinking: level })}
              className={cn(
                "rounded-control px-2 py-0.5 text-micro capitalize transition-colors",
                ai.thinking === level ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
              )}
            >
              {level}
            </button>
          ))}
        </span>
      </div>
    </>
  );
}

/** A file or a reference in the message: it forms from where it came (the drop, the pick) and parts when removed. */
function ComposerChip({ id, departs, ...props }: HTMLAttributes<HTMLSpanElement> & { id: string; departs: () => boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLifeArrival(ref, `composer-chip:${id}`, "human", { bars: "span" });
  useLifeDeparture(ref, departs);
  return <span ref={ref} {...props} />;
}

/**
 * The empty field's line (LAUNCH-REVIEW F4). One line is reserved: when it
 * changes, the old words fade out as the new fade in over them, so two are
 * never readable at once.
 */
function PlaceholderLine({ text }: { text: string }) {
  const [lines, setLines] = useState<{ current: string; leaving: string | null }>({ current: text, leaving: null });
  if (lines.current !== text) setLines({ current: text, leaving: lines.current });
  useEffect(() => {
    if (!lines.leaving) return;
    const timer = window.setTimeout(() => setLines((state) => ({ ...state, leaving: null })), 200);
    return () => window.clearTimeout(timer);
  }, [lines.leaving]);
  // The line wraps rather than cutting its words: three lines at most, with no ellipsis.
  const line = "pointer-events-none col-start-1 row-start-1 max-h-[80px] overflow-hidden break-words px-1.5 py-[7px] text-ui leading-[22px] text-[var(--text-tertiary)]";
  return (
    <span aria-hidden data-composer-placeholder className="contents">
      {lines.leaving ? (
        <span key={`out:${lines.leaving}`} className={cn(line, "island-content-out")}>
          {lines.leaving}
        </span>
      ) : null}
      <span key={`in:${lines.current}`} data-placeholder-current className={cn(line, lines.leaving && "island-content-in")}>
        {lines.current}
      </span>
    </span>
  );
}
