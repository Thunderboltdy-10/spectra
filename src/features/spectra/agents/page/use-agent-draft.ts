"use client";

import { authoredSummary } from "../../artifacts/identity";
import { useCallback, useEffect, useRef, useState } from "react";
import { describeFailure } from "@/components/ui/truthful-state";
import {
  acceptCompiledSkill,
  addSection,
  answerSection,
  applyCompiledRouting,
  dismissSection,
  normalizeFoundryContent,
  projectFoundryToLegacy,
  type AgentFoundryContent,
  type EvidenceBinding,
  type EvidenceExtraction,
  type FoundrySection,
  type FoundrySectionValue,
} from "../foundry";
import {
  compileSpectraAgentFoundation,
  compileSpectraFoundrySkills,
  evaluateSpectraAgent,
  extractSpectraFoundryEvidence,
  getSpectraAgentEvalRuns,
  getSpectraAgentReleases,
  getSpectraArtifact,
  nextSpectraFoundrySection,
  publishSpectraAgent,
  saveSpectraAgentDraft,
  type SpectraAgentEvalRun,
  type SpectraAgentRelease,
  type SpectraArtifact,
} from "../../data/api";
import { readCommandAttachment } from "../../components/command-attachments";
import { guessSourceKind, labelFromFileName } from "../interview/context-files";
import { identifier, TOOL_CHOICES } from "../interview/section-editor";
import type { AgentTool } from "../model";

/*
 * One agent, as its own page holds it: the stored draft, every change saved
 * as it is made (each a step in the agent's history), and the work the page
 * asks the AI for in the background: the next question, reading a file,
 * building its skills, checking it and making it ready. Nothing here is lost
 * on reload: an asked question is saved before it shows, so it is still
 * there, unanswered, when the page comes back.
 */

export type DraftStatus = "loading" | "ready" | "missing" | "failed";
export type Busy = null | "foundation" | "next" | "reading" | "compile" | "checks" | "release";

export type ReadyOutcome =
  | { kind: "published"; releaseNumber: number }
  | { kind: "just-me"; releaseNumber: number }
  | { kind: "checks-failed"; passed: number; total: number; failing: Array<{ caseId: string; reason: string }> };

const PLACEHOLDER_TITLE = /^(new agent|untitled( agent)?)?$/i;

/** A digest of the file's bytes; empty when the browser can't make one. */
async function fileFingerprint(file: File) {
  try {
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return "";
  }
}

/** "Rubric", or "Rubric (2)" when a different file already has that name. */
function distinctLabel(label: string, taken: readonly string[]) {
  if (!taken.includes(label)) return label;
  let count = 2;
  while (taken.includes(`${label} (${count})`)) count += 1;
  return `${label} (${count})`;
}

function toolGrantsFrom(toolIds: readonly string[], existing: readonly AgentTool[]): AgentTool[] {
  return TOOL_CHOICES.filter((tool) => toolIds.includes(tool.id)).map((tool) => {
    const previous = existing.find((entry) => entry.key === tool.id);
    return { id: previous?.id ?? identifier("tool"), key: tool.id, enabled: true, approval: previous?.approval ?? ("consequential" as const) };
  });
}

export function useAgentDraft(agentId: string) {
  const [status, setStatus] = useState<DraftStatus>("loading");
  const [artifact, setArtifact] = useState<SpectraArtifact | null>(null);
  const [agent, setAgent] = useState<AgentFoundryContent | null>(null);
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [releases, setReleases] = useState<SpectraAgentRelease[]>([]);
  const [evalRuns, setEvalRuns] = useState<SpectraAgentEvalRun[]>([]);
  const [currentHash, setCurrentHash] = useState("");
  const [busy, setBusy] = useState<Busy>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "failed">("saved");
  /** The planner has nothing left to ask; the creator may finish or ask for more. */
  const [enough, setEnough] = useState(false);
  const latest = useRef<AgentFoundryContent | null>(null);
  const naming = useRef({ title: "", summary: "" });
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  /** The last save failed: what the server holds is older than the page. */
  const saveFailed = useRef(false);

  const canEdit = Boolean(artifact?.capabilities?.includes("modify") ?? artifact?.accessLevel === "modify");

  const reloadReleases = useCallback(async () => {
    const [found, runs] = await Promise.all([
      getSpectraAgentReleases(agentId).catch(() => null),
      getSpectraAgentEvalRuns(agentId).catch(() => null),
    ]);
    if (found) setReleases(found.releases);
    if (runs) {
      setEvalRuns(runs.runs);
      setCurrentHash(runs.currentContentHash);
    }
  }, [agentId]);

  useEffect(() => {
    const controller = new AbortController();
    setStatus("loading");
    getSpectraArtifact(agentId, { signal: controller.signal })
      .then(({ artifact: found }) => {
        if (controller.signal.aborted) return;
        if (!found || found.blueprintKey !== "agent") {
          setStatus("missing");
          return;
        }
        const content = normalizeFoundryContent(found.content);
        latest.current = content;
        naming.current = { title: found.title, summary: authoredSummary("agent", found.summary) ?? "" };
        setArtifact(found);
        setAgent(content);
        setTitle(found.title);
        setSummary(naming.current.summary);
        setStatus("ready");
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus("failed");
      });
    void reloadReleases();
    return () => controller.abort();
  }, [agentId, reloadReleases]);

  /** Keeps the change on the page at once and saves it in order behind any earlier save. */
  const commit = useCallback(
    (next: AgentFoundryContent, note?: string, rename?: { title?: string; summary?: string }) => {
      const projected = projectFoundryToLegacy(next);
      latest.current = projected;
      setAgent(projected);
      if (rename?.title) {
        naming.current.title = rename.title;
        setTitle(rename.title);
      }
      if (rename?.summary !== undefined) {
        naming.current.summary = rename.summary;
        setSummary(rename.summary);
      }
      setSaveState("saving");
      const named = { ...naming.current };
      queue.current = queue.current
        .catch(() => undefined)
        .then(() =>
          saveSpectraAgentDraft({
            agentId,
            content: projected,
            title: named.title,
            summary: named.summary,
            ...(note ? { note } : {}),
          }),
        )
        .then(
          () => {
            saveFailed.current = false;
            setSaveState("saved");
          },
          () => {
            saveFailed.current = true;
            setSaveState("failed");
          },
        );
      return projected;
    },
    [agentId],
  );

  const run = useCallback(async <T,>(key: Exclude<Busy, null>, fallback: string, task: () => Promise<T>) => {
    setBusy(key);
    setProblem(null);
    try {
      return await task();
    } catch (error) {
      setProblem(describeFailure(error, { fallback }).message);
      return undefined;
    } finally {
      setBusy(null);
    }
  }, []);

  /** Asks the AI for the next question and saves it before it shows. */
  const askNext = useCallback(
    async (more = false) => {
      const base = latest.current;
      if (!base) return;
      const result = await run("next", "The next question didn't come. Try again, or ask for a general one.", () =>
        nextSpectraFoundrySection(agentId, { mission: base.foundry.mission, state: base.foundry.state }, { more }),
      );
      if (!result) return;
      if (result.sufficient || !result.section) {
        setEnough(true);
        return;
      }
      setEnough(false);
      const section = result.section as FoundrySection;
      const current = latest.current!;
      if (current.foundry.state.sections.some((entry) => entry.id === section.id)) return;
      commit(
        {
          ...current,
          foundry: {
            ...current.foundry,
            state: addSection(current.foundry.state, { ...section, value: { kind: "empty" }, status: "open" }, Date.now()),
          },
        },
        `Asked: ${section.prompt.slice(0, 120)}`,
      );
    },
    [agentId, commit, run],
  );

  /** Reads files as sources the agent works from; returns the sources that were read. */
  const attachFiles = useCallback(
    async (files: File[]) => {
      const added: Array<{ id: string; label: string }> = [];
      for (const file of files) {
        const fingerprint = await fileFingerprint(file);
        const bindings = latest.current?.foundry.evidenceBindings ?? [];
        // A file it already reads is not read twice; this answer just points at it.
        // The same name with other content (an updated rubric) is a new source.
        const known = bindings.find((binding) =>
          fingerprint && binding.fingerprint ? binding.fingerprint === fingerprint : binding.label === labelFromFileName(file.name),
        );
        if (known) {
          if (!added.some((entry) => entry.id === known.id)) added.push({ id: known.id, label: known.label });
          continue;
        }
        const label = distinctLabel(labelFromFileName(file.name), bindings.map((binding) => binding.label));
        setReading(label);
        const attachment = await readCommandAttachment(file);
        if (attachment.error || !attachment.data) {
          setProblem(attachment.error ?? `${file.name} could not be read.`);
          continue;
        }
        const kind = guessSourceKind(file.name);
        const sourceId = identifier("src");
        const result = await run("reading", `"${label}" could not be read. Try a PDF, Word or text file.`, () =>
          extractSpectraFoundryEvidence(
            attachment.handling === "text" || attachment.words
              ? { agentId, sourceId, kind, text: attachment.words?.text ?? attachment.data! }
              : {
                  agentId,
                  sourceId,
                  kind,
                  attachment: { name: attachment.name, mimeType: attachment.mimeType, size: attachment.size, handling: attachment.handling, data: attachment.data },
                },
          ),
        );
        if (!result) continue;
        const binding: EvidenceBinding = {
          id: identifier("evidence"),
          sourceId,
          kind,
          label,
          confirmed: true,
          extraction: result.extraction as EvidenceExtraction,
          ...(fingerprint ? { fingerprint } : {}),
        };
        const current = latest.current!;
        commit(
          { ...current, foundry: { ...current.foundry, evidenceBindings: [...current.foundry.evidenceBindings, binding] } },
          `Read ${label}`,
        );
        added.push({ id: binding.id, label });
      }
      setReading(null);
      return added;
    },
    [agentId, commit, run],
  );

  const removeSource = useCallback(
    (bindingId: string) => {
      const current = latest.current;
      if (!current) return;
      const label = current.foundry.evidenceBindings.find((binding) => binding.id === bindingId)?.label ?? "a source";
      commit(
        {
          ...current,
          foundry: {
            ...current.foundry,
            evidenceBindings: current.foundry.evidenceBindings.filter((binding) => binding.id !== bindingId),
            skills: current.foundry.skills.map((skill) => ({
              ...skill,
              evidenceBindings: skill.evidenceBindings.filter((reference) => reference.bindingId !== bindingId),
            })),
          },
        },
        `Removed ${label}`,
      );
    },
    [commit],
  );

  /** The first answer: what it should do. The AI turns it into the agent's job, names it, and asks the next question. */
  const begin = useCallback(
    async (objective: string, note: string, sourceIds: string[]) => {
      const result = await run("foundation", "That couldn't be read. Try saying it another way.", () =>
        compileSpectraAgentFoundation({ agentId, objective: note ? `${objective}\n\n${note}` : objective, interaction: "" }),
      );
      if (!result) return;
      const current = latest.current!;
      const now = Date.now();
      // The opening answer is kept as the first question, so it reads back with the rest.
      const openingId = identifier("section-objective");
      const asked = addSection(
        current.foundry.state,
        {
          id: openingId,
          kind: "long_text",
          facet: "objective",
          prompt: "What should it do for you?",
          required: true,
          order: 0,
          ...(note ? { note } : {}),
          ...(sourceIds.length ? { sourceIds } : {}),
        },
        now,
      );
      const state = answerSection(asked, openingId, { kind: "text", text: objective }, now);
      const content = normalizeFoundryContent({
        ...current,
        foundry: { ...current.foundry, mission: result.mission, foundationEstablished: true, state },
      });
      const named = result.title?.trim();
      commit(
        content,
        "Said what it should do",
        named && PLACEHOLDER_TITLE.test(naming.current.title.trim())
          ? { title: named.slice(0, 120), summary: result.summary?.trim().slice(0, 400) ?? "" }
          : result.summary && !naming.current.summary
            ? { summary: result.summary.trim().slice(0, 400) }
            : undefined,
      );
      await askNext();
    },
    [agentId, askNext, commit, run],
  );

  const answer = useCallback(
    (section: FoundrySection, value: FoundrySectionValue, note: string, sourceIds: string[]) => {
      const current = latest.current;
      if (!current) return;
      const answered = answerSection(current.foundry.state, section.id, value, Date.now());
      const state = {
        ...answered,
        sections: answered.sections.map((entry) =>
          entry.id === section.id
            ? {
                ...entry,
                ...(note.trim() ? { note: note.trim() } : {}),
                ...(sourceIds.length ? { sourceIds: [...new Set([...(entry.sourceIds ?? []), ...sourceIds])] } : {}),
              }
            : entry,
        ),
      };
      // What it may use is the one answer the runtime reads outside the Foundry document.
      const tools = value.kind === "permissions" ? toolGrantsFrom(value.toolIds, current.tools) : current.tools;
      commit({ ...current, tools, foundry: { ...current.foundry, state } }, `Answered: ${section.prompt.slice(0, 120)}`);
      void askNext();
    },
    [askNext, commit],
  );

  /** Sets the question aside and asks a different one; it is never asked again. */
  const skip = useCallback(
    (section: FoundrySection) => {
      const current = latest.current;
      if (!current) return;
      commit(
        { ...current, foundry: { ...current.foundry, state: dismissSection(current.foundry.state, section.id, Date.now()) } },
        `Skipped: ${section.prompt.slice(0, 120)}`,
      );
      void askNext(enough);
    },
    [askNext, commit, enough],
  );

  /** Builds its skills from everything it was told, and keeps them all; any can be removed after. */
  const finish = useCallback(async () => {
    const current = latest.current;
    if (!current) return false;
    // A question still waiting is set aside, so it does not hang over a finished agent.
    const open = current.foundry.state.sections.filter((section) => section.status === "open");
    const settled = open.reduce((state, section) => dismissSection(state, section.id, Date.now()), current.foundry.state);
    const draft = { ...current, foundry: { ...current.foundry, state: settled } };
    if (open.length) commit(draft, "Finished the questions");
    const result = await run("compile", "Building its skills stopped partway. Try again.", () =>
      compileSpectraFoundrySkills(agentId, { mission: draft.foundry.mission, state: draft.foundry.state, evidenceBindings: draft.foundry.evidenceBindings }),
    );
    if (!result) return false;
    const now = latest.current!;
    const skills = result.skills.reduce((list, skill) => acceptCompiledSkill(list, skill), now.foundry.skills);
    commit(applyCompiledRouting({ ...now, foundry: { ...now.foundry, skills } }, result), `Built ${result.skills.length} skills`);
    setEnough(false);
    return true;
  }, [agentId, commit, run]);

  const removeSkill = useCallback(
    (skillId: string) => {
      const current = latest.current;
      if (!current) return;
      const name = current.foundry.skills.find((skill) => skill.id === skillId)?.name ?? "a skill";
      commit({ ...current, foundry: { ...current.foundry, skills: current.foundry.skills.filter((skill) => skill.id !== skillId) } }, `Removed ${name}`);
    },
    [commit],
  );

  const setExclusions = useCallback(
    (exclusions: string[]) => {
      const current = latest.current;
      if (!current) return;
      commit({ ...current, foundry: { ...current.foundry, mission: { ...current.foundry.mission, exclusions } } }, "Changed what it won't do");
    },
    [commit],
  );

  const rename = useCallback(
    (next: { title?: string; summary?: string }) => {
      const current = latest.current;
      if (current) commit(current, next.title ? `Renamed to ${next.title}` : "Changed its line", next);
    },
    [commit],
  );

  /**
   * Make it ready: its checks run against the draft as saved; passing makes it
   * a release for the school, and failing still lets the creator use it
   * themselves while they teach it more.
   */
  const makeReady = useCallback(
    async (justMe = false): Promise<ReadyOutcome | undefined> => {
      await queue.current.catch(() => undefined);
      // Checks and releases read the saved draft: one older than the page would ship the wrong agent.
      if (saveFailed.current && latest.current) {
        setSaveState("saving");
        const saved = await saveSpectraAgentDraft({ agentId, content: latest.current, title: naming.current.title, summary: naming.current.summary }).then(
          () => true,
          () => false,
        );
        saveFailed.current = !saved;
        setSaveState(saved ? "saved" : "failed");
        if (!saved) {
          setProblem("Your latest changes didn't save, so it wasn't made ready. Check your connection and try again.");
          return undefined;
        }
      }
      if (justMe) {
        const release = await run("release", "It couldn't be made ready. Try again.", () =>
          publishSpectraAgent(agentId, latest.current?.foundry.draftReleaseNotes || undefined, "internal_test"),
        );
        await reloadReleases();
        return release ? { kind: "just-me", releaseNumber: release.releaseNumber } : undefined;
      }
      const checked = await run("checks", "Its checks couldn't run. Try again in a moment.", () => evaluateSpectraAgent(agentId));
      if (!checked) return undefined;
      if (checked.status !== "passed") {
        await reloadReleases();
        return {
          kind: "checks-failed",
          passed: checked.passedCount,
          total: checked.caseCount,
          failing: checked.results.filter((result) => !result.passed).map((result) => ({ caseId: result.caseId, reason: result.reason })),
        };
      }
      const release = await run("release", "It passed its checks but couldn't be released. Try again.", () =>
        publishSpectraAgent(agentId, latest.current?.foundry.draftReleaseNotes || undefined, "published"),
      );
      await reloadReleases();
      return release ? { kind: "published", releaseNumber: release.releaseNumber } : undefined;
    },
    [agentId, reloadReleases, run],
  );

  return {
    agentId,
    status,
    artifact,
    agent,
    title,
    summary,
    canEdit,
    releases,
    evalRuns,
    currentHash,
    busy,
    reading,
    problem,
    setProblem,
    saveState,
    enough,
    begin,
    answer,
    skip,
    askNext,
    attachFiles,
    removeSource,
    finish,
    removeSkill,
    setExclusions,
    rename,
    makeReady,
    reloadReleases,
  };
}

export type AgentDraft = ReturnType<typeof useAgentDraft>;
