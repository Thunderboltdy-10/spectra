import type { CSSProperties, ReactNode } from "react";
import { Icon } from "@/components/icons";
import { CalendarDays, FilePenLine, FlaskConical, GraduationCap, MessageCircleQuestion, type GlyphIcon } from "@/components/icons/glyph-icons";
import type { Subject } from "./film/subjects";

/*
 * The agents of the story: the app's own cards from the Agents page, each with
 * a slip of its work behind it, what one of them says about the draft, and
 * the question that makes a new one.
 */

type Hue = "orange" | "violet" | "green" | "blue";
const inked = (hue: Hue) => ({ "--ap-ink": `var(--ink-${hue})`, "--ap-fill": `var(--hue-${hue})` }) as CSSProperties;

function AgentCard({ mark, name, line, hue, glyph: Glyph, children }: { mark: string; name: string; line: string; hue: Hue; glyph: GlyphIcon; children?: ReactNode }) {
  return (
    <div className="wk-agent" data-agent={mark} style={inked(hue)}>
      {children ? <div className="wk-agent-slip" data-k={`slip-${mark}`}>{children}</div> : null}
      <div className="as-card">
        <div className="as-card-open">
          <span className="as-band"><Glyph className="as-glyph" strokeWidth={1.6} /></span>
          <span className="as-name">{name}</span>
          <span className="as-line">{line}</span>
          <span className="as-meta">
            <span className="as-state" data-ready=""><i />Ready</span>
            <span className="as-state wk-agent-works"><i />Reading your draft</span>
          </span>
        </div>
        <span className="as-actions">
          <span className="as-action">Try it</span>
          <span className="as-action" data-primary=""><Icon name="conversations" size={13} />Use in chat</span>
        </span>
      </div>
    </div>
  );
}

export function Agents({ subject }: { subject: Subject }) {
  const { reader, quiz, exam } = subject.agents;
  return (
    <>
      <AgentCard mark="reader" name={reader.name} line={reader.line} hue="orange" glyph={FilePenLine}>
        <p className="wk-slip-note">{reader.notes[0].said}</p>
      </AgentCard>
      <AgentCard mark="quiz" name="Quiz master" line="Asks you questions on a topic until you know it." hue="violet" glyph={MessageCircleQuestion}>
        <p>{quiz.asks}</p>
        <ul>{quiz.answers.map((answer, index) => <li key={answer} data-right={index === quiz.right || undefined}>{answer}{index === quiz.right ? <Icon name="check" size={13} /> : null}</li>)}</ul>
      </AgentCard>
      <AgentCard mark="planner" name="Revision planner" line="Turns what is due into a plan for the days before it." hue="green" glyph={CalendarDays}>
        <ol>{subject.plan.map((step, index) => <li key={step}><b>{["Today", "Wed", "Thu"][index]}</b>{step}</li>)}</ol>
      </AgentCard>
      <AgentCard mark="examiner" name="Examiner" line="Sets exam questions and marks your answers." hue="blue" glyph={GraduationCap}>
        <p>{exam.asks}</p>
        <p className="wk-slip-mark"><b>{exam.score}</b> out of {exam.of}</p>
      </AgentCard>
    </>
  );
}

/** What the agent says about the draft, and what it read to say it. */
export function AgentNotes({ subject }: { subject: Subject }) {
  const { reader } = subject.agents;
  return reader.notes.map((note) => (
    <div key={note.said} className="wk-review" data-k="review" style={inked("orange")}>
      <p className="wk-review-who"><FilePenLine className="size-4" />{reader.name}</p>
      <p>{note.said}</p>
      <span className="wk-review-from"><Icon name="document" size={14} />{note.from}</span>
    </div>
  ));
}

/** Making one: the app's first question, answered, with two files handed over. */
export function AgentMaker({ subject }: { subject: Subject }) {
  const { made } = subject.agents;
  return (
    <>
      <div className="wk-maker ap-question" data-k="maker" style={inked("green")}>
        <p className="ap-question-prompt">What should it do for you?</p>
        <p className="ap-question-detail">Say it the way you would to a friend helping you.</p>
        <div className="ap-field"><span data-k="made-told" /><i className="wk-caret" data-k="caret-m" /></div>
        <div className="ap-extras">
          <ul className="ap-chips">{made.files.map((file) => <li key={file} data-k="made-chip"><Icon name="attach" size={12} /><span>{file}</span></li>)}</ul>
          <div className="ap-extras-row">
            <span className="ap-quiet"><Icon name="edit" size={14} />Add a note</span>
            <span className="ap-quiet"><Icon name="attach" size={14} />Attach a file</span>
          </div>
        </div>
        <div className="ap-question-foot"><span /><b data-k="made-go">Continue</b></div>
      </div>
      <AgentCard mark="made" name={made.name} line={made.line} hue="green" glyph={FlaskConical}>
        <p>{made.asks}</p>
      </AgentCard>
      {made.files.map((file) => (
        <span key={file} className="wk-file" data-k="made-file"><Icon name={file.endsWith("docx") ? "word" : "document"} size={26} />{file}</span>
      ))}
    </>
  );
}
