/** esbuild's own program for the browser: 14 MB, about 3 MB on its way. Its address changes with what is in it, so a browser keeps it. */
export const bundlerFile = () => new URL("esbuild-wasm/esbuild.wasm", import.meta.url).href;
