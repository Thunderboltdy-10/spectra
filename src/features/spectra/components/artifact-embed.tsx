"use client";

import { useEmbedFromDevice } from "./use-embed-from-device";
import { ArrowUpRight, Check, RotateCw, AlertCircle, FileQuestion, LockKeyhole, Maximize2, Minimize2, Pencil, Pin, Layers, Plus, Radio, Send, X } from "@/components/icons/glyph-icons";
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { motion } from "framer-motion";
import type { SpectraArtifactEmbed } from "../data/api";
import { presentWork } from "../artifacts/presentation";
import { workCardStyle } from "./work-card";
import { useSpectraMotion } from "../motion/motion-level";
import { transitionFor } from "../motion/grammar";
import { RetainedPinRecovery } from "./retained-pin-recovery";
import { shouldMountArtifactEmbedRuntime } from "./artifact-embed-runtime";
import { EmbedFace } from "./artifact-embed-faces";
import { useEmbedContent } from "./use-embed-content";
import { embedSections, embedShown, embedSize, sheetGraph, shownSections, type EmbedShown, type EmbedSize } from "../../../../shared/embed-sections";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { embeddedFileKind } from "../files/file-kind";
import type { WorkRegion } from "../anchors/locate";
import { EmbedResize } from "./embed-resize";
import { KeptOnComputer } from "./embed-kept-on-computer";
import { EmbedShowChooser, hasChoice } from "./embed-show-chooser";
import { GhostLines } from "@/components/ui/skeleton";
import { OverflowMenu, type OverflowItem } from "@/components/ui/dropdown-menu";
import { useStudioContextItems, type StudioMenuItem } from "./studio-context-menu";

/*
 * An embedded work is one quiet frame around the work itself (EDITORS.md,
 * "Embeds"): a bar with its kind's icon and its name, and its face, which is the
 * work and works where it sits (artifact-embed-faces).
 * A click on the face opens the work beside the page, a double-click edits it
 * in place where the type allows (EDITORS.md, "Embeds"). The card's own
 * controls stay quiet until the reader comes near it.
 */

/** The key an embed's preview and its editor share, so one grows out of the other and folds back into it. */
export function embedLifeKey(embedId: string) {
  return `embed:${embedId}`;
}

/** What a press inside a preview uses itself: it neither opens nor edits the work. */
const PREVIEW_CONTROLS =
  "button, a, input, select, textarea, label, summary, iframe, [role='button'], [role='checkbox'], [role='radio'], [role='tab'], [contenteditable='true']";
/** How long a click waits to see if it is the first of a double-click (which edits instead of opening). */
const DOUBLE_CLICK_MS = 260;

/** Whether a press was on something inside an embed that uses it, rather than on the embed as a thing. */
export function pressedControl(event: ReactMouseEvent) {
  return event.target instanceof Element && Boolean(event.target.closest(PREVIEW_CONTROLS));
}

type EmbedAction =
  | "open" | "edit" | "expand" | "compact" | "live" | "pin" | "another" | "unstack" | "remove"
  | "show" | "unsize";

/** What keeps its shape as it is made larger or smaller: a picture, a slide, a graph, a board. */
function keepsShape(type: string, shown: EmbedShown, file: ReturnType<typeof embeddedFileKind>) {
  return type === "presentation" || type === "whiteboard" || Boolean(shown.chart) || (type === "resource" && (file === "image" || file === "pdf"));
}

/** The place inside the work an embed shows, so opening it lands there. */
function regionShown(type: string, content: unknown, shown: EmbedShown, at: string | undefined): WorkRegion | undefined {
  if (type === "resource") return undefined;
  if (shown.range) return { id: shown.range, label: shown.range };
  if (shown.chart) {
    const graph = sheetGraph(content, shown.chart);
    return graph ? { id: graph.id, label: graph.name } : undefined;
  }
  const id = shown.sections[0] ?? at;
  if (!id) return undefined;
  const name = embedSections(type, content).find((section) => section.id === id)?.name;
  return { id, ...(name ? { label: name } : {}) };
}

type Status = { icon: typeof Send; title: string; detail: string };

/** Why an embed cannot show its work, in the reader's words, or nothing when it can. */
function statusOf(embed: SpectraArtifactEmbed): Status | null {
  switch (embed.state) {
    case "no_access":
      return embed.accessRequest
        ? { icon: Send, title: "Access requested", detail: "Its owner decides. It appears here as soon as they say yes." }
        : { icon: LockKeyhole, title: "You can't open this yet", detail: "It belongs to someone who hasn't shared it with you, so nothing of it shows here." };
    case "deleted":
      return { icon: AlertCircle, title: "This artifact was deleted", detail: "The page around it is unchanged." };
    case "version_unavailable":
      return embed.placementRefreshKey
        ? { icon: AlertCircle, title: "The saved version needs checking", detail: "It shows again once it matches the page around it." }
        : { icon: AlertCircle, title: "The saved version is missing", detail: "Follow the live artifact instead, or remove it." };
    case "removed":
      return { icon: X, title: "No longer linked", detail: "This spot is no longer connected to its artifact. You can delete it from the page." };
    default:
      return null;
  }
}

function EmbedStatus({
  embed,
  status,
  busy,
  onRetry,
  onRequestAccess,
  onCancelAccessRequest,
  onUseLiveVersion,
}: {
  embed: SpectraArtifactEmbed;
  status: Status;
  busy: boolean;
  onRetry?: () => void;
  onRequestAccess?: () => void;
  onCancelAccessRequest?: (requestId: string) => void;
  onUseLiveVersion?: () => void;
}) {
  const StatusIcon = status.icon;
  return (
    <section className="work-embed-status">
      <StatusIcon className="size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <strong>{status.title}</strong>
        <p>{status.detail}</p>
        {embed.state === "version_unavailable" && embed.placementRefreshKey ? (
          <RetainedPinRecovery embedId={embed.embedId} refreshKey={embed.placementRefreshKey} />
        ) : null}
      </div>
      <div className="work-embed-status-actions">
        {embed.state === "no_access" && embed.canRequestAccess && onRequestAccess ? (
          <button type="button" disabled={busy} onClick={onRequestAccess} data-primary="">
            <Send className="size-3" />
            Request access
          </button>
        ) : null}
        {embed.state === "no_access" && embed.accessRequest && onCancelAccessRequest ? (
          <button type="button" disabled={busy} onClick={() => onCancelAccessRequest(embed.accessRequest!.requestId)}>
            Cancel request
          </button>
        ) : null}
        {embed.state === "version_unavailable" && !embed.sourceUnavailable && embed.canConfigure && onUseLiveVersion ? (
          <button type="button" disabled={busy} onClick={onUseLiveVersion} data-primary="">
            Follow the live artifact
          </button>
        ) : null}
        {onRetry && !embed.placementRefreshKey ? (
          <button type="button" disabled={busy} onClick={onRetry} aria-label="Retry embed" title="Try again">
            <RotateCw className="size-3.5" />
          </button>
        ) : null}
      </div>
    </section>
  );
}

export function ArtifactEmbed({
  embed: reference,
  busy = false,
  onOpenSource,
  onRetry,
  onModeChange,
  onResize,
  onRequestAccess,
  onCancelAccessRequest,
  onUseLiveVersion,
  onPinVersion,
  onEdit,
  editor,
  onDoneEditing,
  onRemove,
  tabs,
  onStackAnother,
  onUnstack,
  onShow,
  seamless = false,
  boxed = false,
  held = false,
}: {
  embed: SpectraArtifactEmbed;
  busy?: boolean;
  /** Opens the work, at the part shown here. */
  onOpenSource?: (artifactId: string, region?: WorkRegion) => void;
  onRetry?: () => void;
  onModeChange?: (mode: "compact" | "expanded") => void;
  /** It was dragged to this size; nothing in it gives it its own size again. */
  onResize?: (size: EmbedSize) => void;
  onRequestAccess?: () => void;
  onCancelAccessRequest?: (requestId: string) => void;
  /** Back to the live work: offered for a pinned version too, which only reads. */
  onUseLiveVersion?: () => void;
  /** Hold this embed at the work's latest saved version. */
  onPinVersion?: () => void;
  /** The work can be edited here: a double-click on the preview, or Edit here. */
  onEdit?: () => void;
  /** The work's editor, shown in place of the preview while it is edited here. */
  editor?: ReactNode;
  onDoneEditing?: () => void;
  onRemove?: () => void;
  /** A stacked card's tabs, one per work, in place of this work's own tab. */
  tabs?: ReactNode;
  /** Lay another work on this card as a tab. */
  onStackAnother?: () => void;
  /** Take this work off a stacked card, onto one of its own. */
  onUnstack?: () => void;
  /** Change which of the work's parts this place shows. */
  onShow?: (shown: EmbedShown) => void;
  /** In running text a visualisation is part of the page: no card around it. */
  seamless?: boolean;
  /** Its place has a size, and it fills that. */
  boxed?: boolean;
  /** Its place isn't chosen: a press is for the place, to choose or move it. */
  held?: boolean;
}) {
  const { embed, reading: readingDevice, retry: retryDevice } = useEmbedFromDevice(reference);
  const rootRef = useRef<HTMLElement | null>(null);
  const faceRef = useRef<HTMLDivElement | null>(null);
  // Right-clicking a reference offers what its own menu does.
  const menuItems = useRef<StudioMenuItem[]>([]);
  useStudioContextItems(({ target }) => {
    const place = target.closest("[data-reference-id]");
    if (place?.getAttribute("data-reference-id") !== embed.embedId) return null;
    return [menuItems.current];
  });
  const openTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(openTimer.current), []);
  const isCode = embed.source?.blueprintKey === "code";
  const [nearViewport, setNearViewport] = useState(
    () => typeof window !== "undefined" && !("IntersectionObserver" in window),
  );
  // Once a code runtime has come on screen it stays mounted (see
  // shouldMountArtifactEmbedRuntime): no reload on scroll or alt-tab.
  const [runtimeMounted, setRuntimeMounted] = useState(false);
  /** The size while it is being dragged. */
  const [dragged, setDragged] = useState<EmbedSize | null>(null);
  const [choosing, setChoosing] = useState(false);
  /** The part on show where they are stepped through. */
  const [at, setAt] = useState<string>();
  const motionLevel = useSpectraMotion();

  // A visualisation waits until it nears the viewport for its first run, and a
  // long document until then to be read.
  const waits = isCode || embed.source?.blueprintKey === "document";
  useEffect(() => {
    if (!waits || runtimeMounted) return;
    const element = rootRef.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      setNearViewport(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setNearViewport(Boolean(entry?.isIntersecting)),
      { rootMargin: "640px 0px", threshold: 0.01 },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [embed.embedId, waits, runtimeMounted]);

  useEffect(() => {
    if (waits && nearViewport && !runtimeMounted) setRuntimeMounted(true);
  }, [nearViewport, runtimeMounted, waits]);

  const content = useEmbedContent(embed, nearViewport || runtimeMounted);
  const sections = useMemo(
    () => (embed.state === "ready" ? embedSections(embed.source?.blueprintKey ?? "", content) : []),
    [content, embed.source?.blueprintKey, embed.state],
  );

  const status = statusOf(embed);
  if (status) {
    // What can still be done to a card that cannot show its work: take it off
    // the page, or off its stack; a stacked card keeps its tabs to turn away.
    const statusActions: OverflowItem<"unstack" | "remove">[] = [
      ...(onUnstack ? [{ key: "unstack" as const, label: "Give it a card of its own", icon: ArrowUpRight }] : []),
      ...(onRemove ? [{ key: "remove" as const, label: "Remove from page", icon: X }] : []),
    ];
    const body = (
      <EmbedStatus
        embed={embed}
        status={status}
        busy={busy}
        onRetry={onRetry}
        onRequestAccess={onRequestAccess}
        onCancelAccessRequest={onCancelAccessRequest}
        onUseLiveVersion={onUseLiveVersion}
      />
    );
    if (!tabs && !statusActions.length) return body;
    return (
      <section data-reference-id={embed.embedId} className="work-embed" data-mode={embed.mode}>
        <div className="work-embed-top">
          {tabs ?? <span />}
          {statusActions.length ? (
            <div className="work-embed-more">
              <OverflowMenu<"unstack" | "remove">
                label="Options for this embed"
                size={28}
                items={statusActions}
                onSelect={(action) => (action === "unstack" ? onUnstack?.() : onRemove?.())}
                triggerClassName="work-embed-more-trigger"
                modal={false}
              />
            </div>
          ) : null}
        </div>
        {body}
      </section>
    );
  }

  const source = embed.source;
  const meta = source ? presentWork(source.blueprintKey, source.title, source.nativeFormat) : null;
  if (!source || !meta) return null;
  const Icon = meta.icon ?? FileQuestion;
  const sourceId = source.artifactId;
  const pinned = embed.versionPolicy === "pinned";
  const expanded = embed.mode === "expanded";
  const interaction = embed.effectiveInteraction ?? embed.interaction;
  const referenceState = [
    expanded ? "Expanded" : "Compact",
    pinned ? "a saved version" : "live",
    embed.sourceUnavailable ? "unavailable" : undefined,
    interaction === "read" ? "read only" : interaction === "interact" ? "usable here" : interaction === "edit" ? "editable here" : undefined,
  ]
    .filter(Boolean)
    .join(", ");

  const type = source.blueprintKey;
  const shown = embedShown(embed.displayPreferences);
  const open = onOpenSource ? () => onOpenSource(sourceId, regionShown(type, content, shown, at)) : undefined;

  const openFromPreview = (event: ReactMouseEvent) => {
    // In a box, a press chooses or moves the box; its name and its menu open the work.
    if (!open || boxed || pressedControl(event)) return;
    window.clearTimeout(openTimer.current);
    if (!onEdit) return open();
    openTimer.current = window.setTimeout(open, DOUBLE_CLICK_MS);
  };
  const editFromPreview = (event: ReactMouseEvent) => {
    if (!onEdit || pressedControl(event)) return;
    window.clearTimeout(openTimer.current);
    onEdit();
  };

  const drawn = shownSections(sections, shown);
  const show = shown.show === "section" && !drawn.step ? "section" : shown.show === "all" ? "all" : "one";
  const size = boxed ? {} : embedSize(embed.displayPreferences);
  const file = type === "resource" ? embeddedFileKind(source.title, source.nativeFormat) : null;

  const embedActions: OverflowItem<EmbedAction>[] = [
    ...(onOpenSource ? [{ key: "open" as const, label: "Open", icon: ArrowUpRight }] : []),
    ...(onEdit ? [{ key: "edit" as const, label: "Edit here", icon: Pencil, hint: "Double-click" }] : []),
    ...(onShow && hasChoice(source) && !embed.keptOn ? [{ key: "show" as const, label: "Choose what shows here", icon: Layers }] : []),
    ...(onResize && (size.width || size.height) ? [{ key: "unsize" as const, label: "Back to its own size", icon: Minimize2 }] : []),
    // Something with a size of its own, or that shows whole anyway, has no more or less to it.
    ...(onModeChange && !boxed && !size.height && !shown.chart && !shown.range && type !== "presentation" && type !== "code"
      ? [expanded
          ? { key: "compact" as const, label: "Show less", icon: Minimize2 }
          : { key: "expand" as const, label: "Show more", icon: Maximize2 }]
      : []),
    ...(embed.canConfigure && pinned && onUseLiveVersion
      ? [{ key: "live" as const, label: "Follow the live artifact", icon: Radio }]
      : []),
    ...(embed.canConfigure && !pinned && onPinVersion
      ? [{ key: "pin" as const, label: "Keep this version", icon: Pin }]
      : []),
    ...(onStackAnother ? [{ key: "another" as const, label: "Add another artifact here", icon: Plus }] : []),
    ...(onUnstack ? [{ key: "unstack" as const, label: "Give it a card of its own", icon: ArrowUpRight }] : []),
    ...(onRemove ? [{ key: "remove" as const, label: "Remove from page", icon: X }] : []),
  ].map((item) => ({ ...item, disabled: busy && item.key !== "open" }));
  const runAction = (action: EmbedAction) => {
    if (action === "open") open?.();
    else if (action === "edit") onEdit?.();
    else if (action === "expand") onModeChange?.("expanded");
    else if (action === "compact") onModeChange?.("compact");
    else if (action === "live") onUseLiveVersion?.();
    else if (action === "pin") onPinVersion?.();
    else if (action === "another") onStackAnother?.();
    else if (action === "show") setChoosing(true);
    else if (action === "unsize") onResize?.({});
    else if (action === "unstack") onUnstack?.();
    else onRemove?.();
  };
  menuItems.current = embedActions.map((item) => ({
    key: `embed-${item.key}`,
    label: item.label,
    icon: typeof item.icon === "string" ? undefined : item.icon,
    hint: item.hint,
    disabled: item.disabled,
    onSelect: () => runAction(item.key),
  }));

  // Seamless: what was put on the page as data (a visualisation, a picture or
  // file, a graph, some cells, one slide) stands in the text by itself, its name
  // and menu out of the way until the reader comes near. A stack, an editor and
  // a saved version keep their bar, which says what they are.
  const asData = isCode || type === "resource" && (file === "image" || file === "pdf") || Boolean(shown.chart || shown.range) || (type === "presentation" && show === "section");
  const bare = seamless && asData && !tabs && !editor && !pinned && !embed.sourceUnavailable && !embed.keptOn;
  const now = dragged ?? size;
  const height = editor ? undefined : now.height;

  return (
    <section
      ref={rootRef}
      data-reference-id={embed.embedId}
      data-embed-editing={editor ? "true" : undefined}
      data-mode={embed.mode}
      data-work-card={source.blueprintKey}
      data-show={sections.length ? show : undefined}
      data-seamless={bare || undefined}
      className="work-embed"
      data-boxed={boxed || undefined}
      data-sized={(!editor && (now.width || now.height)) ? "" : undefined}
      data-dragged={dragged ? "" : undefined}
      style={{ ...workCardStyle(source.blueprintKey, null, source.title, source.nativeFormat), width: editor ? undefined : now.width }}
    >
      <div className="work-embed-top">
      {/* The bar names the work; its kind is in the icon and its hue.
          A stacked card has a tab for each of its works instead. */}
      {tabs ?? (
      <span className="work-card-tab work-embed-tab">
        <Icon className="size-3.5" aria-hidden />
        <span className="sr-only">{meta.label}: </span>
        {onOpenSource ? (
          <button type="button" tabIndex={-1} onClick={open} className="work-embed-title">
            {source.title}
          </button>
        ) : (
          <span className="work-embed-title">{source.title}</span>
        )}
        <span className="sr-only">, {referenceState}</span>
        {pinned ? (
          <span className="work-embed-tab-note" title="This shows a saved version. It stays as it is when the artifact changes.">
            <Pin className="size-3" aria-hidden />
            Saved version
          </span>
        ) : null}
        {embed.sourceUnavailable ? (
          <span className="work-embed-tab-note" data-warning="">
            <AlertCircle className="size-3" aria-hidden />
            Unavailable
          </span>
        ) : null}
      </span>
      )}
      {/* Everything the reader can do to the embed itself waits in one menu at
          the end of the bar, so the face holds only the work. */}
      <div className="work-embed-more">
        {editor && onDoneEditing ? (
          <button type="button" onClick={onDoneEditing} title="Stop editing here (Esc)" className="work-embed-done">
            <Check className="size-3.5" />
            Done
          </button>
        ) : (
          <OverflowMenu<EmbedAction>
            label={`Options for ${source.title}`}
            size={28}
            items={embedActions}
            onSelect={runAction}
            triggerClassName="work-embed-more-trigger"
            modal={false}
          />
        )}
      </div>
      </div>
      <div
        ref={faceRef}
        className="work-card-face work-embed-face"
        style={height ? { height } : undefined}
      >
        {editor ?? (
          <motion.div
            key={embed.mode}
            // The editor grows out of this preview and folds back into it.
            data-life-key={embedLifeKey(embed.embedId)}
            data-life-launch=""
            data-embed-preview=""
            data-opens={onOpenSource && !boxed ? "true" : undefined}
            inert={held || undefined}
            onClick={openFromPreview}
            onDoubleClick={editFromPreview}
            initial={motionLevel.disabled ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={
              motionLevel.disabled
                ? undefined
                : {
                    ...transitionFor("reveal", motionLevel.level),
                    // Geometry settles first, then the content declares itself.
                    delay: motionLevel.reduced ? 0 : 0.09,
                  }
            }
            className="work-embed-body"
          >
            {embed.keptOn ? (
              <KeptOnComputer kind={meta.label} kept={embed.keptOn} onRetry={retryDevice} onOpen={open} />
            ) : readingDevice ? (
              <GhostLines className="work-embed-waiting" />
            ) : shouldMountArtifactEmbedRuntime({ sourceType: source.blueprintKey, nearViewport, mounted: runtimeMounted }) ? (
              <EmbedFace embed={embed} content={content} onPart={setAt} fill={boxed} />
            ) : (
              <div className="work-embed-waiting" aria-hidden />
            )}
          </motion.div>
        )}
      </div>
      {onResize && !editor && !busy && !embed.keptOn ? (
        <EmbedResize frame={rootRef} face={faceRef} shaped={keepsShape(type, shown, file)} onDrag={setDragged} onResize={onResize} />
      ) : null}
      {onShow ? (
        <Dialog open={choosing} onOpenChange={setChoosing}>
          <DialogContent className="embed-show-dialog">
            <DialogTitle className="sr-only">Choose what shows here</DialogTitle>
            <DialogDescription className="sr-only">Pick the part of {source.title} this place shows.</DialogDescription>
            <EmbedShowChooser
              work={{ _id: sourceId, blueprintKey: type, title: source.title, updatedAt: source.updatedAt ?? 0, nativeFormat: source.nativeFormat }}
              initial={shown}
              action="Show this"
              onEmbed={(next) => {
                setChoosing(false);
                onShow(next);
              }}
            />
          </DialogContent>
        </Dialog>
      ) : null}
    </section>
  );
}
