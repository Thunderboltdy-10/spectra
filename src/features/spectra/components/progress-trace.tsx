"use client";

import { RuntimeLogo } from "../ai/runtime-logo";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown } from "@/components/icons/glyph-icons";
import { WorkingMark } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { transitionFor, useSpectraMotion } from "../motion";
import { CrossfadeText } from "../motion/motion-primitives";
import type { SpectraLiveExchange } from "../ai/use-spectra-run";
import type { AnsweredInput } from "../ai/harness-exchange";
import { InlineEmphasis } from "./inline-emphasis";
import { failedProgressTitle, pastTenseProgressTitle, progressGlyph } from "./progress-title";
import { Icon } from "@/components/icons/icon";
import type { Answerer } from "../../../../shared/model-switch";
import { RanStep } from "../device-jobs/ran-details";

const groupOpenByKey = new Map<string, boolean>();
// When a trace saw its run finish, so a remount still says how long it worked.
const finishedAtByKey = new Map<string, number>();

/** Opens a trace's step list when it next mounts: the reader asked to see it. */
export function openTraceWhenShown(persistKey: string) {
  groupOpenByKey.set(persistKey, true);
}

/** Who answered, by its maker's mark alone; the model is there on hover and for a screen reader. */
function AnsweredBy({ by }: { by: Answerer }) {
  return (
    <span role="img" aria-label={by.name} title={by.name} className="inline-flex align-[-2px]">
      <RuntimeLogo provider={by.maker} size={15} />
    </span>
  );
}

/** "8s", "1m 20s", "1h 4m": how long Spectra has been at it. */
export function workedDuration(milliseconds: number) {
  const seconds = Math.max(1, Math.round(milliseconds / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/**
 * The thinking as it was written, block by block: a bold line is what the next
 * paragraphs are about. A heading about the machinery (a guide being loaded, an
 * escaped quote) says nothing to the reader, so only its paragraphs stay.
 */
export function thinkingBlocks(text: string) {
  const blocks: Array<{ heading: boolean; text: string }> = [];
  // Headings can arrive with nothing between them: each still starts a block.
  for (const raw of text.replace(/\*\*\s*\*\*/g, "\n\n").replace(/([.!?…])\*\*(?=[^*\n]{2,100}\*\*)/g, "$1\n\n**").replace(/\*\*([^*\n]{2,100})\*\*\s*(?=\S)/g, "**$1**\n\n").split(/\n\s*\n/)) {
    const block = raw.trim();
    if (!block) continue;
    const heading = /^\*\*([^*\n]{2,100})\*\*$/.exec(block)?.[1]?.trim();
    if (heading) {
      if (!/\\|guidance|\bskills?\b|\btools?\b|system prompt/i.test(heading)) blocks.push({ heading: true, text: heading });
      continue;
    }
    blocks.push({ heading: false, text: block.replace(/\*\*/g, "") });
  }
  return blocks;
}

/**
 * What the list shows of the steps: a run of the same action is one line with a
 * count, and something that failed on the way to a later success is left out: the
 * work went on past it, and the reply says if anything is still not done.
 */
export function visibleTraceSteps<T extends { id: string; kind?: string; title?: string; status?: string; added?: number; removed?: number; output?: string; ran?: string }>(steps: T[], active: boolean) {
  const shown: Array<T & { repeats?: number }> = [];
  steps.forEach((step, index) => {
    // Begun but not done: an email that waits for the person's Send was never sent, so no line may say so.
    if (!active && step.status === "running" && step.kind !== "thinking") return;
    // What ran by itself stays, also when it failed: its line says why.
    const recovered = step.status === "error" && !step.ran
      && (active || steps.slice(index + 1).some((later) => later.kind !== "thinking" && later.status !== "error"));
    if (recovered) return;
    const last = shown[shown.length - 1];
    if (last && step.kind !== "thinking" && last.kind !== "thinking" && last.title === step.title && last.status === step.status && !step.output && !last.output && !step.ran && !last.ran) {
      const added = (last.added ?? 0) + (step.added ?? 0);
      const removed = (last.removed ?? 0) + (step.removed ?? 0);
      shown[shown.length - 1] = { ...last, id: step.id, repeats: (last.repeats ?? 1) + 1, ...(added ? { added } : {}), ...(removed ? { removed } : {}) };
      return;
    }
    shown.push(step);
  });
  return shown;
}

const CHANGE_COUNT = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/** "+12 −3": the lines a step added and took away. */
export function ChangeCount({ added = 0, removed = 0 }: { added?: number; removed?: number }) {
  if (!added && !removed) return null;
  const said = [added ? `${added} added` : "", removed ? `${removed} removed` : ""].filter(Boolean).join(", ");
  return (
    <span className="spectra-change-count" role="img" aria-label={said} title={said}>
      {added ? <span data-change="added">+{CHANGE_COUNT.format(added)}</span> : null}
      {removed ? <span data-change="removed">−{CHANGE_COUNT.format(removed)}</span> : null}
    </span>
  );
}

/** A paragraph of thinking: as tall as it needs up to a limit, following the words as they come. */
function ThinkingParagraph({ text, streaming }: { text: string; streaming: boolean }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [tall, setTall] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    setTall(element.scrollHeight > element.clientHeight + 1);
    if (streaming) element.scrollTop = element.scrollHeight;
  }, [text, streaming]);
  return (
    <p ref={ref} tabIndex={tall ? 0 : undefined} data-following={(streaming && tall) || undefined} className="spectra-thinking-body">
      <InlineEmphasis text={text} />
    </p>
  );
}

/** The mark beside a step: a glow for thinking, the glyph of what it did for the rest, the working mark while it runs. */
function TraceMark({ title, tone }: { title?: string; tone: "thinking" | "running" | "done" | "error" }) {
  if (tone === "running") return <span className="spectra-trace-mark" data-tone="running"><WorkingMark /></span>;
  if (tone === "thinking") return <span aria-hidden className="spectra-trace-mark" data-tone="thinking" />;
  return (
    <span aria-hidden className="spectra-trace-mark" data-tone={tone}>
      <Icon name={tone === "error" ? "problem" : progressGlyph(title ?? "")} size={13} />
    </span>
  );
}

/** What a folded stretch of thinking says in its one line: what it is on now while it goes on, how it began afterwards. */
export function thinkingLine(blocks: ReturnType<typeof thinkingBlocks>, streaming: boolean) {
  const heading = streaming ? blocks.findLast((block) => block.heading) : blocks.find((block) => block.heading);
  const block = heading ?? (streaming ? blocks.at(-1) : blocks[0]);
  if (!block) return null;
  return { heading: block.heading, text: block.heading ? pastTenseProgressTitle(block.text, !streaming) : block.text.replace(/\s+/g, " ") };
}

/** One stretch of the model's thinking: one line, also while it is being written. A press opens the rest. */
function ThinkingPart({
  step,
  streaming,
}: {
  step: SpectraLiveExchange["steps"][number];
  streaming: boolean;
}) {
  const blocks = thinkingBlocks(step.summary ?? "");
  const line = thinkingLine(blocks, streaming);
  const [open, setOpen] = useState(false);
  const words = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const element = words.current;
    if (!element) return;
    const measure = () => setCut(element.scrollWidth > element.clientWidth + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    return () => watch.disconnect();
  }, [line?.text, open]);
  if (!line) return null;
  if (!open) {
    const more = blocks.length > 1 || cut;
    const shown = (
      <>
        <TraceMark tone="thinking" />
        <span
          ref={words}
          className={cn("min-w-0 truncate", line.heading ? "text-ui font-medium leading-5 text-[var(--text-secondary)]" : "spectra-thinking-line", streaming && "thinking-wave")}
        >
          <InlineEmphasis text={line.text} />
        </span>
      </>
    );
    return more ? (
      <button type="button" aria-expanded={false} title="Show all the thinking" className="spectra-trace-line spectra-thinking-fold" onClick={() => setOpen(true)}>
        {shown}
        <ChevronDown className="spectra-thinking-chevron" />
      </button>
    ) : (
      <div className="spectra-trace-line">{shown}</div>
    );
  }
  return (
    <div className="space-y-1">
      {blocks.map((block, index) => {
        const last = index === blocks.length - 1;
        if (block.heading)
          return (
            <div key={index} className="spectra-trace-line">
              {index === 0 ? <TraceMark tone="thinking" /> : <span aria-hidden className="spectra-thinking-indent" />}
              <span className={cn("min-w-0 flex-1 text-ui font-medium leading-5 text-[var(--text-secondary)]", streaming && last && "thinking-wave")}>
                {pastTenseProgressTitle(block.text, !(streaming && last))}
              </span>
            </div>
          );
        return (
          <div key={index} className="spectra-trace-line">
            {index === 0 ? <TraceMark tone="thinking" /> : <span aria-hidden className="spectra-thinking-indent" />}
            <ThinkingParagraph text={block.text} streaming={streaming && last} />
          </div>
        );
      })}
      <div className="spectra-trace-line">
        <span aria-hidden className="spectra-thinking-indent" />
        <button type="button" className="spectra-thinking-more" aria-expanded onClick={() => setOpen(false)}>
          Show less
        </button>
      </div>
    </div>
  );
}

/** What a command on the person's computer printed at its end. All of it stays there. */
function StepOutput({ output }: { output: string }) {
  const ref = useRef<HTMLPreElement>(null);
  useLayoutEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, []);
  return (
    <pre ref={ref} tabIndex={0} aria-label="What it printed" className="spectra-trace-output">
      {output.trim()}
    </pre>
  );
}

/** Under a step's line: what ran by itself, or what a command printed. */
function StepOpened({ step }: { step: SpectraLiveExchange["steps"][number] }) {
  const printed = step.output ? <StepOutput output={step.output} /> : null;
  return step.ran ? <RanStep ranKey={step.ran} otherwise={printed} /> : printed;
}

/** One thing it did, in a line; what ran or was printed opens under it. */
function PlainStep({ step, active }: { step: SpectraLiveExchange["steps"][number] & { repeats?: number }; active: boolean }) {
  const [open, setOpen] = useState(false);
  const running = active && step.status === "running";
  const line = (
    <>
      <TraceMark title={step.title} tone={running ? "running" : step.status === "error" ? "error" : "done"} />
      <span title={step.summary} className={cn("min-w-0 truncate text-ui font-medium leading-5 text-[var(--text-secondary)]", running && "thinking-wave")}>
        {step.status === "error" ? failedProgressTitle(step.title) : pastTenseProgressTitle(step.title, step.status !== "running")}
        {step.repeats ? <span className="ml-1 font-normal text-[var(--text-tertiary)]">{step.repeats} times</span> : null}
      </span>
      {step.status === "done" ? <ChangeCount added={step.added} removed={step.removed} /> : null}
    </>
  );
  if (!step.output && !step.ran) return <div className="spectra-trace-line">{line}</div>;
  const shows = step.ran ? "what ran" : "what it printed";
  return (
    <>
      <button type="button" aria-expanded={open} title={`${open ? "Hide" : "Show"} ${shows}`} className="spectra-trace-line spectra-thinking-fold" onClick={() => setOpen((now) => !now)}>
        {line}
        <ChevronDown className="spectra-thinking-chevron" />
      </button>
      {open ? <StepOpened step={step} /> : null}
    </>
  );
}

export function ProgressTrace({
  steps,
  active,
  hasOutput = false,
  summary,
  compact = false,
  persistKey,
  answers,
  startedAt,
  endedAt,
  workedMs,
  by,
  continuation = false,
  current = true,
}: {
  steps: SpectraLiveExchange["steps"];
  active: boolean;
  /** True once assistant text (or terminal failure UI) has started. */
  hasOutput?: boolean;
  summary?: string;
  /** Dock hover: tighter chrome and a scrollable trace list. */
  compact?: boolean;
  /** Remember open/closed across remounts (dock hover, thread traces). */
  persistKey?: string;
  /** Questions and approvals already answered: one line each. */
  answers?: AnsweredInput[];
  /** When the run began; with it the header reads "Working for 12s", then "Worked for 1m 20s". */
  startedAt?: number;
  /** When the run settled, if known; otherwise the moment this trace saw it finish. */
  endedAt?: number;
  /** The time it actually worked, waits for the person left out, once the run has saved it. */
  workedMs?: number;
  /** Who wrote it, once it is done. */
  by?: Answerer | null;
  /** Work done after the reply began: sits among the words and carries no clock. */
  continuation?: boolean;
  /** False once the reply has moved on past this work, so it folds where it is. */
  current?: boolean;
}) {
  /* The trace is run feedback, so it runs on the completion/reveal grammar:
     steps entering are `reveal`, the group opening is `morph`, and the whole
     thing honours the product motion preference, not just the OS one. */
  const motionLevel = useSpectraMotion();
  const reduceMotion = motionLevel.reduced;
  const revealTransition = transitionFor("reveal", motionLevel.level);
  const morphTransition = transitionFor("morph", motionLevel.level);
  // The steps and the thinking show for as long as Spectra works, written
  // replies between them included, then fold away. A choice the user made holds.
  const [chosenOpen, setChosenOpen] = useState(() => (persistKey ? groupOpenByKey.get(persistKey) : undefined));
  const groupOpen = chosenOpen ?? (active && current);
  const finished = !active && (steps.length > 0 || hasOutput);
  const [now, setNow] = useState(() => Date.now());
  // The clock runs for the whole turn, writing included, so a long silent
  // stretch still visibly moves and the total matches the saved reply's.
  useEffect(() => {
    if (!active || startedAt === undefined) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active, startedAt]);
  const [sawFinish, setSawFinish] = useState(() => (persistKey ? finishedAtByKey.get(persistKey) : undefined));
  useEffect(() => {
    if (active) {
      // A run that resumes after a question is working again.
      if (sawFinish !== undefined) {
        if (persistKey) finishedAtByKey.delete(persistKey);
        setSawFinish(undefined);
      }
      return;
    }
    if (!finished || endedAt !== undefined || sawFinish !== undefined) return;
    const at = Date.now();
    if (persistKey) finishedAtByKey.set(persistKey, at);
    setSawFinish(at);
  }, [active, finished, persistKey, endedAt, sawFinish]);

  // Only the small hover preview is short enough to need its own scrolling.
  const listRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);
  useLayoutEffect(() => {
    const element = listRef.current;
    if (compact && active && element && followRef.current) element.scrollTop = element.scrollHeight;
  }, [active, compact, steps]);

  const settledAt = endedAt ?? sawFinish;
  const timed = !continuation && startedAt !== undefined && (active || settledAt !== undefined);
  if (!active && !timed && steps.length === 0 && !summary?.trim() && !answers?.length) return null;

  const visibleSteps = visibleTraceSteps(steps, active);
  if (continuation && !visibleSteps.length) return null;
  // A group of one plain step already says it all in its header: opening it would only repeat the line.
  const sole = continuation && visibleSteps.length === 1 ? visibleSteps[0]! : undefined;
  const saysAll = Boolean(sole && !sole.output && !sole.ran && sole.kind !== "thinking" && !sole.repeats && !sole.added && !sole.removed && sole.status !== "error");
  // One whose line would open opens from the header: what ran is one press away.
  const opened = sole && (sole.ran || sole.output) ? <StepOpened step={sole} /> : null;
  const expandable = steps.length > 0 && !saysAll;
  const showTraceToggle = active || expandable || timed || saysAll;
  // The header says what Spectra is doing now, then what it did.
  const runningStep = [...steps].reverse().find((step) => step.status === "running");
  const headline = continuation
    ? active && current && runningStep
      ? pastTenseProgressTitle(runningStep.title, false)
      : visibleSteps.every((step) => step.kind === "thinking")
        ? "Thought"
        : visibleSteps.length === 1
          ? pastTenseProgressTitle(visibleSteps[0]!.title, true)
          : `${visibleSteps.length} steps`
    : timed
    ? finished
      ? "Worked for"
      : "Working for"
    : finished
      ? visibleSteps.length ? pastTenseProgressTitle(visibleSteps.at(-1)!.title, true) : "Done"
      : pastTenseProgressTitle(runningStep?.title || steps.at(-1)?.title || "Thinking", false);
  const elapsed = timed
    ? workedDuration(!active && workedMs !== undefined ? workedMs : (active ? Math.max(now, startedAt!) : settledAt!) - startedAt!)
    : null;

  return (
    <div
      className={cn(compact ? "py-0.5" : continuation ? "my-3 py-0.5" : "mb-3 py-1")}
      aria-label="Spectra progress"
    >
      {showTraceToggle ? (
        <button
          type="button"
          onClick={() => {
            if (!expandable) return;
            const next = !groupOpen;
            if (persistKey) groupOpenByKey.set(persistKey, next);
            setChosenOpen(next);
          }}
          className={cn("mb-1.5 flex w-full min-w-0 items-center gap-1.5 py-0.5 text-left", expandable ? "cursor-pointer" : "cursor-default")}
          aria-expanded={expandable ? groupOpen : undefined}
        >
          <span
            className={cn(
              "min-w-0 truncate text-body font-medium tracking-[-0.01em] text-[var(--text-secondary)]",
              // While Spectra works, the skeleton's band of light passes along the header.
              !finished && current && "thinking-wave",
            )}
          >
            {/* Present tense becomes past tense with a quick cross-fade. */}
            <CrossfadeText value={headline} primitive="completion" />
            {elapsed ? <span className="tabular-nums"> {elapsed}</span> : null}
            {finished && timed && by ? <span> · <AnsweredBy by={by} /></span> : null}
          </span>
          {expandable ? (
            <ChevronDown
              className={cn(
                "h-3.5 w-3.5 text-[var(--text-tertiary)] opacity-70 transition-transform duration-[var(--motion-base)] ease-standard",
                groupOpen ? "rotate-180" : "rotate-0",
              )}
            />
          ) : null}
        </button>
      ) : null}
      <AnimatePresence initial={false}>
        {groupOpen && expandable ? (
          <motion.div
            key="thinking-children"
            initial={reduceMotion ? false : { height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={reduceMotion ? undefined : { height: 0, opacity: 0 }}
            transition={morphTransition}
            className="overflow-hidden"
          >
            <div
              ref={listRef}
              onScroll={
                compact
                  ? (event) => {
                      const element = event.currentTarget;
                      followRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
                    }
                  : undefined
              }
              className={cn("relative pr-1", compact && "spectra-trace-list spectra-live-dock-progress max-h-40 overflow-y-auto")}
            >
              {opened ?? visibleSteps.map((step, index) => (
                <motion.div
                  key={step.id}
                  initial={reduceMotion || !active ? false : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={revealTransition}
                  className="spectra-trace-step py-1"
                >
                  {step.kind === "thinking" ? (
                    <ThinkingPart step={step} streaming={active && step.status === "running" && index === visibleSteps.length - 1} />
                  ) : (
                    <PlainStep step={step} active={active} />
                  )}
                </motion.div>
              ))}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
      {answers?.length ? (
        <ul className="mb-1.5 space-y-1" aria-label="Your answers">
          {answers.map((answer) => (
            <li key={answer.toolCallId} className="flex min-w-0 items-center gap-2 text-caption text-[var(--text-secondary)]">
              <TraceMark title="Asked you" tone="done" />
              <span className="min-w-0 truncate">
                {answer.question ? (
                  <span className="text-[var(--text-tertiary)]">
                    <InlineEmphasis text={answer.question} /> ·{" "}
                  </span>
                ) : null}
                <span className="font-semibold">{answer.label}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {finished && summary?.trim() ? (
        <p
          className={cn(
            "text-caption leading-5 text-[var(--text-secondary)]",
            showTraceToggle && "mt-2",
          )}
        >
          {summary.trim()}
        </p>
      ) : null}
    </div>
  );
}

/**
 * A finished reply's "Worked for 12s" before its trace is loaded: the same
 * header the live trace settles into, and pressing it brings the steps back.
 */
export function WorkedForReveal({
  durationMs,
  by,
  loading,
  error,
  onReveal,
}: {
  durationMs: number;
  by?: Answerer | null;
  loading: boolean;
  error?: string;
  onReveal: () => void;
}) {
  return (
    <div className="mb-3 py-1">
      <button
        type="button"
        onClick={() => {
          if (!loading) onReveal();
        }}
        aria-busy={loading}
        aria-expanded={false}
        className="mb-1.5 flex min-w-0 cursor-pointer items-center gap-1.5 py-0.5 text-left"
      >
        <span className={cn("min-w-0 truncate text-body font-medium tracking-[-0.01em] text-[var(--text-secondary)]", loading && "thinking-wave")}>
          {error ? "The steps did not load. Try again" : <>Worked for <span className="tabular-nums">{workedDuration(durationMs)}</span>{by ? <> · <AnsweredBy by={by} /></> : null}</>}
        </span>
        <ChevronDown className="h-3.5 w-3.5 text-[var(--text-tertiary)] opacity-70" />
      </button>
    </div>
  );
}
