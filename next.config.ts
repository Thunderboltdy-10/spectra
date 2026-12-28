import type { NextConfig } from "next";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = dirname(fileURLToPath(import.meta.url));
// Pin every bundler to the ESM build. Mixing `yjs.mjs` with `yjs.cjs`
// redefines constructors and prints "Yjs was already imported".
// Turbopack on Windows cannot resolve `C:\...` alias targets
// ("windows imports are not implemented yet"), so the turbopack alias stays
// a project-relative POSIX path.
const yjsEsmRelative = "./node_modules/yjs/dist/yjs.mjs";
const yjsEsmAbsolute = resolve(projectRoot, "node_modules/yjs/dist/yjs.mjs");

// What the checker of code artifacts opens by itself, so no import tells of it.
const OPENED_BY_PATH = [
  "./node_modules/typescript/lib/lib*.d.ts",
  "./node_modules/@types/react/**/*.d.ts",
  "./node_modules/@types/react/package.json",
  "./node_modules/@types/react-dom/**/*.d.ts",
  "./node_modules/@types/react-dom/package.json",
  "./node_modules/csstype/index.d.ts",
  "./node_modules/csstype/package.json",
  // Python for the assistant loads Pyodide from its folder, by path.
  "./node_modules/pyodide/**",
  // Board pictures for the assistant, and figures drawn into Word files, letter in these.
  "./node_modules/pdfjs-dist/standard_fonts/LiberationSans-*.ttf",
  "./node_modules/katex/dist/fonts/KaTeX_{Main,AMS,Math}-*.ttf",
  "./node_modules/katex/package.json",
];

const nextConfig: NextConfig = {
  // Local instances have different Convex URLs and must never share generated
  // client bundles or Next's development-server lock. Keep them outside .next:
  // a normal production build cleans that directory, including nested instances.
  ...(process.env.SPECTRA_LOCAL_INSTANCE
    ? { distDir: `.next-local/${process.env.SPECTRA_LOCAL_INSTANCE}` }
    : {}),
  // Durable Office bodies are streamed through the Next proxy before the API
  // route applies its own 256 MiB bound. Keep the proxy cap aligned with that
  // route limit so large saved versions are not silently truncated at 10 MiB.
  experimental: {
    proxyClientMaxBodySize: 256 * 1024 * 1024,
    // Every release builds from scratch. The cache kept between builds once reused
    // the old globals.css, and the site went out without its sign-in styles.
    turbopackFileSystemCacheForBuild: false,
  },
  // Browser evidence is taken against the development server, but framework
  // diagnostics are not part of Spectra's product chrome.
  devIndicators: false,
  // Packages that import yjs are bundled so they share the one aliased copy;
  // left external, Node loads a second Yjs and its instanceof checks fail.
  transpilePackages: ["@lobehub/icons", "@lobehub/ui", "es-toolkit", "y-prosemirror", "@tiptap/y-tiptap",
    "y-protocols", "@hocuspocus/provider", "@hocuspocus/common"],
  serverExternalPackages: ["pdfjs-dist", "@napi-rs/canvas", "esbuild"],
  // ChatGPT and Claude run the same tools through /api/assistants.
  outputFileTracingIncludes: { "/api/spectra/**": OPENED_BY_PATH, "/api/assistants/**": OPENED_BY_PATH },
  turbopack: {
    root: projectRoot,
    resolveAlias: {
      yjs: yjsEsmRelative,
    },
  },
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      yjs: yjsEsmAbsolute,
    };
    return config;
  },
  // Pictures are served as they are, already sized. Next's own resizer stays
  // off: open to any address, it would bill us for anyone's pictures.
  images: { unoptimized: true },
  // Addresses that moved. Answered at the edge, before any server call.
  async redirects() {
    const moved = (source: string, destination: string) => ({ source, destination, permanent: false });
    return [
      moved("/analytics", "/profile/activity"),
      moved("/artifacts", "/library"),
      moved("/artifacts/:id", "/library/:id"),
      moved("/bridge/download/:platform", "/desktop/download/:platform"),
      moved("/bridge/latest", "/desktop/latest"),
      moved("/chat", "/home"),
      moved("/connections/accounts", "/connections"),
      moved("/memory", "/profile"),
      moved("/profile/connections", "/connections"),
      moved("/school-data", "/school"),
      moved("/tasks", "/calendar/tasks"),
      moved("/timetable", "/calendar?view=timetable"),
      // A workspace is a place in the Library.
      moved("/space/:workspaceId", "/library?workspaceId=:workspaceId"),
      moved("/workspace/:workspaceId", "/library?workspaceId=:workspaceId"),
      // Without something to open, /workspace is Home (today/home-route.ts).
      {
        ...moved("/workspace", "/home"),
        missing: ["workspaceId", "artifactId", "threadId", "nodeId", "collection", "create", "home"].map((key) => ({ type: "query" as const, key })),
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=()" },
        ],
      },
      // The Home beside the sign-in form is a page of its own, shown in it (src/components/auth/auth-home.tsx).
      { source: "/landing/home", headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }] },
    ];
  },
};

export default nextConfig;
