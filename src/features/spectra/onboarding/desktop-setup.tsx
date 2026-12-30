"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { SubscriptionSetup } from "../ai/provider-setup";
import { MAKER_NAME, onPlan, PLAN_MAKERS } from "../../../../shared/models";
import { useAgentRuntime } from "../ai/use-agent-runtime";
import { useModelsHere } from "../ai/use-models-here";
import { ModelRows, type ModelSettingsPatch } from "../settings/ui/model-rows";
import { useBridgeHealth } from "../bridge/use-bridge";
import { desktopCan, desktopInvoke, useDesktop } from "../desktop/desktop";
import { runLocalDeviceAction } from "../devices/device-actions";
import { Foot, YesOrNot } from "./setup-answers";
import { keptModels, SKIP_MEANS, type SetupAnswer } from "./setup-script";
import { StageWords } from "./setup-stage";
import { StagePrism } from "./stage-prism";

/*
 * Spectra for desktop's own part of Setup (08), for someone who was set up
 * before it was on this computer: a folder, their own AI plan, where their
 * work is kept and which models answer and help, in the same thread beside the same pages. It begins once they
 * are signed in and the computer has joined, in the app or in the browser,
 * whichever sees it first, and never comes back.
 */

type Answer = (answer: SetupAnswer) => void;

export function DesktopHello({ computer, onGo }: { computer: "Mac" | "computer"; onGo: () => void }) {
  return (
    <div className="stage-hello">
      <StagePrism wave />
      <div className="stage-words">
        <h1>I&apos;m on this {computer} now.</h1>
        <p>So your folders, your Office files and your own AI plan can be part of Spectra too. A few questions and we&apos;re done.</p>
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
          <YesOrNot
            key="more"
            yes="Continue"
            no="Another one"
            busy={picking}
            onYes={() => onAnswer({ value: folders.length === 1 ? "one" : "several", label: folders.length === 1 ? folders[0]!.label : `${folders.length} folders` })}
            onNo={() => void pick()}
          />
        ) : (
          <YesOrNot yes="Pick a folder" busy={picking} means={SKIP_MEANS.folders} onYes={() => void pick()} onNo={() => onAnswer({ value: "", label: "Not now" })} />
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
      <div className="setup-plans">
        <SubscriptionSetup compact />
      </div>
      <Foot>
        {on.length ? (
          <Button variant="primary" size="sm" className="setup-go" onClick={() => onAnswer({ value: on.join(","), label: names.join(" and ") })}>
            Continue
          </Button>
        ) : (
          <Button variant="ghost" size="sm" onClick={() => onAnswer({ value: "", label: "Not now" })}>
            Not now
          </Button>
        )}
      </Foot>
    </>
  );
}

/** A computer that has just joined answers within this; after it the question goes on with what is known. */
const PLANS_MS = 12_000;

/** Who answers and who helps, filled in already: the maker's own suggestion, helpers the same, simple ones the cheapest. One press goes on. */
export function YourModels({ plans, busy, onAnswer }: { /** As the question before kept them: "codex,claude". */ plans: string; busy: string | null; onAnswer: Answer }) {
  // Known from before too, so a computer that is away for a moment doesn't leave the question without its answers.
  const models = useModelsHere();
  const { status } = useAgentRuntime();
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setLate(true), PLANS_MS);
    return () => window.clearTimeout(timer);
  }, []);
  const theirs = PLAN_MAKERS.filter((maker) => plans.split(",").includes(maker));
  const ready = theirs.filter((maker) => models.connected.includes(maker));
  // A plan still being read may hold the model they want: nothing is chosen for them meanwhile.
  const reading =
    !late &&
    theirs.some((maker) => {
      const state = status?.[maker]?.state;
      return !ready.includes(maker) && (!state || state === "no-bridge" || state === "error");
    });
  const [chosen, setChosen] = useState<ModelSettingsPatch>({});
  const { settings, modelOf } = models;
  const first = ready[0];
  const suggested = first && (models.offered(first).find((model) => model.recommended) ?? modelOf({ maker: first }));
  const value = { ...settings, ...(!onPlan(settings.main.maker) && first && suggested ? { main: { maker: first, family: suggested.family } } : {}), ...chosen };
  const name = modelOf(value.main)?.name ?? MAKER_NAME[value.main.maker];
  return (
    <>
      {reading ? (
        <p className="setup-waiting" role="status">
          <Icon name="working" size={14} animate />
          Looking at the models in your plan.
        </p>
      ) : (
        <div className="setup-models">
          <ModelRows models={models} value={value} onChange={(patch) => setChosen((before) => ({ ...before, ...patch }))} />
        </div>
      )}
      <Foot>
        <Button variant="primary" size="sm" className="setup-go" disabled={busy !== null || reading} onClick={() => onAnswer({ value: keptModels(value), label: name })}>
          Continue
        </Button>
      </Foot>
    </>
  );
}

export function DesktopReady({ folders, onHome }: { /** They picked at least one folder. */ folders: boolean; /** Home opens under the stage, and Setup ends. */ onHome: () => void }) {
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
          ) : folders ? (
            "Your folders stay in step even with this window closed."
          ) : (
            "You can add a folder from this computer any time, in Connections."
          )
        }
      >
        <Button variant="primary" className="stage-go" onClick={onHome}>
          Open Home
        </Button>
      </StageWords>
    </div>
  );
}
