import type { BridgeAvailability } from "../bridge/availability";
import type { KeptOn } from "../data/api";

/** Whose computer it is on, as it reads after "kept on". */
export function whereKept({ deviceName, owner }: KeptOn) {
  if (owner) return `${owner}${/s$/i.test(owner) ? "’" : "’s"} computer`;
  return deviceName ? `“${deviceName}”` : "your computer";
}

type Words = {
  title: string;
  how: string;
  /** What helps from here: connecting this browser, or opening the artifact to choose where it is kept. */
  next?: "computers" | "open";
  /** Asking the computer again can change what shows. */
  again: boolean;
};

/** How to see work that is kept on a computer from here, in one sentence, and what helps. */
export function keptOnComputerWords(kind: string, kept: KeptOn, availability: BridgeAvailability, sealed = false): Words {
  const title = `This ${kind.toLowerCase()} is kept on ${whereKept(kept)}`;
  if (kept.owner) return { title, how: "It shows here once they move it online.", again: false };
  if (kept.nameOnly) return { title, how: "Spectra only has its name. Open it and keep it in Spectra too, and it shows here.", next: "open", again: false };
  if (sealed) return { title, how: "Safari can't reach it. Open this page in Spectra for desktop on that computer, or in Chrome.", again: true };
  if (availability === "not-connected")
    return { title, how: "It shows here once this browser is connected to Spectra for desktop.", next: "computers", again: true };
  if (availability === "out-of-reach") return { title, how: "It shows when you open this page in Spectra on that computer.", again: true };
  if (availability === "not-running" || availability === "not-installed")
    return { title, how: "It shows here while Spectra for desktop is open on that computer.", next: "computers", again: true };
  return { title, how: "That computer isn't answering. It shows here while Spectra for desktop is open on it.", next: "computers", again: true };
}
