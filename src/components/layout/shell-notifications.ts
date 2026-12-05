import { spectraBus } from "@/features/spectra/events";
import type {
  SpectraArtifactCommentNotification,
  SpectraPlannerReminderNotification,
  SpectraSchoolMessage,
  SpectraShareInvitation,
  SpectraSharingNotice,
  SpectraSourceDeleteNotice,
  SpectraTimetableReminderNotification,
} from "@/features/spectra/data/api";

export const SHARE_INVITATIONS_HREF = "/library?collection=invitations";
export const TRASH_HREF = "/library?collection=trash";

export type ShellNotification = {
  id: string;
  kind: "comment" | "planner" | "timetable" | "share" | "message" | "source-delete" | "sharing" | "feedback";
  artifactId: string;
  href?: string;
  title: string;
  detail: string;
  createdAt: number;
  readAt?: number;
  /** A message's own words, read in full when it is opened. */
  message?: SpectraSchoolMessage;
  /** It can be put back from the list itself. */
  restorable?: boolean;
};

/** One of the user's own feedback reports, once someone has acted on it. */
export type FeedbackUpdate = {
  feedbackId: string;
  subject: string;
  message: string;
  status: "new" | "triaged" | "in_progress" | "resolved" | "closed";
  responderScope?: "school" | "platform";
  response?: string;
  respondedAt?: number;
  createdAt: number;
  updatedAt: number;
};

const FEEDBACK_TITLE: Record<FeedbackUpdate["status"], string> = {
  new: "Your feedback arrived",
  triaged: "Your feedback was read",
  in_progress: "Your feedback is being worked on",
  resolved: "Your feedback was resolved",
  closed: "Your feedback was closed",
};

/** A report someone answered or moved along; untouched reports stay out. */
export function feedbackMoved(item: FeedbackUpdate) {
  return Boolean(item.response?.trim()) || item.status !== "new";
}

/** The reply, read as a letter: what was said back, then what the user wrote. */
function feedbackLetter(item: FeedbackUpdate): SpectraSchoolMessage {
  const from = item.responderScope === "school" ? "Your school" : "Spectra";
  const said = item.response?.trim();
  const status = FEEDBACK_TITLE[item.status].replace("Your feedback", "It");
  return {
    deliveryId: item.feedbackId,
    announcementId: item.feedbackId,
    title: item.subject,
    body: [said, `${status}.`, `You wrote:\n${item.message}`].filter(Boolean).join("\n\n"),
    status: "read",
    from,
    origin: item.responderScope === "school" ? "school" : "platform",
    personal: true,
    sentAt: item.respondedAt ?? item.updatedAt,
    createdAt: item.updatedAt,
  };
}

/** "28 December": the day Spectra's Trash lets something go. */
export function formatTrashDay(timestamp: number, locale?: string) {
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "long" }).format(timestamp);
}

/**
 * When a reminder is due, in the reader's own date and clock conventions.
 * `locale` is only for tests; the browser's language decides in the product.
 */
export function formatNotificationTime(timestamp: number, locale?: string) {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(timestamp);
}

/** Every notification source as one list, newest first. */
export function buildShellNotifications(
  sources: {
    comments: SpectraArtifactCommentNotification[];
    planner: SpectraPlannerReminderNotification[];
    timetable: SpectraTimetableReminderNotification[];
    invitations: SpectraShareInvitation[];
    messages?: SpectraSchoolMessage[];
    sourceDeletes?: SpectraSourceDeleteNotice[];
    sharing?: SpectraSharingNotice[];
    feedback?: FeedbackUpdate[];
    /** When each report was last looked at, by its id. */
    feedbackSeen?: Record<string, number>;
  },
  locale?: string,
): ShellNotification[] {
  return [
    ...sources.comments.map((item) => ({
      id: item._id,
      kind: "comment" as const,
      artifactId: item.artifactId,
      title:
        item.kind === "mention"
          ? `${item.author?.name ?? "Someone"} mentioned you`
          : item.kind === "reply"
            ? `${item.author?.name ?? "Someone"} replied`
            : `New comment from ${item.author?.name ?? "a collaborator"}`,
      detail: `${item.artifact.title} · ${item.comment.body}`,
      createdAt: item.createdAt,
      readAt: item.readAt,
    })),
    ...sources.planner.map((item) => ({
      id: item._id,
      kind: "planner" as const,
      artifactId: item.artifactId,
      title: item.taskTitle,
      detail: `Due ${formatNotificationTime(item.dueAt, locale)}`,
      createdAt: item.createdAt,
      readAt: item.readAt,
    })),
    ...sources.timetable.map((item) => ({
      id: item._id,
      kind: "timetable" as const,
      artifactId: item.artifactId,
      title: item.eventTitle,
      detail: `${item.artifactTitle} · ${formatNotificationTime(item.occurrenceStart, locale)}`,
      createdAt: item.createdAt,
      readAt: item.readAt,
    })),
    ...sources.invitations.map((item) => ({
      id: item.invitationId,
      kind: "share" as const,
      artifactId: item.resourceId,
      href: SHARE_INVITATIONS_HREF,
      title: `${item.inviter?.name ?? "A collaborator"} shared ${item.resource.title}`,
      detail: `${item.level === "modify" ? "Can modify" : "Read-only"} access · Review invitation`,
      createdAt: item.createdAt,
      readAt: undefined,
    })),
    ...(sources.messages ?? []).map((item) => ({
      id: item.deliveryId,
      kind: "message" as const,
      artifactId: item.announcementId,
      title: item.title,
      detail: item.author ? `From ${item.author}, ${item.from}` : `From ${item.from}`,
      createdAt: item.createdAt,
      readAt: item.readAt,
      message: item,
    })),
    ...(sources.sourceDeletes ?? []).map((item) => ({
      id: item._id,
      kind: "source-delete" as const,
      artifactId: item.workId,
      href: TRASH_HREF,
      title: `"${item.title}" was deleted ${item.place}`,
      detail: `It's in Spectra's Trash until ${formatTrashDay(item.until, locale)}`,
      createdAt: item.createdAt,
      readAt: item.readAt,
      restorable: true,
    })),
    // Copies and assignments settle when they are opened, so they never count as unread.
    ...(sources.sharing ?? []).map((item) => ({
      id: item.id,
      kind: "sharing" as const,
      artifactId: item.sentCopyId ?? item.assignmentId ?? item.id,
      href: item.sentCopyId ? `/shared/${item.sentCopyId}` : `/assignments/${item.assignmentId}`,
      title: item.title,
      detail: item.detail,
      createdAt: item.createdAt,
      readAt: undefined,
    })),
    ...(sources.feedback ?? []).filter(feedbackMoved).map((item) => ({
      // A later answer is a new notification, so the island tells of it too.
      id: `${item.feedbackId}:${item.updatedAt}`,
      kind: "feedback" as const,
      artifactId: item.feedbackId,
      title: item.response?.trim() ? `${item.responderScope === "school" ? "Your school" : "Spectra"} replied to your feedback` : FEEDBACK_TITLE[item.status],
      detail: item.subject,
      createdAt: item.respondedAt ?? item.updatedAt,
      readAt: (sources.feedbackSeen?.[item.feedbackId] ?? 0) >= item.updatedAt ? item.updatedAt : undefined,
      message: feedbackLetter(item),
    })),
  ].sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Open the pending share invitations. The Library listens for the event, so
 * Review works even when the invitations page is already the current URL and
 * navigating to it again would change nothing.
 */
export function reviewShareInvitations(router?: { push: (href: string) => void }) {
  spectraBus.emit("invitations.review", {});
  router?.push(SHARE_INVITATIONS_HREF);
}
