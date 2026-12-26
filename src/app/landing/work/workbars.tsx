import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, ArrowLeft, Bold, Eraser, Hand, Highlighter, Info, Italic, ListTree, MessageSquare, MessagesSquare, MoreHorizontal, MousePointer2,
  Pencil, Redo2, Search, Square, StickyNote, Strikethrough, TextCursorInput, Underline, Undo2, X, type LucideIcon,
} from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { Icon } from "@/components/icons";

/*
 * The editors' own toolbars as the story shows them. They wear the generic
 * icons because the real ones do (docs/design/ICONS.md).
 */

function Tool({ icon: Glyph, on = false, off = false }: { icon: LucideIcon; on?: boolean; off?: boolean }) {
  return (
    <button type="button" tabIndex={-1} disabled={off} aria-pressed={on || undefined} data-workbar-icon-only="true" className="spectra-artifact-workbar-action">
      <Glyph className="size-4" />
    </button>
  );
}

const Group = ({ children, slim = false }: { children: ReactNode; slim?: boolean }) => (
  <div className="spectra-workbar-group" data-slim={slim || undefined}>{children}</div>
);

/** The header and workbar of the whiteboard. */
export function StudioTop({ title }: { title: string }) {
  return (
    <div className="wk-studio-top">
      <div className="spectra-artifact-studio" data-blueprint="whiteboard" data-studio-mode="tab" data-studio-density="compact" style={{ "--studio-accent": "var(--type-whiteboard)" } as CSSProperties}>
        <header className="spectra-artifact-header">
          <div className="spectra-artifact-header-topline flex min-w-0 items-center justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <span className="spectra-artifact-kind" style={{ color: "var(--type-whiteboard)" }}>
                <Icon name="whiteboard" size={18} />
              </span>
              <span className="wk-studio-title">{title}</span>
            </div>
            <div className="spectra-artifact-header-actions flex shrink-0 items-center gap-1">
              <span className="wk-faces">
                <i style={{ "--face": "#2f7fd0" } as CSSProperties}>Y</i>
                <i style={{ "--face": "#1f9a6d" } as CSSProperties} data-k="face-leo">L</i>
              </span>
              <span className="wk-studio-icon"><MessageSquare className="size-4" /></span>
              <span className="wk-studio-icon" data-ok=""><Icon name="saved" size={17} /></span>
              <span className="wk-studio-icon"><MoreHorizontal className="size-4" /></span>
            </div>
          </div>
        </header>
        <div className="spectra-editor-workbar spectra-artifact-workbar" data-workbar-density="compact">
          <div className="spectra-workbar-rail-tabs">
            <div className="spectra-command-tabs">
              {["General", "Insert", "Draw", "View"].map((tab, index) => (
                <button key={tab} type="button" tabIndex={-1} aria-selected={index === 0} role="tab" className="spectra-command-tab">{tab}</button>
              ))}
            </div>
          </div>
          <div className="spectra-workbar-rail-commands">
            <div className="spectra-workbar-commands relative flex items-center">
              <Group><Tool icon={Undo2} /><Tool icon={Redo2} off /></Group>
              <Group><Tool icon={MousePointer2} on /><Tool icon={Hand} /></Group>
              <Group><Tool icon={StickyNote} /><Tool icon={TextCursorInput} /><Tool icon={Square} /></Group>
              <Group slim><Tool icon={Pencil} /><Tool icon={Highlighter} /><Tool icon={Eraser} /></Group>
            </div>
            <span className="wk-studio-zoom">70%</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The document editor's header and workbar, as wide as the sheet they are on. */
export function DocumentTop({ title }: { title: string }) {
  return (
    <div className="wk-doc-top-fit">
      <div className="spectra-artifact-studio" data-blueprint="document" data-studio-mode="tab" data-studio-density="compact" style={{ "--studio-accent": "var(--type-document)" } as CSSProperties}>
        <header className="spectra-artifact-header">
          <div className="spectra-artifact-header-topline flex min-w-0 items-center justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <span className="wk-studio-icon"><ArrowLeft className="size-4" /></span>
              <span className="spectra-artifact-kind" style={{ color: "var(--type-document)" }}><Icon name="document" size={20} /></span>
              <span className="wk-studio-title">{title}</span>
            </div>
            <div className="spectra-artifact-header-actions flex shrink-0 items-center gap-1">
              <span className="wk-studio-icon"><MessageSquare className="size-4" /></span>
              <span className="wk-studio-icon" data-slim=""><MessagesSquare className="size-4" /></span>
              <span className="wk-studio-icon" data-slim=""><Info className="size-4" /></span>
              <span className="wk-studio-icon" data-ok=""><Icon name="saved" size={17} /></span>
              <span className="wk-studio-icon"><MoreHorizontal className="size-4" /></span>
              <span className="wk-studio-icon"><X className="size-4" /></span>
            </div>
          </div>
        </header>
        <div className="spectra-editor-workbar spectra-artifact-workbar" data-workbar-density="compact">
          <div className="spectra-workbar-rail-tabs">
            <div className="spectra-command-tabs">
              {["General", "Insert", "Format", "Layout", "References"].map((tab, index) => (
                <button key={tab} type="button" tabIndex={-1} aria-selected={index === 0} role="tab" className="spectra-command-tab">{tab}</button>
              ))}
            </div>
          </div>
          <div className="spectra-workbar-rail-commands">
            <div className="spectra-workbar-commands relative flex items-center">
              <Group><Tool icon={Undo2} /><Tool icon={Redo2} off /></Group>
              <Group slim><Tool icon={Bold} /><Tool icon={Italic} /><Tool icon={Underline} /><Tool icon={Strikethrough} /></Group>
              <Group>
                <div className="spectra-workbar-control spectra-workbar-control-segmented">
                  {[AlignLeft, AlignCenter, AlignRight, AlignJustify].map((Glyph, index) => (
                    <button key={index} type="button" tabIndex={-1} data-active={index === 0 || undefined} className="spectra-workbar-segment"><Glyph className="size-4" /></button>
                  ))}
                </div>
              </Group>
              <Group slim><Tool icon={Search} /><Tool icon={ListTree} /></Group>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
