"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { SubscriptionSetup } from "../ai/provider-setup";
import { useAgentRuntime } from "../ai/use-agent-runtime";
import { useBridgeHealth } from "../bridge/use-bridge";
import { desktopCan, desktopInvoke, useDesktop } from "../desktop/desktop";
import { runLocalDeviceAction } from "../devices/device-actions";
import { Foot, NotNow } from "./setup-answers";
import { setSetupScene } from "./setup-scene";
import { SKIP_MEANS, type SetupAnswer } from "./setup-script";
import { StageWords } from "./setup-stage";
import { StagePrism } from "./stage-prism";

/*
 * Spectra for desktop's own part of Setup (08), for someone who was set up
 * before it was on this computer: a folder, their own AI plan and where their
 * work is kept, in the same thread beside the same pages. It begins once they
 * are signed in and the computer has joined, in the app or in the browser,
 * whichever sees it first, and never comes back.
 */

type Answer = (answer: SetupAnswer) => void;

export function DesktopHello({ computer, onGo }: { computer: "Mac" | "computer"; onGo: () => void }) {
  return (
    <div className="stage-hello">
      <StagePrism />
      <div className="stage-words">
        <h1>I&apos;m on this {computer} now.</h1>
        <p>So your folders, your Office files and your own AI plan can be part of Spectra too. Three questions and we&apos;re done.</p>
        <Button variant="primary" className="stage-go" onClick={onGo}>
          Let&apos;s go
        </Button>
      </div>
    </div>
  );
}

/** Folders picked in the computer's own window; each is shown as it joins. */
export function DesktopFolders({ onAnswer }: { onAnswer: Answer }) {
  const { status } = useBridgeHealth();
  const [picking, setPicking] = useState(false);
  const [said, setSaid] = useState("");
  const folders = (status?.mounts ?? []).filter((mount) => mount.selectionKind !== "onenote");
  const pick = async () => {
    setPicking(true);
    setSaid("");
    const outcome = await runLocalDeviceAction({ action: "add_folder" });
    setPicking(false);
    if (outcome.status !== "completed") setSaid(outcome.message ?? "That folder couldn't be added. Try again.");
  };
  return (
    <>
      {folders.length ? (
        <ul className="setup-folders" aria-label="Folders on this computer">
          {folders.map((folder) => (
            <li key={folder.id}>
              <Icon name="folder" size={18} />
              <span>{folder.label}</span>
              <Icon name="check" size={14} />
            </li>
          ))}
        </ul>
      ) : null}
      {picking || said ? (
        <p className="setup-waiting" role="status">
          {picking ? <Icon name="working" size={14} animate /> : null}
          {picking ? "Pick it in the window that opened." : said}
        </p>
      ) : null}
      <Foot>
        {folders.length ? (
          <>
            <Button variant="primary" size="sm" className="setup-go" disabled={picking} onClick={() => onAnswer({ value: folders.length === 1 ? "one" : "several", label: folders.length === 1 ? folders[0]!.label : `${folders.length} folders` })}>
              Carry on
            </Button>
            <Button variant="ghost" size="sm" disabled={picking} onClick={() => void pick()}>
              Another one
            </Button>
          </>
        ) : (
          <>
            <Button variant="primary" size="sm" className="setup-go" disabled={picking} onClick={() => void pick()}>
              Pick a folder
            </Button>
            <NotNow label="Not now" means={SKIP_MEANS.folders} onSkip={() => onAnswer({ value: "", label: "Not now" })} />
          </>
        )}
      </Foot>
    </>
  );
}

export function DesktopPlans({ onAnswer }: { onAnswer: Answer }) {
  const { status } = useAgentRuntime();
  const on = (["codex", "claude"] as const).filter((provider) => status?.[provider]?.state === "ready");
  const names = on.map((provider) => (provider === "codex" ? "ChatGPT" : "Claude"));
  return (
    <>
      <SubscriptionSetup compact />
      <Foot>
        {on.length ? (
          <Button variant="primary" size="sm" className="setup-go" onClick={() => onAnswer({ value: on.join(","), label: names.join(" and ") })}>
            Carry on
          </Button>
        ) : (
          <Button variant="ghost" size="sm" onClick={() => onAnswer({ value: "", label: "No plan" })}>
            I don&apos;t have one
          </Button>
        )}
      </Foot>
    </>
  );
}

export function DesktopReady({ onHome, onDone }: { /** Home opens under the stage. */ onHome: () => void; onDone: () => void }) {
  const desktop = useDesktop();
  const over = desktopCan("overlay", desktop);
  const [keys, setKeys] = useState<string[] | null>(null);
  useEffect(() => {
    if (!over) return;
    void desktopInvoke<{ shortcut: string }>("overlay_shortcut").then(
      ({ shortcut }) => setKeys(shortcut === "off" ? null : shortcut.replace("Super", "Win").split("+")),
      () => undefined,
    );
  }, [over]);
  const going = useRef(false);
  const go = () => {
    if (going.current) return;
    going.current = true;
    onHome();
    setSetupScene({ page: true });
    window.setTimeout(onDone, 700);
  };
  return (
    <div className="stage-hello" data-last>
      <StagePrism />
      <StageWords
        title="That's everything."
        about={
          keys ? (
            <>
              Press {keys.map((key) => <kbd key={key}>{key}</kbd>)} in any app and I open over it.
            </>
          ) : (
            "Your folders stay in step even with this window closed."
          )
        }
      >
        <Button variant="primary" className="stage-go" onClick={go}>
          Open Home
        </Button>
      </StageWords>
    </div>
  );
}
