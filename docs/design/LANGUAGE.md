# Design language

## Paper, ink and light

| Material | What it is | Rules |
| --- | --- | --- |
| Paper | Every surface: the app background, panels, cards and menus | Warm neutrals. Layers are told apart by tone, not borders. Never coloured. |
| Ink | Text, icons, primary buttons, focus rings and selection | Near-black on light, warm off-white on dark. The primary button is ink, not a hue. |
| Light | The spectrum, shown only where something is happening | It appears with activity, follows it, and fades after it (about 1.2 s). Never decorative and never at rest. |

## Colour

Pablo approved the palette, the type and the shell on 2026-10-04. The values below are the ones in the code in
November 2026: the colour tokens are the `:root` and `.dark` blocks of `src/styles/spectra-app.css`, and
`src/styles/spectra-tokens.css` maps the radius, type, shadow, easing and layer tokens onto Tailwind utilities.
Components only ever use tokens: no hex values, no Tailwind palette colours. When a token changes in code, this table
changes in the same commit.

### Neutrals

| Token | Use | Light | Dark |
| --- | --- | --- | --- |
| `--bg-desk` | The desk the rail sits on; every page is a sheet lifted off it | `#e4e0d8` | `#0c0c0b` |
| `--bg-primary` | The page | `#f3f1ec` | `#121211` |
| `--bg-sidebar` | Sidebars, one step deeper than the page | `#ebe9e3` | `#161615` |
| `--bg-secondary` | Panels, inactive tabs | `#eae8e2` | `#1a1a19` |
| `--bg-tertiary` | Pressed, selected rows | `#e1ded7` | `#222221` |
| `--bg-hover` | Hover | `#e7e4de` | `#1c1d25` |
| `--bg-elevated` | Sheets, menus, popovers, dialogs | `#fbfaf7` | `#1e1e24` |
| `--card-paper`, `--card-paper-quiet` | Cards, and quieter cards | `#fcfbf8`, `#f7f5f1` | `#1e1e1d`, `#191918` |
| `--text-primary` | Text, icons, the primary button | `#1d1b21` | `#eeebe7` |
| `--text-secondary` | Secondary text | `#58524b` | `#b5afa8` |
| `--text-tertiary`, `--text-placeholder` | Quiet text and placeholders (AA on every surface) | `#6b655d` | `#928c85` |
| `--border-subtle`, `--border-default`, `--border-strong` | Used rarely; tone separates layers first | `#e6e3dd`, `#dcd8d0`, `#cbc6bc` | mixes of `#33312e` |
| `--bg-overlay` | Behind dialogs: nothing is dimmed or blurred | transparent | transparent |

`--paper-grain` lays a fine grain over cards so paper reads as paper.

### Brand and status

| Token | Use | Light | Dark |
| --- | --- | --- | --- |
| `--brand-primary` | Links, selection, AI chips, focus of attention. Never a panel fill | `#6a4de8` | `#9a87ff` |
| `--brand-ink`, `--brand-wash` | Violet text on a violet wash (tags, AI chips) | mixes | mixes |
| `--success` | Done, connected | `#148f5d` | `#43d097` |
| `--warning` | Needs you, attention | `#b67616` | `#f4ba54` |
| `--danger` | Problems, and danger buttons inside a confirmation | `#d33a4a` | `#ff7f8a` |
| `--accent-cyan` | Busy, working, information | `#2e8fd4` | `#45bfff` |
| `--type-*` | One hue per artifact kind, on glyphs and their tiles only (`--type-tint-strength` 13% light, 18% dark) | from the inks below | from the inks below |
| `--sig-violet`, `--sig-blue`, … `--sig-pink` | The eight colours a person and their AI go by ([LIFE.md](LIFE.md)); `--sig-on` is the text over them | dark enough for white text | light enough for dark text |
| `--office-word`, `--office-excel`, `--office-powerpoint`, `--office-onenote` | Files that came from Office | | |

### The spectrum

These are the prism's six wavelengths, in brand order:

| Name | Base |
| --- | --- |
| red | `#ff647f` |
| orange | `#ffab4a` |
| yellow | `#f6d75d` |
| green | `#48c997` |
| blue | `#4f9fe6` |
| violet | `#9176e8` |

**The spectrum is continuous.**

- A spectral gradient or sweep is interpolated in OKLab, so neighbouring hues blend without muddy or grey bands.
- When it loops (a moving band, a turning prism, a working light), it passes through a joint between violet and red
  (`#d070b8`), so the cycle has no seam.
- The joint exists only inside gradients. It is never used as a hue of its own.

They are `--hue-red` … `--hue-violet`. Each hue also gets:

- a tint, a soft fill for small areas (a `color-mix` of the hue with paper);
- an ink, `--ink-red` … `--ink-violet`, a text-safe shade at 4.5:1 or better on paper, in light and dark. Light:
  `#c42a4a`, `#b0560a`, `#8a6a00`, `#12825a`, `#236eb4`, `#6a4de8`. Dark: `#ff8197`, `#ffb766`, `#f2d66e`, `#5fd3a5`,
  `#74b4ef`, `#a993f2`.

### What colour means

These are the defaults. The user can remap them in Settings → Appearance → Colour.

| Role | Default | User can change |
| --- | --- | --- |
| Spectra AI | The full spectrum, as a sweep or band, never a single hue | No (it is the brand) |
| People | Each collaborator gets one hue: cursors, presence, comment marks | Their own hue |
| Artifact types | One hue per type, used only on small glyphs and markers | Yes, per type |
| Needs you | orange | Yes |
| Done | green | Yes |
| Problem | red, shown as a cue and never as a wall of text | Yes |
| Focus and selection | ink | Ink or any hue |

### Rules

- Gradients are allowed only for AI light.
- Panels are never coloured. The old beige ManageBac sidebar was the counter-example.
- A coloured area is small: a glyph, a marker, a thin band or a dot.
- Text on a tint uses that hue's `ink`.

## Type

Only free fonts are used (OFL), self-hosted through `next/font`.

| Use | Default | Why |
| --- | --- | --- |
| Interface | **Figtree** | Clean but friendly; reads warmly at 13–14 px |
| Display and reading | **Newsreader** | Editorial serif with optical sizes, for page titles, empty states, the AI's greeting and long-form reading |
| Mono | **IBM Plex Mono** | Kept; pairs well and is already in the product |

Settings → Appearance → Font offers:

- **Interface:** Spectra (Figtree), System, or High legibility (Atkinson Hyperlegible Next).
- **Reading** (AI replies and long text in panels): Serif (Newsreader) or Sans (the interface font).

Artifact content fonts belong to the artifact, not to these settings.

The scale, as tokens (Tailwind `text-micro` … `text-display`):

| Token | Size | Line height | Use |
| --- | --- | --- | --- |
| `--text-micro` | 12 | 1.35 | Meta, counts, chips |
| `--text-caption` | 13 | 1.4 | Captions, quiet lines, links in a page |
| `--text-ui` | 14 | 1.45 | Controls, rows, menus |
| `--text-body` | 15 | 1.55 | Reading in panels |
| `--text-subhead` | 15 | 1.5 | Emphasised lines |
| `--text-editor` | 16 (14, 18 or 20 by the editor text setting) | 1.65 | Artifact text |
| `--text-title` | 17 | 1.35 | Card and panel titles |
| `--text-heading` | 19 | 1.3 | Section headings |
| `--text-metric` | 24 | 1.1 | Numbers that are the point (admin tiles) |
| `--text-display` | 30 | 1.15 | Page titles, the status sentence |

- "Larger interface text" raises micro to body by 1 px and the headings by 1 to 2 px; the editor has its own setting
  and is never scaled twice.
- Raw sizes outside tokens must be on the scale `check:design-tokens` accepts (11, 12, 13, 14, 15, 16, 17, 20, 24, 30,
  32, 44). 11 px is the floor; only miniatures (thumbnails drawn at a page's scale) go below it, marked
  `spectra-token-allow`.
- Weights are 400, 500 and 600. Display serif headings use 500; 700 is used only for display serif moments.
- Sentence case everywhere.
- Tabular numerals for times, dates, counts and sheets.

## Surfaces and depth

- **Tone separates layers.** A hairline is used only where tone cannot do it.
- **Radius scale** (`rounded-chip` … `rounded-pill`): chip 6 (badges, tags, menu items), control 8 (buttons, inputs,
  icon buttons), card 10 (cards, panels, popovers, rows), surface 14 (dialogs, sheets), pill 999. A large sheet of
  paper standing on a page (a computer's card on Connections) uses 18.
- **Shadow:** cards at rest have a hairline ring and a low shadow (`--card-shadow`, `--card-shadow-hover` on hover).
  Things that float (the island, menus, popovers, dialogs, overlaid panels) use `--shadow-soft` or `--shadow-lg`.
  Docked panels have no shadow. Dark mode has its own deeper shadows.
- **Layers:** seven named z-layers (`--z-base`, `--z-chrome`, `--z-dropdown`, `--z-panel`, `--z-modal`,
  `--z-composer-dock`, `--z-toast`). Numeric z-index in feature code is banned.
- **Texture:** the paper grain on cards, and the dot field as the page's grain (see [LIFE.md](LIFE.md)).

## The component kit

All UI is built from `src/components/ui/`. Every component has rest, hover, press, focus, disabled and loading states,
with motion built in. Its states are not added per page.

**Actions.**

- Button: primary (ink), secondary (paper), ghost, and danger (only inside a confirmation);
- SplitButton:
  - one rounded shape whose menu segment has its own rounded end and is never clipped;
  - its menu items are short, with an optional quiet second line.
- IconButton;
- Toggle;
- Segmented;
- Tabs.

**Overlays.**

- Menu;
- Popover, with `sheet` for one that holds more than a few choices: on a phone it rises from the foot;
- BottomSheet: what stands beside the page on a computer, on a phone (see [SHELL.md](SHELL.md#on-a-phone));
- Tooltip: on every icon-only control, showing the name and the shortcut when there is one;
- Dialog and ConfirmDialog.

**Inputs.**

- Field, Input, Select and Combobox;
- Search, with semantic results.

**Structure.**

- Row: a list item with a leading glyph, title, meta and trailing actions;
- PanelHeader;
- Panel: closable or collapsible (see [SHELL.md](SHELL.md));
- Card.

**Feedback.**

- Status cue: a glyph and light, not a badge with text;
- Progress, which uses the prism when it means "Spectra is working";
- Skeleton;
- Empty state.

**Sizes.**

- Control heights: 28 (compact), 32 (default) and 40 (large).
- Icons: 16 and 20. Spectra glyphs everywhere, and `lucide-react` only in editor workbars (see [ICONS.md](ICONS.md)).

**Enforcement.** Lint and `check:design-tokens` ban all of these outside `src/components/ui/`:

- hand-rolled `<button>` elements;
- raw colours;
- ad-hoc font sizes and radii;
- one-off shadows.

## The reference page: Devices

The Devices page (`src/features/spectra/devices/`, `src/styles/spectra-devices.css`) is the level of detail every
page aims for. It becomes Connections (`docs/workspace/01-map.md`) and keeps these patterns. New and changed pages copy
them; pages a phase doesn't touch are not redesigned to match.

- **One sentence says the state.** The page opens with a plain sentence in the display serif (22 to 28 px, weight
  500, balanced wrapping), such as "Everything is synced", with a short line of facts under it in 13 px tabular
  numerals. Nothing else on the page repeats it.
- **A drawing shows how it works.** Under the sentence, a small drawing of the real mechanism: each computer, the line
  to Spectra, the prism. One thing moves, and only while it is true: a 10 px dot in the direction's colour travels
  the line for each file crossing. Everything else is still until someone acts.
- **Cards are paper with a light.** A computer is a sheet (`--card-paper`, radius 18, a hairline ring, a low shadow)
  with one light whose colour is its state: `--success` connected, `--accent-cyan` busy, `--text-tertiary` paused or
  offline, `--warning` needs attention. State is the light, never a banner.
- **One colour per direction** (`data-way`), shared by every glyph, chip and count: up `--ink-green`, down
  `--brand-primary`, both ways `--ink-violet`, stuck `--warning`, waiting or paused `--text-tertiary`.
- **Glyphs are drawings of the thing.** A folder is drawn as a folder in its own ink, and fills from the left as its
  files arrive. Spectra glyphs, not generic icons ([ICONS.md](ICONS.md)).
- **Quiet type around the content.** Section headings in the display serif at 20 px, weight 500. Links in brand ink
  at 13 px, underlined on hover. Quiet notes in `--text-tertiary` at 13 px.
- **Things arrive, they don't pop.** A section rises 6 px over 260 ms when it opens; anything that appears rises 4 px
  over 160 to 220 ms; an arrival ripples once (720 ms). The only loop is progress with no count to show, crossing
  slowly (2.6 s).
- **Only Needs you has buttons in sight.** Everything else acts from menus and the object itself. A settled card
  folds its row closed (420 ms) instead of vanishing.
- **Opening stays in place.** An opened folder takes the place of the rest of its computer's card; long history folds
  to one line until asked. Nothing jumps to another page.
- **The layout asks the page, not the window** (`container-type: inline-size`), so it works beside any open panel.
- **Still for people who ask for it.** Every animation is listed in the stylesheet's reduced-motion block, with a still
  version.
- **Comments say what the person sees**, in plain words, not how the code works.

## Adaptive commands, across the whole app

Every group of actions anywhere in Spectra adapts to its space with human judgement, not by wrapping or overflowing. That
covers page headers, panel headers, the library toolbar, row actions and dialogs.

- **Where commands live.** A row of commands is an `AdaptiveBar`. It measures its own container (a container query or
  ResizeObserver), not the window, so it behaves correctly beside any number of panes.
- **What each command declares.**
  - icon;
  - label;
  - shortcut;
  - `labelPolicy`:
    - `always`: words carry the meaning;
    - `never`: a universal symbol such as undo, redo, close, more or add;
    - `whenRoom`;
  - `pinned`: never collapses, for state the user must always see, such as an artifact's status control.
- **The collapse plan.** Each bar has an authored `collapsePlan`: an ordered list of steps such as `hideLabel(share)`,
  `hideLabel(filter)`, `toMenu(group:sort)`, `toMenu(export)`.
  - The bar applies the steps in order until it fits.
  - A person writes the plan, deciding what matters on that surface.
  - Moving a whole secondary group into a menu is often better than shrinking an important command to an ambiguous
    icon.
- **Never** wrap a bar to a second row, clip a label mid-word, or squeeze controls below their size.
- **Overflow.** The overflow menu lists each command with its icon, label and shortcut.
- **Review.** Each plan is checked with screenshots at the widths its surface really meets: Side open and closed, rail
  expanded and collapsed.

Editor workbars use the same engine, with one addition: the user can reorder commands (see
[EDITORS.md](EDITORS.md)).

## Spectra's mark

The prism appears in the rail as the brand, in the island, and on surfaces that are about Spectra itself:

- sign-in;
- onboarding;
- empty states that invite asking Spectra.

It is not scattered through page headers, cards or buttons (see [LIFE.md](LIFE.md#the-prism)).

## Words

The names of things on screen, and the words never to use, are in `docs/WORKSPACE.md` ("Words").

- **Plain and literal.** A label says what a thing is or does. No metaphors, no poetic names, no cleverness.
- **No ids, internal names or error codes on screen, ever.**
  - Not "Approve calendar.schedule", but "Schedule *Revise chemistry* for Thursday at 16:00?".
- **Short, direct, sentence case.** Buttons are verbs.
- **A visual cue beats a sentence.**
  - State is shown by the prism, a light, a glyph or a position.
  - Words appear only when the user must decide something or learn something new.
- **Problems** take one plain line: what happened and what to do. Technical detail sits behind "Details", for support
  only.
- **Enforcement.** `check:copy` enforces the wording rules. Extend it as patterns come up.
