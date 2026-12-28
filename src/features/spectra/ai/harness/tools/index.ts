import { loadSkillTool } from "../skills";
import { bringConversationTool, readMemoryTool, updateMemoryTool } from "./memory";
import type { AnyHarnessTool } from "../types";
import { appTools } from "./app";
import { commandTools, runOnlyTools } from "./commands";
import { createArtifactTool, editArtifactTool, readArtifactTool } from "./artifacts";
import { listLibraryTool, readAttachmentTool, readCalendarTool, readMailTool, readCommentsTool, readSyllabusTool, readThreadTool, schoolDataTool, searchTool, webSearchTool } from "./context";
import { askUserTool, showWidgetTool, updateTodosTool, handOffTool } from "./interaction";
import { runPythonTool } from "./python";
import { helpersTool } from "./helpers";
import { viewBoardTool } from "./board";
import { describeAppTool } from "./app-map";
import { withRealIds, type HarnessSession } from "./shared";

export { createSession, type HarnessSession } from "./shared";

/** The chat's own doings: asking the person, keeping the work's record and their notes, suggesting, changing hands. A helper has none of them. */
const CHAT_ONLY = new Set(["ask_user", "propose", "works", "hand_off", "update_memory", "undo_previous_run", "show_widget"]);

/**
 * Every tool the model has, always present. find_commands and run_command
 * reach the rest of the command catalog through these same tools, plus the
 * few commands that have no tool of their own.
 */
export function buildHarnessTools(session: HarnessSession): AnyHarnessTool[] {
  const offered = [
    createArtifactTool(session),
    editArtifactTool(session),
    readArtifactTool(session),
    ...(session.backend.viewBoard ? [viewBoardTool(session)] : []),
    listLibraryTool(session),
    searchTool(session),
    readThreadTool(session),
    ...(session.backend.readAttachment ? [readAttachmentTool(session)] : []),
    readCommentsTool(session),
    webSearchTool(session),
    ...(session.backend.runPython ? [runPythonTool(session)] : []),
    readCalendarTool(session),
    ...(session.backend.readMail ? [readMailTool(session)] : []),
    schoolDataTool(session),
    readSyllabusTool(session),
    loadSkillTool(),
    describeAppTool(session),
    readMemoryTool(session),
    updateMemoryTool(session),
    ...(session.passport && session.backend.bringConversation ? [bringConversationTool(session)] : []),
    askUserTool(),
    updateTodosTool(session),
    showWidgetTool(),
    ...appTools(session),
    // Spectra's own agents are always there to hand to, so this is offered wherever the backend can record it.
    ...(session.agents.length && session.backend.handOff ? [handOffTool(session)] : []),
    ...(session.backend.helpers && !session.helper ? [helpersTool(session)] : []),
  ].filter((tool) => !session.helper || !CHAT_ONLY.has(tool.name)) as AnyHarnessTool[];
  return [...offered, ...commandTools([...offered, ...runOnlyTools(session)], offered)].map((tool) => {
    const { parse } = tool;
    return { ...tool, parse: (raw: Record<string, unknown>) => { const args = withRealIds(session, raw); return parse ? parse(args) : args; } };
  });
}
