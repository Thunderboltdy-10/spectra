import type { Plugin } from "esbuild";

/**
 * Goes last in every build of someone's code. What no plugin before it knew
 * would be looked for on the server's own disk, where `~x/../../proc/self/environ`
 * is a file like any other: here it is not found instead.
 *
 * Files are also loaded without a `resolveDir`, since an import esbuild reads
 * as a pattern (`import("./" + name)`) is never shown to a plugin.
 */
export function sealedPlugin(): Plugin {
  return {
    name: "spectra-sealed",
    setup(api) {
      api.onResolve({ filter: /.*/ }, (args) => ({ errors: [{ text: `Could not resolve "${args.path}". A file can import the project's own files, @spectra/sdk and Spectra's libraries.` }] }));
      api.onLoad({ filter: /.*/, namespace: "file" }, () => ({ errors: [{ text: "Files outside the project cannot be read." }] }));
    },
  };
}
