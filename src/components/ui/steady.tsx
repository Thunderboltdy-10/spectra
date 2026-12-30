"use client";

import { memo, useLayoutEffect, useRef, useState, type ComponentType } from "react";

type Handler = (...args: unknown[]) => unknown;
const isHandler = (key: string, value: unknown): value is Handler => typeof value === "function" && /^(on|execute)[A-Z]/.test(key);

const isPlain = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype);

function sameParts(a: Record<string, unknown>, b: Record<string, unknown>, same: (a: unknown, b: unknown) => boolean): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => key in b && same(a[key], b[key]));
}

/** The same thing, or a list or object made again out of the same things. */
const sameGiven = (a: unknown, b: unknown): boolean =>
  Object.is(a, b) || (isPlain(a) && isPlain(b) && Array.isArray(a) === Array.isArray(b) && sameParts(a, b, Object.is));

/**
 * A large part of a page that draws again only when something it shows has
 * changed. Its host may draw as often as it likes: a handler written in place
 * (`onOpen={() => …}`) is new every time but means the same, so it doesn't
 * count, and the newest one is what a press runs. A list made again out of the
 * same things doesn't count either. Elements do: keep those with `useMemo`.
 */
export function steady<Props extends object>(Part: ComponentType<Props>): ComponentType<Props> {
  const Kept = memo(Part, (before, now) => sameParts(before as Record<string, unknown>, now as Record<string, unknown>, sameGiven)) as unknown as ComponentType<Record<string, unknown>>;
  function Steady(props: Props) {
    const latest = useRef(props as Record<string, unknown>);
    useLayoutEffect(() => {
      latest.current = props as Record<string, unknown>;
    });
    const [handlers] = useState(() => new Map<string, Handler>());
    const given: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(props)) {
      if (!isHandler(key, value)) {
        given[key] = value;
        continue;
      }
      let kept = handlers.get(key);
      if (!kept) {
        kept = (...args) => (latest.current[key] as Handler | undefined)?.(...args);
        handlers.set(key, kept);
      }
      given[key] = kept;
    }
    return <Kept {...given} />;
  }
  Steady.displayName = `Steady(${Part.displayName || Part.name})`;
  return Steady;
}

/** Handlers that stay the same between draws and always run the newest version: for an element kept with `useMemo`. */
export function useSteady<Handlers extends Record<string, (...args: never[]) => unknown>>(handlers: Handlers): Handlers {
  const latest = useRef(handlers);
  useLayoutEffect(() => {
    latest.current = handlers;
  });
  const [kept] = useState(() =>
    Object.fromEntries(Object.keys(handlers).map((name) => [name, (...args: never[]) => latest.current[name](...args)])) as Handlers,
  );
  return kept;
}
