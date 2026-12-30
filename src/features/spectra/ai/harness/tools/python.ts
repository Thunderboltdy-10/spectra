import { deviceFileName, type JobRead } from "../../../../../../shared/device-jobs";
import { refusedWords } from "../../../../../../shared/permissions";
import { PYTHON_CODE_CHARS, PYTHON_OFFERS, readPythonAnswer, type PythonInput } from "../../../../../../shared/python";
import { cleanBoardFigure } from "../../../whiteboard/figures";
import type { DataFile, DataFileAsk, MadeFile } from "../backend";
import type { HarnessContentPart, HarnessTool, WidgetOutput } from "../types";
import { ToolInputError } from "../types";
import { requireString, type HarnessSession } from "./shared";

type PythonArgs = { code: string; title?: string; files: DataFileAsk[]; hidden?: boolean };

const MOST_GIVEN = 12;
const TABLES = new Set(["text/csv", "text/tab-separated-values"]);

const escapeAttribute = (text: string) => text.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]!);

function filesOf(raw: unknown): DataFileAsk[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new ToolInputError('files must be a list such as [{"id": "...", "as": "results.csv"}].');
  if (raw.length > MOST_GIVEN) throw new ToolInputError(`At most ${MOST_GIVEN} files in one call.`);
  return raw.map((entry) => {
    const { id, as, sheet } = (typeof entry === "string" ? { id: entry } : (entry ?? {})) as Record<string, unknown>;
    if (typeof id !== "string" || !id.trim()) throw new ToolInputError("Each of files needs the id of an artifact or attachment.");
    return {
      id: id.trim().slice(0, 300),
      ...(typeof as === "string" && as.trim() ? { as: deviceFileName(as) } : {}),
      ...(typeof sheet === "string" && sheet.trim() ? { sheet: sheet.trim().slice(0, 200) } : {}),
    };
  });
}

/** A figure's drawing as it may be shown: made on a device, so it is tidied like any drawing from outside. */
function drawingOf(file: MadeFile | undefined, title: string) {
  if (!file) return null;
  try {
    const { svg } = cleanBoardFigure(new TextDecoder().decode(file.bytes));
    return svg.replace(/^<svg/, `<svg role="img" aria-label="${escapeAttribute(title)}"`);
  } catch {
    return null;
  }
}

/**
 * Python to work something out or draw a graph. It runs on the person's own
 * device, sealed off (compute/python), whichever AI asked for it. Data goes in
 * by id; figures and files that come out are kept, so a later step puts them
 * in an artifact by id too.
 */
export function runPythonTool(session: HarnessSession): HarnessTool<PythonArgs> {
  return {
    name: "run_python",
    description: [
      `Run Python 3 to calculate, analyse data or draw a graph, then use what it prints. It is right for statistics, fits, uncertainties and their propagation, simulations, solving equations, checking a calculation, and graphs a sheet can't make; not for formatting text, and a diagram that explains an idea is an svg figure in the reply.`,
      `It runs sealed on the user's own device: no internet, nothing of theirs but the files you name, nothing kept between calls, so each call holds the whole program. Here are ${PYTHON_OFFERS}. Nothing can be installed.`,
      `files hands over data by id, never typed out by you: a spreadsheet arrives as CSV (one sheet), a document as Markdown, an attached or stored file as it is (CSV, Excel with pandas.read_excel, a picture). "as" is the name the program opens.`,
      `Print the numbers you need, and check them: that the data was read whole (rows, units, gaps), that a fit is one the points support, that a result has a sensible size. Quote only what it printed.`,
      `Figures left open in matplotlib show in the reply at this point and to you, in Spectra's look, in light and dark: give axis labels with units and a title, and leave colours and fonts alone. Files the program writes (a CSV of results) are kept. What it gives back has ids: "figure:<id>" goes alone where a drawing's code goes (a document's \`\`\`visual fence, a slide's diagram code, a board's svg, a visual artifact), "table:<id>" where rows go (a sheet's rows or values, a slide's table).`,
    ].join("\n"),
    parameters: {
      type: "object",
      properties: {
        code: { type: "string", description: "The whole program." },
        title: { type: "string", description: "What the figure shows or what is worked out, in a few words." },
        files: {
          type: "array",
          description: "Data to read, by id.",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "An artifact's id, a file id, or an attached file's name." },
              as: { type: "string", description: 'The file name in the program, such as "results.csv".' },
              sheet: { type: "string", description: "Which sheet of a spreadsheet; the first when left out." },
            },
            required: ["id"],
            additionalProperties: false,
          },
        },
        show: { type: "boolean", description: "false when the figures are only for you to look at. They show to the user otherwise." },
      },
      required: ["code"],
      additionalProperties: false,
    },
    effect: "read",
    label: (args) => (args.title ? `Running Python for ${args.title}` : "Running Python"),
    parse: (raw) => {
      const title = typeof raw.title === "string" ? raw.title.trim().slice(0, 100) : "";
      return { code: requireString(raw, "code", PYTHON_CODE_CHARS), ...(title ? { title } : {}), files: filesOf(raw.files), ...(raw.show === false ? { hidden: true } : {}) };
    },
    execute: async (args, ctx) => {
      const { backend } = session;
      if (!backend.device) return { ok: false, content: "Python is not available here." };
      let given: DataFile[] = [];
      if (args.files.length) {
        const found = backend.dataFiles ? await backend.dataFiles(args.files, ctx.signal, session.closed) : { files: [], problems: ["Files can't be handed over here."] };
        if (found.problems.length) return { ok: false, content: ["Python was not run.", ...found.problems, session.closed?.includes("library") ? refusedWords("library", true) : ""].filter(Boolean).join("\n"), doneLabel: "Couldn't open the data" };
        given = found.files;
      }
      const reads: JobRead[] = given.map(({ read }) => read);
      const title = args.title ?? "Graph";
      const answer = await backend.device(
        {
          kind: "python",
          title: args.title ?? "Python",
          input: { code: args.code, run: ctx.runId } satisfies PythonInput,
          files: given.map(({ name, mediaType, bytes }) => ({ name, mediaType, bytes })),
          reads,
          code: { text: args.code, language: "python" },
          said: (came) => {
            const { stdout, value, error, figures } = readPythonAnswer(came.answer);
            return [stdout.trimEnd(), value, error, figures ? `${figures} ${figures === 1 ? "graph" : "graphs"}` : ""].filter(Boolean).join("\n");
          },
          failed: (came) => readPythonAnswer(came.answer).error,
        },
        ctx,
      );
      if (!answer.ok) {
        if (answer.why === "later") return { ok: false, content: "", later: true };
        return { ok: false, content: answer.message, doneLabel: answer.why === "nobody" ? "No device open to run Python" : "Python couldn't run", ...(answer.ran ? { ran: answer.ran } : {}) };
      }
      const run = readPythonAnswer(answer.answer);
      const named = new Map(answer.files.map((file) => [file.name, file]));
      const figures = Array.from({ length: run.figures }, (_, index) => {
        const name = run.figures > 1 ? `${title} (${index + 1})` : title;
        const picture = named.get(`figure-${index + 1}.png`);
        return { name, drawing: drawingOf(named.get(`figure-${index + 1}.svg`), name), picture: picture?.bytes.subarray(0, 4).toString("latin1") === "\x89PNG" ? picture : undefined };
      }).filter(({ drawing, picture }) => drawing || picture);
      const files = answer.files.filter(({ name }) => !/^figure-\d+\.(?:svg|png)$/.test(name));

      const keeps: MadeFile[] = [
        ...figures.flatMap(({ name, drawing }) => (drawing ? [{ name: `${deviceFileName(name)}.svg`, mediaType: "image/svg+xml", bytes: new TextEncoder().encode(drawing) }] : [])),
        ...figures.flatMap(({ name, picture }) => (picture ? [{ name: `${deviceFileName(name)}.png`, mediaType: "image/png", bytes: picture.bytes }] : [])),
        ...files.map(({ name, mediaType, bytes }) => ({ name: deviceFileName(name), mediaType, bytes })),
      ];
      const ids = keeps.length && backend.keepMade ? await backend.keepMade(keeps).catch(() => keeps.map(() => null)) : keeps.map(() => null);
      const idOf = (name: string) => ids[keeps.findIndex((kept) => kept.name === deviceFileName(name))] ?? null;

      // ChatGPT and Claude ask without a run: nothing of Spectra's shows the graph there.
      const shown: WidgetOutput[] = args.hidden || run.error || !ctx.runId ? [] : figures.flatMap(({ name, drawing }) => (drawing ? [{ title: name, html: drawing }] : []));
      const parts: HarnessContentPart[] = figures.flatMap(({ picture }) => (picture ? [{ type: "image_url" as const, image_url: { url: `data:image/png;base64,${picture.bytes.toString("base64")}` } }] : [])).slice(0, 4);
      // Drawn for the AI alone: its line in the trace opens them.
      const onlyLooked = shown.length ? [] : figures.flatMap(({ name }) => { const id = idOf(`${name}.png`); return id ? [{ title: name, id }] : []; });
      const figureLines = figures.map(({ name }) => {
        const drawing = idOf(`${name}.svg`), picture = idOf(`${name}.png`);
        return `- "${name}"${drawing ? `: figure:${drawing}` : ""}${picture ? `${drawing ? "," : ":"} as a PNG file ${picture}` : ""}`;
      });
      const fileLines = files.map(({ name, mediaType }) => {
        const id = idOf(name);
        return `- "${name}"${id ? `: ${TABLES.has(mediaType) ? `table:${id}, or ` : ""}file ${id}` : " (this kind isn't kept)"}`;
      });
      const text = [
        ...given.flatMap(({ name, note }) => (note ? [`${name}: ${note}`] : [])),
        run.stdout.trim() ? `stdout:\n${run.stdout.trimEnd()}` : "",
        run.stderr.trim() ? `stderr:\n${run.stderr.trimEnd()}` : "",
        run.value !== undefined ? `value: ${run.value}` : "",
        run.error ? `error:\n${run.error.trimEnd()}` : "",
        figureLines.length ? `${figures.length === 1 ? "The graph" : `${figures.length} graphs`} ${shown.length ? "shown to the user here" : "drawn, not shown to the user"}; ${parts.length < figures.length ? `the first ${parts.length} follow` : "you see it below"}:\n${figureLines.join("\n")}` : "",
        fileLines.length ? `Files it wrote:\n${fileLines.join("\n")}` : "",
        run.leftOut?.length ? `Left out, too many or too large: ${run.leftOut.join(", ")}.` : "",
      ].filter(Boolean).join("\n\n");
      return {
        ok: !run.error,
        content: text || "(The program printed nothing.)",
        ...(shown.length ? { widgets: shown } : {}),
        ...(parts.length ? { parts } : {}),
        ...(answer.ran ? { ran: onlyLooked.length ? { ...answer.ran, pictures: onlyLooked } : answer.ran } : {}),
        doneLabel: run.error ? (run.tookTooLong ? "Python took too long" : "Python stopped with an error") : figures.length ? `Drew ${title}` : args.title ? `Worked out ${args.title}` : "Ran Python",
      };
    },
  };
}
