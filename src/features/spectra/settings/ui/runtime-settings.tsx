"use client";

import { RuntimeLogo } from "../../ai/runtime-logo";
import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select";
import { MAKER_NAME, onPlan } from "../../../../../shared/models";
import { ModelRows } from "./model-rows";
import { useModelsHere } from "../../ai/use-models-here";
import { PROVIDER_LABEL, providerProblem, useAgentRuntime } from "../../ai/use-agent-runtime";
import { accountLine, ProviderSetup, ProviderSignOut } from "../../ai/provider-setup";
import { useProgramsAway } from "../../ai/programs-away";
import { DEVICES_HREF } from "../../bridge/client";
import { useSpectraPreferences } from "../preference-store";
import type { SpectraPreferences } from "../schema";

type Ai = SpectraPreferences["ai"];

function Row({ label, description, control, mark }: { label: string; description?: string; control: ReactNode; mark?: ReactNode }) {
  return (
    <div data-setting-row data-setting-meaning={label} className="flex min-h-[68px] items-center gap-4 rounded-card px-3.5 py-3 transition-colors hover:bg-[var(--bg-secondary)] sm:px-4">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-ui font-medium text-[var(--text-primary)]">{mark}{label}</div>
        {description ? <div className="mt-0.5 max-w-2xl text-micro leading-[18px] text-[var(--text-secondary)]">{description}</div> : null}
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}

function Group({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <section data-setting-group className="grid gap-5 @min-[860px]/settings:grid-cols-[220px_minmax(0,1fr)] @min-[860px]/settings:gap-10">
      <header className="pt-2">
        <h2 className="font-display text-heading font-semibold text-[var(--text-primary)]">{title}</h2>
        <p className="mt-1 max-w-2xl text-caption leading-5 text-[var(--text-secondary)]">{description}</p>
      </header>
      <div className="space-y-1">{children}</div>
    </section>
  );
}

function ProviderRow({ provider }: { provider: "codex" | "claude" }) {
  const { status } = useAgentRuntime();
  const entry = status?.[provider];
  const name = PROVIDER_LABEL[provider];
  if (!entry) return <Row label={name} mark={<RuntimeLogo provider={provider} size={15} />} description="Checking this computer…" control={null} />;
  if (entry.state !== "ready") {
    return (
      <div>
        <Row label={name} mark={<RuntimeLogo provider={provider} size={15} />} description={providerProblem(provider, entry.state) ?? undefined} control={null} />
        <div className="px-3.5 pb-3 sm:px-4">
          <ProviderSetup provider={provider} entry={entry} />
        </div>
      </div>
    );
  }
  const description = [accountLine(entry), entry.version ? `version ${entry.version.replace(/^v/, "")}` : null].filter(Boolean).join(" · ");
  return (
    <Row
      label={name}
      mark={<RuntimeLogo provider={provider} size={15} />}
      description={description}
      control={
        <ProviderSignOut provider={provider} />
      }
    />
  );
}

/** Where this device has neither, both rows would only say the same. */
function Plans() {
  const unavailable = useProgramsAway();
  if (!unavailable) return (["claude", "codex"] as const).map((provider) => <ProviderRow key={provider} provider={provider} />);
  return (
    <Row
      label="Claude and ChatGPT"
      description={unavailable}
      control={<Button size="sm" variant="secondary" asChild><Link href={DEVICES_HREF}>Go to Computers</Link></Button>}
    />
  );
}

export function RuntimeSettings() {
  const { preferences, update } = useSpectraPreferences();
  const { status } = useAgentRuntime();
  const models = useModelsHere();
  const ai = preferences.ai;
  const choosing = models.connected.length > 0 || onPlan(models.settings.main.maker);
  return (
    <div className="space-y-10">
      <Group title="Models" description={`Who answers, and who helps.${choosing ? " A model you choose here is always its newest version." : ""}`}>
        {choosing ? (
          <ModelRows models={models} value={models.settings} onChange={models.setDefaults} />
        ) : (
          <Row label={`${MAKER_NAME.spectra} does it all`} description={status ? "Connect Claude or ChatGPT to choose who answers and who helps." : "Looking for Claude and ChatGPT…"} control={null} />
        )}
      </Group>
      <Group title="Your plans" description="Claude and ChatGPT answer on your own plan, through Spectra for desktop, with the same tools.">
        <Plans />
      </Group>
      <Group title="Thinking" description="How hard a model thinks before it answers. Low is quickest, High takes longer on hard work.">
        <Row label="Thinking" control={<SelectField ariaLabel="Thinking" value={ai.thinking} onChange={(thinking) => update("ai", { thinking: thinking as Ai["thinking"] })} options={[{ value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" }]} />} />
      </Group>
    </div>
  );
}
