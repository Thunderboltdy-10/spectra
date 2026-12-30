import type { ReactNode } from "react";
import { SelectField } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

/* The rows every settings section is made of. */

export function SettingGroup({ title, description, children }: { title: string; description: string; children: ReactNode }) {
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

export function SettingRow({ label, description, choices, control }: { label: string; description?: string; choices?: readonly string[]; control: ReactNode }) {
  // What meaning search reads: the words a person sees, with the choices a select hides.
  const meaning = [label, description, choices?.length ? `Choices: ${choices.join(", ")}` : null].filter(Boolean).join(". ");
  return (
    <div data-setting-row data-setting-meaning={meaning} className="group flex min-h-[68px] items-center gap-4 rounded-card px-3.5 py-3 transition-colors hover:bg-[var(--bg-secondary)] sm:px-4">
      <div className="min-w-0 flex-1">
        <div className="text-ui font-medium text-[var(--text-primary)]">{label}</div>
        {description ? <div className="mt-0.5 max-w-2xl text-micro leading-[18px] text-[var(--text-secondary)]">{description}</div> : null}
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}

export function ToggleRow({ label, description, checked, onCheckedChange }: { label: string; description?: string; checked: boolean; onCheckedChange: (checked: boolean) => void }) {
  return <SettingRow label={label} description={description} control={<Switch checked={checked} onCheckedChange={onCheckedChange} aria-label={label} />} />;
}

export function SelectRow({ label, description, value, options, onChange }: { label: string; description?: string; value: string; options: ReadonlyArray<{ value: string; label: string }>; onChange: (value: string) => void }) {
  return (
    <SettingRow label={label} description={description} choices={options.map((option) => option.label)} control={
      <SelectField ariaLabel={label} value={value} onChange={onChange} options={options} />
    } />
  );
}
