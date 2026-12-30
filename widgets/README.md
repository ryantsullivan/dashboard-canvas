# Numbers, charts, tables, filters and dates

How the kinds of widget look and work. They take what the metrics engine answers and say what somebody picked. They
ask nothing, keep nothing and know nothing of files, so the canvas, an exported HTML file and Claude's look can all use
them. The charts themselves are drawn by the shared chart code in
canvas-design (`docs/CHARTS.md` there, “How it is drawn”).

```
pnpm -C widgets metrics   once, builds the engine
pnpm -C widgets demo      a made-up page; ?show=states has every state
pnpm test:widgets         builds the engine too, and drives both in a browser
```

## The parts

| Part           | What it shows                                                                        | Its question             |
| -------------- | ------------------------------------------------------------------------------------ | ------------------------ |
| `BigNumber`    | One number, and how it moved                                                         | `numberQuestion`         |
| `DataTable`    | Rows with a header and a total that stay in view, bars, shades and colors by a limit | that of the sentence     |
| `Chart`        | Any chart, with what a click on a mark does                                          | that of the sentence     |
| `Trend`        | The small line under a big number                                                    | the number by month      |
| `Filter`       | A menu, buttons or a list over the values of a field                                 | `choicesQuestion`        |
| `Slider`       | From one number to another                                                           | `endsQuestion`           |
| `InputControl` | A slider or a number box that moves an input of the model                            | none                     |
| `SearchFilter` | Letters to look for                                                                  | none                     |
| `DateFilter`   | The usual dates, or any two days                                                     | `datesQuestion`, or none |
| `Rows`         | The rows behind a number                                                             | `behind` of the engine   |
| `Filtered`     | What the page is filtered by, at its top, with a way to take it off                  | none                     |

What came of a question goes in as `asked`: `{ answer }`, `{ problem }` when the engine refused it, and `waiting` beside
the last answer while a newer question is on its way.

## In the page

`canvas/src/numbers.ts` makes the questions and keeps what is picked, and `canvas/src/Content.tsx` puts the parts in. The
numbers of the page in `docs/ARCHITECTURE.md` say how. What another page that uses them has to keep to:

- **A big number** with a second metric takes it as `against: { metric, label }`, and one that says how it moved as `moved`.
  `numberQuestion` also asks how far apart the two are. The columns are read by name, and the first metric is the number.
- **Each filter asks with every filter but its own**, so that it goes on showing what else could be picked.
- **A press in a table** gives a filter, and with `rowLooks` also the row and column, for `clicks/`.
- **Settings** are `{ ...drawing.settings, ...settingsOf(widget.fields) }`.
- **Filters have their name inside.** The canvas shows a title over one only when somebody wrote one.
- **The last day of the data** is `day` of a `DateFilter`: `MAX` of the date of the tables. “Last 7 days” ends there, and
  not today, so that an exported file goes on showing the same.

## Good to know

- **Nothing is worked out here.** A change from last year, a share and a total all come from the engine, and an error shows as one.
- **A share moves by points.** From 20.0% to 30.0% is “10.0 points”.
- **Without dates nothing can be compared with an earlier time**, and the number says “Pick dates to compare”.
- **A target for a whole month is compared with a month that is not over as it is**, so a number can look far below it. The engine
  says so (`uneven_end`), and the number shows “data to 17 Jun”, with the reason in its tooltip. So do charts and tables, under them.
  It has a color only when it is beyond its limit whatever the missing days bring (`holdsAnyway` in `src/rules.ts`). For a target that begins later (`uneven_start`) it shows “uneven
  dates”. A model can end a target with the sales: `target UP TO Sales`.
- **Setting names** are those of `docs/CHARTS.md` in canvas-design. Of `cells.*`, `icon` and `trend` are not drawn yet, and the table says so.
- **`src/chart.ts` turns an answer into what the chart code takes:** `chartOf` for a chart, `crossed` for a cross-tab or a heat table. `CHARTS`
  and `CROSSED` list what is drawn. The numbers go through as they are, and an error stays one.
- **The rows are put in order by the engine**, since the page may not have all of them.
- **A press on a scroll bar** or in an open list never reaches the board, which would drag the widget.
- `Popup` belongs in canvas-design: a panel that stays open for several choices. It is here until the next round there.
