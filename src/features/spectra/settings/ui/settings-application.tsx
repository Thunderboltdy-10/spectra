"use client";

import { desktopCan, useDesktop } from "../../desktop/desktop";
import { OverlayShortcutControl } from "../../desktop/overlay-shortcut-control";
import { TimeField } from "@/components/ui/when-fields";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { toast } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import { LifeKey } from "@/components/ui/life-moments";
import type { BarCommand } from "@/components/ui/adaptive-bar";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useSideHeld } from "@/components/ui/side-panel";
import { SelectField } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { SubPage } from "@/components/ui/sub-page";
import { IsolatedErrorBoundary } from "@/components/global-error-boundary";
import { Input } from "@/components/ui/input";
import { useTheme } from "@/components/theme-provider";
import { knownCapabilityIds } from "../../capabilities/catalog";
import { learnCommandIds } from "../known-commands";
import { useSpectraPreferences } from "../preference-store";
import { preferenceSaveStatus } from "../preference-save-status";
import type { PreferenceSection, SpectraPreferences } from "../schema";
import { clearSpectraMemory, exportSpectraMemory } from "../../data/api";
import { MemoryFilesSettings } from "./memory-files-settings";
import { RuntimeSettings } from "./runtime-settings";
import { AiAllowanceRow } from "./ai-allowance-settings";
import { settingText, useSettingsMeaning } from "./settings-meaning";
import { WorkHomeChoice } from "../../devices/work-home-choice";
import { undoDay, useTaskMove } from "../../school/task-move";
import { downloadDocumentBlob } from "../../components/artifact-studio-file-utils";
import { COMMAND_TABS } from "../../commands";
import { SMART_COMPLETION_TARGET } from "../../actions/protocol/semantic-action";
import {
  AREA_CHOICE_OPTIONS,
  PERMISSION_AREA_DESCRIPTIONS,
  PERMISSION_AREA_LABELS,
  PERMISSION_AREAS_SHOWN,
  areaChoice,
  areaChoicePatch,
  type AreaChoice,
} from "../schema/ai-permissions";
import { registerSettingsToggleControl } from "../../collaboration/settings-toggle-control";
import { SETTINGS_SECTIONS, isSettingsSection, type SettingsSectionId } from "../settings-sections";
import { settingsHref } from "../../app-map";

/*
 * The six sections, each its own address: /settings/<id> (01, "Settings").
 * Old addresses (?section=subscriptions, workbar, privacy) redirect to where
 * their rows went; see settings-sections.ts.
 */
const SECTIONS = SETTINGS_SECTIONS satisfies ReadonlyArray<{ id: string; label: string; icon: IconName }>;

const ISLAND_WAKE_OPTIONS = [
  { value: "prism", label: "Stays up" },
  { value: "icon", label: "Folds into Spectra's icon" },
  { value: "edge", label: "Hides until I reach for it" },
];

const RETENTION_OPTIONS = [
  { value: "15", label: "15 minutes" },
  { value: "30", label: "30 minutes" },
  { value: "60", label: "1 hour" },
  { value: "240", label: "4 hours" },
] as const;

type SectionId = SettingsSectionId;
const isSection = isSettingsSection;

function SettingGroup({ title, description, children }: { title: string; description: string; children: ReactNode }) {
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

function SettingRow({ label, description, choices, control }: { label: string; description?: string; choices?: readonly string[]; control: ReactNode }) {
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

function ToggleRow({ label, description, checked, onCheckedChange }: { label: string; description?: string; checked: boolean; onCheckedChange: (checked: boolean) => void }) {
  return <SettingRow label={label} description={description} control={<Switch checked={checked} onCheckedChange={onCheckedChange} aria-label={label} />} />;
}

function SelectRow({ label, description, value, options, onChange }: { label: string; description?: string; value: string; options: ReadonlyArray<{ value: string; label: string }>; onChange: (value: string) => void }) {
  return (
    <SettingRow label={label} description={description} choices={options.map((option) => option.label)} control={
      <SelectField ariaLabel={label} value={value} onChange={onChange} options={options} />
    } />
  );
}

type SectionProps<K extends PreferenceSection> = {
  p: SpectraPreferences[K];
  update: (patch: Partial<SpectraPreferences[K]>) => void;
};

const ISLAND_TAB_OPTIONS = [
  { value: "side", label: "Opens it beside the page" },
  { value: "card", label: "Keeps it over the island" },
];

const ISLAND_CENTRE_OPTIONS = [
  { value: "page", label: "Middle of the page" },
  { value: "screen", label: "Middle of the screen" },
];

function IslandSettings({ p, update }: SectionProps<"ai">) {
  return (
    <SettingGroup title="The island" description="How the island at the bottom of every page waits for you.">
      <SettingRow label="The island when you aren't using it" description="The icon opens as the pointer comes near it. Hidden, the island comes up when the pointer reaches the bottom of the screen. Ctrl+J opens it either way." control={<SelectField ariaLabel="The island when you aren't using it" value={p.islandWake} onChange={(islandWake) => update({ islandWake: islandWake as "prism" | "icon" | "edge" })} options={ISLAND_WAKE_OPTIONS} />} />
      <SettingRow label="Where the island sits" description="The middle of the page moves as side columns open and close. The middle of the screen stays put." control={<SelectField ariaLabel="Where the island sits" value={p.islandCentre} onChange={(islandCentre) => update({ islandCentre: islandCentre as "page" | "screen" })} options={ISLAND_CENTRE_OPTIONS} />} />
      <SettingRow label="Pressing a thread tab" description="Pointing at a tab shows its card and leaves the thread unread. Pressing it opens the thread in the side panel, or keeps it in the card." control={<SelectField ariaLabel="Pressing a thread tab" value={p.islandTabOpens} onChange={(islandTabOpens) => update({ islandTabOpens: islandTabOpens as "side" | "card" })} options={ISLAND_TAB_OPTIONS} />} />
      <ToggleRow label="Always show thread tabs" description="When off, quiet tabs tuck away until you point at the island." checked={p.islandTabsAlwaysShown} onCheckedChange={(islandTabsAlwaysShown) => update({ islandTabsAlwaysShown })} />
    </SettingGroup>
  );
}

function ConversationSettings({ p, update }: SectionProps<"ai">) {
  return (
    <SettingGroup title="Conversations" description="How new messages continue, and what stays open while Spectra works.">
      <ToggleRow label="Continue the current conversation" description="When off, an unassigned send begins a new conversation. Explicitly selected conversations still continue." checked={p.continueCurrentConversation} onCheckedChange={(continueCurrentConversation) => update({ continueCurrentConversation })} />
      <ToggleRow label="Open the thread when I send" description="When off, the answer rises from its tab when it is ready." checked={p.openConversationAfterSend} onCheckedChange={(openConversationAfterSend) => update({ openConversationAfterSend })} />
      <ToggleRow label="Open requests for input" description="Required questions expand automatically while the run waits for you." checked={p.expandRequiredInput} onCheckedChange={(expandRequiredInput) => update({ expandRequiredInput })} />
      <ToggleRow label="Keep completed runs nearby" checked={p.retainCompletedRunTabs} onCheckedChange={(retainCompletedRunTabs) => update({ retainCompletedRunTabs })} />
      {p.retainCompletedRunTabs ? <SettingRow label="Keep completed runs for" control={<SelectField ariaLabel="Keep completed runs for" value={String(p.completedRunRetentionMinutes)} onChange={(next) => update({ completedRunRetentionMinutes: Number(next) })} options={RETENTION_OPTIONS} />} /> : null}
    </SettingGroup>
  );
}

/*
 * Settings → Spectra AI → Permissions. Only the user changes these: the AI's
 * settings command refuses any patch that touches them (see ai-permissions.ts).
 */
const EDIT_CHOICES = [
  { value: "make", label: "Make the edit" },
  { value: "suggest", label: "Suggest it first" },
] as const;

function EditSettings({ p, update }: SectionProps<"ai">) {
  return (
    <SettingGroup title="Edits" description="A suggested edit waits in the artifact, where only you see it, until you accept or decline it.">
      <SelectRow
        label="When you ask for a change"
        description="Either way you can undo it. This covers documents, slides, spreadsheets, flashcards and quizzes."
        value={p.suggestEdits ? "suggest" : "make"}
        options={EDIT_CHOICES}
        onChange={(choice) => update({ suggestEdits: choice === "suggest" })}
      />
      <ToggleRow
        label="Look ahead at your work"
        description="Once a day, Spectra reads the work you're in the middle of and suggests a few edits in it. It changes nothing itself, and stops while you're away."
        checked={p.prepareWork}
        onCheckedChange={(prepareWork) => update({ prepareWork })}
      />
    </SettingGroup>
  );
}

function PermissionSettings({ p, update }: SectionProps<"ai">) {
  const stored = { permissionAskFirst: p.permissionAskFirst, permissionReadOff: p.permissionReadOff };
  return (
    <SettingGroup title="Permissions" description="Spectra reads and makes changes for you, and every change can be undone. Sending, inviting people, sharing, publishing and deleting always ask you first.">
      {PERMISSION_AREAS_SHOWN.map((area) => (
        <SelectRow
          key={area}
          label={PERMISSION_AREA_LABELS[area]}
          description={PERMISSION_AREA_DESCRIPTIONS[area]}
          value={areaChoice(stored, area)}
          options={AREA_CHOICE_OPTIONS}
          onChange={(choice) => update(areaChoicePatch(stored, area, choice as AreaChoice))}
        />
      ))}
    </SettingGroup>
  );
}

function SmartCompletionControl({ checked, onCheckedChange, refreshConfirmedPreferences }: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  refreshConfirmedPreferences: () => Promise<void>;
}) {
  const control = useRef<HTMLButtonElement>(null);
  const refresh = useRef(refreshConfirmedPreferences);
  refresh.current = refreshConfirmedPreferences;
  useEffect(() => {
    if (!control.current) return;
    return registerSettingsToggleControl(control.current, () => refresh.current());
  }, []);
  return <Switch ref={control} checked={checked} onCheckedChange={onCheckedChange} aria-label="Smart completion" command={SMART_COMPLETION_TARGET} />;
}

function WritingSettings({ p, update, refreshConfirmedPreferences }: SectionProps<"writing"> & {
  refreshConfirmedPreferences: () => Promise<void>;
}) {
  const ignored = p.autocorrectIgnored;
  return (
    <>
    <SettingGroup title="Autocorrect" description="Works in every place you write. Press Backspace straight after a correction to take it back; that word is then left alone.">
      <ToggleRow label="Correct spelling" description="English and Spanish slips, as each word ends. Nothing you write is sent anywhere to check it." checked={p.autocorrect} onCheckedChange={(autocorrect) => update({ autocorrect })} />
      <ToggleRow label="Capitalise sentences" description="And the days and months." checked={p.autocorrectCapitals} onCheckedChange={(autocorrectCapitals) => update({ autocorrectCapitals })} />
      <ToggleRow label="Quotes, dashes and symbols" description="In documents and slides: curly quotes, long dashes, arrows, fractions and 1st, 2nd, 3rd." checked={p.autocorrectPunctuation} onCheckedChange={(autocorrectPunctuation) => update({ autocorrectPunctuation })} />
      {ignored.length ? (
        <SettingRow
          label="Words left alone"
          description="Press one to have it corrected again."
          control={
            <div className="flex max-h-32 max-w-[280px] flex-wrap justify-end gap-1 overflow-y-auto">
              {ignored.map((word) => (
                <Button key={word} type="button" size="sm" variant="secondary" aria-label={`Correct ${word.replace(/^\^/, "")} again`} onClick={() => update({ autocorrectIgnored: ignored.filter((other) => other !== word) })}>
                  {word.replace(/^\^/, "")}
                </Button>
              ))}
            </div>
          }
        />
      ) : null}
    </SettingGroup>
    <SettingGroup title="Writing suggestions" description="Short phrase completions appear as you type. They never insert text until you accept them.">
      <SettingRow label="Smart completion" control={<SmartCompletionControl checked={p.smartCompletion} onCheckedChange={(smartCompletion) => update({ smartCompletion })} refreshConfirmedPreferences={refreshConfirmedPreferences} />} />
      <ToggleRow label="Quick Chat suggestions" checked={p.quickChatSuggestions} onCheckedChange={(quickChatSuggestions) => update({ quickChatSuggestions })} />
      <ToggleRow label="Document suggestions" checked={p.longFormSuggestions} onCheckedChange={(longFormSuggestions) => update({ longFormSuggestions })} />
      <SettingRow label="Suggestion delay" description={`${p.delayMs} ms after you pause`} control={<input aria-label="Suggestion delay" type="range" min={120} max={1200} step={20} value={p.delayMs} onChange={(event) => update({ delayMs: Number(event.target.value) })} />} />
    </SettingGroup>
    </>
  );
}

function ReminderSettings({ p, update }: SectionProps<"notifications">) {
  return (
    <SettingGroup title="Reminders" description="When Spectra nudges you about the work you have dated.">
      <SettingRow
        label="Reminder time"
        description="A task with a day but no time reminds you at this time, on the day or the days before, as you choose on the task."
        control={
          <TimeField label="Reminder time" className="w-[124px]" value={p.reminderTime} onChange={(time) => time && update({ reminderTime: time })} />
        }
      />
    </SettingGroup>
  );
}

function BriefSettings({ p, update }: SectionProps<"notifications">) {
  return (
    <SettingGroup title="Morning brief" description="The brief Spectra writes on Home each morning.">
      <ToggleRow
        label="Morning brief"
        description="When you wake, Home has yesterday in a few lines and what to do today, each one press away: artifact to make or pick up, tasks to open or add."
        checked={p.dailyBrief}
        onCheckedChange={(dailyBrief) => update({ dailyBrief })}
      />
      {p.dailyBrief ? (
        <SettingRow
          label="Wake-up time"
          description="Your brief is ready by this time each morning."
          control={
            <TimeField label="Wake-up time" className="w-[124px]" value={p.dailyBriefTime} onChange={(time) => time && update({ dailyBriefTime: time })} />
          }
        />
      ) : null}
    </SettingGroup>
  );
}

function AppearanceSettings({ p, update }: SectionProps<"appearance">) {
  const { setTheme } = useTheme();
  const applyTheme = (value: string) => {
    const theme = value as typeof p.theme;
    update({ theme });
    setTheme(theme === "system" ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : theme);
  };
  return (
    <SettingGroup title="Reading comfort" description="Text and motion preferences apply across every artifact type through the shared Spectra shell.">
      <SelectRow label="Theme" value={p.theme} options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} onChange={applyTheme} />
      <SelectRow label="Editor text" value={p.editorTextScale} options={[{ value: "small", label: "Small" }, { value: "default", label: "Default" }, { value: "large", label: "Large" }, { value: "extra_large", label: "Extra large" }]} onChange={(editorTextScale) => update({ editorTextScale: editorTextScale as typeof p.editorTextScale })} />
      <SelectRow label="Interface text" value={p.interfaceTextScale} options={[{ value: "default", label: "Default" }, { value: "large", label: "Large" }]} onChange={(interfaceTextScale) => update({ interfaceTextScale: interfaceTextScale as typeof p.interfaceTextScale })} />
      <SelectRow label="Contrast" description="High brings quieter text and lines closer to the main text." value={p.contrast} options={[{ value: "standard", label: "Standard" }, { value: "high", label: "High" }]} onChange={(contrast) => update({ contrast: contrast as typeof p.contrast })} />
      <SelectRow
        label="Motion"
        description="Reduced keeps short fades and drops travel. None stops every animation. Your system setting wins when it asks for less."
        value={p.motionLevel}
        options={[{ value: "full", label: "Full" }, { value: "reduced", label: "Reduced" }, { value: "none", label: "None" }]}
        onChange={(value) => {
          const motionLevel = value as typeof p.motionLevel;
          update({ motionLevel, reducedMotion: motionLevel !== "full" });
        }}
      />
      <ToggleRow label="Reveal answers as they're written" description="When off, each part of an answer appears whole." checked={p.streamingReveal} onCheckedChange={(streamingReveal) => update({ streamingReveal })} />
      <ToggleRow label="Shimmer on the line being written" checked={p.activeTailShimmer} onCheckedChange={(activeTailShimmer) => update({ activeTailShimmer })} />
    </SettingGroup>
  );
}

function FocusSettings({ p, update }: SectionProps<"accessibility">) {
  return (
    <SettingGroup title="Keyboard" description="How Spectra shows where you are when you move with the keyboard.">
      <ToggleRow label="Always show focus" description="The focus ring shows after a click too, not only when you use the keyboard." checked={p.alwaysVisibleFocus} onCheckedChange={(alwaysVisibleFocus) => update({ alwaysVisibleFocus })} />
    </SettingGroup>
  );
}

const START_PAGE_OPTIONS = [
  { value: "workspace", label: "Home" },
  { value: "library", label: "Library" },
  { value: "calendar", label: "Calendar" },
];

const CLOCK_OPTIONS = [
  { value: "locale", label: "As this device writes it" },
  { value: "12_hour", label: "12 hours (2:30 PM)" },
  { value: "24_hour", label: "24 hours (14:30)" },
];

function StartSettings({ p, update }: SectionProps<"general">) {
  const desktop = useDesktop();
  return (
    <SettingGroup title="Opening Spectra" description="Where Spectra opens when you arrive at Home.">
      <SelectRow label="Start page" description="Links to a thread or a piece of work still open where they point." value={p.startPage === "chat" ? "workspace" : p.startPage} options={START_PAGE_OPTIONS} onChange={(startPage) => update({ startPage: startPage as typeof p.startPage })} />
      <SelectRow label="Clock" description="How times are written when you pick one." value={p.timeFormat} options={CLOCK_OPTIONS} onChange={(timeFormat) => update({ timeFormat: timeFormat as typeof p.timeFormat })} />
      {desktopCan("overlay", desktop) ? (
        <SettingRow label="Spectra from anywhere" description="The shortcut that brings up the island over any app on this computer, to find something or ask Spectra." control={<OverlayShortcutControl />} />
      ) : null}
    </SettingGroup>
  );
}

const WORKBAR_TYPES = [
  "document", "sheets", "presentation", "quiz", "flashcard_deck",
  "planner_task", "timetable", "code", "whiteboard", "agent",
] as const;

const KNOWN_COMMAND_IDS = knownCapabilityIds();
learnCommandIds(KNOWN_COMMAND_IDS);

function workbarCommandName(commandId: string) {
  const leaf = commandId.split(".").at(-1) ?? commandId;
  return leaf.replaceAll(/([a-z])([A-Z])/g, "$1 $2").replace(/^\w/, (letter) => letter.toUpperCase());
}

function WorkbarSettings({ p, update }: SectionProps<"workbar">) {
  const [type, setType] = useState<(typeof WORKBAR_TYPES)[number]>("document");
  const layout = p[type] ?? {};
  const commandOverrides = Object.entries(layout.commands ?? {}).filter(([commandId]) =>
    KNOWN_COMMAND_IDS.has(commandId),
  );
  const tabs = layout.tabOrder ?? [...COMMAND_TABS[type]];
  const save = (next: typeof layout) => update({ [type]: next });
  const saveCommand = (commandId: string, override: NonNullable<typeof layout.commands>[string] | undefined) => {
    const commands = { ...layout.commands };
    if (!override || !Object.values(override).some((value) => value !== undefined)) {
      commands[commandId] = {};
    } else {
      commands[commandId] = override;
    }
    save({ ...layout, commands });
  };
  return (
    <SettingGroup title="Workbar layout" description="Layouts follow your account and update open editors without reloading them.">
      <SelectRow
        label="Artifact type"
        value={type}
        options={WORKBAR_TYPES.map((value) => ({ value, label: value.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase()) }))}
        onChange={(value) => setType(value as typeof type)}
      />
      {tabs.map((tab, index) => (
        <SettingRow key={tab} label={`${tab} tab`} description="Tab order" control={<div className="flex items-center gap-1"><Button aria-label={`Move ${tab} earlier`} size="sm" variant="ghost" disabled={index === 0} onClick={() => { const next = [...tabs]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; save({ ...layout, tabOrder: next }); }}>←</Button><Button aria-label={`Move ${tab} later`} size="sm" variant="ghost" disabled={index === tabs.length - 1} onClick={() => { const next = [...tabs]; [next[index], next[index + 1]] = [next[index + 1], next[index]]; save({ ...layout, tabOrder: next }); }}>→</Button></div>} />
      ))}
      {commandOverrides.map(([commandId, override]) => {
        const shippedName = workbarCommandName(commandId);
        return (
          <div key={commandId} className="rounded-card px-3.5 py-3">
            <LifeKey id={`command-override:${commandId}`} />
            <div className="text-ui font-medium text-[var(--text-primary)]">{override.label ?? shippedName}</div>
            <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
              <Input
                aria-label={`Name on the workbar for ${shippedName}`}
                className="h-8 min-w-[140px] max-w-[220px]"
                maxLength={48}
                value={override.label ?? ""}
                placeholder={shippedName}
                onChange={(event) => {
                  const label = event.target.value.slice(0, 48);
                  saveCommand(commandId, { ...override, label: label.length ? label : undefined });
                }}
              />
              <Button size="sm" variant="ghost" onClick={() => saveCommand(commandId, { ...override, pinned: !override.pinned })}>{override.pinned ? "Unpin" : "Pin"}</Button>
              <Button size="sm" variant="ghost" onClick={() => saveCommand(commandId, { ...override, hidden: !override.hidden })}>{override.hidden ? "Restore" : "Remove"}</Button>
            </div>
          </div>
        );
      })}
      <SettingRow label="Restore the shipped layout" description="Clears renamed labels, moved commands, the order of tabs, groups and commands, and hidden controls for this artifact type." control={<Button size="sm" variant="secondary" onClick={() => save({})}>Reset workbar</Button>} />
    </SettingGroup>
  );
}

/** For 30 days after tasks left the Library, a way to put them back. */
function SchoolTasksRow() {
  const school = useTaskMove();
  const hand = useTaskMove("hand");
  const rows = [
    { move: school, label: "Put school tasks back in the Library" },
    { move: hand, label: "Put the tasks you added back in the Library" },
  ].filter(({ move: { move } }) => move && (move.canUndo || move.state === "undoing"));
  if (!rows.length) return null;
  return (
    <SettingGroup title="Tasks" description="Tasks now live on Tasks, in School and on your calendar, not in the Library.">
      {rows.map(({ move: { move, undo, busy }, label }) => {
        const undoing = busy || move!.state === "undoing";
        return (
          <SettingRow
            key={label}
            label={label}
            description={move!.undoUntil ? `You can do this until ${undoDay(move!.undoUntil)}.` : undefined}
            control={<Button size="sm" variant="secondary" disabled={undoing} onClick={() => void undo()}>{undoing ? "Putting back…" : "Put back"}</Button>}
          />
        );
      })}
    </SettingGroup>
  );
}

function PrivacySettings() {
  const [busy, setBusy] = useState<"clear" | "export" | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  async function clearContext() {
    setBusy("clear");
    try {
      await clearSpectraMemory("CLEAR");
      toast.success("Personal context cleared.");
      setConfirmClear(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Personal context could not be cleared.");
    } finally {
      setBusy(null);
    }
  }
  async function exportContext() {
    setBusy("export");
    try {
      const result = await exportSpectraMemory();
      const blob = new Blob([JSON.stringify(result, null, 2)], { type: "application/json" });
      // Revoking right after click() can cancel the download in Safari.
      downloadDocumentBlob("spectra-personal-context.json", blob);
      toast.success("Personal context exported.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Personal context could not be exported.");
    } finally {
      setBusy(null);
    }
  }
  return (
    <>
    <SettingGroup title="What Spectra knows" description="The notes Spectra keeps about you. It writes these itself, and you can change or remove anything.">
      <SettingRow label="Profile and passport" description="See every note drawn as your passport, bring what ChatGPT, Claude or Gemini knows, and add notes of your own." control={<Button size="sm" variant="secondary" asChild><Link href="/profile">Open Profile</Link></Button>} />
      <MemoryFilesSettings />
    </SettingGroup>
    <SettingGroup title="Personal context" description="Inspectable controls for the private context Spectra can use across conversations.">
      <SettingRow label="Classes" description="Choose which ManageBac classes get their own workspace. Unchosen class work stays in General." control={<Button size="sm" variant="secondary" asChild><Link href="/school">Open School</Link></Button>} />
      <SettingRow label="Export personal context" description="Download a JSON copy for review." control={<Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => exportContext()}>{busy === "export" ? "Preparing…" : "Export"}</Button>} />
      <SettingRow label="Clear personal context" description={confirmClear ? "This removes the private retrieval context Spectra has learned. Your artifacts stay intact." : "Remove retrieval evidence without deleting your artifacts."} control={confirmClear ? <div className="flex items-center gap-1"><Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => setConfirmClear(false)}>Cancel</Button><Button size="sm" variant="destructive" disabled={busy !== null} onClick={() => clearContext()}>{busy === "clear" ? "Clearing…" : "Clear now"}</Button></div> : <Button size="sm" variant="destructive" disabled={busy !== null} onClick={() => setConfirmClear(true)}>Clear context</Button>} />
    </SettingGroup>
    </>
  );
}

export function SettingsApplication({ initialSection = "ai" }: { initialSection?: string }) {
  const [active, setActive] = useState<SectionId>(isSection(initialSection) ? initialSection : "ai");
  const { preferences, hydrated, saveError, saving, update, reset, refreshConfirmedPreferences } = useSpectraPreferences();
  const saveStatus = preferenceSaveStatus({ saving, saveError });
  // The section list folds into a popover while the Side holds work, or the window is narrow.
  const sideHeld = useSideHeld();
  const narrow = useSyncExternalStore(subscribeNarrow, isNarrow, wideOnServer);
  const folded = sideHeld || narrow;
  const [sectionsOpen, setSectionsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searching = query.trim().length > 0;
  const results = useRef<HTMLDivElement>(null);
  const [matches, setMatches] = useState(0);
  const meant = useSettingsMeaning(query, results);
  useEffect(() => { if (isSection(initialSection)) setActive(initialSection); }, [initialSection]);
  // Back and Forward between sections: the address says which one is open.
  useEffect(() => {
    const follow = () => {
      const id = window.location.pathname.split("/")[2] ?? "";
      setActive(isSection(id) ? id : "ai");
    };
    window.addEventListener("popstate", follow);
    return () => window.removeEventListener("popstate", follow);
  }, []);
  // Opened from Ctrl+K at one setting (`?setting=Theme`): that row comes into
  // view and glows once, so the eye lands on it.
  // Null outside the app router (tests, an embedded Settings).
  const landing = useSearchParams()?.get("setting") ?? null;
  useEffect(() => {
    if (!landing || searching) return;
    const frame = window.requestAnimationFrame(() => {
      const row = [...document.querySelectorAll<HTMLElement>("[data-setting-row]")].find(
        (element) => element.querySelector(".text-ui")?.textContent?.trim() === landing,
      );
      if (!row) return;
      row.scrollIntoView({ block: "center", behavior: "smooth" });
      row.dataset.arrived = "";
      window.setTimeout(() => delete row.dataset.arrived, 1800);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [landing, active, hydrated, searching]);
  // Searching shows every section at once and hides what doesn't match: a
  // row by its own words, a group by its title (then all its rows show), a
  // section by its name or anything left in it.
  useLayoutEffect(() => {
    const root = results.current;
    if (!root || !searching) return;
    const words = query.trim().toLowerCase().split(/\s+/);
    const has = (element: Element) => {
      const text = (element.textContent ?? "").toLowerCase();
      return words.every((word) => text.includes(word)) || meant.has(settingText(element));
    };
    let shown = 0;
    for (const section of root.querySelectorAll<HTMLElement>("[data-settings-section]")) {
      const groups = [...section.querySelectorAll<HTMLElement>("[data-setting-group]")];
      if (has(section.querySelector("[data-settings-section-name]")!)) {
        section.hidden = false;
        for (const group of groups) {
          group.hidden = false;
          for (const row of group.querySelectorAll<HTMLElement>("[data-setting-row]")) row.hidden = false;
        }
        shown += 1;
        continue;
      }
      let any = false;
      for (const group of groups) {
        const rows = [...group.querySelectorAll<HTMLElement>("[data-setting-row]")];
        const titled = has(group.querySelector("header") ?? group);
        let visible = 0;
        for (const row of rows) {
          row.hidden = !titled && !has(row);
          if (!row.hidden) visible += 1;
        }
        group.hidden = rows.length ? visible === 0 : !has(group);
        if (!group.hidden) any = true;
      }
      // A section built without rows (AI subscriptions, storage) matches by its words.
      section.hidden = groups.length ? !any : !has(section);
      if (!section.hidden) shown += 1;
    }
    setMatches(shown);
  }, [query, searching, preferences, hydrated, meant]);
  const updateSection = <K extends PreferenceSection>(section: K) => (patch: Partial<SpectraPreferences[K]>) => update(section, patch);
  const body: Record<SectionId, ReactNode> = {
    ai: (
      <div className="space-y-10">
        <SettingGroup title="This month" description="Spectra's AI comes with a monthly allowance. Conversations in progress always finish their answer.">
          <AiAllowanceRow />
        </SettingGroup>
        <ConversationSettings p={preferences.ai} update={updateSection("ai")} />
        <EditSettings p={preferences.ai} update={updateSection("ai")} />
        <PermissionSettings p={preferences.ai} update={updateSection("ai")} />
        <RuntimeSettings />
      </div>
    ),
    writing: <WritingSettings p={preferences.writing} update={updateSection("writing")} refreshConfirmedPreferences={refreshConfirmedPreferences} />,
    day: (
      <div className="space-y-10">
        <StartSettings p={preferences.general} update={updateSection("general")} />
        <BriefSettings p={preferences.notifications} update={updateSection("notifications")} />
      </div>
    ),
    appearance: (
      <div className="space-y-10">
        <AppearanceSettings p={preferences.appearance} update={updateSection("appearance")} />
        <IslandSettings p={preferences.ai} update={updateSection("ai")} />
        <FocusSettings p={preferences.accessibility} update={updateSection("accessibility")} />
        <WorkbarSettings p={preferences.workbar} update={updateSection("workbar")} />
      </div>
    ),
    notifications: <ReminderSettings p={preferences.notifications} update={updateSection("notifications")} />,
    storage: (
      <div className="space-y-10">
        <div className="max-w-5xl"><WorkHomeChoice /></div>
        <PrivacySettings />
        <SchoolTasksRow />
      </div>
    ),
  };
  const current = SECTIONS.find((section) => section.id === active) ?? SECTIONS[0];
  const choose = (id: SectionId) => {
    setActive(id);
    setSectionsOpen(false);
    // Each section is an address: Back returns to the one before.
    if (window.location.pathname !== settingsHref(id)) window.history.pushState(null, "", settingsHref(id));
  };
  const commands: BarCommand[] = [
    { id: "reset", icon: "undo", label: "Restore defaults", onSelect: reset },
  ];
  return (
    <main className="spectra-wave-y relative isolate h-full min-h-0 flex-1 overflow-auto" data-spectra-app-surface="true">
      <PageBody>
        <PageHeader
          title="Settings"
          commands={commands}
          barLabel="Settings commands"
          description="Changes follow your account and apply at once, everywhere you use Spectra."
        />
        <div className={`mt-6 flex min-w-0 gap-8 transition-opacity ${hydrated ? "opacity-100" : "opacity-70"}`}>
          {folded ? null : (
            <div className="w-48 shrink-0">
              <div className="sticky top-0">
                <SettingsSearch value={query} onChange={setQuery} />
                <SectionList active={searching ? null : active} onChange={(id) => { setQuery(""); choose(id); }} />
              </div>
            </div>
          )}
          <section
            className="@container/settings min-w-0 max-w-[1080px] flex-1"
            aria-labelledby="settings-section-title"
            data-spectra-section={active}
          >
            {folded ? <SettingsSearch value={query} onChange={setQuery} /> : null}
            {folded && !searching ? (
              <Popover open={sectionsOpen} onOpenChange={setSectionsOpen}>
                <PopoverTrigger asChild>
                  <Button variant="ghost" size="sm" className="-ml-2 mb-4" aria-label={`${current.label}. Choose a settings section`}>
                    <Icon name={current.icon} size={16} />
                    {current.label}
                    <Icon name="chevronDown" size={14} />
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-56">
                  <SectionList active={active} onChange={choose} />
                </PopoverContent>
              </Popover>
            ) : null}
            <h2 id="settings-section-title" className="sr-only">
              {current.label}
            </h2>
            <IsolatedErrorBoundary
              fallback={({ offline, retry }) =>
                offline ? (
                  <p className="py-6 text-caption text-[var(--text-secondary)]" role="status">
                    You’re offline. Settings for this computer still work; the rest come back when you are.
                  </p>
                ) : (
                  <div role="alert" className="flex flex-wrap items-center gap-3 py-6">
                    <p className="text-caption text-[var(--text-secondary)]">These settings didn&apos;t load.</p>
                    <Button size="sm" onClick={retry}>
                      Try again
                    </Button>
                  </div>
                )
              }
            >
              {saveStatus ? (
                <p className="pb-4 text-ui leading-5 text-[var(--text-primary)]" role="status" aria-live="polite">
                  {saveStatus}
                </p>
              ) : null}
              {searching ? (
                <div ref={results} className="space-y-14">
                  {SECTIONS.map((section) => (
                    <div key={section.id} data-settings-section={section.id} className="space-y-6">
                      <h3 data-settings-section-name className="flex items-center gap-2 text-caption font-medium text-[var(--text-secondary)]">
                        <Icon name={section.icon} size={16} />
                        {section.label}
                      </h3>
                      {body[section.id]}
                    </div>
                  ))}
                  {matches === 0 ? (
                    <p className="text-ui text-[var(--text-secondary)]" role="status">
                      No settings match &ldquo;{query.trim()}&rdquo;.
                    </p>
                  ) : null}
                </div>
              ) : (
                <SubPage group="settings" id={active} order={SECTIONS.findIndex((section) => section.id === active)}>
                  {body[active]}
                </SubPage>
              )}
            </IsolatedErrorBoundary>
          </section>
        </div>
      </PageBody>
    </main>
  );
}

/** Finds a setting by its words, across every section. Escape clears it. */
function SettingsSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div className="relative mb-3">
      <Icon name="search" size={16} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]" />
      <Input
        type="search"
        aria-label="Search settings"
        placeholder="Search settings"
        className="h-9 pl-8"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && value) {
            event.preventDefault();
            onChange("");
          }
        }}
      />
    </div>
  );
}

/** The sections, as a list beside the page or inside the folded popover. */
function SectionList({ active, onChange }: { active: SectionId | null; onChange: (id: SectionId) => void }) {
  return (
    <nav aria-label="Settings sections">
      <ul className="space-y-0.5">
        {SECTIONS.map((section) => (
          <li key={section.id}>
            <button
              type="button"
              data-icon-host
              aria-current={section.id === active ? "page" : undefined}
              onClick={() => onChange(section.id)}
              className="flex h-9 w-full min-w-0 items-center gap-2.5 rounded-control px-2.5 text-left text-ui text-[var(--text-secondary)] outline-none transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)] aria-[current=page]:bg-[var(--bg-hover)] aria-[current=page]:font-medium aria-[current=page]:text-[var(--text-primary)]"
            >
              <Icon name={section.icon} size={16} />
              <span className="truncate">{section.label}</span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

const NARROW = "(max-width: 899px)";
function subscribeNarrow(listener: () => void) {
  if (typeof window.matchMedia !== "function") return () => {};
  const media = window.matchMedia(NARROW);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}
const isNarrow = () => typeof window.matchMedia === "function" && window.matchMedia(NARROW).matches;
const wideOnServer = () => false;
