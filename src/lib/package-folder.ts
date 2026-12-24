import { join } from "node:path";

/**
 * Where an installed package stands on the disk, for a file opened by its path
 * (next.config ships those). `require.resolve` can't be asked: the built app
 * answers with its own name for the package, which is no folder.
 */
export const packageFolder = (...path: string[]) => join(/*turbopackIgnore: true*/ process.cwd(), "node_modules", ...path);
