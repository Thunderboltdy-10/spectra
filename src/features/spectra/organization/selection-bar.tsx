"use client";

import type { MouseEvent } from "react";
import { Icon, type IconName } from "@/components/icons";

/*
 * What can be done with several things chosen in the Trash, above the island
 * while the choice stands. Everywhere else what is picked goes in the tray.
 */

type At = { x: number; y: number };

const at = (event: MouseEvent<HTMLButtonElement>): At => {
  const rect = event.currentTarget.getBoundingClientRect();
  return { x: rect.left, y: rect.top - 8 };
};

export function SelectionBar({
  count,
  onSelectAll,
  onMenu,
  onDelete,
  onClear,
}: {
  count: number;
  onSelectAll: () => void;
  onMenu: (at: At) => void;
  onDelete: () => void;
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
      <BarButton icon="trash" label="Delete forever" danger onClick={onDelete} />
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
