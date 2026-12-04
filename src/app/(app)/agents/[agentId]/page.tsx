import { AgentPage } from "@/features/spectra/agents/page/agent-page";

export const dynamic = "force-dynamic";

export default async function AgentRoute({ params }: { params: Promise<{ agentId: string }> }) {
  const { agentId } = await params;
  return <AgentPage agentId={agentId} />;
}
