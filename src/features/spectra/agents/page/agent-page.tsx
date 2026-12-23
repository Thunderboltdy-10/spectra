"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { OverflowMenu } from "@/components/ui/dropdown-menu";
import { ProblemState } from "@/components/ui/page-state";
import { toast } from "@/components/ui/toast";
import { spectraBus } from "../../events";
import { postSpectra } from "../../data/api";
import { ShareDialog } from "../../components/share-dialog-part";
import { whenSettled } from "../../shell/ready-part";
import type { EvidenceBinding } from "../foundry";
import { agentLook } from "./agent-look";
import { AgentBuilder, ToldSoFar } from "./agent-builder";
import { AgentTry } from "./agent-try";
import { StudioSplitShell } from "../../components/artifact-studio-shell";
import { useAgentDraft, type ReadyOutcome } from "./use-agent-draft";
import { useLayoutProfile } from "../../shell/layout-profile";

/*
 * One agent, on a page of its own (no studio): who it is, what it reads, what
 * it can do and won't, on the left; Try it, a real conversation with it, on
 * the right. A new agent starts here too, as questions: the page is the
 * builder until the teacher finishes up, and "Teach it more" brings the
 * questions back at any time.
 */

const KIND_WORD: Record<string, string> = {
  rubric: "Mark scheme",
  policy: "Policy",
  manual: "Handbook",
  accepted_example: "Example",
  annotated_work: "Marked work",
  source_document: "Reference",
};

const TONE_WORD: Record<string, string> = {
  warm: "Warm",
  direct: "Direct",
  socratic: "Asks questions back",
  formal: "Formal",
  playful: "Playful",
  professional: "Plain and professional",
};

const LENGTH_WORD: Record<string, string> = { concise: "short answers", balanced: "answers of a sensible length", detailed: "thorough answers" };
const ASKING_WORD: Record<string, string> = {
  ask_when_needed: "asks when something is unclear",
  confirm: "checks before it acts",
  never_ask: "never stops to ask",
};

/** One source as a sheet of paper: its name, what kind it is, and lines for its pages. */
function Sheet({ binding, onRemove }: { binding: EvidenceBinding; onRemove?: () => void }) {
  const extraction = binding.extraction;
  const count = extraction ? extraction.criteria.length + extraction.rules.length + extraction.procedures.length : 0;
  return (
    <figure className="ap-sheet">
      <div className="ap-sheet-paper" aria-hidden>
        <span className="ap-sheet-head" />
        {Array.from({ length: 7 }, (_, index) => (
          <span key={index} className="ap-sheet-line" style={{ width: `${70 + ((index * 37) % 30)}%` }} />
        ))}
      </div>
      <figcaption>
        <span className="ap-sheet-name">{binding.label}</span>
        <span className="ap-sheet-kind">
          {KIND_WORD[binding.kind] ?? "Reference"}
          {count ? `, ${count} things it uses` : ""}
        </span>
      </figcaption>
      {onRemove ? (
        <button type="button" className="ap-sheet-remove" aria-label={`Stop reading ${binding.label}`} onClick={onRemove}>
          <Icon name="close" size={12} />
        </button>
      ) : null}
    </figure>
  );
}

/** A line written where it stands: press it to change it. */
function InlineText({
  value,
  placeholder,
  onSave,
  className,
  label,
  multiline,
  disabled,
}: {
  value: string;
  placeholder: string;
  onSave: (next: string) => void;
  className: string;
  label: string;
  multiline?: boolean;
  disabled?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useEffect(() => {
    if (editing) field.current?.select();
  }, [editing]);
  const done = (keep: boolean) => {
    setEditing(false);
    const next = draft.replace(/\s+/g, " ").trim();
    if (keep && next && next !== value) onSave(next);
    else setDraft(value);
  };
  if (editing) {
    const props = {
      ref: field,
      className: `${className} ap-inline-editing`,
      value: draft,
      "aria-label": label,
      onChange: (event: { target: { value: string } }) => setDraft(event.target.value),
      onBlur: () => done(true),
      onKeyDown: (event: { key: string; preventDefault: () => void }) => {
        if (event.key === "Enter") {
          event.preventDefault();
          done(true);
        }
        if (event.key === "Escape") done(false);
      },
    };
    return multiline ? <textarea rows={2} {...props} /> : <input {...props} />;
  }
  return (
    <button
      type="button"
      className={`${className} ap-inline`}
      disabled={disabled}
      title={disabled ? undefined : `Change ${label.toLowerCase()}`}
      onClick={() => {
        setDraft(value);
        setEditing(true);
      }}
    >
      {value || <span className="ap-inline-empty">{placeholder}</span>}
    </button>
  );
}

function Wont({ items, onChange, canEdit }: { items: string[]; onChange: (next: string[]) => void; canEdit: boolean }) {
  const [adding, setAdding] = useState("");
  return (
    <ul className="ap-wont">
      {items.map((item) => (
        <li key={item}>
          <Icon name="blocked" size={15} />
          <span>{item}</span>
          {canEdit ? (
            <button type="button" className="ap-row-remove" aria-label={`Remove: ${item}`} onClick={() => onChange(items.filter((entry) => entry !== item))}>
              <Icon name="close" size={12} />
            </button>
          ) : null}
        </li>
      ))}
      {canEdit ? (
        <li className="ap-wont-add">
          <Icon name="add" size={15} />
          <input
            value={adding}
            placeholder="Add something it must never do"
            aria-label="Something it must never do"
            onChange={(event) => setAdding(event.target.value)}
            onKeyDown={(event) => {
              const next = adding.replace(/\s+/g, " ").trim();
              if (event.key === "Enter" && next) {
                onChange([...items.filter((entry) => entry !== next), next]);
                setAdding("");
              }
            }}
          />
        </li>
      ) : null}
    </ul>
  );
}

function Outcome({ outcome, busy, onJustMe, onTeach, onUse }: { outcome: ReadyOutcome; busy: boolean; onJustMe: () => void; onTeach: () => void; onUse?: () => void }) {
  if (outcome.kind === "checks-failed")
    return (
      <div className="ap-outcome" data-tone="warn" role="status">
        <p className="ap-outcome-title">
          It passed {outcome.passed} of {outcome.total} checks.
        </p>
        <ul>
          {outcome.failing.slice(0, 3).map((failure) => (
            <li key={failure.caseId}>{failure.reason}</li>
          ))}
        </ul>
        <div className="ap-outcome-actions">
          <Button variant="secondary" size="sm" onClick={onTeach}>
            Teach it more
          </Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={onJustMe}>
            Use it just for me for now
          </Button>
        </div>
      </div>
    );
  return (
    <div className="ap-outcome" data-tone="good" role="status">
      <p className="ap-outcome-title">
        {outcome.kind === "published" ? `Ready for your school, version ${outcome.releaseNumber}.` : `Ready for you, version ${outcome.releaseNumber}.`}
      </p>
      {onUse ? (
        <div className="ap-outcome-actions">
          <Button variant="primary" size="sm" onClick={onUse}>
            Use in chat
          </Button>
        </div>
      ) : null}
    </div>
  );
}

const TRY_PANEL_KEY = "spectra.agent.try.panel";

/** Try it opens beside the page like a thread does: hidden or shown, and as wide as it was left. */
function useTryPanel() {
  const [panel, setPanel] = useState({ open: true, width: 460 });
  useEffect(() => {
    try {
      const kept = JSON.parse(window.localStorage.getItem(TRY_PANEL_KEY) ?? "null");
      if (kept && typeof kept.open === "boolean" && typeof kept.width === "number") setPanel({ open: kept.open, width: Math.max(360, kept.width) });
    } catch {
      // Nothing kept: it opens at its usual width.
    }
  }, []);
  const keep = (next: { open: boolean; width: number }) => {
    setPanel(next);
    try {
      window.localStorage.setItem(TRY_PANEL_KEY, JSON.stringify(next));
    } catch {
      // A full or private store only means the panel forgets.
    }
  };
  return {
    ...panel,
    setOpen: (open: boolean) => keep({ ...panel, open }),
    setWidth: (width: number) => keep({ ...panel, width }),
  };
}

export function AgentPage({ agentId }: { agentId: string }) {
  const router = useRouter();
  const draft = useAgentDraft(agentId);
  const { agent, artifact, canEdit } = draft;
  const [teaching, setTeaching] = useState(false);
  const [sharing, setSharing] = useState(false);
  const tryPanel = useTryPanel();
  useEffect(() => whenSettled(() => void ShareDialog.prepare()), []);
  const [archiving, setArchiving] = useState(false);
  const [outcome, setOutcome] = useState<ReadyOutcome | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const look = useMemo(() => agentLook(agentId), [agentId]);

  const foundry = agent?.foundry;
  const release = draft.releases.find((entry) => entry.status === "published") ?? null;
  // A question left open on an agent that already has its skills waits for "Teach it more"; it does not take the page over.
  const unfinished = Boolean(foundry && (!foundry.foundationEstablished || foundry.skills.length === 0));
  const hasOpenQuestion = Boolean(foundry?.state.sections.some((section) => section.status === "open"));
  const building = canEdit && (teaching || unfinished);
  const latestRun = draft.evalRuns.find((run) => run.contentHash === draft.currentHash);

  const { island } = useLayoutProfile();
  const useInChat = () => spectraBus.emit("island.compose", { fresh: true, agentId });

  if (draft.status === "loading")
    return (
      <div className="ap-page" aria-busy>
        <div className="ap-main">
          <div className="ap-skeleton" />
        </div>
      </div>
    );
  if (draft.status === "missing" || draft.status === "failed" || !agent || !foundry || !artifact)
    return (
      <div className="ap-page">
        <div className="ap-main">
          <ProblemState
            title={draft.status === "missing" ? "This agent isn't here any more" : "This agent couldn't load"}
            detail={draft.status === "missing" ? "It may have been archived, or you no longer have access." : "It is still there. Try again in a moment."}
            action={
              <Button variant="secondary" size="sm" onClick={() => router.push("/agents")}>
                Back to Agents
              </Button>
            }
          />
        </div>
      </div>
    );

  const style = { "--ap-ink": look.ink, "--ap-fill": look.fill } as CSSProperties;
  const Glyph = look.Glyph;
  const exclusions = foundry.mission.exclusions;
  const talk = foundry.mission.interactionStyle;

  return (
    <div className="ap-page spectra-wave-y" data-split-host="" style={style}>
      <div className="ap-main">
        <div className="ap-top">
          <Link href="/agents" className="ap-back">
            <Icon name="chevronLeft" size={15} />
            Agents
          </Link>
          <span className="ap-save" data-state={draft.saveState} aria-live="polite">
            {draft.saveState === "saving" ? "Saving" : draft.saveState === "failed" ? "Not saved. Your next change tries again." : ""}
          </span>
        </div>

        <header className="ap-head">
          <Glyph className="ap-glyph" strokeWidth={1.6} aria-hidden />
          <div className="ap-head-words">
            <InlineText
              className="ap-title"
              value={draft.title}
              placeholder="New agent"
              label="Name"
              disabled={!canEdit}
              onSave={(title) => draft.rename({ title: title.slice(0, 120) })}
            />
            <InlineText
              className="ap-line"
              value={draft.summary}
              placeholder={foundry.foundationEstablished ? "Add a line about what it does" : "Its line appears once it knows its job"}
              label="Line"
              multiline
              disabled={!canEdit}
              onSave={(summary) => draft.rename({ summary: summary.slice(0, 400) })}
            />
          </div>
          <div className="ap-head-actions">
            {tryPanel.open ? null : (
              <Button variant="secondary" size="md" onClick={() => tryPanel.setOpen(true)}>
                <Icon name="sidePanel" size={15} />
                Try it
              </Button>
            )}
            {canEdit && artifact.capabilities?.includes("share") !== false ? (
              <Button variant="secondary" size="md" onClick={() => setSharing(true)}>
                <Icon name="share" size={15} />
                Share
              </Button>
            ) : null}
            {release && island ? (
              <Button variant="primary" size="md" onClick={useInChat}>
                <Icon name="conversations" size={15} />
                Use in chat
              </Button>
            ) : null}
            {canEdit ? (
              <OverflowMenu
                label={`More for ${draft.title}`}
                items={[{ key: "archive", label: "Archive", icon: "archive" }]}
                onSelect={() => setArchiving(true)}
              />
            ) : null}
          </div>
        </header>

        <div className="ap-pills">
          {release ? (
            <span className="ap-pill" data-tone="good">
              <i aria-hidden />
              {(draft.releases[0]?.rollout ?? "published") === "internal_test" ? "Ready for you" : "Ready for your school"}, version {release.releaseNumber}
            </span>
          ) : (
            <span className="ap-pill" data-tone="building">
              <i aria-hidden />
              {foundry.skills.length ? "Ready to try, not shared yet" : "Still building"}
            </span>
          )}
          {latestRun ? (
            <span className="ap-pill">
              {latestRun.passedCount ?? 0} of {latestRun.caseCount ?? 0} checks pass
            </span>
          ) : foundry.skills.length ? (
            <span className="ap-pill">Checks not run on this version</span>
          ) : null}
        </div>

        {building && teaching && !unfinished ? (
          <p className="ap-teach-back">
            <button type="button" className="ap-quiet" disabled={draft.busy === "compile"} onClick={() => setTeaching(false)}>
              <Icon name="chevronLeft" size={14} />
              Back to what it knows
            </button>
          </p>
        ) : null}
        {building ? (
          <AgentBuilder
            draft={draft}
            onFinished={() => {
              setTeaching(false);
              toast.success("Its skills are built. Try it, then make it ready.");
            }}
          />
        ) : (
          <>
            {foundry.mission.objective ? (
              <section className="ap-block">
                <h3 className="ap-block-title">Its job</h3>
                <p className="ap-job">{foundry.mission.objective}</p>
                {talk ? (
                  <p className="ap-talk">
                    {TONE_WORD[talk.tone] ?? "Plain"}, {LENGTH_WORD[talk.responseLength] ?? "answers of a sensible length"}, {ASKING_WORD[talk.clarificationPolicy] ?? "asks when something is unclear"}.
                  </p>
                ) : null}
              </section>
            ) : null}

            <section className="ap-block">
              <h3 className="ap-block-title">Can do</h3>
              {foundry.skills.length ? (
                <ul className="ap-skills">
                  {foundry.skills.map((skill) => (
                    <li key={skill.id}>
                      <span className="ap-skill-name">{skill.name}</span>
                      <span className="ap-skill-purpose">{skill.purpose}</span>
                      {canEdit ? (
                        <button type="button" className="ap-row-remove" aria-label={`Remove ${skill.name}`} onClick={() => draft.removeSkill(skill.id)}>
                          <Icon name="close" size={12} />
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="ap-empty">Nothing yet. Teach it more, then finish up to build its skills.</p>
              )}
            </section>

            <section className="ap-block">
              <h3 className="ap-block-title">Won&apos;t</h3>
              <Wont items={exclusions} canEdit={canEdit} onChange={draft.setExclusions} />
            </section>
          </>
        )}

        <section className="ap-block">
          <h3 className="ap-block-title">Reads</h3>
          <div className="ap-sheets">
            {foundry.evidenceBindings.map((binding) => (
              <Sheet key={binding.id} binding={binding} {...(canEdit ? { onRemove: () => draft.removeSource(binding.id) } : {})} />
            ))}
            {canEdit ? (
              <button type="button" className="ap-sheet-add" disabled={Boolean(draft.reading)} onClick={() => picker.current?.click()}>
                <Icon name={draft.reading ? "syncing" : "add"} size={18} animate={Boolean(draft.reading)} />
                <span>{draft.reading ? `Reading ${draft.reading}` : "Add a file"}</span>
              </button>
            ) : null}
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              accept=".pdf,.docx,.txt,.md,.csv,.pptx,.xlsx"
              onChange={(event) => {
                void draft.attachFiles([...(event.target.files ?? [])]);
                event.target.value = "";
              }}
            />
          </div>
          {!foundry.evidenceBindings.length ? <p className="ap-empty">A mark scheme, the subject guide or a marked example makes it far better. It reads them every time it works.</p> : null}
        </section>

        {!building ? (
          <>
            {foundry.state.sections.some((section) => section.status === "answered") ? (
              <details className="ap-block ap-told-wrap">
                <summary className="ap-block-title">What you&apos;ve told it</summary>
                <ToldSoFar sections={foundry.state.sections} />
              </details>
            ) : null}

            {draft.problem ? (
              <p className="ap-problem" role="alert">
                <Icon name="problem" size={15} />
                {draft.problem}
              </p>
            ) : null}
            {outcome ? (
              <Outcome
                outcome={outcome}
                busy={Boolean(draft.busy)}
                onUse={island ? useInChat : undefined}
                onTeach={() => {
                  setOutcome(null);
                  setTeaching(true);
                  if (!hasOpenQuestion) void draft.askNext(true);
                }}
                onJustMe={() => void draft.makeReady(true).then((next) => next && setOutcome(next))}
              />
            ) : null}

            {canEdit ? (
              <footer className="ap-foot">
                <Button
                  variant="secondary"
                  size="md"
                  disabled={Boolean(draft.busy)}
                  onClick={() => {
                    setTeaching(true);
                    if (!hasOpenQuestion) void draft.askNext(true);
                  }}
                >
                  Teach it more
                </Button>
                <Button variant="primary" size="md" disabled={Boolean(draft.busy) || !foundry.skills.length} onClick={() => void draft.makeReady().then((next) => next && setOutcome(next))}>
                  {draft.busy === "checks" || draft.busy === "release" ? <Icon name="syncing" size={15} animate /> : null}
                  {draft.busy === "checks" ? "Running its checks" : draft.busy === "release" ? "Making it ready" : release ? "Make this version ready" : "Make it ready"}
                </Button>
              </footer>
            ) : null}
          </>
        ) : null}
      </div>

      {tryPanel.open ? (
        <StudioSplitShell width={tryPanel.width} onWidthChange={tryPanel.setWidth} ariaLabel={`Try ${draft.title}`} cssWidthVariable="--spectra-agent-try-width" minWidth={360}>
          <AgentTry agentId={agentId} agent={agent} name={draft.title} ready={foundry.foundationEstablished} onHide={() => tryPanel.setOpen(false)} />
        </StudioSplitShell>
      ) : null}

      {sharing ? (
        <ShareDialog open resourceType="agent" resourceId={agentId} title={draft.title} onClose={() => setSharing(false)} />
      ) : null}
      <ConfirmDialog
        open={archiving}
        title={`Archive ${draft.title}?`}
        detail="It stops answering, and leaves your agents. You can bring it back from Trash."
        confirmLabel="Archive"
        destructive
        onCancel={() => setArchiving(false)}
        onConfirm={() => {
          void postSpectra({ action: "archiveArtifact", artifactId: agentId })
            .then(() => {
              toast.success(`Archived ${draft.title}.`);
              router.push("/agents");
            })
            .catch(() => toast.error("It couldn't be archived. Try again."))
            .finally(() => setArchiving(false));
        }}
      />
    </div>
  );
}
