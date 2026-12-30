"use client";

import { useMemo } from "react";
import type { ArtifactCollaborationTransport } from "../collaboration/types";
import { usePresence } from "../collaboration/scoped-hooks";
import type { InteractionState } from "../collaboration/interaction-model";
import { CollaborationPresenceIndicator } from "./collaboration-presence";
import { InteractionLayer } from "./presence/interaction-layer";
import { personFrame } from "./presence/person-frame";
import type { ArtifactCommentRegion } from "./artifact-comments-panel";

export function StudioInteractionLayer({
  transport,
  artifactId,
  currentAccountId,
}: {
  transport: ArtifactCollaborationTransport | null | undefined;
  artifactId: string;
  currentAccountId?: string;
}) {
  const presence = usePresence(transport);
  const localClientId = transport?.clientId;
  const remoteInteractionStates = useMemo<InteractionState[]>(
    () =>
      presence
        .filter((person) => person.clientId !== localClientId)
        .map((person) => personFrame(person, artifactId))
        .filter((state): state is InteractionState => Boolean(state)),
    [artifactId, localClientId, presence],
  );
  return (
    <InteractionLayer
      states={remoteInteractionStates}
      localClientId={localClientId}
      ownAccountId={currentAccountId}
    />
  );
}

export function StudioPresenceIndicator({
  transport,
  artifactId,
  currentAccountId,
  currentDisplayName,
  regions,
  onFocusPresence,
}: {
  transport: ArtifactCollaborationTransport | null | undefined;
  artifactId?: string;
  currentAccountId?: string;
  currentDisplayName?: string;
  regions: readonly ArtifactCommentRegion[];
  onFocusPresence?: React.ComponentProps<
    typeof CollaborationPresenceIndicator
  >["onFocusPresence"];
}) {
  const presence = usePresence(transport);
  const localClientId = transport?.clientId;
  return (
    <CollaborationPresenceIndicator
      presence={presence}
      artifactId={artifactId}
      currentClientId={localClientId}
      currentAccountId={currentAccountId}
      currentDisplayName={currentDisplayName}
      regions={regions}
      onFocusPresence={onFocusPresence}
    />
  );
}
