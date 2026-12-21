import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { ConnectAssistant } from "@/features/spectra/assistants/connect-assistant";
import { readConnectRequest } from "@/features/spectra/assistants/oauth";

export const metadata: Metadata = { title: "Connect an assistant · Spectra", robots: { index: false }, referrer: "no-referrer" };

export default async function ConnectAssistantPage({ searchParams }: { searchParams: Promise<{ request?: string | string[] }> }) {
  if (process.env.SPECTRA_MCP_ENABLED !== "1" || process.env.NODE_ENV === "production") notFound();
  const { request } = await searchParams;
  const asked = await readConnectRequest(request);
  return (
    <AuthShell home="student">
      {asked && typeof request === "string" ? (
        <ConnectAssistant request={request} assistant={asked.assistantName} asksToEdit={asked.scopes.includes("work.write")} />
      ) : (
        <div>
          <h1 className="auth-title">Start again from the chat</h1>
          <p className="auth-lede">This page has expired. Go back to ChatGPT or Claude and press Connect again.</p>
        </div>
      )}
    </AuthShell>
  );
}
