"use client";

import { onReturn } from "@/features/spectra/data/on-return";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  getSpectraNotificationCenter,
  markSpectraArtifactCommentNotificationsRead,
  markSpectraPlannerReminderNotificationsRead,
  markSpectraTimetableReminderNotificationsRead,
  type SpectraArtifactCommentNotification,
  type SpectraPlannerReminderNotification,
  type SpectraSchoolMessage,
  type SpectraShareInvitation,
  type SpectraSharingNotice,
  type SpectraSourceDeleteNotice,
  type SpectraTimetableReminderNotification,
} from "@/features/spectra/data/api";
import { spectraBus } from "@/features/spectra/events";
import { mutateAdministration } from "@/features/spectra/administration/api";
import { buildShellNotifications, feedbackMoved, type FeedbackUpdate, type ShellNotification } from "./shell-notifications";

// When each feedback report was last looked at, so a reply is unread once.
const FEEDBACK_SEEN = "spectra:feedback-seen:v1";

function readFeedbackSeen(): Record<string, number> {
  try {
    const stored = JSON.parse(window.localStorage.getItem(FEEDBACK_SEEN) ?? "{}") as unknown;
    return stored && typeof stored === "object" ? (stored as Record<string, number>) : {};
  } catch {
    return {};
  }
}

const RETURN_READ_EVERY_MS = 20_000;

const TONE: Record<ShellNotification["kind"], "needs" | "info"> = { share: "info", comment: "info", planner: "needs", timetable: "needs", message: "info", "source-delete": "info", sharing: "needs", feedback: "info" };

/**
 * The account's notifications: shares, comments, planner and timetable
 * reminders. Push events and focus cover the interactive path; the fallback
 * poll is sparse and never fetches in a hidden tab.
 */
export function useShellNotifications() {
  const [loading, setLoading] = useState(false);
  const [comments, setComments] = useState<SpectraArtifactCommentNotification[]>([]);
  const [planner, setPlanner] = useState<SpectraPlannerReminderNotification[]>([]);
  const [timetable, setTimetable] = useState<SpectraTimetableReminderNotification[]>([]);
  const [invitations, setInvitations] = useState<SpectraShareInvitation[]>([]);
  const [messages, setMessages] = useState<SpectraSchoolMessage[]>([]);
  const [sourceDeletes, setSourceDeletes] = useState<SpectraSourceDeleteNotice[]>([]);
  const [sharing, setSharing] = useState<SpectraSharingNotice[]>([]);
  const feedbackRows = useQuery(api.administration.myFeedback, {}) as FeedbackUpdate[] | undefined;
  const [feedbackSeen, setFeedbackSeen] = useState<Record<string, number>>({});
  useEffect(() => setFeedbackSeen(readFeedbackSeen()), []);
  const feedback = useMemo(() => (feedbackRows ?? []).filter(feedbackMoved), [feedbackRows]);
  const seeFeedback = useCallback((rows: FeedbackUpdate[]) => {
    if (!rows.length) return;
    const next = { ...readFeedbackSeen() };
    for (const row of rows) next[row.feedbackId] = row.updatedAt;
    try {
      window.localStorage.setItem(FEEDBACK_SEEN, JSON.stringify(next));
    } catch {
      // Blocked storage: it reads as seen until the page reloads.
    }
    setFeedbackSeen(next);
  }, []);
  // A reply that lands while Spectra is open reaches the user through the island.
  const knownFeedback = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!feedbackRows) return;
    const ids = feedback.map((row) => `${row.feedbackId}:${row.updatedAt}`);
    const before = knownFeedback.current;
    if (before) {
      for (const item of buildShellNotifications({ comments: [], planner: [], timetable: [], invitations: [], feedback, feedbackSeen: readFeedbackSeen() })) {
        if (!before.has(item.id) && !item.readAt) spectraBus.emit("island.notify", { id: item.id, title: item.title, detail: item.detail, tone: "info" });
      }
    }
    knownFeedback.current = new Set(ids);
  }, [feedback, feedbackRows]);
  const markSourceDeletesRead = useMutation(api.sourceDeletes.markRead);
  const restoreSourceDelete = useMutation(api.sourceDeletes.restore);
  // What the user already knew of; anything new after the first load reaches them through the island.
  const known = useRef<Set<string> | null>(null);

  const readAt = useRef(0);

  const refresh = useCallback(async () => {
    readAt.current = Date.now();
    setLoading(true);
    try {
      const center = await getSpectraNotificationCenter(false, 30);
      setComments(center.comments);
      setPlanner(center.planner);
      setTimetable(center.timetable);
      setInvitations(center.invitations);
      setMessages(center.messages ?? []);
      setSourceDeletes(center.sourceDeletes ?? []);
      setSharing(center.sharing ?? []);
      const fresh = buildShellNotifications(center);
      const before = known.current;
      if (before) {
        // Oldest first, so the newest is the one left showing.
        for (const item of [...fresh].reverse()) {
          if (before.has(item.id) || item.readAt) continue;
          spectraBus.emit("island.notify", { id: item.id, title: item.title, detail: item.detail, tone: TONE[item.kind] });
        }
      }
      known.current = new Set(fresh.map((item) => item.id));
    } catch {
      // Navigation stays fully usable when the notification service is unavailable.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 180_000);
    const refreshVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const offReturn = onReturn(() => {
      if (Date.now() - readAt.current > RETURN_READ_EVERY_MS) void refresh();
    });
    const removeChanged = spectraBus.on("notifications.changed", refreshVisible);
    return () => {
      window.clearInterval(interval);
      offReturn();
      removeChanged();
    };
  }, [refresh]);

  const items = useMemo(
    () => buildShellNotifications({ comments, planner, timetable, invitations, messages, sourceDeletes, sharing, feedback, feedbackSeen }),
    [comments, feedback, feedbackSeen, invitations, messages, planner, sharing, sourceDeletes, timetable],
  );
  // Pending share invitations are outstanding actions, not clearable unread
  // notifications: they stay listed with their Review link but never count.
  const unreadCount = items.filter((item) => !item.readAt && item.kind !== "share" && item.kind !== "sharing").length;

  const markAllRead = useCallback(async () => {
    const unread = <T extends { _id: string; readAt?: number }>(rows: T[]) => rows.filter((item) => !item.readAt).map((item) => item._id);
    const [commentIds, plannerIds, timetableIds] = [unread(comments), unread(planner), unread(timetable)];
    const messageIds = messages.filter((item) => !item.readAt).map((item) => item.deliveryId);
    const sourceDeleteIds = unread(sourceDeletes) as Id<"sourceDeletes">[];
    seeFeedback(feedback);
    await Promise.all([
      sourceDeleteIds.length ? markSourceDeletesRead({ ids: sourceDeleteIds }) : Promise.resolve(),
      messageIds.length ? mutateAdministration("markAnnouncementsRead", { deliveryIds: messageIds }) : Promise.resolve(),
      commentIds.length ? markSpectraArtifactCommentNotificationsRead(commentIds) : Promise.resolve(),
      plannerIds.length ? markSpectraPlannerReminderNotificationsRead(plannerIds) : Promise.resolve(),
      timetableIds.length ? markSpectraTimetableReminderNotificationsRead(timetableIds) : Promise.resolve(),
    ]);
    await refresh();
  }, [comments, feedback, markSourceDeletesRead, messages, planner, refresh, seeFeedback, sourceDeletes, timetable]);

  const markRead = useCallback(
    async (item: ShellNotification) => {
      if (item.readAt || item.kind === "share" || item.kind === "sharing") return;
      if (item.kind === "feedback") return seeFeedback(feedback.filter((row) => row.feedbackId === item.artifactId));
      if (item.kind === "message") await mutateAdministration("markAnnouncementRead", { deliveryId: item.id });
      else if (item.kind === "source-delete") await markSourceDeletesRead({ ids: [item.id as Id<"sourceDeletes">] });
      else if (item.kind === "comment") await markSpectraArtifactCommentNotificationsRead([item.id]);
      else if (item.kind === "planner") await markSpectraPlannerReminderNotificationsRead([item.id]);
      else await markSpectraTimetableReminderNotificationsRead([item.id]);
      await refresh();
    },
    [feedback, markSourceDeletesRead, refresh, seeFeedback],
  );

  /** Put back what a source deleted: in the Library, and on the computer it came from. */
  const restore = useCallback(
    async (item: ShellNotification) => {
      if (item.kind !== "source-delete") return;
      await restoreSourceDelete({ id: item.id as Id<"sourceDeletes"> });
      // The row shows "Restored" for a moment before it leaves the list.
      window.setTimeout(() => void refresh(), 1_400);
    },
    [refresh, restoreSourceDelete],
  );

  return { items, unreadCount, loading, refresh, markAllRead, markRead, restore };
}
