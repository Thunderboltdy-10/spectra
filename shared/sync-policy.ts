export const SYNC_POLICY_SCOPE_PRECEDENCE = [
  "item",
  "folder",
  "workspace",
  "mount",
  "account",
] as const;

export type SyncPolicyScopeKind = (typeof SYNC_POLICY_SCOPE_PRECEDENCE)[number];
export type SyncPolicyPreset = "spectra" | "device" | "both" | "linked";
export type ContentDirection =
  | "local-to-spectra"
  | "spectra-to-local"
  | "bidirectional"
  | "manual";
export type DiscoveryMode = "auto" | "ask" | "explicit";
export type StructureMode =
  | "independent"
  | "mirror-to-disk"
  | "mirror-from-disk"
  | "mirror-both"
  | "ask";
export type CloudContentMode = "full" | "metadata-only" | "none";
export type SyncTiming = "continuous" | "on-save-open" | "manual";

export type SyncPolicyValues = {
  preset: SyncPolicyPreset;
  contentDirection: ContentDirection;
  discovery: DiscoveryMode;
  structure: StructureMode;
  cloudContent: CloudContentMode;
  localMirrorGrantId?: string;
  includeGlobs: string[];
  excludeGlobs: string[];
  timing: SyncTiming;
  protectedOriginal: boolean;
};

export type ScopedSyncPolicy = SyncPolicyValues & {
  scopeKind: SyncPolicyScopeKind;
  scopeId: string;
};

export type EffectiveSyncPolicy = SyncPolicyValues & {
  source:
    | { kind: SyncPolicyScopeKind; id: string }
    | { kind: "default"; id: "account" };
};

export const BRIDGE_EXCLUSION_CHOICES = [
  { id: "pdf", label: "PDFs", about: "PDF documents.", extensions: ["pdf"] },
  { id: "image", label: "Images", about: "PNG, JPEG and other image files.", extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg", "heic", "heif", "avif", "bmp", "tiff", "tif", "ico"] },
  { id: "video", label: "Videos", about: "MP4, MOV and other video files.", extensions: ["mp4", "mov", "avi", "mkv", "webm", "wmv"] },
  { id: "archive", label: "Archives", about: "ZIP, RAR and 7Z files.", extensions: ["zip", "rar", "7z", "tar", "gz"] },
  { id: "installer", label: "Installers", about: "EXE, MSI, DMG and PKG files.", extensions: ["exe", "msi", "dmg", "pkg", "iso"] },
  { id: "audio", label: "Audio", about: "MP3, WAV and other audio files.", extensions: ["mp3", "wav", "m4a", "aac", "flac", "ogg", "opus", "wma", "aiff"] },
] as const;

export const bridgeExclusionGlobs = (extensions: readonly string[]) =>
  extensions.flatMap((extension) => [`*.${extension}`, `**/*.${extension}`]);

export type BridgeExclusionChoice = (typeof BRIDGE_EXCLUSION_CHOICES)[number]["id"];

/*
 * Folders without a stored choice keep skipping every kind, so nothing
 * changes under them silently. New folders get NEW_FOLDER_EXCLUDES
 * (sync-protocol.ts), which lets PDFs and images in; an older folder brings
 * them in from its Sync settings.
 */
const DEFAULT_EXCLUDE_GLOBS = BRIDGE_EXCLUSION_CHOICES.flatMap(({ extensions }) => bridgeExclusionGlobs(extensions));

const KNOWN_EXCLUDE_GLOBS = new Set(DEFAULT_EXCLUDE_GLOBS);

/** The kinds a folder's filters leave out, by Spectra's own choices. */
export function skippedKinds(globs: readonly string[]): BridgeExclusionChoice[] {
  const set = new Set(globs);
  return BRIDGE_EXCLUSION_CHOICES.filter(({ extensions }) => bridgeExclusionGlobs(extensions).some((glob) => set.has(glob))).map(({ id }) => id);
}

/** The filters without those kinds: they come in from now on. */
export function withKindsIn(globs: readonly string[], kinds: readonly BridgeExclusionChoice[]): string[] {
  const out = new Set(BRIDGE_EXCLUSION_CHOICES.filter(({ id }) => kinds.includes(id)).flatMap(({ extensions }) => bridgeExclusionGlobs(extensions)));
  return globs.filter((glob) => !out.has(glob));
}

/** Which of Spectra's kinds a file is, by its name. */
export function kindOfPath(path: string): BridgeExclusionChoice | null {
  const extension = path.split(".").pop()?.toLowerCase() ?? "";
  return BRIDGE_EXCLUSION_CHOICES.find(({ extensions }) => (extensions as readonly string[]).includes(extension))?.id ?? null;
}

/**
 * How many filters the person wrote themselves. The cap of 100 is for those:
 * Spectra's own skip choices never count, so an older folder whose stored
 * defaults gained the newer ones can still be saved.
 */
export const ownGlobCount = (globs: readonly string[]) => globs.filter((glob) => !KNOWN_EXCLUDE_GLOBS.has(glob)).length;

export function addNewBridgeExclusionDefaults(globs: string[]) {
  const newChoices = BRIDGE_EXCLUSION_CHOICES.filter(({ id }) => id === "pdf" || id === "image" || id === "audio");
  return [...new Set([...globs, ...newChoices.flatMap(({ extensions }) => bridgeExclusionGlobs(extensions))])];
}

export const POLICY_PRESETS: Record<SyncPolicyPreset, SyncPolicyValues> = {
  spectra: {
    preset: "spectra",
    contentDirection: "manual",
    discovery: "explicit",
    structure: "independent",
    cloudContent: "full",
    includeGlobs: [],
    excludeGlobs: DEFAULT_EXCLUDE_GLOBS,
    timing: "continuous",
    protectedOriginal: false,
  },
  device: {
    preset: "device",
    contentDirection: "local-to-spectra",
    discovery: "auto",
    structure: "independent",
    cloudContent: "metadata-only",
    includeGlobs: [],
    excludeGlobs: DEFAULT_EXCLUDE_GLOBS,
    timing: "continuous",
    protectedOriginal: false,
  },
  both: {
    preset: "both",
    contentDirection: "bidirectional",
    discovery: "auto",
    structure: "independent",
    cloudContent: "full",
    includeGlobs: [],
    excludeGlobs: DEFAULT_EXCLUDE_GLOBS,
    timing: "continuous",
    protectedOriginal: false,
  },
  linked: {
    preset: "linked",
    contentDirection: "manual",
    discovery: "explicit",
    structure: "independent",
    cloudContent: "metadata-only",
    includeGlobs: [],
    excludeGlobs: DEFAULT_EXCLUDE_GLOBS,
    timing: "manual",
    protectedOriginal: true,
  },
};

export function resolveEffectivePolicy(
  scopes: Partial<Record<SyncPolicyScopeKind, string>>,
  policies: readonly ScopedSyncPolicy[],
): EffectiveSyncPolicy {
  for (const kind of SYNC_POLICY_SCOPE_PRECEDENCE) {
    const id = scopes[kind];
    if (!id) continue;
    const policy = policies.find(
      (candidate) => candidate.scopeKind === kind && candidate.scopeId === id,
    );
    if (!policy) continue;
    const { scopeKind, scopeId, ...values } = policy;
    return { ...values, source: { kind: scopeKind, id: scopeId } };
  }
  // With nothing chosen, files are normal files: an edit on either side reaches the other.
  return {
    ...POLICY_PRESETS.both,
    source: { kind: "default", id: "account" },
  };
}

/**
 * A folder whose folders and deletes sync (`bridgeMounts.syncDeletes`) follows moves too, unless a rule of its own
 * says otherwise. Worked out when read, so a later choice for every folder still reaches this one.
 */
export function withFolderSync(policy: EffectiveSyncPolicy, mount: { syncDeletes?: boolean } | null | undefined): EffectiveSyncPolicy {
  if (!mount?.syncDeletes || policy.structure !== "independent") return policy;
  if (policy.source.kind !== "default" && policy.source.kind !== "account") return policy;
  const neverWritten = policy.protectedOriginal || policy.contentDirection === "local-to-spectra";
  return { ...policy, structure: neverWritten ? "mirror-from-disk" : "mirror-both" };
}

/** A choice never to write to files on the computer is recorded under this key. */
export const NEVER_WRITES_KEY = "devices:native-writes:never:";

/**
 * A stored policy that only says "nothing chosen" the way it used to be said.
 * Choosing which files come in, or what to skip, used to copy the old default
 * (edits stay in Spectra) into the account's policy with it, so a person who
 * never asked for that stopped having their files saved. Only "Never" asks for it.
 */
export function isUnchosenWriteback(policy: Pick<ScopedSyncPolicy, "scopeKind" | "preset" | "contentDirection" | "protectedOriginal">) {
  return (
    policy.scopeKind !== "item" &&
    policy.preset === "spectra" &&
    policy.contentDirection === "manual" &&
    !policy.protectedOriginal
  );
}

function globToRegExp(glob: string) {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "\u0000")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]")
    .replace(/\u0000/g, ".*");
  return new RegExp(`^${escaped}$`, "i");
}

export function policyIncludesPath(
  policy: Pick<SyncPolicyValues, "includeGlobs" | "excludeGlobs">,
  relativePath: string,
) {
  const normalized = relativePath.replaceAll("\\", "/").replace(/^\.\//, "");
  const included =
    policy.includeGlobs.length === 0 ||
    policy.includeGlobs.some((glob) => globToRegExp(glob).test(normalized));
  if (!included) return false;
  return !policy.excludeGlobs.some((glob) => globToRegExp(glob).test(normalized));
}

export type SyncTrigger = "watch" | "save" | "open" | "manual";

/** How long a write to a computer waits for "Sync now" under manual timing before it is offered again. */
export const HELD_WRITE_MS = 30 * 24 * 60 * 60_000;

export function policyAllowsTrigger(
  timing: SyncTiming,
  trigger: SyncTrigger,
) {
  if (timing === "continuous") return true;
  if (timing === "manual") return trigger === "manual";
  return trigger === "save" || trigger === "open" || trigger === "manual";
}

export function structurePropagates(
  mode: StructureMode,
  direction: "spectra-to-disk" | "disk-to-spectra",
) {
  if (mode === "mirror-both") return true;
  if (mode === "mirror-to-disk") return direction === "spectra-to-disk";
  if (mode === "mirror-from-disk") return direction === "disk-to-spectra";
  return false;
}

export type StructureDirection = "spectra-to-disk" | "disk-to-spectra";
export type StructureDecision = "ignore" | "propagate" | "ask";
export type StructureOperationKind = "move" | "rename" | "delete";
export type StructureRequestState =
  | "ignored"
  | "approval-required"
  | "pending";

/**
 * The one policy decision used by the tree, Bridge discovery, UI and tests.
 * `ask` is deliberately not treated as propagation: a durable decision must
 * be recorded before either side is changed.
 */
export function decideStructureOperation(
  mode: StructureMode,
  direction: StructureDirection,
): StructureDecision {
  if (mode === "ask") return "ask";
  return structurePropagates(mode, direction) ? "propagate" : "ignore";
}

/**
 * Physical deletion is always an explicit user decision, even when structure
 * mirroring is enabled. Move and rename can follow the selected policy.
 */
export function initialStructureRequestState(
  decision: StructureDecision,
  direction: StructureDirection,
  kind: StructureOperationKind,
): StructureRequestState {
  if (
    direction === "spectra-to-disk" &&
    kind === "delete" &&
    decision === "propagate"
  )
    return "approval-required";
  if (decision === "ask") return "approval-required";
  return decision === "propagate" ? "pending" : "ignored";
}

export type MissingResourceAction =
  | "keep-unavailable"
  | "restore-to-disk"
  | "ask";

/** The server-side decision for a file that vanished between mount scans. */
export function decideMissingResourceAction(
  mode: StructureMode,
  cloudPayloadAvailable: boolean,
): MissingResourceAction {
  if (mode === "mirror-to-disk" && cloudPayloadAvailable)
    return "restore-to-disk";
  if (mode === "ask") return "ask";
  return "keep-unavailable";
}

export function collisionSafeRelativePath(
  requestedPath: string,
  occupiedPaths: readonly string[],
) {
  const normalized = requestedPath.replaceAll("\\", "/");
  const occupied = new Set(
    occupiedPaths.map((path) => path.replaceAll("\\", "/").toLocaleLowerCase()),
  );
  if (!occupied.has(normalized.toLocaleLowerCase())) return normalized;
  const slash = normalized.lastIndexOf("/");
  const directory = slash >= 0 ? normalized.slice(0, slash + 1) : "";
  const fileName = slash >= 0 ? normalized.slice(slash + 1) : normalized;
  const dot = fileName.lastIndexOf(".");
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
  const extension = dot > 0 ? fileName.slice(dot) : "";
  for (let index = 2; index < 10_000; index += 1) {
    const candidate = `${directory}${stem} (Spectra ${index})${extension}`;
    if (!occupied.has(candidate.toLocaleLowerCase())) return candidate;
  }
  throw new Error("STRUCTURE_COLLISION_LIMIT");
}
