import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClerkClient } from "@clerk/backend";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { documentChunks, documentFromMarkdown } from "../../src/features/spectra/ai/harness/authoring/document";
import { parseEnv } from "./stack-config.mjs";

/*
 * Synthetic work for the ChatGPT and Claude trial, on a local instance only:
 *
 *   npx tsx scripts/local/work-fixtures.ts --instance 8 --owner <clerk id> [--classmate <clerk id>] [--fresh] [--remove]
 *
 * The documents are real Spectra documents, made and shared the way the app
 * does it, as the people they belong to. Running it again replaces the work
 * units and keeps the documents they pointed at; --fresh archives those
 * documents and starts from clean copies.
 */

const option = (name: string) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : undefined);
const instance = option("instance") ?? "8";
const env = parseEnv(readFileSync(resolve(".spectra-local", "instances", instance, "env.local"), "utf8")) as Record<string, string>;
const convexUrl = env.NEXT_PUBLIC_CONVEX_URL ?? "";
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(convexUrl)) throw new Error("Synthetic work goes to a local instance only.");
if (!env.CLERK_SECRET_KEY?.startsWith("sk_test_")) throw new Error("Synthetic work needs a development sign-in.");

const clerk = createClerkClient({ secretKey: env.CLERK_SECRET_KEY });

async function as(clerkId: string) {
  const { data } = await clerk.sessions.getSessionList({ userId: clerkId, status: "active", limit: 10 });
  const session = data.sort((left, right) => right.lastActiveAt - left.lastActiveAt)[0];
  if (!session) throw new Error(`${clerkId} is not signed in anywhere. Sign in to the local Spectra as them first.`);
  const client = new ConvexHttpClient(convexUrl);
  client.setAuth((await clerk.sessions.getToken(session.id, "convex", 1_800)).jwt);
  return {
    query: <T>(name: string, args: object = {}) => client.query(makeFunctionReference<"query">(name), args) as Promise<T>,
    mutate: <T>(name: string, args: object = {}) => client.mutation(makeFunctionReference<"mutation">(name), args) as Promise<T>,
  };
}

const DIAGRAM = `<svg viewBox="0 0 560 360" width="100%" role="img" aria-label="Supply and demand with a tax" font-family="var(--font-ui)" font-size="14" fill="var(--ink-1)">
<path d="M70 20V310H530" fill="none" stroke="var(--ink-2)" stroke-width="1.5"/>
<rect x="70" y="118" width="190" height="58" fill="var(--red-tint)"/><rect x="70" y="176" width="190" height="24" fill="var(--blue-tint)"/>
<path d="M120 270L470 90" stroke="var(--blue)" stroke-width="2.5"/><path d="M100 198L400 44" stroke="var(--blue)" stroke-width="2.5" stroke-dasharray="6 5"/>
<path d="M205 34L340 290" stroke="var(--red)" stroke-width="2.5"/>
<path d="M70 118H260M70 176H281M70 200H260M260 118V310M281 176V310" stroke="var(--ink-3)" stroke-dasharray="3 4" fill="none"/>
<text x="478" y="92">S</text><text x="406" y="44">S + tax</text><text x="346" y="294">D</text>
<text x="38" y="123">Pc</text><text x="38" y="181">P1</text><text x="38" y="205">Pp</text><text x="248" y="330">Q2</text><text x="276" y="330">Q1</text>
<text x="96" y="152">A</text><text x="96" y="193">B</text><text x="20" y="16">Price</text><text x="470" y="330">Quantity</text></svg>`;

const ECONOMICS = `# Who pays for the sugar tax?

Commentary on an article about a city that put a tax on sugary drinks (invented for testing).

## The tax

The city council introduced a tax of 1.5 cents per ounce on sugary drinks. It is an **indirect tax**: the seller pays it to the council, and can pass some of it on in the price. The council wants people to drink less sugar, and it says the drinks companies will carry the cost.

## Who carries the cost

Demand for sugary drinks is price inelastic in the short run, because habits change slowly and there are few close substitutes that taste the same. When the price goes up, the quantity demanded falls by a smaller percentage. The supply curve shifts up by the size of the tax, from S to S + tax.

\`\`\`visual A tax on sugary drinks in the short run
${DIAGRAM}
\`\`\`

Figure 1. After the tax, consumers pay Pc and producers keep Pp. Area A is the part of the tax that producers pay, and area B is the part that consumers pay.

Area A is larger than area B, so the council's claim is only partly true. The burden depends on who can walk away from the price more easily, and in the short run that is the producers.

## Evaluation

In the long run people find substitutes, so demand becomes more elastic and the burden moves towards producers. Low income households spend a bigger share of their income on these drinks, which makes the tax regressive.

Still to write: a judgement on whether the tax is worth it.`;

const BIOLOGY = `# Caffeine and the heart rate of Daphnia

An investigation plan and first results (invented for testing).

## Research question

How does the concentration of caffeine (0, 0.1, 0.2, 0.4 and 0.8 mg per ml) affect the heart rate of Daphnia magna, in beats per minute?

## Results so far

| Caffeine (mg per ml) | Mean heart rate (beats per minute) |
| --- | --- |
| 0 | 181 |
| 0.1 | 196 |
| 0.2 | 214 |
| 0.4 | 241 |
| 0.8 | 238 |

## Uncertainty

Beats were counted from slowed video, so the counting error is small. The larger error is between animals, and it still needs a standard deviation for each concentration.`;

type Unit = { workUnitId: string; title: string; fixture: boolean; links: Array<{ artifactId: string; title: string }> };
type Person = Awaited<ReturnType<typeof as>>;

const daysFromNow = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

async function documentFor(person: Person, before: Unit[], title: string, markdown: string) {
  const known = before.flatMap((unit) => unit.links).find((link) => link.title === title);
  if (known) return known.artifactId;
  const made = await person.mutate<{ artifactId: string }>("spectraArtifacts:create", { blueprintKey: "document", title, content: documentFromMarkdown(markdown), parentNodeId: "root" });
  return made.artifactId;
}

async function regionStarting(person: Person, artifactId: string, start: string) {
  const { content } = await person.query<{ content: unknown }>("spectraArtifacts:get", { artifactId });
  return documentChunks(content).find((chunk) => chunk.markdown.startsWith(start))?.id;
}

async function economicsUnit(person: Person, artifactId: string) {
  await person.mutate("workUnits:create", {
    fixture: true,
    title: "Economics IA · Sugar tax",
    goal: "Evaluate who bears the cost of a tax on sugary drinks, for a commentary of up to 800 words.",
    why: "The first commentary of the portfolio. The teacher asked for a judgement, not a description.",
    cardMessage: "The draft argues that households carry more of the tax than drinks companies. The figure and its caption don't agree yet.",
    criteria: ["Accurate, fully labelled diagram", "Evaluation with a judgement", "At most 800 words"],
    decisions: [{ choice: "Compare households and producers, not income groups", reason: "The article has figures for both" }],
    openQuestions: ["Is the tax worth it overall?"],
    next: { text: "Check the short-run labels at the diagram", artifactId, anchor: await regionStarting(person, artifactId, "Figure 1.") },
    links: [{ artifactId, role: "draft" }],
    dueDay: daysFromNow(9),
    status: "active",
  });
}

async function main() {
  const ownerId = option("owner");
  if (!ownerId) throw new Error("Say whose work it is with --owner <clerk id>.");
  const owner = await as(ownerId);
  const classmateId = option("classmate");
  const classmate = classmateId ? await as(classmateId) : null;
  const before = (await owner.query<Unit[]>("workUnits:list")).filter((unit) => unit.fixture);
  await owner.mutate("workUnits:removeFixtures");
  await classmate?.mutate("workUnits:removeFixtures");
  if (process.argv.includes("--fresh")) {
    for (const link of before.flatMap((unit) => unit.links)) await owner.mutate("spectraArtifacts:archive", { artifactId: link.artifactId });
    before.length = 0;
  }
  if (process.argv.includes("--remove")) return console.log("Removed the synthetic work. Its documents stay in the Library.");

  const economics = await documentFor(owner, before, "Economics IA commentary", ECONOMICS);
  const biology = await documentFor(owner, before, "Biology IA report", BIOLOGY);
  await owner.mutate("workUnits:create", {
    fixture: true,
    title: "Biology IA · Caffeine and Daphnia",
    goal: "Report how caffeine changes the heart rate of Daphnia, with uncertainties.",
    cardMessage: "All five concentrations are measured. The error analysis is still missing.",
    criteria: ["Processed data with uncertainties"],
    decisions: [],
    openQuestions: ["Leave out the 0.8 mg per ml result?"],
    next: { text: "Add a standard deviation for each concentration", artifactId: biology, anchor: await regionStarting(owner, biology, "Beats were counted") },
    links: [{ artifactId: biology, role: "draft" }],
    dueDay: daysFromNow(23),
    status: "active",
  });
  await economicsUnit(owner, economics);

  if (classmate) {
    const me = await classmate.query<{ accountId: string }>("identity:me");
    const open = await classmate.query<{ allowed: boolean }>("authority:access", { resourceType: "artifact", resourceId: economics });
    if (!open.allowed) {
      await owner.mutate("authority:invite", { resourceType: "artifact", resourceId: economics, inviteeAccountId: me.accountId, level: "modify" });
      const invitations = await classmate.query<Array<{ _id?: string; invitationId?: string; resourceId: string }>>("authority:listIncomingInvitations");
      const invitation = invitations.find((each) => each.resourceId === economics);
      if (invitation) await classmate.mutate("authority:acceptShareInvitation", { invitationId: invitation._id ?? invitation.invitationId });
    }
    await economicsUnit(classmate, economics);
  }
  console.log(JSON.stringify({ economics, biology, classmate: Boolean(classmate) }));
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
