"use client";

import { useEffect, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { desktopInvoke } from "./desktop";

type Setting = { shortcut: string; defaultShortcut: string };

const MODIFIERS: Array<["ctrlKey" | "altKey" | "shiftKey" | "metaKey", string]> = [
  ["ctrlKey", "Ctrl"],
  ["altKey", "Alt"],
  ["shiftKey", "Shift"],
  ["metaKey", "Super"],
];

/** A pressed combination as the app reads it ("Ctrl+Shift+K"); null until a key joins a modifier. */
export function acceleratorFrom(event: Pick<KeyboardEvent, "ctrlKey" | "altKey" | "shiftKey" | "metaKey" | "code">) {
  const modifiers = MODIFIERS.filter(([flag]) => event[flag]).map(([, name]) => name);
  const code = event.code;
  if (!modifiers.length || !code || /^(Control|Alt|Shift|Meta|OS)(Left|Right)?$/.test(code)) return null;
  const key = code.startsWith("Key") ? code.slice(3) : code.startsWith("Digit") ? code.slice(5) : code;
  return [...modifiers, key].join("+");
}

function shown(shortcut: string) {
  return shortcut === "off" ? "Off" : shortcut.replace(/\+/g, " + ").replace("Super", "Win");
}

/**
 * The Ctrl+Space shortcut, changed in Settings (overlay.rs, `overlay_set_shortcut`).
 * Only rendered where the app says it has the overlay.
 */
export function OverlayShortcutControl() {
  const [setting, setSetting] = useState<Setting | null>(null);
  const [recording, setRecording] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    void desktopInvoke<Setting>("overlay_shortcut").then(setSetting, () => setSetting(null));
  }, []);

  const save = (shortcut: string) => {
    setRecording(false);
    void desktopInvoke<Setting>("overlay_set_shortcut", { shortcut }).then(
      (next) => {
        setSetting(next);
        setProblem(null);
      },
      (error: unknown) => setProblem(typeof error === "string" ? error : "That shortcut couldn't be used."),
    );
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!recording) return;
    event.preventDefault();
    if (event.key === "Escape") {
      setRecording(false);
      return;
    }
    const accelerator = acceleratorFrom(event);
    if (accelerator) save(accelerator);
  };

  if (!setting) return null;
  const off = setting.shortcut === "off";
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-1.5">
        {off ? null : (
          <Button size="sm" variant="ghost" onClick={() => save("off")}>
            Turn off
          </Button>
        )}
        {setting.shortcut !== setting.defaultShortcut ? (
          <Button size="sm" variant="ghost" onClick={() => save(setting.defaultShortcut)}>
            Use {shown(setting.defaultShortcut)}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="secondary"
          aria-label={recording ? "Press the new shortcut" : `Change the shortcut, now ${shown(setting.shortcut)}`}
          onClick={() => setRecording((value) => !value)}
          onKeyDown={onKeyDown}
          onBlur={() => setRecording(false)}
          className="min-w-[132px] font-medium tabular-nums"
        >
          {recording ? "Press keys…" : shown(setting.shortcut)}
        </Button>
      </div>
      {problem ? (
        <p role="status" className="max-w-[320px] text-right text-micro text-[var(--status-danger,var(--text-secondary))]">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
