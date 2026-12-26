import { Icon } from "@/components/icons";
import type { Subject } from "./film/subjects";

export const SleeveFlap = () => (
  <span>
    <i>
      <Icon name="check" size={30} />
    </i>
  </span>
);

/** The front of the sleeve, with what it says at each point; the stage shows one at a time. */
export function SleeveFront({ subject, name }: { subject: Subject; name: string }) {
  return (
    <>
      <span className="wk-sleeve-paper" aria-hidden />
      <span className="wk-sleeve-shine" aria-hidden />
      <div className="wk-sleeve-words">
        <p className="wk-sleeve-title">{name}</p>
        <span className="wk-sleeve-due" data-k="due">Due Friday</span>
      </div>
      <div className="wk-sleeve-says">
        <p data-says="start">{subject.says.start}</p>
        <p data-says="next">
          The opening is done. <strong>Next: {subject.says.next}</strong>
        </p>
        <p data-says="done">
          <strong>Finished.</strong> The draft, the diagram and your notes are in here.
        </p>
      </div>
      <div className="wk-sleeve-foot">
        <span className="wk-press" data-k="press-continue">
          <Icon name="play" size={19} />
          Continue
        </span>
      </div>
    </>
  );
}
