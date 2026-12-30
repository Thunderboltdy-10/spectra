import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/scheduled-callback", () => ({}));
vi.mock("@/lib/convex-server", () => ({}));

/**
 * Everything that hands out a session, a sign-in ticket or a pass, by name
 * (docs/workspace/12-code.md, "Confirm it's you"). What goes on working after
 * the browser session that asked has ended needs `showedItIsThem` first.
 * Whoever adds a place adds it here, and says why it may.
 */

const root = join(__dirname, "../../..");
const files = ["src", "convex", "shared"].flatMap((folder) =>
  readdirSync(join(root, folder), { recursive: true, encoding: "utf8" })
    .map((file) => `${folder}/${file.replaceAll("\\", "/")}`)
    .filter((file) => /\.(?:tsx?|mjs)$/.test(file) && !/\.test\.|__tests__|_generated|\.d\.mts$/.test(file))
    .map((file) => ({ file, code: readFileSync(join(root, file), "utf8") })));
const having = (what: RegExp) => files.filter(({ code }) => what.test(code)).map(({ file }) => file).sort();
const code = (file: string) => files.find((each) => each.file === file)!.code;

const APP = "src/app/api/spectra/desktop/sign-in/route.ts";
const ASSISTANT = "src/app/api/spectra/assistants/route.ts";
const COMPUTER = "src/app/api/spectra/code/computers/route.ts";
const ON_SERVER = "src/lib/scheduled-callback.ts";

describe("what goes on working after the session has ended", () => {
  it("is given out in three places, each after the person showed it is them", () => {
    expect(having(/\b(?:showedItIsThem|freshProof)\(/)).toEqual([ASSISTANT, COMPUTER, APP, "src/lib/fresh-proof.ts"]);
    expect(code(APP)).toMatch(/if \(!\(await showedItIsThem\(Date\.now\(\) \+ TICKET_SECONDS \* 1000\)\)\) return askForProof\(\);[^]*createSignInToken\(/);
    expect(code(ASSISTANT)).toMatch(/if \(body\.allow === true && !\(await showedItIsThem\(\)\)\) return askForProof\(\);\s+const address = body\.allow === true \? await approve\(/);
    expect(having(/(?<!function )\bapprove\(/).filter((file) => /import \{[^}]*\bapprove\b[^}]*\} from "[^"]*oauth"/.test(code(file)))).toEqual([ASSISTANT]);
  });

  it("can't be asked for from inside ChatGPT or Claude, whose pages ask as the person", async () => {
    const { viewRouteOpen } = await import("@/features/spectra/assistants/view-session");
    for (const path of ["", "run", "runtime/python/pyodide.mjs", "lenses/docx/media"]) expect(viewRouteOpen(path), path).toBe(true);
    for (const path of ["desktop/sign-in", "assistants", "code/computers", "code/git", "code/repositories", "run/../desktop/sign-in", "run\\..\\desktop\\sign-in", "run/x\\..\\..\\desktop/sign-in", "run/%2e%2e/desktop/sign-in", "/desktop/sign-in", "run//x", "run/./x"]) expect(viewRouteOpen(path), path).toBe(false);
  });
});

describe("sessions and passes", () => {
  it("come from sign-in tickets in two places: for the app, and for work on this server that never leaves it", () => {
    expect(having(/createSignInToken\(/)).toEqual([APP, ON_SERVER]);
    expect(having(/strategy: "ticket"/)).toEqual(["src/features/spectra/desktop/desktop-sign-in.tsx", ON_SERVER]);
    expect(having(/\bactorTokens\b|createActorToken|testingTokens|sessions\.createSession/)).toEqual([]);
    // The one sign-in of the person that a page of theirs asks with, and the live-data one that ends by itself.
    expect(having(/\b(?:appSessionToken|liveDataToken)\(/)).toEqual(["src/features/spectra/assistants/view-session.ts", ON_SERVER]);
  });

  it("that hold until the person ends them are written in these places", () => {
    // Connecting a computer asks for no more than a session, on purpose; so does the calendar's secret link, which only reads its own events.
    const kept = (table: string) => having(new RegExp(`insert\\("${table}"`));
    expect(kept("bridgeDevices")).toEqual(["convex/bridge.ts"]);
    expect(kept("calendarFeeds")).toEqual(["convex/calendarLayers.ts"]);
    // A row alone opens nothing: only the server seals what does, after `approve`.
    expect(kept("assistantGrants")).toEqual(["convex/assistantGrants.ts"]);
  });

  it("to a computer are short, and made only here", () => {
    expect(having(/\b(?:signAgentHubTicket|agentHubTicket)\(/)).toEqual([
      // For the computer itself, with what it got when it was connected.
      "convex/bridgeSync.ts",
      "shared/agent-hub-ticket.mjs",
      // For a page: it opens and looks, and what runs something needs the let-in there.
      "src/app/api/spectra/collaboration/relay/route.ts",
      // The server's own way to the person's computer.
      "src/features/spectra/ai/harness/subscription-runtime.ts",
      "src/features/spectra/assistants/view-session.ts",
      "src/lib/device-store.ts",
    ]);
  });
});
