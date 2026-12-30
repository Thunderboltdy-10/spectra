"use client";

import { useEffect, useMemo } from "react";
import { useMutation } from "convex/react";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { threadHref } from "../chat/home-routes";
import { openThreadInSide } from "../components/side-open";
import { spectraBus } from "../events";
import { useSpectraRouter } from "../hooks/use-spectra-router";
import { useWorkUnit } from "./use-work-units";
import { workFailure } from "./work-unit-model";

export type WorkChatRef = { threadId: string; title: string };

/** The chat of the work in front, made if it has none yet, and followed when it is started afresh. */
export function useChatOfWork(workId: string | undefined): WorkChatRef | null {
  const chatOf = useMutation(api.workChats.open);
  const unit = useWorkUnit(workId);
  const threadId = unit?.mainThreadId ? String(unit.mainThreadId) : null;
  const missing = unit && !unit.mainThreadId ? String(unit.workUnitId) : null;
  useEffect(() => {
    // Without one the field starts an ordinary thread, so a failure here loses nothing.
    if (missing) void chatOf({ workUnitId: missing as Id<"workUnits"> }).catch(() => undefined);
  }, [chatOf, missing]);
  const title = unit?.title ?? "";
  return useMemo(() => (threadId ? { threadId, title } : null), [threadId, title]);
}

/** The one chat of a work (docs/product/WORK.md, "One chat"): found, opened beside the page, or asked something, from wherever the work is. */
export function useWorkChat() {
  const chatOf = useMutation(api.workChats.open);
  const renewChat = useMutation(api.workChats.renew);
  const bringBack = useMutation(api.workChats.bringBack);
  const router = useSpectraRouter();
  return useMemo(() => {
    const attempt = async <T,>(failed: string, act: () => Promise<T>): Promise<T | null> => {
      try {
        return await act();
      } catch (error) {
        toast.error(workFailure(error, failed));
        return null;
      }
    };
    const show = (threadId: string) => {
      if (!openThreadInSide({ _id: threadId })) router.push(threadHref(threadId));
    };
    const find = (workId: string): Promise<WorkChatRef | null> =>
      attempt("That work's chat did not open.", async () => {
        const { threadId, title } = await chatOf({ workUnitId: workId as Id<"workUnits"> });
        return { threadId: String(threadId), title };
      });
    return {
      find,
      show,
      open: async (workId: string) => {
        const chat = await find(workId);
        if (chat) show(chat.threadId);
        return chat;
      },
      /** Says something in it at once: a suggestion pressed is asked, not left in the field. */
      ask: async (workId: string, text: string) => {
        const chat = await find(workId);
        if (!chat) return null;
        show(chat.threadId);
        spectraBus.emit("island.compose", { text, send: true, thread: chat });
        return chat;
      },
      /** A fresh chat for the work; what was said stays with its earlier chats. */
      renew: async (workId: string) => {
        const fresh = await attempt("A fresh chat was not started.", () => renewChat({ workUnitId: workId as Id<"workUnits"> }));
        if (!fresh) return;
        spectraBus.emit("threads.changed", {});
        show(String(fresh.threadId));
        const before = fresh.before;
        if (before)
          toast.success("Started afresh. The chat before is with the earlier ones.", {
            action: { label: "Undo", onClick: () => void attempt("That chat did not come back.", () => bringBack({ threadId: before })).then((back) => back && (spectraBus.emit("threads.changed", {}), show(String(before)))) },
          });
      },
      bringBack: async (threadId: string) => {
        if (!(await attempt("That chat did not come back.", () => bringBack({ threadId: threadId as Id<"spectraThreads"> })))) return;
        spectraBus.emit("threads.changed", {});
        show(threadId);
      },
    };
  }, [bringBack, chatOf, renewChat, router]);
}
