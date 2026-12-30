import { configDefaults, defineConfig } from "vitest/config";
import path from "node:path";
import {
  missingOfficeCorpus,
  officeCorpusSuites,
} from "./scripts/office-corpus.mjs";
import { ensureSpellingLists } from "./scripts/spelling/lists.mjs";

const missingCorpus = missingOfficeCorpus();
if (missingCorpus.length) {
  console.warn(
    `Office corpus unavailable: ${officeCorpusSuites.length} external-corpus suites are excluded. See docs/TESTING.md; npm run test:office requires the complete corpus.`,
  );
}

// Times and dates are written as on a computer set to British English, on every computer: the workers start with this.
process.env.LC_ALL = "en_GB.UTF-8";

// The spelling lists live in R2, not git: read once into .spectra-local/spelling.
const SPELLING_SUITES = [
  "src/features/spectra/__tests__/autocorrect.test.ts",
  "src/features/spectra/writing/proofing/__tests__/proofing.test.ts",
];

export default defineConfig(async () => {
  const missingSpelling = await ensureSpellingLists();
  if (missingSpelling.length) {
    console.warn(
      `Spelling lists unavailable (${missingSpelling.join(", ")}): ${SPELLING_SUITES.length} suites are excluded. They are read from the blobs Worker once online.`,
    );
  }
  return {
    // Worktrees can share dependencies, but their mutable caches must be local.
    cacheDir: path.resolve(__dirname, ".spectra-local/vitest-cache"),
    test: {
      environment: "node",
      globals: true,
      testTimeout: 15_000,
      // Some suites open a browser first, which takes a while the first time on a new machine.
      hookTimeout: 60_000,
      // One worker per core starves the slow suites into timeouts, worse with the local stack running.
      maxWorkers: "50%",
      setupFiles: ["src/test/setup.ts"],
      // On a busy GitHub machine a worker can close with a line of its log still on the way, which fails the whole run.
      disableConsoleIntercept: Boolean(process.env.CI),
      exclude: [
        ...configDefaults.exclude,
        "**/.spectra-local/**",
        "**/.shots/**",
        "**/film/**",
        ...(missingCorpus.length ? officeCorpusSuites : []),
        ...(missingSpelling.length ? SPELLING_SUITES : []),
      ],
    },
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "src"),
        // Vitest runs in Node without Next's react-server condition mapping.
        "server-only": path.resolve(__dirname, "src/test/server-only-shim.ts"),
        // Font loaders are compiled by Next, not Vitest.
        "next/font/google": path.resolve(
          __dirname,
          "src/test/next-font-google-shim.ts",
        ),
      },
    },
  };
});
