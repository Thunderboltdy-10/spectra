import type { IconName } from "@/components/icons";
import type { ExportFormat } from "./export-plan";

export const FORMAT_ICON: Record<ExportFormat, IconName> = {
  pdf: "document", print: "print", word: "word", powerpoint: "powerpoint", excel: "excel", office: "folder", google: "drive", onedrive: "onedrive",
  csv: "sheet", markdown: "document", png: "image", svg: "whiteboard", anki: "flashcards", quizlet: "flashcards", moodle: "quiz", qti: "quiz", kahoot: "quiz", json: "code", files: "code", original: "document",
};
