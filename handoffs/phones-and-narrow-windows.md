# Handoff: phones and narrow windows (December 25, 2026)

**State: Spectra works on a phone and in a narrow window or chat panel, tried in the running app; nothing deployed.** It
sits on top of the artifacts pass ([`artifacts-pass.md`](artifacts-pass.md), pull request 3), which has to reach `main`
first. No change to `convex/`, the Workers or the Bridge.

How it is meant to work is in [`SHELL.md`](../docs/design/SHELL.md) ("Width rules" and "On a phone"), with a line each in
the island, editor, Library, motion, Calendar and Mail documents.

## Where things are

| What | Where |
| --- | --- |
| What counts as a phone, the phone's Back, the keyboard, holding a finger | `src/features/spectra/shell/phone.ts`, `phone-query.ts` |
| The bar at the foot and More | `src/components/layout/phone-bar.tsx` |
| Sheets, and pulling them down | `src/components/ui/bottom-sheet.tsx`, `use-sheet-drag.ts`; `sheet` on `PopoverContent` |
| A page's panel as a tab on the bar | `PhonePanelTab` in `src/components/ui/side-panel.tsx` |
| An editor's tools at the foot | `phone-workbar.ts`, `artifact-workbar.tsx` |
| Styles | `src/styles/spectra-phone.css` (shell), `-work.css` (editors), `-pages.css` (pages) |
| Drawing something else in a narrow page | `src/components/ui/use-narrower-than.ts` |
| A phone in a test | `asPhone()` in `src/test/phone.ts` |

## Fixed on the way, on computers too

- The last message of a thread could stay hidden behind the reply field: its height was read while it was still sliding in.
- In a window under 768 px, a work opened beside Home covered the page with no way to close it, and squeezed the island.
- In a window under 1024 px the island lay over the rail.

## Not verified

- A real iPhone or Android phone: the on-screen keyboard, Safari's zoom, the notch and the phone's own Back were only
  tried in Chromium pretending to be one.
- The phone apps of ChatGPT and Claude.
- Mail with a real account: the local app has none, so only drafts and the empty states were seen.
