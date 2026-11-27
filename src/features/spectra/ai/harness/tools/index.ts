import { loadSkillTool } from "../skills";
import { readMemoryTool, updateMemoryTool } from "./memory";
import type { AnyHarnessTool } from "../types";
import { appTools } from "./app";
import { commandTools, runOnlyTools } from "./commands";
import { createArtifactTool, editArtifactTool, readArtifactTool } from "./artifacts";
import { listLibraryTool, readAttachmentTool, readCalendarTool, readCommentsTool, readSyllabusTool, readThreadTool, schoolDataTool, searchTool, webSearchTool } from "./context";
import { askUserTool, showWidgetTool, updateTodosTool, agentHandoffTool } from "./interaction";
import { runPythonTool } from "./python";
import { viewBoardTool } from "./board";
import type { HarnessSession } from "./shared";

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
    schoolDataTool(session),
    readSyllabusTool(session),
    loadSkillTool(),
    readMemoryTool(session),
    updateMemoryTool(session),
    askUserTool(),
    updateTodosTool(session),
    showWidgetTool(),
    ...appTools(session),
    // Only offered when the user has agents to hand a request to.
    ...(session.agents.length && session.backend.useAgent ? [agentHandoffTool(session)] : []),
  ] as AnyHarnessTool[];
  return [...offered, ...commandTools([...offered, ...runOnlyTools(session)], offered)];
}
