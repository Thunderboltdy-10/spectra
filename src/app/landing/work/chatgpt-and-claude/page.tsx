import type { Metadata } from "next";
import { ChatsPage } from "./chats-page";

/** For someone who already works in ChatGPT or Claude: what Spectra does inside them, and how to add it. */
export const metadata: Metadata = {
  title: "Spectra in ChatGPT and Claude",
  description: "Spectra opens inside ChatGPT and Claude. Ask there, and your notes, slides and deadlines are real documents in your own classes.",
  robots: { index: false, follow: false },
};

export default function ChatGptAndClaudePage() {
  return <ChatsPage />;
}
