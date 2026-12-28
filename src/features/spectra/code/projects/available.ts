import { BRIDGE_PORT } from "../../../../../shared/bridge-port";

/**
 * Whether the Code page is here at all. Not for people yet: it answers only
 * where Spectra talks to the development desktop app, whose Bridge is also the
 * only one that has it (bridge-core/src/code/mod.rs, `AVAILABLE`).
 */
export const CODE_AVAILABLE = BRIDGE_PORT === 47625;

/** Where a project's code is: by its folder on a computer, or by the artifact it is. */
export const codeHref = (artifactId: string, projectId?: string) => (projectId ? `/code?project=${encodeURIComponent(projectId)}` : `/code?artifact=${encodeURIComponent(artifactId)}`);
