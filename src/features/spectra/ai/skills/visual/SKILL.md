---
name: visual
description: Something drawn or interactive that runs in Spectra itself: a visual to keep (artifact type visual), or a small program of files (artifact type code).
---

# Visuals and small programs

Two artifact types run in Spectra's own sandbox, with nothing on the person's computer:

- `visual`: one standalone piece in one file, such as a diagram, a drawing or a simulation. It opens
  on itself, and nobody is shown its code. This is what to keep when they like something you drew.
- `code`: a program of files they can run and go on building, such as a small game, a page or a
  Python program. It is a code project, with its own chat on the Code page. From a visual's menu they
  can turn it into one themselves.

A site, game, app or script they want as real files in a folder, to run on their computer
or keep on GitHub, is a code project: `open_code`, and the `code` skill.

A visual that explains something in a conversation or a document is not an artifact of its own: it is
drawn there (`show_widget`, or a `visual` in the document). Make an artifact for a program, a site,
a game, a visual the user wants kept on its own, or one a board or slide embeds.

It is a small set of files the user can run and change. It runs in Spectra's
sandbox: browser (HTML, CSS, JavaScript), React with TypeScript, or Python.

## Choosing the runtime

| Runtime | Use it for |
| --- | --- |
| `browser` | Interactive pages, canvas or SVG visualisations, simulations |
| `react` | Interfaces with state and components |
| `python` | Calculations, data work, algorithms, text output, simple charts |
| `none` | Source the user wants to keep but Spectra cannot run (Java, C, ...) |

## Writing the project

- Start from the entry file (`index.html`, `App.tsx`, `main.py`). A demo is one to three files;
  something bigger is split by what each part does, as a good repository would be.
- `browser`: an HTML page links its stylesheets and scripts by their path
  (`<link rel="stylesheet" href="style.css">`, `<script src="main.js" type="module">`), and
  modules and stylesheets import each other. TypeScript and JSX files work too.
- `react`: `App.tsx` with a default export is enough: Spectra mounts it. Components, hooks, data
  and styles go in their own files (`components/Card.tsx`, imported as `./components/Card` or
  `@/components/Card`).
- Write working, complete code. No placeholders such as "add logic here".
- Libraries in `browser` and `react`, imported by name with nothing to install: `react`,
  `recharts` (charts), `d3` (custom visuals), `three` with `three/addons/controls/OrbitControls.js`
  and the like (3D), `katex` (formulas), `lucide-react` (icons), `date-fns`. Nothing else can be
  imported, and nothing loads from the web. Draw what a library would not make clearer yourself:
  a plain canvas or SVG is often best for a simulation.
- No network calls and no secrets. `localStorage` works but empties when the page closes, so keep
  nothing the user would miss in it.
- Comments explain why, not what.
- For a learning visualisation, load the `frontend-design` skill: one clear idea, a useful
  default state, labelled controls, a reset, and a short explanation of what the learner sees.
- Make it accessible: real buttons and inputs, labels, keyboard use, enough contrast, and no
  meaning carried by colour alone.
- Respect `prefers-reduced-motion` and stop animations that have finished their job.
- In SVG, give every shape an explicit `fill`: a `polygon`, `path` or `circle` without one paints solid black. Use `fill="none"` for lines and curves. If a user reports a black shape, look for the shape that has no fill.
- Size a canvas from its container in script (and on resize), so it draws at the width it is given rather than staying blank.

## Several visuals are one artifact

When several visuals on a theme are to be kept as artifacts, make
**one** artifact with a page for each, the way slides share one presentation. Never make an
artifact per visual.

- `browser`: one HTML file per visual (`reflection.html`, `refraction.html`), each a whole page
  with its own `<title>`, which is the name people see and choose it by. They share one
  `style.css` and any common script, so they look like a set.
- `react`: one entry file per visual (`Reflection.tsx`, `Refraction.tsx`), each with its own
  `createRoot(...)`, sharing components and styles from other files.
- The entry file is the first page. Spectra draws a page switcher, so a set of visuals needs no
  tabs or menu of its own. A website with pages that lead to each other does: ordinary links
  (`<a href="about.html">`) open the project's other pages.
- Embed or show the pages where they belong: `sections` takes the page's name, so one page can
  sit under one heading and another further down. Left out, the embed shows them one at a time.
- Adding a visual to a set that exists is a new file in that artifact.
- Embedding or showing a page never needs it published: publish only when the user asks to share it outside Spectra.

Make separate artifacts only for visuals that have nothing to do with each other.

## Something bigger

A site, a game or an app of many files is built the way a developer builds it:

1. Decide the parts and what each file is for. Create the artifact with the entry file and the
   skeleton that runs: the page or `App.tsx`, the main stylesheet, the first working part.
2. Add a part at a time with `write_file`, each of them complete, and let the user see it grow.
   Data, logic and drawing stay in separate files, so a later change touches one of them.
3. Every save says whether the project builds and what it refers to that is not there, with the
   file and line. Fix those before adding more.

To come back to a big project, read it without a file first (it lists each file with what it
exports), find where a name is used with `find`, then read only those lines.

## Editing

- Change the smallest exact text with `replace`, including indentation.
- Use `write_file` for a new file or a full rewrite of one file the user asked to redo.
- Never collapse a working multi-file project into one file to make editing easier.

## Example of excellent output

Request: "Show me how a pendulum's period depends on its length."

A `browser` project with `index.html` holding a canvas pendulum, a length slider with its value
and unit, a live readout of the period (T = 2π√(L/g)) beside the measured swing time, and a
reset button; `style.css` using calm paper and ink colours; `main.js` with the simulation loop,
which pauses when reduced motion is preferred and the user has not pressed play.

## Check before finishing

- The last save said it builds, with nothing left to look at.
- The entry point is set and runs as the user would expect.
- Tell the user what to try first ("drag the slider to 2 m and compare the period").
