"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/*
 * Keeping the newest words in view while a reply is written.
 *
 * It follows until the person moves up, by any means and by any distance, and
 * starts again when they come back to the end. Deciding by direction, rather
 * than by how far from the end they are, is what lets go at the first notch of
 * the wheel instead of pulling the page back down under it.
 */

const AT_END = 40;
const UP_KEYS = new Set(["PageUp", "Home", "ArrowUp"]);

export function useFollowLatest(
  scrollRef: RefObject<HTMLElement | null>,
  contentRef: RefObject<HTMLElement | null>,
  { resetKey, paused }: { resetKey: unknown; paused: boolean },
) {
  const [following, setFollowing] = useState(true);
  const on = useRef(true);
  const still = useRef(paused);
  still.current = paused;

  const follow = useCallback((next: boolean) => {
    on.current = next;
    setFollowing(next);
  }, []);

  const toEnd = useCallback(() => {
    const box = scrollRef.current;
    if (box && on.current && !still.current) box.scrollTop = box.scrollHeight;
  }, [scrollRef]);

  useLayoutEffect(() => {
    follow(true);
    toEnd();
  }, [follow, paused, resetKey, toEnd]);

  useEffect(() => {
    const box = scrollRef.current;
    const content = contentRef.current;
    if (!box || !content) return;
    const observer = new ResizeObserver(toEnd);
    observer.observe(content);
    observer.observe(box);
    return () => observer.disconnect();
  }, [contentRef, resetKey, scrollRef, toEnd]);

  useEffect(() => {
    const box = scrollRef.current;
    if (!box) return;
    let lastTop = box.scrollTop;
    let lastHeight = box.scrollHeight;
    let touchY = 0;
    const away = () => {
      if (on.current && box.scrollTop > 0) follow(false);
    };
    const wheel = (event: WheelEvent) => {
      if (event.deltaY < 0 && !event.ctrlKey) away();
    };
    const touchStart = (event: TouchEvent) => {
      touchY = event.touches[0]?.clientY ?? 0;
    };
    const touchMove = (event: TouchEvent) => {
      const y = event.touches[0]?.clientY ?? touchY;
      if (y - touchY > 4) away();
      touchY = y;
    };
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (UP_KEYS.has(event.key) && !target?.closest("input, textarea, [contenteditable='true']")) away();
    };
    const scroll = () => {
      const { scrollTop, scrollHeight, clientHeight } = box;
      // Up without the words shrinking: the scrollbar, a search, a link.
      if (scrollTop < lastTop - 2 && scrollHeight >= lastHeight) {
        if (on.current && scrollHeight - scrollTop - clientHeight > 4) follow(false);
      } else if (!on.current && scrollTop > lastTop && scrollHeight - scrollTop - clientHeight <= AT_END) follow(true);
      lastTop = scrollTop;
      lastHeight = scrollHeight;
    };
    box.addEventListener("wheel", wheel, { passive: true });
    box.addEventListener("touchstart", touchStart, { passive: true });
    box.addEventListener("touchmove", touchMove, { passive: true });
    box.addEventListener("keydown", key);
    box.addEventListener("scroll", scroll, { passive: true });
    return () => {
      box.removeEventListener("wheel", wheel);
      box.removeEventListener("touchstart", touchStart);
      box.removeEventListener("touchmove", touchMove);
      box.removeEventListener("keydown", key);
      box.removeEventListener("scroll", scroll);
    };
  }, [follow, scrollRef]);

  const goToEnd = useCallback(() => {
    const box = scrollRef.current;
    follow(true);
    box?.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
  }, [follow, scrollRef]);

  return { following, goToEnd };
}
