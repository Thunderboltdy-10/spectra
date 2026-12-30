import { createContext, useContext, useEffect } from "react";

/** Inside a showcase, works are edited on the page alone: no room, no token,
 * nothing written to this device. */
export const LocalOnlyCollaboration = createContext<boolean | "written">(false);

/** A showcase that has the same work open somewhere else on its page hears each change here, as it is made. */
export const ShowcaseWatch = createContext<((artifactId: string, content: unknown) => void) | null>(null);

export function useShowcaseWatch(artifactId: string, content: unknown) {
  const watch = useContext(ShowcaseWatch);
  useEffect(() => watch?.(artifactId, content), [artifactId, content, watch]);
}

export function useLocalOnlyCollaboration() {
  return Boolean(useContext(LocalOnlyCollaboration));
}

/** A page Spectra is still writing (components/writing-studio.tsx): what it shows is only ever given to it. */
export function useBeingWritten() {
  return useContext(LocalOnlyCollaboration) === "written";
}
