import { AgentLibraryShell } from "@/features/spectra/pages/agent-library-shell";

/* The page is the same file for everyone: what is in it is read in the browser, once the account is here. */
export const dynamic = "force-static";

export default function AgentsPage() {
  return (
    <AgentLibraryShell />
  );
}
