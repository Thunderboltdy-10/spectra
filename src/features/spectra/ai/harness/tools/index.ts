import { loadSkillTool } from "../skills";
import { bringConversationTool, readMemoryTool, updateMemoryTool } from "./memory";
import type { AnyHarnessTool } from "../types";
import { appTools } from "./app";
import { commandTools, runOnlyTools } from "./commands";
import { createArtifactTool, editArtifactTool, readArtifactTool } from "./artifacts";
import { listLibraryTool, readAttachmentTool, readCalendarTool, readMailTool, readCommentsTool, readSyllabusTool, readThreadTool, schoolDataTool, searchTool, webSearchTool } from "./context";
import { askUserTool, showWidgetTool, updateTodosTool, handOffTool } from "./interaction";
import { runPythonTool } from "./python";
import { viewBoardTool } from "./board";
import { describeAppTool } from "./app-map";
import { withRealIds, type HarnessSession } from "./shared";

export { createSession, type HarnessSession } from "./shared";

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
  ] as AnyHarnessTool[];
  return [...offered, ...commandTools([...offered, ...runOnlyTools(session)], offered)].map((tool) => {
    const { parse } = tool;
    return { ...tool, parse: (raw: Record<string, unknown>) => { const args = withRealIds(session, raw); return parse ? parse(args) : args; } };
  });
}
