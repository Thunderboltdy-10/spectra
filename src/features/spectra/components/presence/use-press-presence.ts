"use client";

import { useEffect, type RefObject } from "react";
import { idleState, type ActorIdentity, type InteractionState } from "../../collaboration/interaction-model";
import { TARGET_ATTRIBUTE } from "../../collaboration/interaction-geometry";
import { handIsActing } from "../../hand/acting";

/** As long as a press is to be seen before the cursor goes back to where they were. */
const PRESS_MS = 900;

/** Says which of the editor's own buttons and tabs this person presses, so the others here see their cursor press it. */
export function usePressPresence(
  studioRef: RefObject<HTMLElement | null>,
  { actor, artifactId, publish, enabled }: { actor: ActorIdentity | null; artifactId: string; publish: (state: InteractionState | null) => void; enabled: boolean },
) {
  useEffect(() => {
    const studio = studioRef.current;
    if (!studio || !actor || !enabled) return;
    let timer = 0;
    const onClick = (event: MouseEvent) => {
      if (handIsActing() || !(event.target instanceof Element)) return;
      const control = event.target.closest<HTMLElement>("button, [role='tab'], [role='button']");
      // What has a place of its own in the work says so itself (use-interaction-presence.ts).
      if (!control || !studio.contains(control) || control.closest(`[${TARGET_ATTRIBUTE}], .ProseMirror, [data-spectra-follow-control]`)) return;
      const press = (control.getAttribute("aria-label") || control.textContent || control.title).replace(/\s+/g, " ").trim();
      if (!press || press.length > 60) return;
      publish({ v: 2, actor, act: { kind: "press" }, press, lifecycle: "active", target: { artifactId, path: "/", primitive: "button" }, at: Date.now() });
      window.clearTimeout(timer);
      timer = window.setTimeout(() => publish(idleState(actor)), PRESS_MS);
    };
    studio.addEventListener("click", onClick, true);
    return () => {
      window.clearTimeout(timer);
      studio.removeEventListener("click", onClick, true);
    };
  }, [actor, artifactId, enabled, publish, studioRef]);
}
