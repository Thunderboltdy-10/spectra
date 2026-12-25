"use client";

import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { SelectField } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { SLIDE_CHART_TYPES, chartGrid, gridChart, wholeTable, type ChartGrid } from "../presentation/chart-grid";
import type { SlideChart } from "../lenses/pptx-authored";

type Place = { row: number; column: number };

/** A graph's numbers, beside the graph: names down the side, one column for each set of numbers. */
export function SlideChartData({ chart, kind, types = SLIDE_CHART_TYPES, blank = 0, children, followed, anchor, canChangeType, onChange, onType, onUnlink, onClose, onClosed, onFocus, onBlur }: {
  chart: SlideChart;
  /** What PowerPoint calls a graph the page has no name for, such as a scatter graph. */
  kind?: string;
  types?: ReadonlyArray<{ value: string; label: string }>;
  /** What an empty cell counts as. */
  blank?: 0 | null;
  /** More switches under its words. */
  children?: ReactNode;
  /** The sheet its numbers come from, where they aren't its own. */
  followed?: string;
  anchor: () => Element | null;
  canChangeType: boolean;
  onChange: (chart: SlideChart) => void;
  onType: (type: string) => void;
  onUnlink: () => void;
  onClose: () => void;
  /** Where the next key goes. */
  onClosed: () => void;
  onFocus: () => void;
  onBlur: () => void;
}) {
  const anchorRef = useMemo(() => ({ get current() { return anchor() as HTMLElement; } }), [anchor]);
  const table = useRef<HTMLTableElement>(null);
  const pie = chart.chartType === "pie";
  // What is in the cells as it was typed: "1." and an empty cell are on their way to a number.
  const [typed, setTyped] = useState<{ grid: ChartGrid; from: string }>(() => ({ grid: chartGrid(chart), from: dataOf(chart) }));
  const said = dataOf(chart);
  const grid = said === typed.from ? typed.grid : chartGrid(chart);
  const write = (next: ChartGrid, words: Partial<SlideChart> = {}) => {
    const changed = { ...gridChart(next, chart, blank), ...words };
    setTyped({ grid: next, from: dataOf(changed) });
    onChange(changed);
  };
  // One empty line on each side, to go on from.
  const rows = grid.length + 1, columns = (grid[0]?.length ?? 1) + (pie ? 0 : 1);
  const focus = ({ row, column }: Place) => {
    const cell = table.current?.querySelector<HTMLInputElement>(`[data-cell="${row}:${column}"]`);
    cell?.focus();
    cell?.select();
  };
  const set = ({ row, column }: Place, cells: string[][]) => {
    const height = Math.max(grid.length, row + cells.length), width = Math.max(grid[0]?.length ?? 1, column + Math.max(...cells.map((line) => line.length)));
    write(Array.from({ length: height }, (_, down) => Array.from({ length: width }, (_, across) => cells[down - row]?.[across - column] ?? grid[down]?.[across] ?? "")));
  };
  const paste = (at: Place) => (event: ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n").replace(/\n+$/, "");
    if (!/[\t\n]/.test(text)) return;
    event.preventDefault();
    const cells = text.split("\n").map((line) => line.split("\t"));
    if (wholeTable(cells)) {
      const corner = cells[0]![0]!.trim();
      write([["", ...cells[0]!.slice(1)], ...cells.slice(1)], corner && !chart.axisTitle && !pie ? { axisTitle: corner } : {});
      return;
    }
    set(at, pie ? cells.map((line) => line.slice(0, 2 - at.column)) : cells);
  };
  const move = (at: Place) => (event: KeyboardEvent<HTMLInputElement>) => {
    const field = event.currentTarget;
    const start = field.selectionStart === 0 && field.selectionEnd === 0, end = field.selectionStart === field.value.length;
    const all = field.selectionStart === 0 && field.selectionEnd === field.value.length;
    const to = event.key === "ArrowUp" ? { ...at, row: at.row - 1 }
      : event.key === "ArrowDown" || event.key === "Enter" ? { ...at, row: at.row + (event.key === "Enter" && event.shiftKey ? -1 : 1) }
      : event.key === "ArrowLeft" && (start || all) ? { ...at, column: at.column - 1 }
      : event.key === "ArrowRight" && (end || all) ? { ...at, column: at.column + 1 }
      : undefined;
    if (!to || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (to.row === 0 && to.column === 0) return;
    focus(to);
  };
  useEffect(() => {
    if (!followed) requestAnimationFrame(() => focus({ row: 1, column: 0 }));
    // Once, as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Popover open onOpenChange={(open) => { if (!open) onClose(); }}>
      <PopoverAnchor virtualRef={anchorRef} />
      <PopoverContent
        sheet
        side="right"
        align="start"
        sideOffset={14}
        closable
        aria-label="Chart data"
        className="slide-chart-data"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => { event.preventDefault(); onClosed(); }}
        onFocus={onFocus}
        onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) onBlur(); }}
      >
        <div className="slide-chart-data-head">
          <SelectField
            ariaLabel="Chart type"
            size="sm"
            value={kind ? "own" : chart.chartType ?? "column"}
            options={[...(kind ? [{ value: "own", label: kind }] : []), ...types]}
            disabled={!canChangeType}
            onChange={(type) => { if (type !== "own") onType(type); }}
          />
          <label>
            <Switch checked={chart.showLegend ?? false} onCheckedChange={(showLegend) => onChange({ ...chart, showLegend })} aria-label="Legend" />
            Legend
          </label>
        </div>
        <div className="slide-chart-data-words">
          <Input aria-label="Title" placeholder="Title" value={chart.title ?? ""} onChange={(event) => onChange({ ...chart, title: event.target.value || undefined })} />
          {pie ? null : (
            <>
              <Input aria-label={chart.chartType === "bar" ? "Name of the side axis" : "Name of the bottom axis"} placeholder={chart.chartType === "bar" ? "Side axis" : "Bottom axis"} value={chart.axisTitle ?? ""} onChange={(event) => onChange({ ...chart, axisTitle: event.target.value || undefined })} />
              <Input aria-label={chart.chartType === "bar" ? "Name of the bottom axis" : "Name of the side axis"} placeholder={chart.chartType === "bar" ? "Bottom axis" : "Side axis"} value={chart.valueAxisTitle ?? ""} onChange={(event) => onChange({ ...chart, valueAxisTitle: event.target.value || undefined })} />
            </>
          )}
        </div>
        {children}
        {followed ? (
          <p className="slide-chart-data-note">
            Its numbers come from {followed}, and change with it.
            <Button size="sm" variant="ghost" onClick={onUnlink}>Unlink</Button>
          </p>
        ) : null}
        <div className="slide-chart-data-grid">
          <table ref={table}>
            <tbody>
              {Array.from({ length: rows }, (_, row) => (
                <tr key={row}>
                  {Array.from({ length: columns }, (_, column) => {
                    const at = { row, column }, value = grid[row]?.[column] ?? "";
                    if (!row && !column) return <th key={column} aria-hidden="true" />;
                    const Cell = row && column ? "td" : "th";
                    const spare = row >= grid.length || column >= (grid[0]?.length ?? 1);
                    return (
                      <Cell key={column} data-wrong={row && column && value.trim() && !Number.isFinite(numberOf(value)) ? "" : undefined}>
                        <input
                          data-cell={`${row}:${column}`}
                          aria-label={!row ? `Name of set ${column}` : !column ? `Name of row ${row}` : `Row ${row}, set ${column}`}
                          value={value}
                          readOnly={Boolean(followed)}
                          inputMode={row && column ? "decimal" : undefined}
                          placeholder={spare && !row ? "New set" : spare && !column ? "New row" : undefined}
                          onChange={(event) => set(at, [[event.target.value]])}
                          onPaste={paste(at)}
                          onKeyDown={move(at)}
                          onFocus={(event) => event.currentTarget.select()}
                        />
                      </Cell>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </PopoverContent>
    </Popover>
  );
}

const numberOf = (value: string) => Number(value.trim().replace(",", "."));
const dataOf = ({ chartType, categories, series }: SlideChart) => JSON.stringify([chartType === "pie", categories, series.map(({ name, values }) => [name, values])]);
