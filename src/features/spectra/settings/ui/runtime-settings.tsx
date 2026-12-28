"use client";

import { RuntimeLogo } from "../../ai/runtime-logo";
import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select";
import { claudeModelAlias } from "../../ai/model-config";
import { PROVIDER_LABEL, providerProblem, useAgentRuntime } from "../../ai/use-agent-runtime";
import { ProviderSetupButton } from "../../ai/provider-setup";
import { bridgeUnavailableReason, useBridgeAvailability } from "../../bridge/availability";
import { DEVICES_HREF } from "../../bridge/client";
import { useSpectraPreferences } from "../preference-store";
import type { SpectraPreferences } from "../schema";

type Ai = SpectraPreferences["ai"];

/** BridgeConnection tells this computer's Bridge about the choice, now or when it next opens. */
export function applyRuntimeChoice(runtime: Ai["runtime"], update: (patch: Partial<Ai>) => void) {
  update({ runtime, runtimeChosen: true });
}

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

function ProviderRow({ provider, model, onModel }: {
  provider: "codex" | "claude";
  model: string;
  onModel: (model: string) => void;
}) {
  const { status } = useAgentRuntime();
  const unavailable = bridgeUnavailableReason(useBridgeAvailability());
  const entry = status?.[provider];
  const name = PROVIDER_LABEL[provider];
  if (unavailable) {
    return (
      <Row
        label={name}
        mark={<RuntimeLogo provider={provider} size={15} />}
        description={unavailable}
        control={<Button size="sm" variant="secondary" asChild><Link href={DEVICES_HREF}>Go to Computers</Link></Button>}
      />
    );
  }
  if (!entry) return <Row label={name} mark={<RuntimeLogo provider={provider} size={15} />} description="Checking this computer…" control={null} />;
  if (entry.state !== "ready") {
    return <Row label={name} mark={<RuntimeLogo provider={provider} size={15} />} description={providerProblem(provider, entry.state) ?? undefined} control={<ProviderSetupButton provider={provider} state={entry.state} />} />;
  }
  const plan = entry.plan ? `${entry.plan.charAt(0).toUpperCase()}${entry.plan.slice(1)} plan` : null;
  const signedIn = entry.account ? `Signed in as ${entry.account}` : "Signed in";
  const description = [plan ? `${signedIn}, ${plan}` : signedIn, entry.version ? `version ${entry.version.replace(/^v/, "")}` : null].filter(Boolean).join(" · ");
  return (
    <Row
      label={name}
      mark={<RuntimeLogo provider={provider} size={15} />}
      description={description}
      control={
        <SelectField
          ariaLabel={`${name} model`}
          value={model}
          onChange={onModel}
          // "" is Radix's empty value, which shows the placeholder: say what it means.
          placeholder="Preferred"
          options={[{ value: "", label: "Preferred" }, ...entry.models.map((item) => ({ value: item.id, label: item.label }))]}
        />
      }
    />
  );
}

/**
 * What a run tries after the person's own runtime, in their order. The other
 * subscription is offered only when it is ready on this computer.
 */
/** Select items cannot carry an empty value, so an empty order is "stop". */
const STOP = "stop";
export const runtimeThenValue = (then: readonly string[]) => then.join(",") || STOP;

export function runtimeThenOptions(runtime: "codex" | "claude", otherReady: boolean, current: readonly string[]) {
  const other = runtime === "codex" ? "claude" : "codex";
  const name = PROVIDER_LABEL[other];
  const options = [
    ...(otherReady ? [{ value: `${other},spectra`, label: `${name}, then Spectra AI` }] : []),
    { value: "spectra", label: "Spectra AI" },
    ...(otherReady ? [{ value: other, label: name }] : []),
    { value: STOP, label: "Stop" },
  ];
  const value = runtimeThenValue(current);
  // A saved choice stays visible after that runtime stops being ready.
  if (!options.some((option) => option.value === value))
    options.unshift({ value, label: current.map((item) => (item === "spectra" ? "Spectra AI" : PROVIDER_LABEL[item as "codex" | "claude"])).join(", then ") });
  return options;
}

function RuntimeThenRow({ runtime, then, onThen }: {
  runtime: "codex" | "claude";
  then: Ai["runtimeThen"];
  onThen: (then: Ai["runtimeThen"]) => void;
}) {
  const { status } = useAgentRuntime();
  const other = runtime === "codex" ? "claude" : "codex";
  return (
    <Row
      label="If it can't answer"
      control={
        <SelectField
          ariaLabel="If it can't answer"
          value={runtimeThenValue(then)}
          onChange={(value) => onThen((value && value !== STOP ? value.split(",") : []) as Ai["runtimeThen"])}
          options={runtimeThenOptions(runtime, status?.[other]?.state === "ready", then)}
        />
      }
    />
  );
}

export function RuntimeSettings() {
  const { preferences, update } = useSpectraPreferences();
  const { status } = useAgentRuntime();
  const ownAgentOff = Boolean(bridgeUnavailableReason(useBridgeAvailability()));
  const ai = preferences.ai;
  const patch = (next: Partial<Ai>) => update("ai", next);
  return (
    <div className="space-y-10">
      <Group
        title="AI model"
        description="Spectra AI answers unless you choose your own Codex or Claude Code subscription, which runs through Spectra for desktop with the same tools. Scheduled runs always use Spectra AI."
      >
        <Row
          label="Default AI"
          control={
            <SelectField
              ariaLabel="Default AI"
              value={ai.runtime}
              onChange={(runtime) => applyRuntimeChoice(runtime as Ai["runtime"], patch)}
              options={[
                { value: "codex", label: "Codex", disabled: ownAgentOff },
                { value: "claude", label: "Claude Code", disabled: ownAgentOff },
                { value: "spectra", label: "Spectra AI" },
              ]}
            />
          }
        />
        {ai.runtime === "codex" || ai.runtime === "claude" ? (
          <RuntimeThenRow runtime={ai.runtime} then={ai.runtimeThen} onThen={(runtimeThen) => patch({ runtimeThen })} />
        ) : null}
        <ProviderRow provider="codex" model={ai.codexModel} onModel={(codexModel) => patch({ codexModel })} />
        <ProviderRow provider="claude" model={claudeModelAlias(ai.claudeModel, status?.claude.models)} onModel={(claudeModel) => patch({ claudeModel })} />
      </Group>
      <Group title="Thinking" description="How hard the model thinks before it answers. Low is quickest, High takes longer on hard work.">
        <Row label="Thinking" control={<SelectField ariaLabel="Thinking" value={ai.thinking} onChange={(thinking) => patch({ thinking: thinking as Ai["thinking"] })} options={[{ value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" }]} />} />
      </Group>
    </div>
  );
}
