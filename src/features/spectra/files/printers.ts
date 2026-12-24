/*
 * What is open on the page prints itself, exactly as it reads there. A studio
 * says how while it is open, so anything that exports its work can ask.
 */
const printers = new Map<string, () => Promise<void>>();

export function offerPrinting(artifactId: string, print: () => Promise<void>) {
  printers.set(artifactId, print);
  return () => {
    if (printers.get(artifactId) === print) printers.delete(artifactId);
  };
}

export const printerOf = (artifactId: string) => printers.get(artifactId);
