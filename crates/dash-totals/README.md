# What the HTML file keeps in place of rows

Whoever has the file of a dashboard can read all that is in it. So it has no rows, only the totals that its pages need:
enough for every filter, every click and every bar that opens. This crate makes them, says what somebody should know
before saving, and answers in the file what the metrics engine answers in the canvas. It has no I/O.

```rust
let kept = keep(&dashboard)?;       // The model, the levels, the tables, the pages and the ticked rows.
kept.report;                        // What to show before saving.
kept.pages[0].packed;               // Goes into the file, as base64. So does `packed` of each of `kept.rows`.

let page = Totals::open(&unpacked, &rows)?;  // In the file. `rows` are those that somebody ticked.
page.answer(r#"{ "op": "ask", "question": … }"#);
```

## How it works

- **Rows that are alike become one.** For each table, `needs.rs` finds the fields that the page can divide or filter by.
  `shrink.rs` puts the rows together that are the same in all of them, and the engine adds up the rest.
- **The same engine answers.** The totals are smaller tables for `canvas-metrics`, and `book.rs` turns a question about
  rows into one about them. So last year, shares, top fives and blanks have no second set of rules.
- **A condition is kept as a yes or no.** For orders above 500, the file knows which totals are above it, and no amount.
- **A condition with an input keeps its field.** For `Orders[Amount] > least`, a yes or no would be right for one value of the input
  only, so the amounts are in the file, and the check for personal columns sees them.
- **Inputs move in the file.** `question.inputs` works as on the rows wherever an input stands outside a sum or in a condition, and
  `seek` finds the value that reaches a target. Inside a sum, or with a median, it is refused and says that it needs the rows.
  Only inputs that something on a page uses are in the file. All scenarios are.
- **Names come only with what shows them.** A page by region has the regions. It has the shops only if a region opens
  into them, and never the codes that link them, unless the page shows those.
- **Each page has its own totals,** since a pick narrows only its own page.
- **Medians, percentiles, spreads, counts of different things and averages per customer have saved answers,** as they can't be added up. There are up to
  600 for each widget: the page as it opens, each single pick, each opened bar, and two picks at once as far as there is
  room. A count of different customers needs none when the page divides by customers.
- **Funnels and what is open have saved answers too.** Somebody counts for every stage they reached, and a ticket for every
  day until it closed, so neither is added up. The order of stages and the currency go into the file, but not the stages of
  a field that no page shows.
- **A field that the model works out is a column like the others.** `worked.rs` has the engine work it out from the rows, and the
  file gets the values that a page shows, or only what they add up to. Its formula and the fields that it is made of stay
  out. For bands the file has a formula that says only their order, as the engine takes it from there, and only bands that
  some row is in. A field that cannot be worked out is refused with the same words as in the canvas.
- **A number in ranges is a column of its own,** such as “Amount in ranges of 100”, with where each range begins. The file has no
  single amount, and only questions about whole ranges can be answered. `ranges.rs` turns a question about ranges into one about
  that column, and its answer back.
- **A link that has a part of the calendar becomes a number,** so nobody can read from it who was on duty when.
- **Tags of which a row can have several are never added up from totals.** Over a link with `<->` a sale counts under each tag, so a widget by
  tag has saved answers. One that only follows a filter by tag has them for that filter, and totals for all else.
- **What is not there is refused,** with the problem `no_data` and a sentence, and never guessed. `describe` leaves out
  the fields that a widget can't follow, so that `clicks/` shows its small mark.
- **Every widget is asked twice before saving,** with the rows and without, also at both ends of each input. Should the two differ, it gets saved answers.

## What to tell people before saving

`report.warnings` has whole sentences, the most important first: columns that look personal, totals that are each a
single row, totals of fewer than five rows, what a widget can't follow, and more than 10 MB. `report.pages` and
`report.rows` have the columns, the number of totals and rows, and the size of each part, for a list. `offer(&dashboard)`
has all columns that can be ticked, with what each would add, and those that the model works out among them.

`personal.rs` goes by names and by what values look like. A worked out field that only repeats another looks like that one. It can miss a column and it can be wrong, so it only points out.

## How it is connected

1. **`crates/dashboard-canvas/src/export.rs`** calls `offer` and `keep` with what the canvas asks (`forFile` in
   `canvas/src/numbers.ts`), and puts `packed` of every page and of every ticked table into the file.
2. **The module of the file** is this crate without `pack`, which leaves out `keep` and the compressing. `src/wasm.rs` has its
   functions, and `crates/dash-page` builds it and has the TypeScript (`@dashboard-canvas/dash-page/file`). It is 1.16 MB. `Totals::answer` takes the requests of `canvas_metrics::wire` for `ask`, `describe`, `dates`, `seek` and
   `behind`, and `rows` for the tables that have their rows.
3. **Every question of a widget is an `Asker`,** with nothing picked. `still` is for what has nothing to pick, and for the choices
   of a filter, which need a metric that adds up. `filters` has each filter and its `start`.

## Limits

- A saved answer is not there for several bars picked with Ctrl, for what is in the rest of a top five, or for a free
  stretch of time. The widget then says that it needs the rows.
- Many fields on one page make many totals, up to one for each row. The report says so.
- A median on a million rows makes saving take about 15 seconds instead of 2, on a cloud machine.

A page of eleven widgets, two years by day, 40 shops and 8 kinds, measured with `examples/measure.rs`:

| Rows      | In the file | All rows would add |
| --------- | ----------- | ------------------ |
| 20,000    | 0.09 MB     | 0.35 MB            |
| 200,000   | 0.65 MB     | 2.0 MB             |
| 1,000,000 | 1.6 MB      | 9.4 MB             |

## Tests

`cargo test -p dash-totals` checks what is in the file and what is not. `tests/clicks.test.ts` makes random pages and
clicks through them with the code of `clicks/`, once on all rows and once on the totals; `pnpm test:totals` runs it.
