import type { AgentAnswer, AgentProjectChoice, AgentSessionNews } from "../../../../../../shared/agent-session";
import type { InputOption, HarnessTool, InputAnswer, ComputerStep } from "../types";
import { ToolInputError } from "../types";
import { pickedKey, type QuestionPart } from "../../../../../../shared/questions";
import { optionalString, type HarnessSession } from "./shared";

/*
 * Codex's and Claude's own work on the person's computer (docs/ai/HARNESS.md,
 * "Files and commands"). A conversation begins without it. When the work needs
 * files or commands, open_code opens a project, and the same conversation goes
 * on there with the program's own tools. What the program asks before a change
 * or a command comes to the person as a question like any other.
 */

type OpenArgs = { project?: string; new?: string };

export type AgentOffer = { provider: "codex" | "claude"; label: string };

const NOT_CONNECTED =
  "Work with files and commands on their computer is done by Codex or Claude with the person's own plan, and neither is ready there. Tell them in a sentence that connecting one is a minute's work: press the island's icon, then Model. Meanwhile offer what you can do yourself: something small that runs in the browser is made with create_artifact (type code).";

export function openCodeTool(session: HarnessSession): HarnessTool<OpenArgs> {
  const names = () => {
    const all = session.computer?.projects() ?? [];
    return all.length ? ` Projects on this computer: ${all.slice(0, 40).map((each) => `"${each.name}"`).join(", ")}.` : "";
  };
  return {
    name: "open_code",
    description:
      "Open a code project on the person's computer, or begin a new empty one. After it you have tools for that project's files and commands and go on with the request there. Use it when the work is a program, site, game, script or repository that lives in a folder: writing or changing its code, running it, looking into it. project: the name of one they have (or its artifact id from search). new: a short name for a new one; it gets its own folder, so never ask them for one. It asks nothing. Not for a single small thing to look at or press in the chat (show_widget, or create_artifact with type code), not for a code artifact that runs in Spectra itself when you have the tools to edit it, and not again once that project is open.",
    parameters: {
      type: "object",
      properties: {
        project: { type: "string", description: "One they have: its name or its artifact id." },
        new: { type: "string", description: "A new empty one: a short name, such as Snake game." },
      },
      additionalProperties: false,
    },
    effect: "write",
    exclusive: true,
    label: (args) => (args.new ? `Starting *${args.new}*` : `Opening *${session.titles.get(args.project ?? "")?.title ?? args.project ?? "a project"}*`),
    parse: (raw) => {
      const project = optionalString(raw, "project", 200)?.trim();
      const fresh = optionalString(raw, "new", 80)?.trim();
      if (Boolean(project) === Boolean(fresh)) throw new ToolInputError("Give either project or new.");
      return fresh ? { new: fresh } : { project };
    },
    execute: async (args, ctx) => {
      const port = session.backend.codeProjects;
      if (!port) return { ok: false, content: "Code projects can't be opened from here." };
      const computer = session.computer;
      if (!computer) {
        // A project with no folder of its own runs in Spectra itself, where Spectra's own model does the work.
        const inSpectra = args.project ? await port.find(args.project) : null;
        if (inSpectra && !inSpectra.projectId)
          return { ok: false, content: `"${inSpectra.title}" (${inSpectra.artifactId}) lives in Spectra itself, not in a folder on a computer, and you can do all of it here: read it with read_artifact, change its files, check them and publish with your own tools for artifacts. Go on with it now, and don't ask who should. Only if it has to run as a program on their computer (Python with its own packages, a server, an installed tool), call open_code again with new.` };
        // Spectra's own model can't work there: one press goes on with an AI that can.
        const offers = session.helper ? [] : await port.offers();
        if (!offers.length) return { ok: false, content: NOT_CONNECTED };
        const question = "This needs files and commands on your computer. Who should go on?";
        const options = offers.map((offer): InputOption => ({ key: offer.provider, label: `Go on with ${offer.label}` }));
        return { ok: true, content: "", pause: { kind: "question", question, options, allowText: false } };
      }
      const open = computer.open();
      let choice: AgentProjectChoice;
      let item: { artifactId: string; title: string } | null = null;
      if (args.project) {
        const known = await port.find(args.project);
        const wanted = args.project.toLocaleLowerCase();
        const here = computer.projects().find((each) => each.projectId === (known?.projectId ?? args.project) || each.name.toLocaleLowerCase() === wanted);
        if (known) item = { artifactId: known.artifactId, title: known.title };
        if (!here && known && !known.projectId) choice = { new: known.title };
        else if (!here) return { ok: false, content: `${known ? `"${known.title}" is in a folder on another computer (${known.computer || "not this one"}).` : `No project is called "${args.project}". What runs in Spectra itself is not one: read it with read_artifact, and begin a project with new.`}${names()}` };
        else choice = { projectId: here.projectId, ...(known?.copyId ? { copyId: known.copyId } : {}) };
        if (here && open?.projectId === here.projectId) return { ok: true, content: `"${here.name}" is open already: work in it with the tools you have for its files and commands.`, doneLabel: `Opened *${here.name}*` };
      } else choice = { new: args.new! };
      const now = await computer.openProject(choice);
      ctx.relabel?.(`Opening *${now.name}*`);
      item = await port.keep({ projectId: now.projectId, name: now.name, computer: computer.where(), ...(item ? { artifactId: item.artifactId } : {}), toolCallId: ctx.toolCallId }, ctx.signal).catch(() => item);
      return {
        ok: true,
        content: `"${now.name}" is opening. Right after this you have your own tools for its files and commands, and are in its folder. Go on with the request there; read what is in it before changing anything.${!session.coding || session.coding.known ? "" : `\n\n${session.coding.text()}`}`,
        doneLabel: `Opened *${now.name}*`,
        ...(item ? { artifacts: [{ id: item.artifactId, type: "code", title: item.title, action: args.new ? ("created" as const) : ("referenced" as const) }] } : {}),
      };
    },
    // The run goes on with the AI they chose, which reads this first.
    answer: (args, answer) => {
      const provider = answer.kind === "question" ? pickedKey(answer) : undefined;
      if (provider !== "codex" && provider !== "claude") return { ok: false, content: "They didn't choose one, so nothing on their computer was opened. Do what you can without it, or say what is left." };
      return { ok: true, content: `They chose ${provider === "codex" ? "Codex" : "Claude"}, and that is you from here on, with tools for their computer. Call open_code again with ${JSON.stringify(args)}, then do what was asked.` };
    },
  };
}

type Asked = Omit<Extract<AgentSessionNews, { is: "ask" }>, "is">;

const say = (answer: AgentAnswer) => JSON.stringify(answer);
const DENY = say({ decision: "deny" });

const line = (text: string, most = 300) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > most ? `${flat.slice(0, most - 1)}…` : flat;
};
const code = (text: string) => `*${line(text).replace(/\*/g, "")}*`;

function questionOf(asked: Asked) {
  // What it is for comes first, then why it asks, and the command itself under it: most people who read this don't read commands.
  const about = asked.what === "command" ? (asked.about?.trim() || asked.reason?.trim()) : "";
  const reason = asked.reason?.trim() ?? "";
  if (about) return `${line(about, 160).replace(/[.?!]+$/, "")}?${reason && reason !== about ? `\n${line(reason, 300)}` : ""}\nThe command: ${code(asked.title)}`;
  const why = reason ? `\n${line(reason, 400)}` : "";
  if (asked.what === "command") return `Run ${code(asked.title)}?${why}`;
  if (asked.what === "edit") return `Change ${code(asked.title)}?${why}`;
  if (asked.what === "plan") return `Go ahead with this plan?\n\n${(asked.reason || asked.title).trim().slice(0, 6_000)}`;
  return `Allow ${code(asked.title)}?${why}`;
}

/** The program's own questions, as parts of one card. */
function partsOf(asked: Asked): QuestionPart[] {
  return (asked.questions ?? []).slice(0, 4).map((question, index) => ({
    id: `part-${index + 1}`,
    kind: question.choices.length ? (question.several ? "several" : "choice") : "text",
    prompt: question.question,
    ...(question.choices.length ? { options: question.choices.slice(0, 12).map((choice, at) => ({ key: `option-${at + 1}`, label: choice.label, ...(choice.about ? { description: choice.about } : {}) })) } : {}),
  }));
}

/** What they said to the program's questions, by question. */
function answersOf(asked: Asked, answer: Extract<InputAnswer, { kind: "question" }>) {
  const parts = partsOf(asked);
  const answers: Record<string, string> = {};
  for (const [index, question] of (asked.questions ?? []).slice(0, 4).entries()) {
    const part = parts[index]!;
    const said = answer.parts?.find((each) => each.id === part.id);
    // Answered in words for all of them at once, as a chat answers its helper.
    const keys = said?.keys ?? (answer.choiceKey && parts.length === 1 ? [answer.choiceKey] : []);
    const picked = keys.flatMap((key) => part.options?.find((option) => option.key === key)?.label ?? []);
    const text = said?.text?.trim() || (parts.length === 1 || !answer.parts?.length ? answer.text?.trim() : "");
    const words = [picked.join(", "), text].filter(Boolean).join(". ");
    if (words) answers[question.question] = words;
  }
  return answers;
}

/** Never offered to the model: the run calls it when the program itself asks (session-runtime.ts). */
export function computerAskTool(): HarnessTool<Asked> {
  return {
    name: "computer_ask",
    hidden: true,
    quiet: true,
    description: "What Codex or Claude asks on their computer before a change or a command, as a question to the person.",
    parameters: { type: "object", properties: {} },
    effect: "read",
    label: (asked) => (asked.what === "question" ? "Asking you a question" : "Asking you first"),
    parse: (raw) => raw as Asked,
    execute: async (asked) => {
      if (asked.what === "question") {
        const parts = partsOf(asked);
        if (!parts.length) return { ok: true, content: DENY };
        return { ok: true, content: "", pause: { kind: "question", question: parts.length === 1 ? parts[0]!.prompt : asked.title || "A few questions", parts, allowText: true } };
      }
      return {
        ok: true,
        content: "",
        pause: {
          kind: "question",
          question: questionOf(asked),
          options:
            asked.what === "plan"
              ? [{ key: "allow", label: "Go ahead" }, { key: "deny", label: "Keep planning" }]
              : [
                  { key: "allow", label: "Allow" },
                  ...(asked.again
                    ? [{ key: "allow-always", label: "Don't ask again", description: `${line(asked.again, 160)}, from now on` }]
                    : asked.keep
                      ? [{ key: "allow-thread", label: "Allow in this thread" }]
                      : []),
                  { key: "deny", label: "Don't allow" },
                ],
          allowText: false,
        },
      };
    },
    answer: (asked, answer) => {
      if (answer.kind !== "question") return { ok: true, content: DENY };
      if (asked.what === "question") return { ok: true, content: say({ decision: "allow", answers: answersOf(asked, answer) }) };
      const picked = pickedKey(answer);
      const decision = picked === "allow" || picked === "allow-thread" || picked === "allow-always" ? picked : "deny";
      return { ok: true, content: say({ decision }) };
    },
  };
}

/** A step of the program as the trace says it. */
export function computerStepLabel(step: ComputerStep) {
  const named = step.title || step.files?.[0]?.path;
  const what = named ? code(named) : "a tool";
  // The person said no: that is neither done nor gone wrong.
  if (step.state === "denied") return step.kind === "command" ? `Didn't run ${what}` : step.kind === "edit" ? `Didn't change ${what}` : `Didn't use ${what}`;
  if (step.kind === "command") return `Running ${what}`;
  if (step.kind === "edit") return step.files && step.files.length > 1 ? `Changing ${step.files.length} files` : `Changing ${step.files?.[0] ? code(step.files[0].path) : what}`;
  if (step.kind === "read") return `Reading ${what}`;
  // A pattern of nothing but stars and slashes is every file.
  if (step.kind === "search") return /[\p{L}\p{N}]/u.test(what) ? `Looking for ${what}` : "Looking through the files";
  if (step.kind === "web") return `Searching the web for ${what}`;
  if (step.kind === "agent") return `Working on ${what} beside this`;
  return `Using ${what}`;
}
