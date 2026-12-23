"use client";

import { createContext, useContext, useState } from "react";
import { Button } from "@/components/ui/button";
import { RuntimeLogo } from "../ai/runtime-logo";

/** The chat Spectra stands beside, for the few things a page can hand to it. Null in Spectra's own window. */
export type ChatBeside = {
  assistantName: string;
  /** Whether setting up from what the assistant knows is still to be offered. */
  setUp: "due" | "open" | "over";
  /** Says something in the chat as the person. */
  say: (text: string) => void;
  skipSetUp: () => void;
};

const Beside = createContext<ChatBeside | null>(null);
export const ChatBesideProvider = Beside.Provider;
export const useChatBeside = () => useContext(Beside);

/** On Home beside a chat: the assistant sets Spectra up from what it already knows. */
export function SetUpWithChat() {
  const chat = useChatBeside();
  const [asked, setAsked] = useState(false);
  if (!chat || asked || chat.setUp === "over") return null;
  return (
    <section className="finish-strip setup-strip" aria-labelledby="setup-with-chat">
      <div className="finish-strip-row">
        <RuntimeLogo provider={chat.assistantName === "Claude" ? "claude" : "codex"} size={20} />
        <h2 id="setup-with-chat">Set up with {chat.assistantName}</h2>
        <p>It adds your subjects, work and dates from what it already knows. You choose what goes in.</p>
        <Button
          size="sm"
          onClick={() => {
            setAsked(true);
            chat.say("Set up my Spectra with what you already know about my schoolwork.");
          }}
        >
          Set up
        </Button>
        <button type="button" className="finish-hide" onClick={chat.skipSetUp}>
          Hide
        </button>
      </div>
    </section>
  );
}
