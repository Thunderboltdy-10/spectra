import type { AuthoredType } from "./index";

/*
 * The authoring format of each type, in the words the model reads. The create
 * and edit tools carry the short form; load_skill returns the full form with
 * the type's craft guidance.
 */

export const AUTHORING_FORMATS: Record<AuthoredType, { create: string; edit: string; read: string }> = {
  document: {
    create: '{"markdown": "# Title\\n\\nThe document in Markdown: headings, lists, tables, **bold**, $math$ (LaTeX, saved as Word equations), > quotes, - [ ] checklists, ^[footnotes], [[page-break]], [[toc]] (a contents page: it lists the headings with their page numbers by itself, so never type one out), {style=banded} on the line after a table, {.caption} or {.center} ending a paragraph ("Table 1: What it shows {.caption}", under its table, chart or figure). A visual drawn into the page is a fence: ```visual Title, an HTML or SVG fragment (load frontend-design), then ```. A graph of real numbers is a fence of its own: ```chart, one JSON object {"type": "column"|"bar"|"line"|"area"|"pie"|"scatter", "title"?, "xTitle"?, "yTitle"?, "categories": [...], "series": [{"name", "values": [numbers], "errors"?: [± for each]}], "trendline"?: true (straight line of best fit with its equation and R²)}, then ```: a chart they can edit, here and in Word. Study notes and guides on anything you could draw have one where the idea is.", "look"?: "essay"|"notes"|"worksheet"}. look gives the document real Word styles: essay for work handed in, notes for study notes and guides, worksheet for printed handouts.',
    edit:
      'replace {find, replace, all?} or {from, to, replace}: find quotes the text; for a longer passage, from and to quote only its first and last words and all of it is replaced, so never write out what is going away. Formatting marks need not match; no replace deletes | insert {markdown (everything a new document takes: ```chart for a graph of numbers, [[toc]] for a contents page, which goes after the title, "Figure 1: … {.caption}"; in a Word file a ```visual is kept as a picture, so one still <svg>), after?, before?, position?: "start"|"end"}: after and before take a heading or any unique text | move_section {heading, after?|before?|position?} | delete_section {heading} | rewrite {markdown} (the whole document, only when nearly all of it changes)',
    read: "section: a heading, to read only that section",
  },
  presentation: {
    create:
      '{"slides": [{"title": "...", "body": "- point\\n- point" | ["column one", "column two"], "visual"?: {"type": "chart", "chartType": "bar"|"column"|"line"|"pie"|"area", "categories": [...], "series": [{"name", "values": [numbers]}], "title"?} | {"type": "table", "rows": [["header", ...], [...]]} | {"type": "shape", "text"} | {"type": "diagram", "code": "<svg viewBox=...>...</svg>", "alt": "what it shows"}, "layout"?: "title-only"|"statement"|"title-content"|"two-column"|"three-ideas"|"title-visual-text"|"visual-story"|"full-bleed", "notes"?: "speaker notes"}], "theme"?: {"name"?, "background"?, "heading"?, "body"?, "accent"?, "headingFont"?, "bodyFont"?}, "design"?: "rule"|"band"|"panel"|"night"|"none"}. Designer finishes the deck in the look named (default "rule"; "none" leaves the plain layouts). Body lines starting "- " are bullets; an array body makes columns or idea cards. Layout is chosen from the content when omitted. Images are not available. A diagram is drawn by its code: SVG unless it has to move, then a self-contained HTML page. It fills its box, so give the SVG a viewBox and no fixed size. Use the theme colours, and text large enough to read from the back of a room. A short deck goes in whole; a long one can start with its opening slides and grow with add_slide, then take one design edit at the end.',
    edit:
      "add_slide {position?, title?, body?, visual?, layout?, notes?} | update_slide {slide: number, title?, body?, visual? (null removes it), layout?, notes?} | delete_slide {slide} | move_slide {slide, to} | set_theme {background?, heading?, body?, accent?, headingFont?, bodyFont?} | replace {find, replace, all?} | design {look?: rule|band|panel|night} (Designer re-finishes the whole deck) | design {slide, look?: rule|band|panel|centred|night|cards|half|half-right|framed|stage|row|mosaic} (one slide; the best fit when look is omitted). A designed slide keeps its look through later edits.",
    read: "from/to: slide numbers",
  },
  sheets: {
    create:
      '{"sheets": [{"name": "Budget", "rows": [["Item", "Cost"], ["Rent", 500], ["Total", "=SUM(B2:B2)"]], "start"?: "A1", "format"?: [{"range": "A1:B1", "bold": true}], "charts"?: [{"type": "column"|"bar"|"line"|"area"|"pie"|"scatter"|"combo"|"histogram", "range": "A1:B3", "title", "xTitle"?, "yTitle"?, "trendline"?: true, "errorBars"?: "C2:C3"}], "frozenRows"?: 1, "columnWidths"?: {"A": 160}}]}. A value starting with "=" is a formula.',
    edit:
      'set_range {sheet?, range: "B2" or "B2:C4", values: [[...]]} | clear_range {range} | format_range {range, bold?, italic?, align?, wrap?, numberFormat?, decimals?, currency?, textColor?, fillColor?} | insert_rows/delete_rows {at: row number, count?} | insert_columns/delete_columns {at: letter, count?} | add_sheet {name} | rename_sheet {sheet, name} | delete_sheet {sheet} | add_chart {type, range, title, xTitle?, yTitle?, trendline?: true (straight line of best fit with its equation and R²), errorBars?: cells holding each ± (one column, or one per series), showLegend?} (stands beside the data) | edit_chart {chart: title or number, any of the same; null removes one} | delete_chart {chart} | set_column_width {column, width} | freeze {rows?, columns?}',
    read: "sheet and range (A1 notation)",
  },
  whiteboard: {
    create:
      '{"nodes": [{"key": "sun", "text": "The sun heats water", "type"?: "shape"|"note"|"card"|"text", "shape"?: "rectangle"|"rounded"|"ellipse"|"diamond"|"triangle"|"hexagon"|"star"|"arrow" (shapes only), "color"?: "mint"|"gold"|"violet"|"cyan"|"coral"|"orange"|"plain"}], "edges"?: [{"from": "sun", "to": "vapour", "label"?}], "layout"?: "flow-down"|"flow-right"|"cycle"|"mind-map"|"grid"}. Positions are computed. Use one short idea per box. Use Markdown for headings, emphasis, lists, $x^2$ inline, or $$x^2$$ on its own line. Use draw with near to place a sketch beside the note it explains, and mark to underline or point to the result.',
    edit:
      'add_nodes {nodes, edges?, page?, near?: node (placed beside it, in clear space; use it whenever the user says where, such as next to a poem or a question)} | update_node {node: key or text, text?, type?, shape?, color?} | move {nodes, near?: node (beside it, in clear space) | to?: [x, y] (top-left, board px) | by?: [dx, dy], size?: width or [w, h] (one node)} | delete_nodes {nodes} | connect {from, to, label?} | disconnect {from, to} | relayout {layout?, page?} | replace {find, replace} | add_page {name, after?: page, subpage?} | rename_page {page, name} | delete_page {page} | mark {node, as: "circle"|"underline"|"highlight"|"strike"|"tick"|"cross"|"arrow", to?: node (arrow), text?: words in a printout, quoted from the readback (marks just those words or lines where they are printed), color?} | draw {paths: ["M10 10 C 20 0, 40 0, 50 10"], page?, near?: node | at?: [x, y] (top-left, board px), coordinates?: "board" (use path positions and sizes as written, omit near/at/size), size?: width or [w, h], tool?: pen|highlighter, color?: black|blue|red|green|purple|yellow|pink, width?: fine|medium|bold, label?} | picture {svg: "<svg viewBox=\"0 0 640 400\">…</svg>" (a figure you draw: labelled parts, a graph, a map, a cross-section) | url: the https address of a picture found in a search, alt: what it shows, page?, near?: node | at?: [x, y], size?: width or [w, h]}. A page is its name or number. Specify it when targeting an existing subpage. Within a batch, later additions follow the page just added or targeted. Ink from mark and draw can be erased with delete_nodes. On a OneNote page, use near for a sketch beside its explanation and leave room below existing content for new steps. Mark read-only objects on the notes layer.',
    read: "the whole board, page by page",
  },
  flashcard_deck: {
    create: '{"items": [{"front": "question", "back": "answer", "hint"?, "explanation"?, "section"?, "difficulty"?, "tags"?}], "settings"?: {...}}',
    edit: "add {items, position?} | update {item: number, ...fields} | delete {items: [numbers]} | move {item, to} | replace {find, replace, all?} | settings {...}",
    read: "from/to: card numbers",
  },
  quiz: {
    create:
      '{"items": [{"prompt": "...", "type": "multiple_choice"|"select_all"|"true_false"|"short_answer"|"numeric"|"fill_blank"|"ordering"|"matching"|"long_response", "options"?: [...], "answer": "exactly one option" | ["several", "for select_all or ordering"] | number, "pairs"?: [{"left", "right"}], "explanation"?, "points"?}], "settings"?: {"instructions"?, ...}}',
    edit: "add {items, position?} | update {item: number, ...fields} | delete {items} | move {item, to} | replace {find, replace, all?} | settings {...} | publish (opens it for attempts by everyone who can open it; every question must be complete) | unpublish (closes it to new attempts)",
    read: "from/to: question numbers",
  },
  timetable: {
    create: '{"items": [{"title": "...", "start": "2026-10-05T09:00:00+02:00", "end": "...", "location"?, "notes"?}]}',
    edit: "add {items} | update {item: number, ...fields} | delete {items} | move {item, to} | replace {find, replace}",
    read: "from/to: event numbers",
  },
  planner_task: {
    create:
      '{"title": "...", "due"?: "YYYY-MM-DD" (a day: it sits at the top of that day) or "YYYY-MM-DDTHH:mm" (a deadline at that time), in the user\'s time zone, "start"? + "end"? instead of due when it fills those hours, "description"? (notes; a list breaks it into parts), "subtasks"?: ["step", ...] (only when the user asks for steps), "priority"?: "low"|"medium"|"high", "estimateMinutes"?}',
    edit:
      "set {title?, description?, due?, start?, end?, status?: todo|doing|done, priority?, estimateMinutes?, progressNote?} | add_subtasks {subtasks} | update_subtask {subtask: number or title, title?, done?} | delete_subtasks {subtasks}",
    read: "the whole task",
  },
  code: {
    create:
      '{"files": [{"path": "index.html", "source": "..."}], "runtime"?: "browser"|"react"|"python"|"none", "entry"?: "index.html", "title"?, "description"?}. As many files as it needs: HTML links its stylesheets and scripts, files import each other, and react, recharts, d3, three, katex, lucide-react and date-fns import by name (nothing loads from the web). It sits straight on the thread or page: leave the page background transparent (no body/page fill or outer card) and use the theme colours var(--spectra-ink), var(--spectra-muted), var(--spectra-line), var(--spectra-violet), var(--spectra-cyan), var(--spectra-mint), var(--spectra-orange) so it reads in light and dark mode.',
    edit: "replace {file, find, replace, all?} or {file, from, to, replace}: from and to quote only the first and last lines of a passage, and all of it is replaced | write_file {path, source} | delete_file {path} | rename_file {path, to} | set_entry {path} | set_shown {path} (the file the Library shows instead of what the code makes or its README; no path puts that back) | set_accessibility {title, description, reducedMotion?} (required metadata before publishing a visualisation; HTML labels alone do not set it)",
    read: "file, and from/to line numbers; find lists the lines with a text in any file",
  },
  agent: {
    create:
      '{"purpose": "...", "instructions": "prose", "outcomes"?: [...], "audience"?, "inScope"?: [...], "outOfScope"?: [...], "tone"?: "warm"|"direct"|"socratic"|"formal"|"playful", "responseLength"?: "concise"|"balanced"|"detailed", "boundaries"?: [...], "skills"?: [{"name", "instructions"}], "routingDescription"?, "routingExamples"?: [...]}',
    edit: "set {any create field} | replace {find, replace, all?} (in the instructions). An agent built in the Agent Foundry compiles its instructions, skills and boundaries: set its other fields, and change skills with compile_agent",
    read: "the whole agent",
  },
};

export function formatCheatSheet(kind: "create" | "edit") {
  return Object.entries(AUTHORING_FORMATS)
    .filter(([type]) => type !== "timetable")
    .map(([type, format]) => `- ${type}: ${format[kind]}`)
    .join("\n");
}
