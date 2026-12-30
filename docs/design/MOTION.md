# Motion

Motion shows what changed and where it went. Nothing moves at rest; a touch gets an answer at once; work that is
happening shows where it happens. Every animation stays smooth while it runs, can be interrupted, and leads into the
next state without a jump.

The field and the prism, which carry most of Spectra's life, are defined in [LIFE.md](LIFE.md). This document covers
how interface elements themselves move.

## Principles

1. **Continuous.**
   - Spatial motion uses springs, not fixed tweens.
   - Any animation can be interrupted and continues from where it is.
   - Nothing snaps, flashes or restarts.
2. **Causal.**
   - Things come from where they were and go where they are going.
   - A card opening grows from the card. A thread joining the island streams to the island.
3. **Physical.** Things have weight and momentum:
   - a flick keeps going;
   - a drop settles;
   - a press compresses and rebounds.

   Neighbours react: tabs part for a dragged tab, and rows ease aside for a dropped row.
4. **Quiet at rest.** When nothing is happening, nothing moves except the prism's breath.
5. **Light means life.** Spectral light marks real activity only, and fades after it ends.
6. **Reduced motion is designed, not dropped.**
   - Every effect has a reduced variant: cross-fades instead of travel, and a static light instead of a sweep.

## Tokens

The same values exist in CSS (`spectra-app.css`, `:root`) and in JavaScript (`src/features/spectra/motion/tokens.ts`
and `grammar.ts`, for framer-motion).

| Token | Value | Use |
| --- | --- | --- |
| `--motion-instant` | 80 ms | Press feedback |
| `--motion-fast` | 120 ms | Hover, closing menus, small state changes |
| `--motion-base` | 220 ms | Opening menus and popovers, things that appear |
| `--motion-slow` | 360 ms | Sheets sliding in, morphs |
| `deliberate` (JS) | 480 ms | Longer morphs |
| `--motion-spring` with `--ease-spring` | 420 ms | Presses rebounding, toggles settling, with a slight overshoot |
| `--ease-standard` | `cubic-bezier(0.22, 1, 0.36, 1)` | The default: fast start, long soft end |
| `--ease-out-expo` | `cubic-bezier(0.16, 1, 0.3, 1)` | Pointer travel, presence settling, floating surfaces opening |
| `--ease-in-out` | `cubic-bezier(0.65, 0, 0.35, 1)` | Morphs that reverse direction |

Named moves for framer-motion (`grammarFor`): **reveal** (220 ms, 6 px travel), **morph** (a spring, stiffness 300,
damping 32), **presence** (350 ms, 4 px), **completion** (300 ms, 3 px), **recovery** (260 ms), **ownership** (120 ms,
2 px) and **focus** (900 ms). Choreography with several steps (a thread arriving, a morph through particles) runs up
to 900 ms with steps overlapping. Only feedback to a direct touch is instant.

**Motion levels.** Settings › Appearance › Motion offers Full, Reduced and None; the lower of that and the system
setting wins. Reduced: JavaScript moves run at 40% of their time with at most 1 px of travel; CSS animations land on
their last frame and transitions become a 60 ms cross-fade. None: everything stops.

**What animates.** Only `transform`, `opacity` and `filter`. Layout changes use FLIP or layout animations, never
animated layout properties.

**Tools.**

- `framer-motion` for layout and shared elements;
- the View Transitions API for route changes;
- CSS for micro states;
- the life engine (see [LIFE.md](LIFE.md)) for anything made of particles.

## Catalogue

### Controls

- **Press.** Every press compresses slightly, rebounds with a spring, and sends a ripple into the field.
- **Hover.** Hover raises tone, not size.
- **Focus.** Focus rings draw in.
- **Toggles.** They slide with a spring, and the knob overshoots slightly.
- **Menus, popovers and select lists** (`spectra-float`) open from their trigger with a fade, a 2% scale and a 4 px
  settle toward the side they open on (220 ms), and close faster than they open (120 ms).
- **Sheets** travel 24 px in from their edge (360 ms). Nothing behind a dialog is dimmed.
- **Tooltips.** Every icon-only control has a tooltip with its name and shortcut, after about 500 ms (instantly once
  one tooltip is showing). Controls are designed so the tooltip is rarely needed.

### Drag and drop

- **Picking up.** The picked item lifts: its scale grows to 1.02, it gains elevation and tilts slightly with its
  velocity.
- **Moving.** Neighbours make room with springs, and the item leaves a faint wake in the field.
- **Dropping.** The item settles with a short overshoot, and the target ripples.
- **Cancelling.** A cancelled drag flies back along its path.

### Panels

- Opening, closing and collapsing slide from the panel's edge, while the content fades in after the frame.
- The rail's switch between full and icons is a morph: labels fade while the width springs.
- When the Side floats over the stage, it rises with elevation.
- On a phone a panel rises from the foot and follows the finger that pulls it down: let go far enough down, or
  with a flick, it leaves; otherwise it springs back.

### Pages and sub-pages

- Sub-pages and folders open inside the page: the rail, the page title and the tabs stay still, and only the content
  changes, sliding in from the right when going deeper and from the left when going back (View Transitions).
- Back restores scroll positions, open sections, selection, filters and the tab before the first paint, so nothing
  jumps to the top. The row that was opened lights up briefly when the person comes back to it
  (`docs/workspace/01-map.md`, "Moving around without getting lost").

### Shared elements

- **Library card → artifact:** the thumbnail grows into the editor.
- **Side artifact ↔ fullscreen artifact.**
- **Threads view row → island tab:** particles stream into the tab.
- **Artifact card in a thread → the opened artifact.**
- **Closing a work → its card:** the work folds back into its card, if the card is on the page or appears on the page the user returns to. A work replaced by another in the same place (switching tabs) does not fold.
- **A finished work → its sleeve:** its papers glide in, the flap folds and is sealed ([WORK.md](../product/WORK.md#finishing-a-work)).

### Spectra writing (AI light)

**Writing into an artifact** (`docs/workspace/07-ai.md`, "Writing inside artifacts").

- What the AI writes is saved at once; only the showing is paced (`hand/writing-pace.ts`): one steady pace, about 40
  words a second, with a short breath at commas, full stops and new paragraphs. Only a long text goes quicker, evenly
  from its start. Never a block at a time, never a burst, and nothing is skipped.
- A new artifact is written as Spectra thinks of it, in its own editor. What is still to come is not seen, and what is
  written never moves. Each word goes from Spectra's ink to the page's own colour in 420 ms.
- Tables come row by row, a slide's objects one at a time, a sheet cell by cell in reading order with its charts last.
- It never goes back over what it wrote. A later edit is one smooth scroll to the place, and only the words that change.
- No frames, boxes, tints or bands round what Spectra changes: the caret and the ink are all there is.
- When the person types in the same block, the pacing stops and the rest is shown at once.
- Reduced motion: no word-by-word reveal; the words are simply there.

**Spectra's cursor.** One arrow, on pages and in artifacts, that becomes a caret where words are written
(`hand/motion.ts` holds the numbers).

- A reach takes 90 to 400 ms by distance and size, on a slight curve that slows into its target. A press dips the arrow and the
  control for about 90 ms.
- It stays where it last worked while the task goes on, and sets out for the next thing from there. It leaves 0.9 s after
  the task is over. It says its name only while it crosses the page, never over words.
- It is never drawn where its place is not visible. The page moves with it only while someone watches, on a spring
  that keeps the work in the middle band.
- It goes by "Pablo's AI" for everyone. Another person, and their AI, is the same cursor in that person's colour.
- Reduced motion: it is simply there, without the reach.

### The highlight

Points at the part of the screen that matters now, then goes (`highlight/highlight.ts`, `spectra-highlight.css`).

- One thin line (1.5 px) in Spectra's own colour, not the spectrum, goes once round the thing (1.1 s) with barely a glow, holds while
  it is read, and fades. It is gone after 3 s by itself. It says "here", and should never be the loudest thing on the page.
- It is laid over the page and follows the thing as the page scrolls, so nothing moves. What is out of view is scrolled to
  first. It passes under panels and dialogs unless it points into one.
- One at a time: the newest wins.
- Showing how something is done is Spectra's cursor using the real thing (`onboarding/demo-hand.ts`), only in Setup.
- For pointing only: Spectra showing where something is, Setup, "Show me around", a setting opened by name. Never to
  decorate, to ask for attention unasked, or on a loop.
- Reduced motion: the whole line fades in and out, without running round.

### Streaming text in a thread

- Words fade in from a slight blur to sharp, at a steady rate.
- A small buffer smooths uneven network chunks, so text never stutters or jumps.
- The scroll follows, unless the user has scrolled up.
- A reply starts as light that leaves the prism and crosses the field to where its first words go. A little light then follows the writing front, and when the reply is complete the paper pulses softly where the words settled.

### The light that draws a card

- For what the island brings up by itself: a question, an OK, "Finished" (`island/card-light.ts`,
  [ISLAND.md](ISLAND.md#how-a-card-comes-and-goes)). From both ends of the island's top border to the middle, up, and round the card
  anticlockwise, in 780 ms; the border keeps a hint of violet for 260 ms more.
- Leaving is plain: 170 ms, down a little and out. An answer lights the border once first.
- Reduced motion: neither.

### Captions

- The current caption has light running slowly along its left edge.
- When a step completes, the light settles into a done mark, and the title changes to past tense with a quick
  cross-fade.
- When the run ends, the trace folds into one line.

### Artifact status

See [EDITORS.md](EDITORS.md#the-status-control). State changes animate inside the glyph:

- a cloud fills as it saves;
- arrows turn while syncing;
- a shackle closes when the file is locked.

They never animate as a separate banner.

## Performance

Spectra is gaining a great deal of life, and it must not get slower. These budgets apply to every lane, from the first
commit.

**Heavy libraries.**

- There is no WebGL and no 3D library in the app.
- Heavy libraries (editors, charts, code runtimes) load only when the user first needs them.

**Ambient effects.**

- The field runs in a worker and sleeps at rest (see [LIFE.md](LIFE.md#budgets-and-tiers)).
- Main-thread animation work stays under about 2 ms per frame.
- Animation pauses when the tab is hidden or the element is offscreen.

**What to animate.**

- Animate `transform`, `opacity` and `filter` only.
- No animation loops driven by layout.
- Lists longer than 100 rows are virtualised.

**Weak devices.**

- Every effect has a cheaper tier. The tier is chosen once, from device signals and early frame times.
- A device with 2 GB of memory or less, or one that takes over 1.5 s to build the Library index, gets the cheaper
  tier and runs sorting and search without the extra worker (`docs/workspace/06-data.md`, "Loading fast").
- Reduced motion is its own designed tier, not a broken one.

**Targets on a mid-range laptop.**

- INP under 200 ms.
- No long tasks over 50 ms during interaction.
- Route JavaScript growth is justified in each lane's report.
