/*
 * What is open on the page is exported as it stands there, with the words
 * typed a moment ago, not as it was last saved. The page around a studio says
 * how its content is read while it is open.
 */

const open = new Map<string, () => unknown>();

export function offerOpenWork(artifactId: string, read: () => unknown) {
  open.set(artifactId, read);
  return () => {
    if (open.get(artifactId) === read) open.delete(artifactId);
  };
}

/** The content as it stands on the page, or undefined when the work isn't open. */
export const openContent = (artifactId: string) => open.get(artifactId)?.();
