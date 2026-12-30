import { loadSkillTool } from "../skills";
import { bringConversationTool, readMemoryTool, updateMemoryTool } from "./memory";
import { ToolInputError, type AnyHarnessTool } from "../types";
import { appTools } from "./app";
import { commandTools, runOnlyTools } from "./commands";
import { createArtifactTool, editArtifactTool, readArtifactTool } from "./artifacts";
import { listLibraryTool, readAttachmentTool, readCalendarTool, readMailTool, readCommentsTool, readSyllabusTool, readThreadTool, schoolDataTool, searchTool, webSearchTool } from "./context";
import { askUserTool, showWidgetTool, updateTodosTool, handOffTool } from "./interaction";
import { addPictureTool } from "./pictures";
import { runPythonTool } from "./python";
import { exportArtifactTool } from "./export";
import { askChatTool, helpersTool } from "./helpers";
import { schedulesTool } from "./schedules";
import { modelsTool } from "./models";
import { computerAskTool, openCodeTool } from "./computer";
import { codeProjectTool, githubTool, readCodeProjectTool } from "./code-project";
import { viewBoardTool } from "./board";
import { viewPagesTool } from "./view-pages";
import { describeAppTool } from "./app-map";
import { withRealIds, type HarnessSession } from "./shared";

export { createSession, type HarnessSession } from "./shared";

/** The chat's own doings: asking the person (a helper asks the chat, with ask_chat), keeping the work's record and their notes, suggesting, changing hands or models. A helper has none of them. */
const CHAT_ONLY = new Set(["ask_user", "propose", "works", "hand_off", "models", "update_memory", "undo_previous_run", "show_widget"]);

/** All a schedule's run has. Nothing that sends, shares, deletes, asks somebody or reaches a computer is here, and neither is run_command. */
const SCHEDULE_TOOLS = new Set([
  "create_artifact", "edit_artifact", "add_picture", "read_artifact", "view_board", "view_pages", "list_library", "search", "read_thread", "read_attachment", "read_comments",
  "web_search", "run_python", "read_calendar", "read_mail", "read_school_data", "read_syllabus", "load_skill", "read_memory", "update_todos", "read_code_project",
]);

/** The mail tool of a schedule that was asked about email: in order and drafts, never sent. */
const withoutSending = (tool: AnyHarnessTool): AnyHarnessTool => ({
  ...tool,
  description: `${tool.description} In this schedule only organize and draft are there: nothing can be sent.`,
  parse: (raw) => {
    if (raw.action !== "organize" && raw.action !== "draft") throw new ToolInputError("A schedule never sends email. Leave it in Drafts, or say in your answer that it needs one.");
    return tool.parse ? tool.parse(raw) : raw;
  },
});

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
    ...(session.backend.bringPicture ? [addPictureTool(session)] : []),
    ...(session.backend.viewBoard ? [viewBoardTool(session)] : []),
    listLibraryTool(session),
    searchTool(session),
    readThreadTool(session),
    ...(session.backend.readAttachment ? [readAttachmentTool(session)] : []),
    readCommentsTool(session),
    webSearchTool(session),
    ...(session.backend.device ? [viewPagesTool(session), runPythonTool(session), exportArtifactTool(session)] : []),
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
    ...(session.backend.schedules ? [schedulesTool(session)] : []),
    // Spectra's own agents are always there to hand to, so this is offered wherever the backend can record it.
    ...(session.agents.length && session.backend.handOff ? [handOffTool(session)] : []),
    ...(session.backend.helpers && !session.helper && !session.passport ? [helpersTool(session)] : []),
    ...(session.helper ? [askChatTool()] : []),
    ...(session.backend.models && !session.passport ? [modelsTool(session)] : []),
    ...(session.backend.codeProjects && !session.passport ? [openCodeTool(session)] : []),
    ...(session.backend.code && !session.passport && !session.helper && !session.schedule ? [codeProjectTool(session), githubTool(session)] : []),
    ...(session.backend.code && !session.passport ? [readCodeProjectTool(session)] : []),
    computerAskTool(),
  ].filter((tool) => !session.helper || !CHAT_ONLY.has(tool.name)) as AnyHarnessTool[];
  if (session.schedule) return offered.flatMap((tool) => (SCHEDULE_TOOLS.has(tool.name) ? [realIds(session, tool)] : tool.name === "mail" && session.schedule!.mail ? [realIds(session, withoutSending(tool))] : []));
  return [...offered, ...commandTools([...offered, ...runOnlyTools(session)], offered)].map((tool) => realIds(session, tool));
}

const realIds = (session: HarnessSession, tool: AnyHarnessTool): AnyHarnessTool => {
  const { parse } = tool;
  return { ...tool, parse: (raw: Record<string, unknown>) => { const args = withRealIds(session, raw); return parse ? parse(args) : args; } };
};
