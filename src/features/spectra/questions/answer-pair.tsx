import { Icon } from "@/components/icons";
import { cn } from "@/lib/utils";

/*
 * Yes or no to something standing on a card, a bar or a row of a list, where
 * the rows of a question (decision-rows.tsx) don't fit: one shape in two
 * parts, in the rows' own paper, never two loose buttons.
 */

type Half = { label: string; onPress: () => void; disabled?: boolean; name?: string; className?: string };

export function AnswerPair({
  yes,
  no,
  busy = false,
  wide,
  onCover,
  className,
}: {
  yes: Half;
  no: Half;
  busy?: boolean;
  /** Fills its width, both parts as wide. */
  wide?: boolean;
  /** On a coloured cover it takes the cover's ink. */
  onCover?: boolean;
  className?: string;
}) {
  return (
    <span role="group" className={cn("answer-pair", className)} data-wide={wide || undefined} data-on-cover={onCover || undefined}>
      <button type="button" className={yes.className} aria-label={yes.name} disabled={busy || yes.disabled} onClick={yes.onPress}>
        {onCover ? null : <Icon name="check" size={14} />}
        {yes.label}
      </button>
      <button type="button" className={no.className} aria-label={no.name} disabled={busy || no.disabled} onClick={no.onPress}>
        {no.label}
      </button>
    </span>
  );
}
