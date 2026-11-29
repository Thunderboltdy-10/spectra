"use client";

import type { MouseEvent } from "react";
import { Icon, type IconName } from "@/components/icons";

/*
 * What can be done with several chosen things at once, floating above the
 * island while the choice stands: move them, send them to the Trash, the
 * rest of their menu, choose everything, or let the choice go. Every action
 * here applies to all of them.
 */

type At = { x: number; y: number };

const at = (event: MouseEvent<HTMLButtonElement>): At => {
  const rect = event.currentTarget.getBoundingClientRect();
  return { x: rect.left, y: rect.top - 8 };
};

export function SelectionBar({
  count,
  inTrash,
  onSelectAll,
  onMove,
  onMenu,
  onTrash,
  onClear,
}: {
  count: number;
  inTrash: boolean;
  onSelectAll: () => void;
  onMove: (at: At) => void;
  onMenu: (at: At) => void;
  onTrash: () => void;
  onClear: () => void;
}) {
  return (
    <div role="toolbar" aria-label={`${count} selected`} data-selection-bar className="selection-bar spectra-composer-above">
      <span className="selection-bar-count">
        <span key={count} className="selection-bar-number">
          {count}
        </span>
        selected
      </span>
      <span aria-hidden className="selection-bar-rule" />
      {inTrash ? null : <BarButton icon="arrowRight" label="Move" onClick={(event) => onMove(at(event))} />}
      <BarButton icon="trash" label={inTrash ? "Delete forever" : "Move to Trash"} danger onClick={onTrash} />
      <BarButton icon="more" label="More" onClick={(event) => onMenu(at(event))} />
      <span aria-hidden className="selection-bar-rule" />
      <button type="button" className="selection-bar-text" onClick={onSelectAll}>
        Select all
      </button>
      <button type="button" className="selection-bar-close" aria-label="Clear selection" title="Clear selection (Esc)" onClick={onClear}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

function BarButton({ icon, label, danger, onClick }: { icon: IconName; label: string; danger?: boolean; onClick: (event: MouseEvent<HTMLButtonElement>) => void }) {
  return (
    <button type="button" className="selection-bar-button" data-danger={danger || undefined} onClick={onClick}>
      <Icon name={icon} size={15} />
      {label}
    </button>
  );
}
