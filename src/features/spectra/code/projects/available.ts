import { BRIDGE_PORT } from "../../../../../shared/bridge-port";

/**
 * Whether the Code page is here at all. Not for people yet: it answers only
 * where Spectra talks to the development desktop app, whose Bridge is also the
 * only one that has it (bridge-core/src/code/mod.rs, `AVAILABLE`).
 */
export const CODE_AVAILABLE = BRIDGE_PORT === 47625;

/** A project's own page: its chat, and beside it its files, its app and what changed. By its item in the Library. */
export const projectHref = (artifactId: string) => `/code?project=${encodeURIComponent(artifactId)}`;
