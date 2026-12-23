"use client";

import { AgentCardsSkeleton } from "@/components/ui/page-skeletons";
import { SearchField } from "@/components/ui/search-field";
import { Loader2, ShieldCheck, Bot, Plus } from "@/components/icons/glyph-icons";
import { useRouter, useSearchParams } from "next/navigation";
import { spectraBus } from "../events";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { createDefaultArtifactPayload } from "../components/artifact-blueprint-sheet";
import { authoredSummary } from "../artifacts/registry";
import { useSpectraRun } from "../ai/use-spectra-run";
import {
  addSpectraPublicAgent,
  getSpectraPublicAgents,
  postSpectra,
  getSpectraInstalledAgents,
  setSpectraAgentInstalled,
  type SpectraArtifact,
  type SpectraInstalledAgent,
  type SpectraPublicAgent,
} from "../data/api";
import { useProvideIslandEngine } from "../island/engine";
import { useSideThread } from "../island/side-thread";
import { Button } from "@/components/ui/button";
import type { BarCommand, CollapseStep } from "@/components/ui/adaptive-bar";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { AgentStarters, type AgentStarter } from "../agents/agent-starters";
import { AgentLibraryEntry, type LibraryCard, type LibrarySection } from "../agents/agent-library-entry";
import { AgentShelfCard, MakeAgentCard } from "../agents/agent-shelf-card";
import { BuiltinAgentsSection } from "../agents/builtin-agents-section";
import type { AgentContent } from "../agents/model";
import { EmptyState, ProblemState } from "@/components/ui/page-state";
import { SelectField } from "@/components/ui/select";
import { useAgentCatalog } from "../data/use-catalog-pages";
import { CatalogProgress } from "../components/catalog-progress";
import { useLayoutProfile } from "../shell/layout-profile";

/*
 * The Agents shelf. Agents the teacher made, and agents shared with them, sit
 * as sheets with their own glyph and ink; pressing one opens its page, where it
 * is taught and tried. Published agents from the school are a quieter list
 * below, each installed by reference.
 */

type SortMode = "relevance" | "recent" | "title";
const AGENT_BAR_PLAN: readonly CollapseStep[] = [{ hideLabel: "filter" }, { hideLabel: "new" }];

function subjectLabel(tags: string[], skills: string[]) {
  const candidate = [...tags, ...skills].find((value) => value.trim() && value.trim().length < 36);
  return candidate?.trim() || "General";
}

function accessibleCard(artifact: SpectraArtifact): LibraryCard {
  return {
    id: artifact._id,
    section: artifact.ownership === "shared" ? "shared" : "yours",
    title: artifact.title,
    summary: authoredSummary("agent", artifact.summary) ?? "",
    subject: subjectLabel(artifact.tags, []),
    capabilities: [...new Set(artifact.tags)].slice(0, 4),
    owner: artifact.owner ?? { name: artifact.ownership === "shared" ? "School member" : "You" },
    updatedAt: artifact.updatedAt,
    releaseNumber: artifact.agentRelease?.releaseNumber,
    artifact,
  };
}

function publicCard(agent: SpectraPublicAgent): LibraryCard {
  return {
    id: agent.agentId,
    section: "discover",
    title: agent.title,
    summary: agent.summary?.trim() || agent.purpose.trim() || agent.routingDescription,
    subject: subjectLabel(agent.tags, agent.skills),
    capabilities: [...new Set([...agent.skills, ...agent.tags])].slice(0, 4),
    owner: agent.owner,
    updatedAt: agent.publishedAt,
    releaseNumber: agent.releaseNumber,
    rating: agent.rating,
    ratingCount: agent.ratingCount,
    publicAgent: agent,
  };
}

function installedCard(agent: SpectraInstalledAgent): LibraryCard {
  return { ...publicCard(agent), section: "installed", updatedAt: agent.installedAt, installedRelease: agent.releaseNumber };
}

function sectionId(title: string) {
  return `agent-section-${title.replaceAll(" ", "-").toLowerCase()}`;
}

/** A shelf of sheets (Yours, Shared) or a list of entries (Discover, Installed). */
function ShelfSection({
  title,
  shelf,
  count,
  limit,
  onViewAll,
  children,
}: {
  title: string;
  shelf?: boolean;
  count: number;
  limit: number;
  onViewAll: () => void;
  children: ReactNode;
}) {
  return (
    <section className="as-section" aria-labelledby={sectionId(title)}>
      <header className="as-section-head">
        <h2 id={sectionId(title)}>{title}</h2>
        {count > limit ? (
          <Button variant="ghost" size="sm" onClick={onViewAll}>
            Show all {count}
          </Button>
        ) : null}
      </header>
      <ul className={shelf ? "as-shelf" : "agent-roster"}>{children}</ul>
    </section>
  );
}

export function AgentLibraryShell({ initialAgentId }: { initialAgentId?: string } = {}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedAgentId = initialAgentId ?? searchParams.get("agentId");
  const agentCatalog = useAgentCatalog();
  const { key: catalogKey, refresh: refreshCatalog } = agentCatalog;
  const artifacts = agentCatalog.items;
  const [publicSources, setPublicSources] = useState<{ key: string | null; public: SpectraPublicAgent[]; installed: SpectraInstalledAgent[] }>({ key: null, public: [], installed: [] });
  const publicAgents = useMemo(() => (publicSources.key === catalogKey ? publicSources.public : []), [catalogKey, publicSources]);
  const installedAgents = useMemo(() => (publicSources.key === catalogKey ? publicSources.installed : []), [catalogKey, publicSources]);
  const [publicLoading, setPublicLoading] = useState(true);
  const [publicError, setPublicError] = useState<string | null>(null);
  const publicRequest = useRef<{ key: string; controller: AbortController; promise: Promise<void> } | null>(null);
  const currentScope = useRef(catalogKey);
  /** The scope whose first read has started; a scope torn down starts over. */
  const firstLoad = useRef<string | null>(null);
  currentScope.current = catalogKey;
  const catalogFailed = agentCatalog.status === "error" && agentCatalog.items.length === 0;
  const loading = !agentCatalog.unavailable && (publicLoading || ((agentCatalog.status === "idle" || agentCatalog.status === "loading") && artifacts.length === 0));
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [subject, setSubject] = useState("all");
  const [capability, setCapability] = useState("all");
  const [sortMode, setSortMode] = useState<SortMode>("relevance");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [expanded, setExpanded] = useState<Set<LibrarySection>>(() => new Set());
  const [publicPreview, setPublicPreview] = useState<SpectraPublicAgent | null>(null);

  const openAgent = useCallback((id: string) => router.push(`/agents/${id}`), [router]);

  useEffect(() => {
    if (!catalogKey) return;
    return () => {
      currentScope.current = null;
      // The read cut short here starts again when the scope comes back.
      firstLoad.current = null;
      publicRequest.current?.controller.abort();
      publicRequest.current = null;
    };
  }, [catalogKey]);

  const runEngine = useSpectraRun({ surface: "chat", currentView: "agent-library" });
  // The island writes through this page's engine; the run arrives as a tab, and the page stays.
  const { thread: sideThread } = useSideThread();
  useProvideIslandEngine(useMemo(() => ({ engine: runEngine, focus: sideThread }), [runEngine, sideThread]));

  /* A change made on this page rereads everything (`changed`). Coming back to
     the tab rereads the published agents, which are one request, and leaves the
     catalog to its own freshness. */
  const load = useCallback(
    async (changed = false) => {
      if (!catalogKey) {
        setPublicLoading(false);
        return;
      }
      const catalogRefresh = refreshCatalog(changed);
      if (publicRequest.current?.key !== catalogKey) {
        if (publicSources.key !== catalogKey) setPublicLoading(true);
        const controller = new AbortController();
        const promise = Promise.all([getSpectraPublicAgents({ limit: 100, signal: controller.signal }), getSpectraInstalledAgents({ signal: controller.signal })])
          .then(([published, installed]) => {
            if (currentScope.current !== catalogKey) return;
            setPublicSources({ key: catalogKey, public: published.agents, installed: installed.agents });
            setPublicError(null);
          })
          .catch((error) => {
            // A read this page called off is not a failure; another one replaces it.
            if (controller.signal.aborted) return;
            if (currentScope.current === catalogKey) setPublicError(error instanceof Error ? error.message : "Could not load published agents.");
          })
          .finally(() => {
            if (publicRequest.current?.promise === promise) publicRequest.current = null;
            if (!controller.signal.aborted && currentScope.current === catalogKey) setPublicLoading(false);
          });
        publicRequest.current = { key: catalogKey, controller, promise };
      }
      await Promise.all([catalogRefresh, publicRequest.current.promise]);
    },
    [catalogKey, publicSources.key, refreshCatalog],
  );
  const reload = useCallback(() => load(true), [load]);

  useEffect(() => {
    if (!catalogKey || firstLoad.current === catalogKey) return;
    firstLoad.current = catalogKey;
    void load();
  }, [catalogKey, load]);

  useEffect(() => {
    const refreshVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    window.addEventListener("focus", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      window.removeEventListener("focus", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [load]);

  // An agent opened from elsewhere in the app (Recent, search), or an old link with ?agentId=.
  useEffect(() => spectraBus.on("agent.open", ({ agentId }) => openAgent(agentId)), [openAgent]);
  useEffect(() => {
    if (requestedAgentId) router.replace(`/agents/${requestedAgentId}`);
  }, [requestedAgentId, router]);

  const cards = useMemo(() => {
    // An agent you built stays in Yours even if you also follow it; an agent
    // you installed from Discover appears once, under Installed.
    const ownedIds = new Set(artifacts.filter((artifact) => artifact.ownership !== "shared").map((artifact) => artifact._id));
    const installed = installedAgents.filter((agent) => !agent.ownedByViewer && !ownedIds.has(agent.agentId));
    const installedIds = new Set(installed.map((agent) => agent.agentId));
    const accessible = artifacts.filter((artifact) => !installedIds.has(artifact._id)).map(accessibleCard);
    const accountedFor = new Set([...artifacts.map((artifact) => artifact._id), ...installedIds]);
    return [...accessible, ...installed.map(installedCard), ...publicAgents.filter((agent) => !accountedFor.has(agent.agentId)).map(publicCard)];
  }, [artifacts, installedAgents, publicAgents]);

  const subjects = useMemo(() => [...new Set(cards.map((card) => card.subject).filter((value) => value && value !== "General"))].sort(), [cards]);
  const capabilities = useMemo(() => [...new Set(cards.flatMap((card) => card.capabilities).filter(Boolean))].sort(), [cards]);

  const visibleCards = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return cards
      .filter((card) => subject === "all" || card.subject === subject)
      .filter((card) => capability === "all" || card.capabilities.includes(capability))
      .filter(
        (card) => !needle || `${card.title}\n${card.summary}\n${card.subject}\n${card.capabilities.join(" ")}\n${card.owner.name}`.toLowerCase().includes(needle),
      )
      .sort((left, right) => (sortMode === "title" ? left.title.localeCompare(right.title) : right.updatedAt - left.updatedAt));
  }, [capability, cards, search, sortMode, subject]);

  const discover = visibleCards.filter((card) => card.section === "discover");
  const installed = visibleCards.filter((card) => card.section === "installed");
  const yours = visibleCards.filter((card) => card.section === "yours");
  const shared = visibleCards.filter((card) => card.section === "shared");

  /** A new agent opens on its own page at its first question; a starter fills in the job first. */
  async function createAgent(starter?: AgentStarter) {
    const payload = createDefaultArtifactPayload("agent");
    if (starter) {
      const content = payload.content as AgentContent;
      payload.title = starter.title;
      payload.summary = starter.summary;
      payload.content = {
        ...content,
        profile: { ...content.profile, purpose: starter.summary },
        instructions: { ...content.instructions, text: starter.instructions },
        routing: { ...content.routing, description: starter.summary },
      };
    }
    setBusyKey("create");
    try {
      const result = await postSpectra<{ artifactId: string }>({
        action: "createArtifact",
        blueprintKey: "agent",
        title: payload.title,
        summary: payload.summary,
        content: payload.content,
        tags: payload.tags,
      });
      openAgent(result.artifactId);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not make the agent.");
      setBusyKey(null);
    }
  }

  /**
   * Installing grants access to the published release and records the install.
   * The agent is referenced, never copied, so its owner keeps control of it.
   */
  async function installAgent(agent: SpectraPublicAgent) {
    setBusyKey(`public:${agent.agentId}`);
    try {
      await addSpectraPublicAgent(agent.agentId);
      await setSpectraAgentInstalled(agent.agentId, true);
      setPublicPreview(null);
      await reload();
      toast.success(`${agent.title} is installed.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not install this agent.");
    } finally {
      setBusyKey(null);
    }
  }

  async function uninstallAgent(card: LibraryCard) {
    setBusyKey(`public:${card.id}`);
    try {
      await setSpectraAgentInstalled(card.id, false);
      await reload();
      toast.success(`${card.title} is uninstalled.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not uninstall this agent.");
    } finally {
      setBusyKey(null);
    }
  }

  function openCard(card: LibraryCard) {
    if (card.artifact) openAgent(card.artifact._id);
    else if (card.publicAgent) setPublicPreview(card.publicAgent);
  }

  function primaryAction(card: LibraryCard) {
    if (card.section === "installed") void uninstallAgent(card);
    else if (card.publicAgent) void installAgent(card.publicAgent);
    else if (card.artifact) openAgent(card.artifact._id);
  }

  // An agent answers from the island; beside ChatGPT or Claude there is none.
  const { island } = useLayoutProfile();
  const startChatWith = (agentId: string) => spectraBus.emit("island.compose", { fresh: true, agentId });

  const renderEntry = (card: LibraryCard) => (
    <AgentLibraryEntry key={card.id} card={card} busy={busyKey === `public:${card.id}`} onOpen={() => openCard(card)} onPrimary={() => primaryAction(card)} />
  );
  const renderSheet = (card: LibraryCard) => (
    <AgentShelfCard key={card.id} card={card} onOpen={() => openCard(card)} onUse={island && card.releaseNumber ? () => startChatWith(card.id) : undefined} />
  );
  const limitFor = (section: LibrarySection, shelf: boolean) => (expanded.has(section) ? Infinity : shelf ? 7 : 4);
  const expand = (section: LibrarySection) => () => setExpanded((current) => new Set(current).add(section));

  const filtered = subject !== "all" || capability !== "all" || sortMode !== "relevance";
  const nothingAtAll = !discover.length && !installed.length && !yours.length && !shared.length;
  const agentCommands: BarCommand[] = [
    {
      id: "new",
      command: "work.create",
      icon: "add",
      label: busyKey === "create" ? "Making it" : "Make an agent",
      pinned: true,
      disabled: busyKey === "create",
      onSelect: () => void createAgent(),
    },
    {
      id: "filter",
      icon: "filter",
      label: filtered ? "Filters on" : "Filter and sort",
      active: filtersOpen || filtered,
      onSelect: () => setFiltersOpen((value) => !value),
    },
  ];
  return (
    <div className="spectra-wave-y relative flex h-full min-h-0 overflow-hidden">
      <div className="min-w-0 flex-1 overflow-y-auto">
        <PageBody className="max-w-[1320px]" section="list">
          <PageHeader title="Agents" commands={agentCommands} plan={AGENT_BAR_PLAN} barLabel="Agents commands" />

          {/* Nothing to search until there is an agent; the starters below lead instead. */}
          {cards.length || search ? (
            <div className="mt-6 flex items-center gap-2.5">
              <SearchField value={search} onChange={setSearch} label="Search agents" placeholder="Search agents by name, subject, or capability" className="flex-1" />
            </div>
          ) : null}
          {filtersOpen ? (
            <div className="mt-2 flex flex-wrap gap-2.5">
              <SelectField ariaLabel="Subject" value={subject} onChange={setSubject} options={[{ value: "all", label: "All subjects" }, ...subjects.map((value) => ({ value, label: value }))]} size="lg" />
              <SelectField
                ariaLabel="Capability"
                value={capability}
                onChange={setCapability}
                options={[{ value: "all", label: "Everything it can do" }, ...capabilities.map((value) => ({ value, label: value }))]}
                size="lg"
              />
              <SelectField
                ariaLabel="Sort agents"
                value={sortMode}
                onChange={(next) => setSortMode(next as SortMode)}
                options={[
                  { value: "relevance", label: "Relevance" },
                  { value: "recent", label: "Recently changed" },
                  { value: "title", label: "Name" },
                ]}
                size="lg"
              />
              {filtered ? (
                <Button
                  variant="ghost"
                  size="lg"
                  onClick={() => {
                    setSubject("all");
                    setCapability("all");
                    setSortMode("relevance");
                  }}
                >
                  Clear filters
                </Button>
              ) : null}
            </div>
          ) : null}

          {loading ? (
            <AgentCardsSkeleton />
          ) : (
            <>
              {catalogFailed ? (
                // Never "make your first agent" when the agents simply did not arrive.
                <ProblemState
                  compact
                  title="Your agents couldn't load"
                  detail="They are still there. Try again in a moment."
                  action={
                    <Button variant="secondary" size="sm" onClick={() => refreshCatalog(true)}>
                      Try again
                    </Button>
                  }
                />
              ) : (
                <CatalogProgress catalog={agentCatalog} label="agents" />
              )}
              {publicError ? (
                <ProblemState
                  compact
                  title="Published agents couldn't load"
                  detail="Your own and shared agents are still here."
                  action={
                    <Button variant="secondary" size="sm" onClick={() => reload()}>
                      Try again
                    </Button>
                  }
                />
              ) : null}
              {catalogFailed ? null : !publicError && nothingAtAll && !search && !filtered ? (
                <AgentStarters busy={busyKey === "create"} onStart={(starter) => void createAgent(starter)} />
              ) : !publicError && nothingAtAll ? (
                <EmptyState
                  icon="agent"
                  title="No agents match"
                  detail="Try other words or clear the filters."
                  action={
                    <Button variant="primary" size="sm" disabled={busyKey === "create"} onClick={() => createAgent()}>
                      Make an agent
                    </Button>
                  }
                />
              ) : null}

              {yours.length || (!search && !filtered && !nothingAtAll && !catalogFailed) ? (
                <ShelfSection title="Yours" shelf count={yours.length} limit={limitFor("yours", true)} onViewAll={expand("yours")}>
                  {yours.slice(0, limitFor("yours", true)).map(renderSheet)}
                  {search || filtered ? null : <MakeAgentCard busy={busyKey === "create"} onMake={() => void createAgent()} />}
                </ShelfSection>
              ) : null}
              {shared.length ? (
                <ShelfSection title="Shared" shelf count={shared.length} limit={limitFor("shared", true)} onViewAll={expand("shared")}>
                  {shared.slice(0, limitFor("shared", true)).map(renderSheet)}
                </ShelfSection>
              ) : null}
              {installed.length ? (
                <ShelfSection title="Installed" count={installed.length} limit={limitFor("installed", false)} onViewAll={expand("installed")}>
                  {installed.slice(0, limitFor("installed", false)).map(renderEntry)}
                </ShelfSection>
              ) : null}
              {discover.length ? (
                <ShelfSection title="Discover" count={discover.length} limit={limitFor("discover", false)} onViewAll={expand("discover")}>
                  {discover.slice(0, limitFor("discover", false)).map(renderEntry)}
                </ShelfSection>
              ) : null}
              {search ? null : <BuiltinAgentsSection />}
            </>
          )}
        </PageBody>
      </div>

      <Dialog
        open={Boolean(publicPreview)}
        onOpenChange={(next) => {
          if (!next) setPublicPreview(null);
        }}
      >
        {publicPreview ? (
          <DialogContent layer="composer-dock" className="max-w-[560px] gap-0 p-5">
            <header className="flex items-start gap-3 pr-8">
              <Bot className="mt-1 size-5 shrink-0 text-[var(--ink-green)]" />
              <div className="min-w-0 flex-1">
                <DialogTitle className="truncate font-display text-metric">{publicPreview.title}</DialogTitle>
                <DialogDescription className="mt-1 text-micro">
                  Published release {publicPreview.releaseNumber} by {publicPreview.owner.name}
                </DialogDescription>
              </div>
            </header>
            <p className="mt-5 text-ui leading-6 text-[var(--text-secondary)]">{publicPreview.summary || publicPreview.purpose}</p>
            <div className="mt-4 rounded-card bg-[var(--bg-secondary)] p-4">
              <div className="flex items-center gap-2 text-micro font-semibold">
                <ShieldCheck className="size-4 text-[var(--success)]" />
                What installing loads
              </div>
              <p className="mt-2 text-micro leading-5 text-[var(--text-secondary)]">
                Only this published release, its skills and tools, and the files it was given. Its maker cannot see your messages, memory, threads or
                results.
              </p>
            </div>
            <div className="mt-4 flex flex-wrap gap-1.5">
              {[...publicPreview.skills, ...publicPreview.tags].slice(0, 8).map((item) => (
                <span key={item} className="rounded-chip bg-[var(--bg-secondary)] px-2.5 py-1 text-micro text-[var(--text-secondary)]">
                  {item}
                </span>
              ))}
            </div>
            <DialogFooter className="mt-6 border-t border-[var(--border-subtle)] pt-4">
              <Button variant="ghost" size="sm" onClick={() => setPublicPreview(null)}>
                Cancel
              </Button>
              <Button variant="primary" size="sm" disabled={busyKey === `public:${publicPreview.agentId}`} onClick={() => installAgent(publicPreview)}>
                {busyKey === `public:${publicPreview.agentId}` ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
                Install agent
              </Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>
    </div>
  );
}
