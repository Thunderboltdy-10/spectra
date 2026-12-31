import path from "node:path";
import { Config } from "@remotion/cli/config";
import { enableTailwind } from "@remotion/tailwind-v4";
const here = process.cwd();
const app = path.resolve(here, "..");
Config.setBrowserExecutable("/opt/pw-browsers/chromium");
Config.setEntryPoint("src/index.ts");
Config.setOverwriteOutput(true);
Config.setVideoImageFormat("jpeg");
Config.setJpegQuality(95);
Config.setConcurrency(4);
Config.overrideWebpackConfig((was) => {
  const now = enableTailwind(was);
  return { ...now, resolve: { ...now.resolve,
    modules: [path.join(here, "node_modules"), path.join(app, "node_modules"), "node_modules"],
    alias: { ...now.resolve?.alias,
      "@": path.join(app, "src"),
      [path.join(app, "src/app/landing/work/outside/trolleys.jpg")]: path.join(here, "src/stubs/trolleys.ts"),
      "next/font/google": path.join(here, "src/stubs/font.ts"),
      "next/link": path.join(here, "src/stubs/link.tsx"),
      react: path.join(here, "node_modules/react"), "react-dom": path.join(here, "node_modules/react-dom") } } };
});
