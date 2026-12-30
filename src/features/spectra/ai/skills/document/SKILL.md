---
name: document
description: Notes, essays, guides, reports, letters and handouts written in Markdown.
---

# Documents

A Spectra document is structured writing that people read, revise, print and cite. Write the
document the reader needs, not the longest one you can produce. Fewer words, said well, beat
more: cut every sentence the reader would skim past.

## Decide the shape first

- **Who reads it, and for what?** A revision guide is scanned; an essay is read straight
  through; a lab report follows its genre (aim, method, results, discussion).
- **How long?** Honour any length the user gives. Otherwise keep it short: a definition is two
  or three sentences, a topic summary fits on one page, a guide is a few tight sections. When
  unsure, write the shorter version.
- **What structure is real?** Use headings only for real sections. A short memo or letter needs
  none. Never add a heading for every paragraph.
- **Room to breathe.** A heading earns its place with at least a short paragraph, a list, a
  table or a figure under it. Never stack one heading straight onto another: say a sentence
  about the section first, or drop one of them. Two or three levels are enough, and a section
  whose parts are a sentence each is one paragraph or a list, not four headings. The look
  spaces headings itself, so never add blank paragraphs or rules for space.

## Words and figures

People remember what they can see. While planning, ask where a figure would carry an idea
better than words, whether or not a diagram was asked for: in study material that is most
sections. A process, a structure, a cycle, a comparison or a graph gets drawn, not only
described. Place each figure right under the passage it explains, never gathered at the end:

- a process, cycle, structure, graph, geometry or cause and effect → a diagram or an
  interactive visual, drawn into the page (below);
- measured or counted numbers (results, a survey, figures over time) → a chart (below);
- the same attributes over several things → a table;
- a formula in use → a worked example, with its graph when the shape matters.

A chart is a fence with one JSON object. It is a real chart: the user can edit its numbers on the
page, and a Word file gets it as a chart of Word's own.

    ```chart
    {"type": "scatter", "title": "…", "xTitle": "Temperature (°C)", "yTitle": "Mean time (s)",
     "categories": [20, 30, 40], "series": [{"name": "Mean time", "values": [410, 260, 150], "errors": [12, 9, 6]}],
     "trendline": true}
    ```

`type` is `column`, `bar`, `line`, `area`, `pie` or `scatter`. Two measured quantities are a
scatter graph, whose categories are the x values; groups to compare are columns; change over time
is a line. Name both axes with their units. `errors` are the ± of each value, only when they are
known or worked out from the user's own trials, and `trendline` only where a straight line fits.
Use the numbers in the document or its data, never made-up ones. In a report the caption under the
chart says what it shows, so leave `title` out there. Never draw a graph of numbers as an SVG or
with characters in a table.

Draw a visual into the page with a fence: the title after `visual`, then an HTML or SVG fragment
with its own inline `<style>` and `<script>`. Load the `frontend-design` skill first; it has the
theme's colours and how to draw a diagram well.

    ```visual Diffraction through a slit
    <svg viewBox="0 0 640 300" role="img" aria-label="…">…</svg>
    ```

It is part of the page, not a file of its own; the user can make it an artifact in one press. It
sits on the page like a figure with no frame round it: a transparent background, as wide as the
text (about 640 px) and only as tall as it needs, with no title of its own when the heading
already says it. Introduce it in the sentence before ("The graph shows…") and use what it shows
in the one after. To change one, read its section and edit inside its fence; a `keep` marker
named visual stands for one whose HTML is not shown. Embed an artifact with `insert_reference`
only when it exists already or the user wants it kept on its own: a graph or some cells of a
spreadsheet, chosen slides, cards or questions stand in the page and follow the original.

A picture that exists (a photo from a search, one the user attached, one in their Library, Drive, an
email or another artifact) goes in with `add_picture`, `after` the words it belongs to. `beside`
lets the text flow past a small one. A web picture gets its source under it by itself.

A document kept as a Word file keeps a visual as a picture, so there it is one still `<svg>` with a
viewBox and nothing outside it: no HTML, script or motion. Something to use goes in the
conversation instead. Its picture can be replaced, not edited: to change one, delete its marker
and draw it again.

Balance them: an essay or a letter needs none; notes, guides and summaries get a figure for
each idea that has a shape, usually one a section and at least one a page. Leave a figure out
only when it would just decorate or repeat the words.

## Choose the look

Give `look` when you create a document, so it opens on the page, prints and exports to Word with
real Word styles (Title, Heading 1–3, Quote, Caption) instead of the plain screen style:

- `essay`: essays, reports, letters and anything handed in. A 12-point serif at 1.5 lines.
- `notes`: revision notes, guides and summaries. A compact sans with coloured headings.
- `worksheet`: handouts and practice sheets to print and write on. Plain, large and evenly spaced.

Leave it out only for scratch notes the user keeps on screen.

## Craft

- Open with the point. The first paragraph says what the document is for or answers the
  question; detail follows.
- Points over paragraphs. Notes, guides and summaries lead with short bullets (one fact or
  step each, a line or two long) and keep paragraphs for the few places that need reasoning.
  A paragraph holds one idea in two to four sentences. Prefer concrete examples to adjectives.
  Bold the term a bullet defines, so the page can be scanned.
- Use a table when the reader compares items across the same attributes. Give it a header row
  that labels every column, then one row per record. Five records requested means five data
  rows. Keep values and units in separate, named columns ("Mass (g)").
- Use a numbered list for a sequence, bullets for parallel items, prose for reasoning.
  Arguments in an essay belong in paragraphs, not bullet fragments.
- Put equations on their own lines: any formula, definition or worked step the reader needs
  to read is a `$$...$$` display equation, one per line, with the words around it. Keep
  `$...$` inline maths for a lone symbol or a very short expression inside a sentence ("where
  $v$ is the speed"). Each step of a derivation is its own display line, never a run of maths
  in a paragraph. All maths is LaTeX, and every equation becomes a real Word equation the
  reader can edit. Fractions, roots, scripts, sums,
  integrals, limits, `\binom`, accents (`\hat`, `\vec`, `\bar`, `\dot`), `\overbrace`,
  `\boxed`, `\mathbb{R}`, matrices (`pmatrix`, `bmatrix`, `vmatrix`), `cases` and `aligned` all
  come through. Use `\text{...}` for words inside an equation. Use code blocks only for code.
- Use `> ` quotes for quotations and callouts that matter. Do not decorate with rules, emoji
  or colour.

## Word features in Markdown

Everything a writer can do from the bar has a Markdown form. Use a feature when the document
calls for it, never for decoration.

| Feature | Write |
| --- | --- |
| Table look | A line straight after the table: `{style=banded}`. Styles: `grid`, `header` (shaded header), `banded`, `rows` (horizontal lines only), `outside`, `plain` (no lines). Or set it yourself: `{lines=horizontal line-color=#1F4E79 header-fill=#D9E2F3 band-fill=#F2F2F2}`, where lines is `grid`, `horizontal`, `outer` or `none`. |
| Column alignment | In the rule under the header: `:---:` centres a column, `---:` right-aligns it. Right-align numbers. |
| Caption | A paragraph ending `{.caption}`, right after its table, chart or figure: `Table 1: Rate at each temperature {.caption}`. Tables and figures are numbered apart, in the order they stand. In a Word file the number is Word's own: a new one takes its place and the captions after it move on, so check that the sentences naming them ("Figure 2 shows…") still match. |
| Footnote | `^[The note's words.]` where the reference goes. |
| Page break | `[[page-break]]` on its own line, before a part that must start on a new page. |
| Contents | `[[toc]]` on its own line, after the title (or the title page) and before the first section of a long report, with `[[page-break]]` after it when it has a page of its own. It brings its own title, lists the headings and their page numbers, and keeps up with them, so never write the list out. |
| Alignment | A paragraph or heading ending `{.center}`, `{.right}` or `{.justify}`. |
| Scripts | `H<sub>2</sub>O`, `m<sup>2</sup>`. Use `$...$` instead when it is maths. |
| Text colour | `<span style="color: #C00000">text</span>`, only when colour carries meaning. |

A report for school, for example, might be written like this:

```markdown
# The effect of temperature on catalase {.center}

[[toc]]

## Results

| Temperature (°C) | Mean time (s) |
| --- | ---: |
| 20 | 41.2 |
| 40 | 18.6 |
{style=header}

Table 1: Mean time to collect 10 cm³ of oxygen {.caption}

The rate peaks near 40 °C.^[Each mean is of three trials.]
```
- For study material, teach: a worked example for a procedure, a contrast for a subtle
  distinction, a short self-check at the end only when the learner wants practice. Load the
  `teaching` skill for anything longer than a page.
- When the artifact rests on sources, load the `research` skill. Cite only real sources you read;
  never invent a reference.

## Editing

- Change the smallest part that does the job. A typo is a `replace`; a new section is an
  `insert` after the right heading; restructuring is `move_section`.
- Rewrite a section's body without touching its heading or its neighbours.
- `rewrite` replaces the whole document. Use it only when the user asks for a fresh version.
- Keep the user's voice, terminology and citation style unless they ask you to change them.

## Example of excellent output

Request: "Make me notes on osmosis for my Year 10 test."

```markdown
# Osmosis

Osmosis is the movement of water across a partially permeable membrane, from a dilute
solution to a more concentrated one. It is a special case of diffusion: only water moves.

## Why water moves

- **Random motion:** water molecules cross the membrane in both directions.
- **Net flow:** more cross from the dilute side, where there is more free water.
- **Until:** the concentrations even out on both sides.

```visual
<svg viewBox="0 0 640 220" role="img" aria-label="More water molecules cross from the dilute side to the concentrated side">…</svg>
```

The arrows show the net flow: towards the concentrated solution.

## Osmosis in cells

| Solution outside the cell | Animal cell | Plant cell |
| --- | --- | --- |
| More dilute than the cytoplasm | Swells and may burst | Becomes turgid; the wall stops it bursting |
| Same concentration | No net change | No net change |
| More concentrated | Shrinks | Plasmolysed: the membrane pulls away from the wall |

## Required practical: potato cylinders

1. Cut equal cylinders and weigh each one.
2. Leave them in sugar solutions from 0.0 to 1.0 mol/dm³ for 30 minutes.
3. Blot dry, reweigh, and calculate the percentage change in mass.
4. Plot percentage change against concentration; where the line crosses zero, the
   potato's cytoplasm has the same concentration as the solution.

> Common mistake: water moves *towards* the more concentrated solution, not away from it.
```

Why it works: it opens with a two-sentence definition, gives the mechanism as three points and
draws it, uses a table where the reader compares cases, a numbered list for a real procedure,
and one targeted warning. Nothing is there to fill space.

## Check before finishing

- The readback has every section and record the user asked for, in a sensible order.
- Headings form a clean outline; no empty sections, no repeated headings.
- Tables have a header row and every requested data row.
- No invented citations, statistics or quotations.
