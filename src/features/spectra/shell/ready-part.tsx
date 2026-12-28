"use client";

import { lazy, Suspense, useEffect, useState, type ComponentType } from "react";
import { toast } from "@/components/ui/toast";

type Part<Props extends object> = ComponentType<Props> & {
  /** Reads the code now, so what is drawn later is drawn whole. Answers whether it came. */
  prepare: () => Promise<boolean>;
};

/**
 * A part of the page whose code is read apart, as next/dynamic does, but drawn
 * at once when that code is here already. React keeps the placeholder of a part
 * that waits for a moment (300 ms) each time, even for code that has arrived,
 * and an artifact opens through three of them, one inside the other.
 */
export function readyPart<Props extends object>(load: () => Promise<ComponentType<Props>>, Loading: ComponentType): Part<Props> {
  let ready: ComponentType<Props> | null = null;
  let reading: Promise<{ default: ComponentType<Props> }> | null = null;
  const read = () =>
    (reading ??= load().then(
      (part) => {
        ready = part;
        return { default: part };
      },
      (error: unknown) => {
        reading = null;
        throw error;
      },
    ));
  const Waiting = lazy(read) as unknown as ComponentType<Props>;
  function ReadyPart(props: Props) {
    // Chosen once: another component in its place would start what is open in it again.
    const [Ready] = useState(() => ready);
    if (Ready) return <Ready {...props} />;
    return (
      <Suspense fallback={<Loading />}>
        <Waiting {...props} />
      </Suspense>
    );
  }
  // A file that didn't come is asked for again when the part is drawn, which is where its failure shows.
  return Object.assign(ReadyPart, { prepare: () => read().then(() => true, () => false) });
}

/**
 * Whether a part that opens over the page can be drawn. Its code is read once
 * the page has settled, or at once when the part is asked for (`wanted`), so
 * the host draws nothing until then rather than a loader. Code that didn't
 * come is said, and asked for again the next time.
 */
export function usePartHere(part: { prepare: () => Promise<boolean> }, wanted: boolean) {
  const [here, setHere] = useState(false);
  useEffect(() => {
    if (here) return;
    if (!wanted) return whenSettled(() => void part.prepare().then(setHere));
    let asked = true;
    void part.prepare().then((came) => {
      setHere(came);
      if (!came && asked) toast.error("That couldn't open. Check your connection and try again.");
    });
    return () => {
      asked = false;
    };
  }, [here, part, wanted]);
  return here;
}

/** Runs readings one after another, each once the page is free: together they would hold a slow device still for half a second. */
export async function readInSteps(steps: ReadonlyArray<() => Promise<unknown>>) {
  for (const step of steps) {
    await step().catch(() => undefined);
    await new Promise<void>((resolve) => {
      if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(() => resolve(), { timeout: 1_000 });
      else setTimeout(resolve, 60);
    });
  }
}

/** Once the page has settled, reads what a person is likely to open next. Not on a connection that is short or saved. */
export function whenSettled(prepare: () => void) {
  const { saveData } = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection ?? {};
  if (saveData) return () => undefined;
  let idle = 0;
  const later = setTimeout(() => {
    if (typeof window.requestIdleCallback === "function") idle = window.requestIdleCallback(prepare, { timeout: 4_000 });
    else prepare();
  }, 1_200);
  return () => {
    clearTimeout(later);
    if (idle) window.cancelIdleCallback(idle);
  };
}
