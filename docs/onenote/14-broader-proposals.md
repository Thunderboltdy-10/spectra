# 14 · Broader proposals

This work was also used to rethink existing choices. Section A is in the plan, section B
records the decisions taken in round 3, section C lists follow-on ideas that are not in the
plan, and section D what was looked at and left alone. Each item says what it changes outside
OneNote.

## A. In the plan

### A1. One sync-settings model for every linked source

Found while answering "should direction be a setting": Spectra already has a policy engine
(`shared/sync-policy.ts`, `convex/syncPolicy.ts`) with direction, structure, discovery, timing
and scopes down to a single work. It is only partly used:

| Field | Stored | Enforced | Reachable in the interface |
| --- | --- | --- | --- |
| `contentDirection` | yes | yes | only through three presets |
| `structure` | yes | yes (move, rename, delete) | no |
| `discovery` | yes | yes | no |
| `cloudContent` | yes | yes | through presets |
| `protectedOriginal` | yes | yes | "Read, don't change" |
| `timing` | yes | **no** (`policyAllowsTrigger` has no caller) | no |

The plan puts OneNote on this engine instead of adding a OneNote setting, enforces `timing`,
adds `create` to the structure operations, and gives every linked source one "Sync settings"
panel with four plain questions (01 D20, 03 §8, 10 §3, Phase 1 step 9), plus one settings
card per app with its own defaults (A5). Effect on Office: with
default settings, none. New for Office: "Send when I choose", "Follow the file", and structure
choices become selectable per folder and per file.

### A2. One idea of "can this be changed here"

`effectiveAccess` = the weaker of what the source allows and what the person chose. A read-only
OneNote section and a notebook set to "Follow OneNote" behave identically: locked original,
"My notes" on top (01 D16, 03 §8.2). Studio, AI and the write queue all ask the same function.

### A3. A work can be bound to several native things

`workReplicas.part` (01 D19). Needed for "a page and its sub-pages are one board"; the Office
formats are unaffected (no part = the whole work). It is the general answer to any later case
where one Spectra work corresponds to several external objects.

### A4. Read-only content as a feature, not a limitation

Measured: the read-only pages are the notebooks' Content Library, 1,745 pages of teacher
material, more than twice the writable content. OneNote makes a student copy a page before
writing on it. Spectra lets them write on it in place and keeps the handout updating
underneath. This is the part of the integration most likely to be used daily. It is added
when chosen, not by default (B6), so a link never brings in more than the person expects.

### A5. Settings per app

Word, Excel, PowerPoint and OneNote each get a settings card: the four sync questions with that
app's defaults, the app's own import options, "Reset to defaults", and which links override it.
Built as a `format` scope in the same engine, so there is still one resolver and one audit
trail (01 D22). For Office this is new control with no change in behaviour except the structure
default for new links (B1).

## B. Decided (round 3)

| # | Decision | Where |
| --- | --- | --- |
| B1 | Every **new** link of any kind starts with structure "both ways": a document made in Spectra inside a synced folder becomes a file there. Existing links keep what they have through a one-time backfill. | 01 D20, D22; 03 §8.3; Phase 1 step 9. Done for files ("New files sync both ways", `waitingForDisk`; Spectra documents go as Word files); OneNote follows through a `create` request (15 §5) |
| B2 | Boards follow OneNote automatically when pages are promoted, demoted or dragged, keeping ids, notes and links. The manual "regroup" variant is not built. | 03 §2.6; Phase 7 step 9 |
| B3 | "Keep OneNote running in the background" is an option, off by default, offered only if S-2 shows a windowless start. Without it, the status says "Last checked while OneNote was open". | 01 D14; 04 §10; Phase 7 step 11 |
| B4 | "Copy to my section" ships if S-15 shows a faithful copy; otherwise the action is not shown and "My notes" stay in Spectra. | 01 D16; Phase 10 step 4 |
| B5 | The sync settings panel ships for Office in Phase 1, before any OneNote code. | Phase 1 step 9 |
| B6 | Read-only content is not added by default; the link picker shows the option with counts, and the link's settings can add or remove it later. | 01 D2, D16; 04 §3, §4, §10; 10 §3 |
| B7 | Every app has its own sync and import settings with sensible defaults, all changeable. | 01 D22; 03 §8.3; 10 §3 |

## C. Follow-on ideas this work makes cheap (not in the plan)

1. **Notes over any read-only original.** The locked-layer mechanism and the ink engine are
   not board-specific. A PDF, a "Read, don't change" document, or a slide deck from a teacher
   could take the same "My notes" layer with ink and highlights. The static renderer and
   committed-ink tiles (07) are the reusable parts.
2. **Writing to Office files while Office has them open.** Today Spectra waits ("Waiting for
   Office") until Word or Excel releases the file. The OneNote provider builds exactly what is
   needed to stop waiting: a COM thread with a message filter, change-set writes applied through
   the running application, readback and confirm. A later "live Office" provider could apply an
   edit through the open application instead of waiting for the lock. Worth a spike after
   Phase 9; the risks are the person's undo stack and cursor.
3. **School sources as providers.** ManageBac resources are imported one way today
   (`integrations/school`). Treated as a read-only provider on the same replica and policy
   model, a handout would update when the teacher replaces it and take "My notes" like a
   Content Library page. Needs a look at how that integration stores resources before it is
   more than an idea.
4. **Ink everywhere.** Pen input on documents and slides (annotate a paragraph, mark up a
   slide) reuses `ink/pack`, the stroke outline, live-ink path and stroke acts unchanged.
5. **One renderer for previews.** The static board renderer replaces three separate preview
   paths for boards; the same consolidation is available for the other types if their
   thumbnails are also drawn several ways.

## D. Things looked at and left alone

- Stored policy literals (`spectra-to-disk`, `local-to-spectra`) stay as they are; renaming them
  would need a data migration for no user benefit. Sentences go through `nativeSideName`.
- The three storage choices stay the simple front. The four-question panel is behind "More
  options".
- Graph and any non-Bridge route to OneNote: out (01 O-3).
- Password-protected sections: out for now (01 O-6).
