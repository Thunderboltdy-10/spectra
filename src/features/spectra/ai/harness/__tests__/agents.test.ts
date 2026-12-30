import { describe, expect, it } from "vitest";
import { MemoryBackend } from "../memory-backend";
import { environmentBlock } from "../prompt";
import { buildHarnessTools, createSession } from "../tools";
import { routeRequest, type AgentCandidate } from "../../../../../app/api/spectra/run/harness/agents";
import { builtinAgent, classMarker, isMarkerId, MARKER_AGENT_ID } from "../../../../../../shared/agents/builtin";

const agents = [{ id: "agent-1", title: "IB Biology coach", description: "Feedback on IB Biology internal assessments" }];

class AgentBackend extends MemoryBackend {
  used: string[] = [];
  async handOff(to: string) {
    this.used.push(to);
    if (to === "spectra") return { id: "spectra", title: "Spectra", instructions: "" };
    return to === "agent-1" ? { id: "agent-1", title: "IB Biology coach", instructions: "Quote the IA criteria." } : null;
  }
}

const run = { signal: new AbortController().signal, runId: "r", toolCallId: "t" };

describe("agents and hand-offs", () => {
  it("lists the agents for the model, and the way back to Spectra while one is active", () => {
    const base = { now: 0, timeZone: "UTC", permissions: "Ask first" };
    expect(environmentBlock({ ...base, agents })).toContain("IB Biology coach: Feedback on IB Biology internal assessments (id agent-1)");
    const active = environmentBlock({ ...base, agents, agent: { title: "IB Biology coach", instructions: "Quote the IA criteria." } });
    expect(active).toContain('This conversation uses the user\'s agent "IB Biology coach"');
    expect(active).toContain('hand_off to "spectra"');
    const likely = environmentBlock({ ...base, agents: [{ ...agents[0]!, likely: true }] });
    expect(likely).toContain("[may fit this request");
  });

  it("offers hand_off only when there is an agent to hand to", () => {
    const names = (backend: MemoryBackend, list = agents) =>
      buildHarnessTools(createSession({ backend, prompt: "x", agents: list })).map((tool) => tool.name);
    expect(names(new AgentBackend())).toContain("hand_off");
    expect(names(new AgentBackend(), [])).not.toContain("hand_off");
  });

  it("hands the conversation over with the agent's instructions, and back to Spectra", async () => {
    const backend = new AgentBackend();
    const session = createSession({ backend, prompt: "x", agents });
    const tool = buildHarnessTools(session).find((entry) => entry.name === "hand_off")!;
    expect(() => tool.parse!({ to: "someone-else", reason: "x" })).toThrow(/agents listed/);
    const args = tool.parse!({ to: "agent-1", reason: "Your IA" });
    expect(tool.label(args)).toBe("Handing over to *IB Biology coach*");
    const outcome = await tool.execute(args, run);
    expect(outcome.ok).toBe(true);
    expect(outcome.content).toContain("Quote the IA criteria.");
    expect(outcome.handoff).toEqual({ id: "agent-1", title: "IB Biology coach", reason: "Your IA" });
    expect(session.agent.id).toBe("agent-1");
    // Already with it: nothing changes hands.
    expect((await tool.execute(args, run)).handoff).toBeUndefined();
    const back = await tool.execute(tool.parse!({ to: "spectra", reason: "Something else" }), run);
    expect(back.content).toContain("back with Spectra");
    expect(session.agent.id).toBe("spectra");
    expect(backend.used).toEqual(["agent-1", "spectra"]);
  });
});

describe("routing by meaning", () => {
  const marker = builtinAgent(MARKER_AGENT_ID)!;
  const biology = classMarker({ id: "w-bio", title: "Biology HL", syllabus: { id: "Biology", level: "HL" } });
  const candidate = (agent: typeof marker, place?: string): AgentCandidate => ({
    id: agent.id,
    title: agent.title,
    description: agent.description,
    positives: [agent.description, ...agent.examples],
    negatives: agent.negativeExamples,
    builtin: true,
    ...(place ? { place } : {}),
  });
  const coach: AgentCandidate = { ...agents[0]!, positives: ["Feedback on my IA"], negatives: [] };
  const candidates = [candidate(marker), candidate(biology, "w-bio"), coach];
  // A stand-in for embeddings: each text scores what the test says it does.
  const rankWith = (scores: Record<string, number>) => async (_query: string, texts: string[]) =>
    texts.map((text) => scores[text] ?? 0.1);

  it("picks a clear winner without asking the model", async () => {
    const route = await routeRequest(candidates, "Can you mark my answer please", { rank: rankWith({ "Feedback on my IA": 0.72 }) });
    expect(route.pick?.id).toBe("agent-1");
    expect(route.agents.some((agent) => agent.likely)).toBe(false);
  });

  it("leaves a close call to the model, marking the ones that came close", async () => {
    const route = await routeRequest(candidates, "Can you look at my IA draft", {
      rank: rankWith({ "Feedback on my IA": 0.5, [marker.examples[0]!]: 0.48 }),
    });
    expect(route.pick).toBeNull();
    expect(route.agents.filter((agent) => agent.likely).map((agent) => agent.id)).toContain("agent-1");
  });

  it("prefers the Marker of the class the conversation is in", async () => {
    const route = await routeRequest(candidates, "How many marks would this get", {
      workspaceId: "w-bio",
      rank: rankWith({ [marker.examples[1]!]: 0.66, [biology.examples[1]!]: 0.64 }),
    });
    expect(route.pick?.id).toBe(biology.id);
    expect(isMarkerId(route.pick?.id)).toBe(true);
  });

  it("takes a class's Marker only when that class is plainly meant", async () => {
    const near = rankWith({ [marker.examples[0]!]: 0.57, [biology.examples[0]!]: 0.6 });
    const picked = async (prompt: string, rank = near) => (await routeRequest(candidates, prompt, { rank })).pick?.id;
    expect(await picked("Mark my answer on what a red light means")).toBe(marker.id);
    expect(await picked("Mark my biology answer on enzymes")).toBe(biology.id);
    expect(await picked("Mark my answer on enzymes", rankWith({ [marker.examples[0]!]: 0.57, [biology.examples[0]!]: 0.66 }))).toBe(biology.id);
    // Asking for practice isn't asking for marks, however much it sounds like one of their classes.
    expect(await picked("Quiz me on driving theory", rankWith({ [marker.examples[0]!]: 0.5, [marker.negativeExamples[3]!]: 0.53, [biology.examples[0]!]: 0.6 }))).toBeUndefined();
  });

  it("does not route a request too short to mean anything", async () => {
    const route = await routeRequest(candidates, "thanks", { rank: rankWith({}) });
    expect(route.pick).toBeNull();
  });
});
