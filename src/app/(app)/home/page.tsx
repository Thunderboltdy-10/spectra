import { ChatShell } from "@/features/spectra/pages/chat-shell";

/* The page is the same file for everyone: what is in it is read in the browser, once the account is here. */
export const dynamic = "force-static";

/** Home: the day at a glance, and the conversations started from it, in place. */
export default function HomePage() {
  return <ChatShell />;
}
