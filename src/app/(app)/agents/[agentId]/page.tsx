import { AgentPage } from "@/features/spectra/agents/page/agent-page";

/* The page is the same file for everyone: what is in it is read in the browser, once the account is here. */
export const dynamic = "force-static";

/** Made the first time each address is asked for, then kept until the next release. */
export const generateStaticParams = () => [];

export default async function AgentRoute({ params }: { params: Promise<{ agentId: string }> }) {
  const { agentId } = await params;
  return <AgentPage agentId={agentId} />;
}
