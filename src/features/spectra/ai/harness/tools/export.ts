import { MOST_EXPORTED, readExportAnswer, type ExportedWork, type ExportRequest } from "../../../../../../shared/exported-file";
import { EXPORT_FORMATS, exportFormats, exportPlan, skippedWords, type ExportFormat } from "../../../files/export-plan";
import type { HarnessTool } from "../types";
import { ToolInputError } from "../types";
import { optionalString, rememberTitle, titled, type HarnessSession } from "./shared";

type ExportArgs = { ids: string[]; format?: ExportFormat; separate: boolean; name?: string };

const FORMATS = Object.keys(EXPORT_FORMATS) as ExportFormat[];
const isFormat = (value: string): value is ExportFormat => Object.hasOwn(EXPORT_FORMATS, value);
const listed = (formats: readonly ExportFormat[]) => formats.map((format) => `${format} (${EXPORT_FORMATS[format].label})`).join(", ");

/**
 * An artifact as a file, or on paper. It is drawn and written on the person's
 * own device (files/export-job.ts) by what the Export menu uses, whichever AI
 * asked, and the reply shows a card that saves it.
 */
export function exportArtifactTool(session: HarnessSession): HarnessTool<ExportArgs> {
  return {
    name: "export_artifact",
    description: [
      "Turn the user's artifacts into a file they can hand in, send or open elsewhere, or print them. Use it when they ask for a PDF, a Word, PowerPoint or Excel file, an Anki deck, a picture, a copy in their Google Drive or OneDrive, or to print.",
      "Formats: document: pdf, print, word, google, onedrive, markdown, png. presentation: pdf, print, powerpoint, google, onedrive, png. sheets: excel, pdf, print, google, onedrive, csv. whiteboard: pdf, print, png, svg. flashcard_deck: anki, quizlet, pdf, print, csv. quiz: pdf, print, word, google, moodle, qti, kahoot, csv, json. code: files, pdf, print, png. For a mixture: pdf, print, office (each as its own Office file), google, onedrive, png.",
      "Several ids go into one file where the format allows it (a PDF of anything, one Word file of documents, one Anki deck); separate puts each in a file of its own, in a zip.",
      "It is made on the user's own device and looks as it does in Spectra. The reply shows a card with a Save button at this point, so give no link and don't describe how to save it. Tell the user what the file leaves out when the result names something.",
    ].join("\n"),
    parameters: {
      type: "object",
      properties: {
        ids: { type: "array", items: { type: "string" }, description: "The artifacts, by id, in the order they should stand." },
        format: { type: "string", enum: FORMATS, description: "What they become; the best one for the type when left out." },
        separate: { type: "boolean", description: "true for a file each, in a zip." },
        name: { type: "string", description: "The file's name when several go into one. An artifact on its own keeps its title." },
      },
      required: ["ids"],
      additionalProperties: false,
    },
    effect: (args) => (args.format === "google" || args.format === "onedrive" ? "write" : "read"),
    label: (args) => (args.format === "print" ? `Printing ${titled(session, args.ids[0], "that")}` : args.ids.length > 1 ? `Exporting ${args.ids.length} artifacts` : `Exporting ${titled(session, args.ids[0], "an artifact")}`),
    parse: (raw) => {
      const given = Array.isArray(raw.ids) ? raw.ids : [raw.ids ?? raw.id];
      const ids = [...new Set(given.filter((id): id is string => typeof id === "string" && Boolean(id.trim())).map((id) => id.trim().slice(0, 200)))];
      if (!ids.length) throw new ToolInputError("ids needs at least one artifact's id.");
      if (ids.length > MOST_EXPORTED) throw new ToolInputError(`At most ${MOST_EXPORTED} artifacts in one export.`);
      const format = optionalString(raw, "format", 30)?.toLowerCase();
      if (format && !isFormat(format)) throw new ToolInputError(`format is one of ${FORMATS.join(", ")}.`);
      const name = optionalString(raw, "name", 200);
      return { ids, ...(format ? { format: format as ExportFormat } : {}), separate: raw.separate === true, ...(name ? { name } : {}) };
    },
    execute: async (args, ctx) => {
      const { backend } = session;
      if (!backend.device) return { ok: false, content: "Nothing can be exported from here." };
      const found = await Promise.all(args.ids.map((id) => backend.getArtifact(id, ctx.signal)));
      const gone = args.ids.filter((_, index) => !found[index]);
      if (gone.length) return { ok: false, content: `Nothing was exported. The user has nothing with ${gone.length === 1 ? "the id" : "the ids"} ${gone.join(", ")}. Find it with search or list_library.` };
      const works: ExportedWork[] = found.map((artifact) => ({ artifactId: artifact!.id, title: artifact!.title, kind: artifact!.type }));
      for (const work of works) rememberTitle(session, work.artifactId, work.title, work.kind);
      const offered = exportFormats(works);
      if (!offered.length) return { ok: false, content: "Nothing was exported: this kind of artifact has no file to become." };
      const format = args.format ?? offered[0]!;
      const plan = exportPlan(works, format);
      if (!plan.ready.length) return { ok: false, content: `Nothing was exported: ${works.length === 1 ? `*${works[0]!.title}* can't` : "none of these can"} become ${EXPORT_FORMATS[format].label}. What can be made: ${listed(offered)}.` };

      const { label } = EXPORT_FORMATS[format];
      const title = plan.ready.length === 1 ? plan.ready[0]!.title : args.name ?? `${plan.ready.length} artifacts`;
      const request: ExportRequest = { works, format, packing: args.separate || !plan.canBeOne ? "zip" : "one", name: args.name ?? plan.ready[0]!.title, ...(ctx.runId ? {} : { offer: true as const }) };
      const answer = await backend.device(
        {
          kind: format === "print" ? "print" : "export",
          title: format === "print" ? title : `${title}, ${label}`,
          input: request,
          reads: works.map(({ artifactId, title: read }) => ({ title: read, id: artifactId })),
          said: (came) => { const made = readExportAnswer(came.answer); return made ? [made.name, ...made.notes].join("\n") : ""; },
        },
        ctx,
      );
      if (!answer.ok) {
        if (answer.why === "later") return { ok: false, content: "", later: true };
        return { ok: false, content: answer.message, doneLabel: answer.why === "nobody" ? "No device open to make the file" : "The export didn't work", ...(answer.ran ? { ran: answer.ran } : {}) };
      }
      const made = readExportAnswer(answer.answer);
      if (!made) return { ok: false, content: "The device answered without a file. Try once more.", ...(answer.ran ? { ran: answer.ran } : {}) };
      const skipped = skippedWords(plan.skipped);
      const notes = made.notes.length ? made.notes : skipped ? [skipped] : [];
      const service = format === "google" ? "Google Drive" : "OneDrive";
      const what = made.printed
        ? "The print window is opening on the user's device."
        : made.opened
          ? `Put into the user's ${service}:\n${made.opened.map((entry) => `- [${entry.title}](${entry.url})`).join("\n")}`
          : `Made ${made.name} (${Math.max(1, Math.round(made.bytes / 1024))} KB). ${ctx.runId ? "The card with its Save button shows here in the reply." : "It waits in the user's open Spectra window, with a Save button."}`;
      return {
        ok: true,
        content: [what, notes.length ? `Tell the user:\n${notes.map((note) => `- ${note}`).join("\n")}` : ""].filter(Boolean).join("\n\n"),
        ...(ctx.runId ? { widget: { title: made.name, html: "", file: { ...request, ...made } } } : {}),
        ...(answer.ran ? { ran: answer.ran } : {}),
        doneLabel: made.printed ? `Sent *${title}* to the printer` : made.opened ? `Put *${title}* into ${service}` : `Made ${made.name}`,
      };
    },
  };
}
