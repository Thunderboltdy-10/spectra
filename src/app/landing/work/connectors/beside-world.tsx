"use client";

import { ConvexProviderWithAuth, type ConvexReactClient } from "convex/react";
import { useEffect, useState, type ReactNode } from "react";
import { ShowcaseConvexClient } from "@/features/spectra/showcase/showcase-client";
import type { ShowcaseWorld } from "@/features/spectra/showcase/showcase-provider";
import { useWorld } from "../../kit/world-context";
import { howShowcase, type HowWorld } from "../how-it-works/how-world";
import type { Outside } from "./outside";

/*
 * The page's Spectra, with an outside account connected to it. Each scene has
 * its own, so what is moved in one does not move in another.
 */

const SIGNED_IN = { isLoading: false, isAuthenticated: true, fetchAccessToken: async () => "showcase" };
const signedIn = () => SIGNED_IN;

export type Answers = Pick<ShowcaseWorld, "queries" | "mutations">;

export function Connected({ outside, also, children }: { outside: Outside; also?: Answers & { on?: (listener: () => void) => () => void }; children: ReactNode }) {
  const world = useWorld() as HowWorld;
  const [client] = useState(() => {
    const base = howShowcase(world);
    return new ShowcaseConvexClient({ queries: { ...base.queries, ...outside.queries, ...also?.queries }, mutations: { ...base.mutations, ...outside.mutations, ...also?.mutations } });
  });
  useEffect(() => {
    const changed = () => client.changed();
    const off = [world.on(changed), outside.on(changed), also?.on?.(changed)];
    return () => off.forEach((each) => each?.());
  }, [also, client, outside, world]);
  return <ConvexProviderWithAuth client={client as unknown as ConvexReactClient} useAuth={signedIn}>{children}</ConvexProviderWithAuth>;
}
