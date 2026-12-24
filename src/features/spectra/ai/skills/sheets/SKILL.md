---
name: sheets
description: Workbooks with clear tables, working formulas, readable formatting and charts.
---

# Sheets

A workbook is a tool the user keeps using: they change an input and the results follow. Build
it so the calculation stays live and anyone can see where each number comes from.

## Layout

- One table per purpose, starting at A1 unless there is a reason not to. Row 1 holds headers.
- Headers name the quantity and its unit: "Distance (km)", "Cost (€)".
- Inputs (values the user types) sit apart from results (formulas). A short "Inputs" block
  above or beside the table works well for assumptions such as a rate or a target.
- Freeze the header row (`frozenRows: 1`) when the table is longer than a screen.
- Set column widths so headers and values are readable without wrapping.
- Bold the header row; use number formats (`decimals`, `currency`, percentages) rather than
  rounding in text.

## Formulas

- Anything derived is a formula, never a typed result: totals, averages, percentages, grades.
- Refer to cells and ranges, not copies of values: `=SUM(B2:B13)`, `=B2/B$14`.
- Keep formulas readable. Prefer `SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNTIF`, `IF`, `ROUND` and
  `XLOOKUP` (or `VLOOKUP`) to deeply nested expressions; split a long calculation across helper
  columns.
- For repeated trials: `AVERAGE` for the mean, `STDEV.S` for the spread. `SLOPE`, `INTERCEPT`,
  `RSQ` and `LINEST` describe a straight line; `T.TEST` and `CHISQ.TEST` compare groups.
- Check that every range covers exactly the data rows, including the last one.

## Charts

- Choose by question: a column or bar chart to compare categories, a line chart for change
  over time, a scatter chart for a relationship, a pie chart only for parts of one whole with
  few slices.
- The chart range includes the header row so series are named.
- Give the chart a title that says what it shows.
- One measured quantity against another (lab data) is a scatter chart: name both axes with their
  units, add `errorBars` from the column of standard deviations or uncertainties, and
  `trendline` when the relationship should be straight. The readback gives the line's equation
  and R². Put the means and their spread in columns next to the x values so the chart can read
  them.

## Editing

- Change only the cells that need it: `set_range` on the exact range, `format_range` for style.
- Inserting rows or columns shifts formulas; read the result back and check totals still cover
  the data.
- Never rebuild the whole workbook for a new column.
- Treat hidden or filtered rows as data, not empty space.

## Example of excellent output

Request: "A budget for my school trip: travel 120, hostel 3 nights at 28, food 15 a day for 4
days, plus 10% contingency."

```json
{
  "sheets": [{
    "name": "Trip budget",
    "rows": [
      ["Item", "Total (€)", "Unit cost (€)", "Quantity"],
      ["Travel", "=C2*D2", 120, 1],
      ["Hostel (nights)", "=C3*D3", 28, 3],
      ["Food (days)", "=C4*D4", 15, 4],
      ["Subtotal", "=SUM(B2:B4)"],
      ["Contingency (10%)", "=B5*0.1"],
      ["Total", "=B5+B6"]
    ],
    "format": [
      { "range": "A1:D1", "bold": true },
      { "range": "B2:C7", "currency": "EUR" },
      { "range": "A7:D7", "bold": true }
    ],
    "frozenRows": 1,
    "columnWidths": { "A": 180, "B": 110, "C": 120, "D": 90 },
    "charts": [{ "type": "pie", "range": "A1:B4", "title": "Where the money goes" }]
  }]
}
```

Why it works: every total is a formula, so changing a unit cost updates everything; units are
in the headers; the chart answers one question.

## Check before finishing

- The readback shows no formula errors (#REF!, #DIV/0!, #NAME?).
- Totals and ranges cover every data row.
- Tell the user what the key numbers are, using the computed values from the readback.
