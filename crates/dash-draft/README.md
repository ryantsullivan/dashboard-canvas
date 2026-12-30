# The first draft

`dash_draft::draft` takes what a page has to answer and gives back the whole page. It is pure Rust with no I/O, and the
same request always gives the same page.

```sh
cargo run -p dash-draft --example draft < evals/shops-against-target/input.json
```

**Claude does what needs a mind:** it reads the files, asks what is missing, and writes the metrics and the questions,
the most important first. **The rules do the rest.**

## What goes in

```json
{
  "title": "Shops this year",
  "headline": "Revenue is {gap} against target.",
  "filters": ["Shops[Shop]"],
  "questions": [
    {
      "asks": "Which shop is behind?",
      "question": { "metrics": ["revenue", "target"], "by": ["Shops[Shop]"] },
      "for": "target",
      "fields": ["Shops[Shop]", "Calendar[Month]"],
      "answer": { "columns": [], "rows": [], "total": [] }
    }
  ],
  "fields": [{ "field": "Shops[Shop]", "count": 4, "values": ["Harbor"] }],
  "lastDay": { "revenue": "2026-06-28", "target": "2026-12-01" }
}
```

- **From Claude:** the title, and for each question `asks` and `question`, in the shape of the metrics engine. The rest is
  optional: `headline`, `note` (what the reader has to know, at the end of the first page), `filters` that the person asked for, and for a question `for`, `as` (a chart that the person
  named), `title`, `page`, `total` and `limits`.
- **From the engine:** `answer`, or `problem` when there is none, the `fields` that divide a question, and what is known of
  the fields and the last days. `evals/answers.mjs` shows how to get them. Ask with `Question::to_ask`.

- **`inputs`** are the inputs of the model, each with the metrics that it `moves`. One that moves something on the page gets a
  slider under the filters. A question by `Inputs[Scenario]` puts the scenarios side by side.

`for` says what the question alone does not:

| `for`      | It asks                                                       |
| ---------- | ------------------------------------------------------------- |
| `compare`  | How things differ. This is the usual one, and can be left out |
| `parts`    | What a whole is made of                                       |
| `mix`      | How the shares differ, whatever the totals are                |
| `target`   | Whether the first metric reaches the second                   |
| `change`   | The first metric, and the second says how it moved            |
| `steps`    | How one number leads to another                               |
| `stages`   | How many are left at each stage                               |
| `together` | Whether two metrics go together, with a third as the size     |
| `pattern`  | Where or when it is high, by two fields                       |
| `exact`    | What the exact numbers are                                    |

## What comes out

Pages, and widgets in reading order with their id, place and title, as `docs/FORMAT.md` has them. A widget with data also has
its chart (`as`), the complete question, what each field does in the chart, the settings for its `chart`, and why it is this
chart. The sentence is not there: `crates/dash-sentence` writes it from the question.

`leftOut` has the questions that got no widget, with the reason, and `notes` what the person should hear.

## The rules

**The chart**

- One number for a question without a field. A number, its target and its change stand on one card.
- Over time a line, or columns for up to eight amounts and for values below zero. Two moments by group are before and after.
- By names, bars with the largest first, or columns for up to six short names. More than 16 are cut to ten. The others become
  one more bar when they can be added up, and otherwise the title says `top 10`.
- Parts of a whole are a doughnut up to six parts. **Whether they are parts is seen in the answer**: the rows have to add up to
  the total. So averages, shares and customers who are counted twice never become a pie or a stack.
- By two fields of which one only says more of the other, such as each pupil's class: a table.
- By two fields: lines over time, at most the five largest. Otherwise columns for a few, and a heat table for many.
- Two or three numbers for each name with a group are a scatter with a color for each group, when they are asked for `together`.
- Three numbers for each name, or numbers with different units, are a table.
- A chart that the person named is taken, unless it would mislead. Then a note says why.
- Only charts of the first release are chosen. A later one is one more line in `DRAWN` (`src/chart.rs`), and a place in `pick`.

**The words**

- A title says what is there, such as `Revenue by month`. It never says what happened, since a filter could make that wrong.
- A chart or table of several numbers has the question itself as its title, when that says by what they are divided. Otherwise the names of the numbers.
- Stages, bands and hours stay in their own order, also in stacks and tables by two things. Only names go by size.
- A condition that only some charts have is in their titles.
- A single number without a target or a change is left out when a table on its page has it as the total, but for one with `"as": "number"`.
- The page has a headline only when one was given. The headline has metrics in braces, which follow the data. One that needs a metric that does not work is left out.
- The first line or area gets a callout at its highest point. It is held by a rule and moves with the filters.

**The page**

- The headline with the filters, then the numbers, then the charts as they were asked, then tables that nobody asked for.
- A table is as high as its rows need, and at most 28 rows of the grid. Then it scrolls inside. `total` in a question says whether it has a line with the total.
- A question with `limits` is a table with those color rules, such as `Revenue below Target danger`. A single number, or another chart
  that somebody named, goes without them, and a note says so. `dashboard-canvas` checks the rules first and gives them the names that the table shows.
- A table has one order: that of a metric, or that of its fields from left to right. So the fields that `order` begins with come first. Two long lists of few columns stand side by side, the second one moved up.
- Rows are full from edge to edge. A page has at most eight numbers and eight charts, and the rest goes on `Details`.

**The filters**

- At most three, unless the person asked for more: a year or a month, and then what the page is divided by.
- **Only for what a question with one or two fields is divided by**, or a field that says of what kind the things of a list are (`sorts`), such as the
  region of each shop. One such field is enough, and none when the person named filters. A year or a month only when something on the page goes by the calendar.
- Only one that every part of the page follows. Otherwise the numbers beside each other would not belong together.
- None for a field in `noFilters`, where `*` stands for all that nobody asked for: those that the AI names, and those that a metric fixes itself.
- None for the stages of a path, for days and hours, or for more than 12 names, unless it was asked for.
- A condition that all questions share becomes the value that a filter starts with.
- When something needs an earlier year, the filter starts with the last one.

**Targets that go on after the data**

- A target often ends in December and the sales in June. Side by side, the total would say that everybody is far behind.
- **Claude writes `UP TO` in the model:** `target = SUM(Targets[Target]) UP TO Sales`. It ends with the sales, also after a
  refresh. The engine's note `uneven_end` says when one is needed. A month that has begun still counts in full, so the
  note stays for that month.
- Where the model does not say it, both are counted up to the last day of the first metric, and a note says so. That day is
  fixed in the question, so it is only the way out.
