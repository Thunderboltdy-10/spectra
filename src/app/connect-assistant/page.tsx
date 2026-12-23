import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { ConnectAssistant, StartAgain } from "@/features/spectra/assistants/connect-assistant";
import { readConnectRequest } from "@/features/spectra/assistants/oauth";
import { assistantsOn } from "@/features/spectra/assistants/open-to";

export const metadata: Metadata = { title: "Connect an assistant · Spectra", robots: { index: false }, referrer: "no-referrer" };

export default async function ConnectAssistantPage({ searchParams }: { searchParams: Promise<{ request?: string | string[] }> }) {
  if (!assistantsOn()) notFound();
  const { request } = await searchParams;
  const asked = await readConnectRequest(request);
  return (
    <AuthShell home="student">
      {asked && typeof request === "string" ? (
        <ConnectAssistant request={request} assistant={asked.assistantName} asksToEdit={asked.scopes.includes("work.write")} endsAt={asked.exp * 1_000} />
      ) : (
        <StartAgain />
      )}
    </AuthShell>
  );
}
