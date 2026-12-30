"use client";

import { Eye, Users, X, CornerUpLeft, EyeOff } from "@/components/icons/glyph-icons";
import { useEffect, useMemo, useState } from "react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { selectionIsActive } from "../collaboration/presence-anchor";
import type { CollaborationPresence } from "../collaboration/types";
import { follow, meetAgain, resumeFollow, useFollow } from "../collaboration/follow";
import { followAiActor, useFollowAi } from "../collaboration/follow-ai";
import { aiActorOf, useAisHere } from "./presence/ais-here";
import {
  actorLabel,
  describeAiWork,
  describeState,
  presenceColor as actorPresenceColor,
  stateIsVisible,
} from "../collaboration/interaction-model";
import type { ArtifactCommentRegion } from "./artifact-comments-panel";

function collapseCollaborators(
  people: CollaborationPresence[],
): CollaborationPresence[] {
  const rows = new Map<string, CollaborationPresence>();
  for (const person of people) {
    const key =
      person.actorKind === "ai"
        ? `ai:${aiActorOf(person)}`
        : // One person, however many tabs, windows or chats they are here from.
          `human:${person.accountId ?? person.clientId}`;
    const previous = rows.get(key);
    if (!previous) {
      rows.set(key, person);
      continue;
    }
    if (lastActed(person) >= lastActed(previous)) rows.set(key, person);
  }
  return [...rows.values()];
}

/** When someone last did something here, from whichever protocol said so. */
function lastActed(person: CollaborationPresence) {
  return Math.max(person.interactionState?.at ?? 0, person.cursor?.updatedAt ?? 0);
}

function initials(name?: string) {
  return (name || "?")
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function presenceName(
  person: CollaborationPresence,
  presence: CollaborationPresence[],
  currentAccountId?: string,
  currentDisplayName?: string,
) {
  if (person.actorKind !== "ai") return person.name || "Collaborator";
  // Prefer the AI peer's published identity (owner's AI). Never rename it to
  // the viewing collaborator — each AI belongs to the account that ran it.
  const published = person.name?.trim();
  if (published) return published;
  if (person.accountId && person.accountId === currentAccountId)
    return currentDisplayName ? `${currentDisplayName}'s AI` : "Your AI";
  const owner = presence.find(
    (candidate) =>
      candidate.actorKind !== "ai" &&
      candidate.accountId &&
      candidate.accountId === person.accountId,
  );
  return owner?.name ? `${owner.name}'s AI` : "A collaborator's AI";
}

function validCursor(
  cursor: CollaborationPresence["cursor"],
): cursor is NonNullable<CollaborationPresence["cursor"]> {
  return Boolean(
    cursor &&
    Number.isFinite(cursor.x) &&
    Number.isFinite(cursor.y) &&
    cursor.x >= 0 &&
    cursor.x <= 1 &&
    cursor.y >= 0 &&
    cursor.y <= 1,
  );
}

export function presenceColor(person: CollaborationPresence) {
  // An AI wears its owner's colour everywhere: "Nadia" and "Nadia's AI" are
  // visibly the same participant, never a generic cyan guest.
  if (person.interactionState) {
    return actorPresenceColor(person.interactionState.actor);
  }
  if (person.actorKind === "ai") {
    return actorPresenceColor({
      clientId: person.clientId,
      kind: "ai",
      name: person.name ?? "AI",
      ...(person.accountId ? { ownerAccountId: person.accountId } : {}),
    });
  }
  // A person resolves through the same palette as their interaction frames,
  // so their avatar, cursor and region ring are one colour. (No client
  // publishes `color`; the old fallback painted every idle human grey while
  // the interaction layer painted them in their palette colour.)
  return actorPresenceColor({
    clientId: person.clientId,
    kind: "human",
    name: person.name ?? "",
    ...(person.accountId ? { accountId: person.accountId } : {}),
  });
}

export function CollaborationPresenceIndicator({
  presence,
  artifactId,
  currentClientId,
  currentAccountId,
  currentDisplayName,
  regions,
  onFocusPresence,
}: {
  presence: CollaborationPresence[];
  /** Its AI is here from the first words it writes on it. */
  artifactId?: string;
  currentClientId?: string;
  currentAccountId?: string;
  currentDisplayName?: string;
  regions: readonly ArtifactCommentRegion[];
  onFocusPresence?: (person: CollaborationPresence) => void;
}) {
  const [open, setOpen] = useState(false);
  const followState = useFollow();
  const followAi = useFollowAi();
  const ais = useAisHere(presence, currentAccountId, artifactId);
  const collaborators = useMemo(
    () =>
      collapseCollaborators([
        ...presence.filter((person) => person.actorKind !== "ai" && person.clientId !== currentClientId && !(currentAccountId && person.accountId === currentAccountId)),
        ...ais,
      ]),
    [ais, currentAccountId, currentClientId, presence],
  );
  useEffect(() => meetAgain(collaborators), [collaborators]);
  if (collaborators.length === 0) return null;
  const regionNames = new Map(
    regions.map((region) => [region.regionId, region.label]),
  );
  const activeCount = collaborators.filter(
    (person) =>
      person.activeRegionId ||
      validCursor(person.cursor) ||
      selectionIsActive(person.selection),
  ).length;
  const activeAi = collaborators.find((person) => person.actorKind === "ai");
  const activeAiName = activeAi
    ? presenceName(activeAi, presence, currentAccountId, currentDisplayName)
    : null;
  const activeAiLine =
    typeof activeAi?.cursor?.anchor?.lineIndex === "number"
      ? activeAi.cursor.anchor.lineIndex + 1
      : typeof activeAi?.selection?.ranges[0]?.lineIndex === "number"
        ? activeAi.selection.ranges[0]!.lineIndex + 1
        : null;
  const activeAiRegion = activeAi?.activeRegionId
    ? (regionNames.get(activeAi.activeRegionId) ?? null)
    : null;
  // A semantic frame names the control and the act; the line/region fallback is
  // only for peers still on the coarse protocol.
  const activeAiPlace = activeAi?.interactionState
    ? stateIsVisible(activeAi.interactionState) ? describeAiWork(activeAi.interactionState) : null
    : activeAiLine != null
      ? activeAiRegion
        ? `${activeAiRegion}, line ${activeAiLine}`
        : `Line ${activeAiLine}`
      : activeAiRegion;
  const activeAiColor = activeAi ? presenceColor(activeAi) : null;
  const followedTarget =
    followState.target && followState.target.kind !== "ai"
      ? followState.target
      : null;
  const followedPerson = followedTarget
    ? (collaborators.find(
        (person) =>
          person.clientId === (followedTarget as { clientId: string }).clientId,
      ) ?? null)
    : null;
  const disengagedFrom = followState.disengagedFrom;
  return (
    <div className="relative flex items-center gap-1.5">
      {/* Only where they are: watched from a work into its artifact, both pages have faces. */}
      {followedTarget && followedPerson ? (
        <button
          type="button"
          data-spectra-follow-control=""
          onClick={() => followState.disengage("explicit")}
          className="spectra-follow-chip flex h-9 items-center gap-1.5 rounded-full pl-2 pr-2.5 text-micro font-semibold"
          style={{
            backgroundColor: `color-mix(in oklab, ${presenceColor(followedPerson)} 7%, var(--bg-primary))`,
            color: "var(--text-secondary)",
          }}
          title={`Stop watching ${(followedTarget as { label: string }).label}`}
          aria-label={`Watching ${(followedTarget as { label: string }).label}. Stop`}
        >
          <span
            className="spectra-follow-chip-dot h-1.5 w-1.5 rounded-full"
            style={{
              backgroundColor: presenceColor(followedPerson),
            }}
          />
          <span className="spectra-follow-chip-words max-w-32 truncate">
            Watching{" "}
            <span className="text-[var(--text-primary)]">
              {(followedTarget as { label: string }).label}
            </span>
          </span>
          <X className="h-3 w-3 text-[var(--text-tertiary)]" />
        </button>
      ) : null}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`${collaborators.length} collaborator${collaborators.length === 1 ? "" : "s"} present`}
            className={`group flex h-9 items-center gap-2 rounded-control px-2 transition ${activeAi ? "" : "hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"}`}
            style={
              activeAiColor
                ? {
                    backgroundColor: `color-mix(in oklab, ${activeAiColor} 6%, var(--bg-primary))`,
                  }
                : undefined
            }
          >
            <span className="flex -space-x-1.5">
              {collaborators.slice(0, 3).map((person) => (
                <span
                  key={person.clientId}
                  className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-[var(--bg-primary)] text-micro font-bold text-[var(--sig-on)] shadow-sm"
                  style={{ backgroundColor: presenceColor(person) }}
                  title={presenceName(
                    person,
                    presence,
                    currentAccountId,
                    currentDisplayName,
                  )}
                >
                  {person.actorKind === "ai" ? (
                    "AI"
                  ) : (
                    initials(person.name)
                  )}
                </span>
              ))}
            </span>
            {activeAiName ? null : (
              <Users className="h-3.5 w-3.5 text-[var(--text-tertiary)] group-hover:text-[var(--text-secondary)]" />
            )}
            {/* The work's title comes first: what the AI is doing gives way. */}
            <span className="flex min-w-0 max-w-[13rem] items-baseline pr-1 text-micro font-medium text-[var(--text-secondary)]">
              <span className="shrink-0">{activeAiName ?? `${activeCount || collaborators.length} here`}</span>
              {activeAiName && activeAiPlace ? <span className="spectra-presence-place ml-1.5 min-w-0 truncate font-normal text-[var(--text-tertiary)]">{activeAiPlace}</span> : null}
            </span>
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          sideOffset={8}
          layer="panel"
          aria-label="People here"
          className="w-64 overflow-hidden p-0"
        >
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-2">
            <span className="text-micro font-semibold text-[var(--text-primary)]">
              People here
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-chip p-1 text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              aria-label="Close collaborators"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <ul className="max-h-64 overflow-auto py-1">
            {collaborators.map((person) => {
              const label = person.interactionState
                ? actorLabel(person.interactionState.actor)
                : presenceName(
                    person,
                    presence,
                    currentAccountId,
                    currentDisplayName,
                  );
              const lineIndex =
                person.cursor?.anchor?.lineIndex ??
                person.selection?.ranges[0]?.lineIndex;
              const region = person.activeRegionId
                ? (regionNames.get(person.activeRegionId) ?? null)
                : null;
              const place =
                typeof lineIndex === "number"
                  ? region
                    ? `${region}, line ${lineIndex + 1}`
                    : `Line ${lineIndex + 1}`
                  : region;
              const followable = person.interactionState != null;
              const aiActorId =
                person.actorKind === "ai" ? aiActorOf(person) : null;
              const isFollowed =
                person.actorKind === "ai"
                  ? Boolean(
                      followAi.following &&
                      aiActorId &&
                      followAi.followedActorId === aiActorId,
                    )
                  : followedTarget != null &&
                    (followedTarget as { clientId: string }).clientId ===
                      person.clientId;
              return (
                <li
                  key={person.clientId}
                  className="group/row flex items-center hover:bg-[var(--bg-hover)]"
                >
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left text-caption"
                    onClick={() => {
                      onFocusPresence?.(person);
                      setOpen(false);
                    }}
                    title="Show where they are"
                  >
                    <span
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-micro font-bold text-[var(--sig-on)]"
                      style={{ backgroundColor: presenceColor(person) }}
                    >
                      {person.actorKind === "ai" ? (
                        "AI"
                      ) : (
                        initials(person.name)
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-[var(--text-primary)]">
                        {label}
                      </span>
                      <span className="block truncate text-micro text-[var(--text-tertiary)]">
                        {person.interactionState
                          ? (person.interactionState.actor.kind === "ai" ? describeAiWork : describeState)(person.interactionState)
                          : place
                            ? `At ${place}`
                            : selectionIsActive(person.selection)
                              ? "Selecting text"
                              : validCursor(person.cursor)
                                ? "Viewing"
                                : "Present"}
                      </span>
                    </span>
                  </button>
                  {followable ? (
                    <button
                      type="button"
                      data-spectra-follow-control=""
                      className={`spectra-follow-row-action mx-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-control transition ${
                        isFollowed
                          ? "bg-[color-mix(in_oklab,var(--brand-primary)_8%,var(--bg-primary))] text-[var(--brand-primary)]"
                          : "text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      }`}
                      aria-label={
                        isFollowed
                          ? `Stop watching ${label}`
                          : `Watch ${label}`
                      }
                      aria-pressed={isFollowed}
                      title={
                        isFollowed
                          ? `Stop watching ${label}`
                          : `Watch ${label}`
                      }
                      onClick={() => {
                        if (isFollowed) {
                          if (person.actorKind === "ai") followAiActor(null);
                          else followState.disengage("explicit");
                        } else if (person.actorKind === "ai" && aiActorId) {
                          followAiActor(aiActorId);
                        } else {
                          follow({
                            kind: "collaborator",
                            clientId: person.clientId,
                            label,
                            ...(person.accountId ? { accountId: person.accountId } : {}),
                          });
                        }
                        setOpen(false);
                      }}
                    >
                      {isFollowed ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </PopoverContent>
      </Popover>
      {disengagedFrom && disengagedFrom.kind !== "ai" ? (
        <button
          type="button"
          data-spectra-follow-control=""
          onClick={() => {
            resumeFollow();
          }}
          className="spectra-return-pill spectra-composer-above fixed left-1/2 z-panel flex -translate-x-1/2 items-center gap-2 rounded-full bg-[color-mix(in_oklab,var(--bg-elevated)_92%,transparent)] py-1.5 pl-2.5 pr-3 text-caption font-medium text-[var(--text-secondary)] shadow-card backdrop-blur-md transition hover:text-[var(--text-primary)]"
        >
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[color-mix(in_oklab,var(--brand-primary)_12%,transparent)] text-[var(--brand-primary)]">
            <CornerUpLeft className="h-3 w-3" />
          </span>
          Back to{" "}
          <span className="font-semibold text-[var(--text-primary)]">
            {disengagedFrom.kind === "presenter"
              ? `${disengagedFrom.label}'s presentation`
              : disengagedFrom.label}
          </span>
        </button>
      ) : null}
    </div>
  );
}
