import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, ChevronDown, ClipboardCheck, Eraser, Hand, Highlighter, Italic, ListTree,
  MessageSquare, MoreHorizontal, MousePointer2, Pencil, Redo2, Search, Square, StickyNote, TextCursorInput, Underline, Undo2, type LucideIcon,
} from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { Icon } from "@/components/icons";

/*
 * The editors' own toolbars as the story shows them. They wear the generic
 * icons because the real ones do (docs/design/ICONS.md).
 */

function Tool({ icon: Glyph, words, on = false, off = false }: { icon: LucideIcon; words?: string; on?: boolean; off?: boolean }) {
  return (
    <button type="button" tabIndex={-1} disabled={off} aria-pressed={on || undefined} data-workbar-icon-only={words ? undefined : "true"} className="spectra-artifact-workbar-action">
      <Glyph className="size-4" />
      {words ? <span>{words}</span> : null}
    </button>
  );
}

const Group = ({ children, slim = false }: { children: ReactNode; slim?: boolean }) => (
  <div className="spectra-workbar-group" data-slim={slim || undefined}>{children}</div>
);

/** The header and workbar every Spectra editor wears, for a document or a whiteboard. */
export function StudioTop({ kind, title }: { kind: "document" | "whiteboard"; title: string }) {
  const doc = kind === "document";
  return (
    <div className="wk-studio-top">
      <div className="spectra-artifact-studio" data-blueprint={kind} data-studio-mode="tab" data-studio-density="compact" style={{ "--studio-accent": `var(--type-${kind})` } as CSSProperties}>
        <header className="spectra-artifact-header">
          <div className="spectra-artifact-header-topline flex min-w-0 items-center justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <span className="spectra-artifact-kind" style={{ color: `var(--type-${kind})` }}>
                <Icon name={kind} size={18} />
              </span>
              <span className="wk-studio-title">{title}</span>
            </div>
            <div className="spectra-artifact-header-actions flex shrink-0 items-center gap-1">
              {doc ? null : (
                <span className="wk-faces">
                  <i style={{ "--face": "#2f7fd0" } as CSSProperties}>Y</i>
                  <i style={{ "--face": "#1f9a6d" } as CSSProperties} data-k="face-leo">L</i>
                </span>
              )}
              <span className="wk-studio-icon"><MessageSquare className="size-4" /></span>
              <span className="wk-studio-icon" data-ok=""><Icon name="saved" size={17} /></span>
              <span className="wk-studio-icon"><MoreHorizontal className="size-4" /></span>
            </div>
          </div>
        </header>
        <div className="spectra-editor-workbar spectra-artifact-workbar" data-workbar-density="compact">
          <div className="spectra-workbar-rail-tabs">
            <div className="spectra-command-tabs">
              {(doc ? ["General", "Insert", "Format", "Layout", "References"] : ["General", "Insert", "Draw", "View"]).map((tab, index) => (
                <button key={tab} type="button" tabIndex={-1} aria-selected={index === 0} role="tab" className="spectra-command-tab">{tab}</button>
              ))}
            </div>
          </div>
          <div className="spectra-workbar-rail-commands">
            <div className="spectra-workbar-commands relative flex items-center">
              <Group><Tool icon={Undo2} /><Tool icon={Redo2} off /></Group>
              {doc ? (
                <>
                  <Group slim><Tool icon={Bold} /><Tool icon={Italic} /><Tool icon={Underline} /></Group>
                  <Group>
                    <div className="spectra-workbar-control spectra-workbar-control-segmented">
                      {[AlignLeft, AlignCenter, AlignRight, AlignJustify].map((Glyph, index) => (
                        <button key={index} type="button" tabIndex={-1} data-active={index === 0 || undefined} className="spectra-workbar-segment"><Glyph className="size-4" /></button>
                      ))}
                    </div>
                  </Group>
                  <Group slim><Tool icon={Search} /><Tool icon={ListTree} words="Outline" /></Group>
                  <Group slim><Tool icon={MessageSquare} words="Comments" /></Group>
                </>
              ) : (
                <>
                  <Group><Tool icon={MousePointer2} on /><Tool icon={Hand} /></Group>
                  <Group><Tool icon={StickyNote} /><Tool icon={TextCursorInput} /><Tool icon={Square} /></Group>
                  <Group slim><Tool icon={Pencil} /><Tool icon={Highlighter} /><Tool icon={Eraser} /></Group>
                </>
              )}
            </div>
            {doc ? null : <span className="wk-studio-zoom">70%</span>}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Word's title bar, tabs and ribbon. */
export function WordChrome({ name }: { name: string }) {
  return (
    <div className="wk-word">
      <div className="wk-word-title">
        <span className="wk-lights" aria-hidden><i /><i /><i /></span>
        <span className="wk-word-quick"><Undo2 className="size-4" /><Redo2 className="size-4" /></span>
        <span className="wk-word-name">
          <i aria-hidden>W</i>
          {name}.docx <small data-k="word-state">Saved</small>
        </span>
        <span className="wk-word-find"><Search className="size-4" /></span>
      </div>
      <div className="wk-word-tabs">
        {["Home", "Insert", "Draw", "Design", "Layout", "References", "Review", "View"].map((tab, index) => (
          <span key={tab} data-on={index === 0 ? "" : undefined}>{tab}</span>
        ))}
        <b>Share</b>
      </div>
      <div className="wk-word-ribbon">
        <span className="wk-word-paste"><ClipboardCheck className="size-6" />Paste</span>
        <span className="wk-word-set">
          <span><em data-wide="">Newsreader</em><em>12</em></span>
          <span><b>B</b><i>I</i><u>U</u><s>ab</s><strong>A</strong></span>
        </span>
        <span className="wk-word-set">
          <span><ListTree className="size-4" /><AlignLeft className="size-4" /><AlignCenter className="size-4" /><AlignRight className="size-4" /></span>
          <span><AlignJustify className="size-4" /><ChevronDown className="size-3" /></span>
        </span>
        <span className="wk-word-styles">
          {["Normal", "Heading 1", "Heading 2", "Title"].map((style, index) => (
            <span key={style} data-style={index} data-on={index === 0 ? "" : undefined}><b>AaBbCc</b>{style}</span>
          ))}
        </span>
      </div>
    </div>
  );
}
