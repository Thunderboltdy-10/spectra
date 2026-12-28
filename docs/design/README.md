# Spectra design

These documents are the source of truth for how Spectra looks, moves and behaves. Read them before you build or
change any UI, then follow them, even where existing code does something else. Existing code is being migrated to
them. The Devices page is the reference for the level of detail (LANGUAGE.md, "The reference page"). What already works
stays: the artifact preview cards, the Home page and most of the Devices page are not redesigned, and new work reuses
their components (imported from one place) rather than drawing new ones. The workspace
plan (`docs/WORKSPACE.md` and `docs/workspace/`) decides what pages exist and what they are called; these documents
decide how they look and move.

| Document | Covers |
| --- | --- |
| [LANGUAGE.md](LANGUAGE.md) | Colour, type and surface tokens as they are in code, the component kit, the reference page, adaptive commands and words |
| [SHELL.md](SHELL.md) | Regions, closable and collapsible panels, fullscreen, the companion, the threads view, the rail and page anatomy |
| [ISLAND.md](ISLAND.md) | The Spectra island: states, tabs, questions, the thread hover view and morphs |
| [LIFE.md](LIFE.md) | The field (the living dot lattice), its physics and events, and the prism drawn from it |
| [MOTION.md](MOTION.md) | How interface elements move: tokens, motion levels, controls, drag and drop, panels, sub-pages, AI writing, captions |
| [ICONS.md](ICONS.md) | Spectra's own glyphs, and the one place generic workbar symbols are allowed |
| [LIBRARY.md](LIBRARY.md) | The Library: overview and list views, the path, quick access, workspaces as places, previews |
| [LANDING.md](LANDING.md) | The landing pages and sign-in: the app imported with a sample account, how scenes play |
| [EDITORS.md](EDITORS.md) | Editor workbars, the artifact status control, shared rich content, embeds and per-artifact notes |
| [../ai/HARNESS.md](../ai/HARNESS.md) | How Spectra's AI works, which shapes the thread, the island and every AI-facing surface |
| [../product/](../product/README.md) | Product specs for Devices (Bridge) and School (ManageBac) |

## The idea in one paragraph

Spectra is a prism. Plain light goes in (a person's intent) and a full spectrum comes out: documents, decks, plans,
answers, and the people and AI making them.

- **At rest, Spectra is paper and ink**: warm neutral surfaces and dark text, so the person's own work is the most
  colourful thing on screen.
- **Colour shows only where something is happening:**
  - the AI writing;
  - a person editing;
  - something waiting for the person.
- **One kind of effect for activity.** A field of fine dots, invisible at rest, moves where something happens.
- **The colour fades when the activity ends.**
- **The prism is Spectra's mark and the AI's presence**, drawn from the same dots as the field.

## Three questions for every piece of UI

1. **Is it paper, ink or light?**
   - Surfaces are paper.
   - What you read and press is ink.
   - Only activity is light.
   - Anything coloured while nothing is happening is wrong.
2. **Does it move like a physical thing?** It comes from where it came from, goes where it is going, and can be
   interrupted at any moment.
3. **Would anyone understand the words on first read?** Plain and literal, no ids, no jargon, no metaphors. A visual
   cue is better than a sentence.

## Taste references

These are references to learn from, not to copy:

- Anthropic's warmth and restraint;
- Apple's continuity of motion and the Dynamic Island's morphs;
- Office's ribbon scaling (how commands give up space with judgement);
- the calm of a good notebook.

Avoid the 2025–26 AI look:

- violet gradients;
- glowing orbs;
- glass panels everywhere;
- sparkle icons;
- cards inside cards.
