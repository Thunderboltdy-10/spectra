"use client";

/** The keys a terminal needs and a phone's keyboard hasn't. Shown where fingers do the pressing. */
const KEYS: Array<[label: string, says: string, sent: string]> = [
  ["esc", "Escape", "\u001b"], ["tab", "Tab", "\t"], ["ctrl C", "Control C, stops what runs", "\u0003"], ["ctrl D", "Control D", "\u0004"],
  ["↑", "Up", "\u001b[A"], ["↓", "Down", "\u001b[B"], ["←", "Left", "\u001b[D"], ["→", "Right", "\u001b[C"],
];

export function TouchKeys({ onKey }: { onKey: (text: string) => void }) {
  return (
    <div className="code-touch-keys" role="toolbar" aria-label="Keys for the terminal">
      {KEYS.map(([label, says, sent]) => (
        // Pressing one leaves the keyboard open.
        <button key={label} type="button" aria-label={says} onPointerDown={(event) => event.preventDefault()} onClick={() => onKey(sent)}>{label}</button>
      ))}
    </div>
  );
}
