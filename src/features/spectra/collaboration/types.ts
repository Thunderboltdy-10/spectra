import type * as Y from "yjs";
import type { InteractionState } from "./interaction-model";
import type { DurableRoomAnchor } from "../../../../shared/collaboration-recovery.mjs";
export type { DurableRoomAnchor } from "../../../../shared/collaboration-recovery.mjs";

export type CollaborationSyncState =
  | "connecting"
  | "synchronizing"
  | "synchronized"
  | "reconnecting"
  | "unsynchronized"
  | "permission_lost"
  | "closed";

export type CollaborationPresence = {
  clientId: string;
  accountId?: string;
  name?: string;
  color?: string;
  actorKind?: "human" | "ai" | "system";
  runId?: string;
  operationId?: string;
  activeRegionId?: string;
  activeRegionIds?: string[];
  previewPatches?: Array<{
    path: string;
    value: unknown;
  }>;
  previewSequence?: number;
  previewPhase?: "streaming";
  /** Transient edit gesture so peers can mirror erase vs type chrome. */
  previewGesture?: "erasing" | "typing" | "selecting";
  /**
   * High-level interaction currently in progress. Peers should render only the
   * matching action chrome (caret, selection, drag, menu) and hide the hover
   * pointer while this is set.
   */
  interaction?: CollaborationInteraction | null;
  cursor?: CollaborationCursor | null;
  selection?: CollaborationSelection | null;
  /**
   * Peer-rendered open menu chrome. Native selects cannot be opened from
   * another client; AI and human menu gestures publish this instead.
   */
  menu?: {
    open: boolean;
    label: string;
    options: Array<{ value: string; label: string }>;
    highlighted?: string;
  } | null;
  viewport?: unknown;
  /**
   * Semantic interaction frame (protocol v2). This is the authoritative presence
   * payload: it names the artifact, control, character offset and action rather
   * than shipping viewport coordinates, so peers resolve geometry locally and
   * stay accurate across pane sizes, scroll positions and zoom levels.
   *
   * The fields above are the superseded v1 shape, retained so a client that has
   * not been updated still renders coarse presence instead of nothing.
   */
  interactionState?: InteractionState | null;
  /** Set on an AI performing in a document: how far its hand has got, block by block. */
  documentStage?: DocumentStage;
};

/** How far an AI performance has got through one block of a shared document. */
export type DocumentStageBlock =
  | { id: string; state: "pending" }
  | { id: string; state: "arriving" }
  | { id: string; state: "placed" }
  /**
   * As written so far. `from` and `to` are what the block reads before and after
   * the edit, and `later` after the edits still in line: words of anyone else's
   * in it mean the room's text is shown instead.
   */
  | { id: string; state: "writing"; text: string; from?: string; to?: string; later?: string[] };

/** The document blocks an AI performance is writing, for viewers bound to the room. */
export type DocumentStage = {
  operationId: string;
  blocks: DocumentStageBlock[];
  /** A work being carried into the page right now. */
  carry?: {
    blockId: string;
    workId: string;
    /** The block beside the place, on screen before the work arrives. */
    seamBlockId?: string;
    phase: "lift" | "fly" | "drop";
    /** How long until it lands, from the lift. */
    flightMs?: number;
  };
};

export type CollaborationInteraction = {
  kind:
    | "pointer"
    | "focus"
    | "typing"
    | "selecting"
    | "dragging"
    | "resizing"
    | "menu"
    | "toggle"
    | "create"
    | "remove"
    | "reorder"
    | "group";
  targetId?: string;
  targetKind?: "block" | "address" | "region" | "path" | "selector";
  label?: string;
};

export type CollaborationSelectionRange = {
  blockId: string;
  startOffset: number;
  endOffset: number;
  /**
   * When set, offsets are relative to this visual line inside a multiline
   * block (e.g. bullet `li` index under a list). Peers resolve the line in the
   * local DOM instead of treating the whole block as one flat string.
   */
  lineIndex?: number;
};

export type CollaborationSelection = {
  kind: "text";
  collapsed: boolean;
  text?: string;
  ranges: CollaborationSelectionRange[];
  /** Native Yjs-relative positions survive concurrent insert/delete edits. */
  relative?: {
    blockId: string;
    anchor: Uint8Array;
    head: Uint8Array;
  };
};

export type CollaborationCursor = {
  x: number;
  y: number;
  updatedAt?: number;
  /**
   * Interaction mode. Peers render a pointer, typing caret, or selection
   * chrome instead of always showing the same mouse glyph.
   */
  mode?: "pointer" | "typing" | "selecting";
  /**
   * Semantic target inside the artifact surface. Peers resolve this against
   * their local DOM so different pane sizes / scroll positions stay aligned.
   * Normalized x/y remain a fallback when no anchor is available.
   */
  anchor?: {
    kind: "block" | "address" | "region" | "path" | "selector";
    id: string;
    /** @deprecated Prefer offsetX; retained for older peers. */
    offset?: number;
    /**
     * Pointer-only fractional position inside the target box. Fine for hover
     * cursors; typing carets must use charOffset instead.
     */
    offsetX?: number;
    offsetY?: number;
    /**
     * Exact character offset inside a text block / path target. Peers place the
     * caret between characters via Range, not by guessing a fraction of the box.
     * When lineIndex is set, this offset is within that visual line.
     */
    charOffset?: number;
    /** Visual line inside a multiline block (list bullets, soft-broken notes). */
    lineIndex?: number;
  };
};

export type NativeRecoveryConflict = { regionIds: string[]; nativeOperationId: string | null };
export type LocalRecoveryAncestry = { recoveryAnchor?: DurableRoomAnchor; authoredRegionIds?: string[] };

export type CollaborationTransportSnapshot = {
  state: CollaborationSyncState;
  level: "read" | "modify" | null;
  accountId?: string;
  displayName?: string;
  unsynchronizedChanges: number;
  presence: CollaborationPresence[];
  error?: string;
  /** Something worth a quiet word, not a failure: part of the history couldn't be read. */
  notice?: string;
  recoveryConflict?: NativeRecoveryConflict;
  durableAnchor?: DurableRoomAnchor;
};

export type CollaborationSyncSnapshot = {
  state: CollaborationSyncState;
  level: "read" | "modify" | null;
  accountId?: string;
  displayName?: string;
  unsynchronizedChanges: number;
  error?: string;
  /** Something worth a quiet word, not a failure: part of the history couldn't be read. */
  notice?: string;
  recoveryConflict?: NativeRecoveryConflict;
  durableAnchor?: DurableRoomAnchor;
};

export type PresencePreviewSnapshot = {
  signature: string;
  aiCollaborator: CollaborationPresence | null;
  patches: Array<{ path: string; value: unknown }>;
  people: CollaborationPresence[];
};

export type CollaborationActorIdentity = {
  accountId: string;
  clientId: string;
  actorKind: "human" | "ai" | "system";
  displayName: string;
};

export type CollaborationInteractionLease = {
  id: string;
  target: string;
  scope: "control" | "field" | "object" | "gesture";
  owner: CollaborationActorIdentity;
  operationId?: string;
  acquiredAt: number;
  expiresAt: number;
  releaseCondition: "blur" | "close" | "pointer_up" | "commit" | "explicit";
  sequence: number;
};

export type CollaborationLeaseResult =
  | { ok: true; lease: CollaborationInteractionLease }
  | { ok: false; conflict: CollaborationInteractionLease };

export type CollaborationLeaseRelease = {
  leaseId: string;
  target: string;
  releasedAt: number;
  reason:
    | "commit"
    | "blur"
    | "close"
    | "pointer_up"
    | "disconnect"
    | "expiry"
    | "explicit";
};

export type CollaborationStructuralClaim = {
  id: string;
  target: string;
  owner: CollaborationActorIdentity;
  operationId?: string;
  acquiredAt: number;
  expiresAt: number;
  state: "active" | "queued";
};

export type CollaborationClaimRelease = {
  claimId: string;
  resumed: CollaborationStructuralClaim | null;
};

export type RecoveryCurrent = { update: Uint8Array; anchor: DurableRoomAnchor; level: "read" | "modify" };

export type ArtifactCollaborationTransport = {
  readonly document: Y.Doc;
  readonly clientId: string;
  getSnapshot(): CollaborationTransportSnapshot;
  subscribe(listener: () => void): () => void;
  getSyncSnapshot(): CollaborationSyncSnapshot;
  subscribeSync(listener: () => void): () => void;
  getPresenceSnapshot(): CollaborationPresence[];
  subscribePresence(listener: () => void): () => void;
  getPresencePreviewSnapshot(): PresencePreviewSnapshot;
  subscribePresencePreview(listener: () => void): () => void;
  connect(): Promise<void>;
  /**
   * Tell providers that IndexedDB restored a branch that never received a
   * remote durable acknowledgement. Providers that already queue the restored
   * update during document hydration may implement this as a no-op.
   */
  markLocalRecoveryPending?(conflict?: NativeRecoveryConflict, ancestry?: LocalRecoveryAncestry): void;
  /** A clean restored cache carries the exact room anchor it was saved at.
   * Edits made before the first handshake are admitted against it. */
  restoreDurableAnchor?(anchor: DurableRoomAnchor): void;
  /** Reads the current canonical room with its exact anchor, without applying
   * it to the (possibly quarantined) local document. */
  readRecoveryCurrent?(signal?: AbortSignal): Promise<RecoveryCurrent>;
  /** Takes the room's version in and sends the draft on from it. False when
   * that room is not the one the draft came from. */
  settleConflict?(current: RecoveryCurrent): boolean;
  retry(): Promise<void>;
  disconnect(): void;
  destroy(): void;
  setPresence(fields: Omit<CollaborationPresence, "clientId">): void;
  transact(regionId: string, change: () => void): void;
  acquireInteractionLease?(
    lease: Omit<CollaborationInteractionLease, "owner">,
    signal?: AbortSignal,
  ): Promise<CollaborationLeaseResult>;
  renewInteractionLease?(leaseId: string, expiresAt: number): void;
  releaseInteractionLease?(
    leaseId: string,
    reason?: CollaborationLeaseRelease["reason"],
  ): void;
  subscribeLeaseReleases?(
    listener: (event: CollaborationLeaseRelease) => void,
  ): () => void;
  acquireStructuralClaim?(
    claim: Omit<CollaborationStructuralClaim, "owner" | "state">,
    signal?: AbortSignal,
  ): Promise<CollaborationStructuralClaim>;
  releaseStructuralClaim?(claimId: string): void;
  subscribeClaimReleases?(
    listener: (event: CollaborationClaimRelease) => void,
  ): () => void;
  /**
   * Consume a delta the server already admitted (history restore) as a
   * gateway frame: never re-sent as a local authored write. Inline bytes are
   * applied only when they match the receipt digest. Other encodings apply
   * the gateway's durable canonical state, and reject unless it covers the
   * receipt's room sequence. Every encoding asks the gateway to merge its
   * canonical room into the live document for other peers.
   */
  consumeAdmittedUpdate?(
    admitted: AdmittedUpdateDescriptor,
    receipt: AdmittedUpdateReceipt,
    confirmationId: string,
  ): Promise<void>;
  /** Ask the gateway for what the server saved into this room (a file taken in). */
  refreshRoom?(): void;
  flush(): Promise<void>;
};

/** Mirrors the receipt descriptor returned by atomic server admission. */
export type AdmittedUpdateReceipt = { roomId: string; sequence: number; updateDigest: string };

export type AdmittedUpdateDescriptor =
  | { encoding: "inline"; updateBase64: string }
  | { encoding: "payload"; payloadRef: string; digest: string; byteLength: number }
  | { encoding: "replay"; roomId: string; throughSequence: number };
