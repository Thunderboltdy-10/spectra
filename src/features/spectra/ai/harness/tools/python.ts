import { WIDGET_LIMITS } from "../../../widgets/widget-document";
import type { HarnessContentPart, HarnessTool } from "../types";
import { requireString, type HarnessSession } from "./shared";

type PythonArgs = { code: string; title?: string };

const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]!);

/** Figures as a visual in the thread, as many as fit. */
function figuresWidget(title: string, figures: Array<{ base64: string }>) {
  const budget = WIDGET_LIMITS.maxHtmlChars - 400;
  let html = "";
  let shown = 0;
  for (const figure of figures) {
    const image = `<img src="data:image/png;base64,${figure.base64}" alt="${escapeHtml(title)}${figures.length > 1 ? ` (${shown + 1})` : ""}" style="display:block;width:100%;max-width:640px;height:auto;margin:0 auto 12px;border-radius:6px;background:#FBFAF7">`;
    if (html.length + image.length > budget) break;
    html += image;
    shown += 1;
  }
  return shown ? { widget: { title, html: `<div style="padding:4px 0">${html}</div>` }, shown } : { shown: 0 };
}

/**
 * Python to work something out or draw a graph: a calculation, a fit, a table
 * of values, a plot. The same tool reaches Codex and Claude Code through
 * Spectra's MCP, so every runtime can graph alike.
 */
export function runPythonTool(session: HarnessSession): HarnessTool<PythonArgs> {
  return {
    name: "run_python",
    description:
      "Run Python 3 to calculate, analyse data or draw a graph, then use what it prints. numpy, pandas, matplotlib, scipy, sympy and scikit-learn are available; there is no internet, no files of the user and nothing kept between calls, so each call has all the code it needs. Figures left open with matplotlib (no plt.show() needed) are shown to the user in the reply at this point and to you as images: label axes and give a title. Print the numbers you need. Use it for real computation or a plot of actual data or functions, not to format text; a diagram that explains an idea is an svg figure in the reply. Figures come out in Spectra's style; leave colours to it unless the data needs its own.",
    parameters: {
      type: "object",
      properties: {
        code: { type: "string", description: "The whole program." },
        title: { type: "string", description: "What the figure shows, for its caption." },
      },
      required: ["code"],
      additionalProperties: false,
    },
    effect: "read",
    label: (args) => (args.title ? `Running Python for ${args.title}` : "Running Python"),
    parse: (raw) => {
      const title = typeof raw.title === "string" ? raw.title.trim().slice(0, 120) : "";
      return { code: requireString(raw, "code", 60_000), ...(title ? { title } : {}) };
    },
    execute: async (args, ctx) => {
      if (!session.backend.runPython) return { ok: false, content: "Python is not available here." };
      const run = await session.backend.runPython({ code: args.code }, ctx.signal);
      const text = [
        run.stdout.trim() ? `stdout:\n${run.stdout.trimEnd()}` : "",
        run.stderr.trim() ? `stderr:\n${run.stderr.trimEnd()}` : "",
        run.result !== undefined ? `value: ${run.result}` : "",
        run.error ? `error:\n${run.error}` : "",
      ].filter(Boolean).join("\n\n");
      const title = args.title ?? "Graph";
      const drawn = run.figures.length && !run.error ? figuresWidget(title, run.figures) : { shown: 0 };
      const parts: HarnessContentPart[] = run.figures.slice(0, 4).map((figure) => ({ type: "image_url", image_url: { url: `data:${figure.mime};base64,${figure.base64}` } }));
      const figureNote = run.figures.length
        ? `\n\n${run.figures.length} figure${run.figures.length === 1 ? "" : "s"} drawn${drawn.shown ? `, ${drawn.shown} shown to the user here` : ""}${drawn.shown < run.figures.length && drawn.shown ? " (the rest were too large to show)" : ""}; the images follow.`
        : "";
      return {
        ok: !run.error,
        content: `${text || "(The program printed nothing.)"}${figureNote}`,
        ...("widget" in drawn && drawn.widget ? { widget: drawn.widget } : {}),
        ...(parts.length ? { parts } : {}),
        doneLabel: run.error ? (run.timedOut ? "Python took too long" : "Python stopped with an error") : run.figures.length ? `Drew ${title}` : "Ran Python",
      };
    },
  };
}
