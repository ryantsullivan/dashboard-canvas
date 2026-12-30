# The sentence of a widget

One line says what a widget shows. Dropping a field, a menu and Claude all change this same line, so what somebody did
can always be read. `crates/dash-sentence` reads it, writes it, changes one part of it, and turns it into the question for
the metrics engine (`docs/METRICS.md` in canvas-design). It is kept in the `sentence` of a widget: see [FORMAT.md](FORMAT.md).

```sentence
Show Against target by Month as bars above and below for all shops
Show Revenue as a big number
Show Revenue and Profit by Shop as a table, with a total
Show Revenue by Month and Shop as lines for Region "North" and Year 2026
Show Revenue by Shop (top 5 and the rest) as bars
Show Revenue (change from last year) by Month as columns
Show Revenue by Month as lines, one for each Region
Filter by Year as a menu
Set Price rise as a slider
```

## The words

A sentence has these parts, and only the first has to be there. It is written in this order and can be read in any.

| Part                 | What it says                                                                          |
| -------------------- | ------------------------------------------------------------------------------------- |
| `Show Revenue`       | The metrics, as people see them: by their label, or by their name when they have none |
| `by Month and Shop`  | The fields. The first goes along the axis, and the second has the colors              |
| `as lines`           | The chart, see below. Without it, a rule picks one                                    |
| `one for each Shop`  | One small chart for each value                                                        |
| `for Region "North"` | Which rows count. All conditions have to hold                                         |
| `with a total`       | Also the numbers for everything together, which are worked out and never added up     |

`Filter by Year as a menu` is a widget to choose with. It can be a menu, buttons, a list, a slider, a date range or a
search box, and `for` says which values it has.

`Set Price rise as a slider` moves an input of the model, for every widget that goes by it. It can be a slider or a number
box. An input can also be shown like a metric, and the scenarios of the model are a field like any other:

```sentence
Show Price rise, Revenue and Planned by Scenario as a table
Show Planned by Month and Scenario as lines
Show Planned as a big number for Scenario "Bold"
Filter by Scenario as buttons
Set Price rise as a number box
```

### In brackets

What is in brackets says more about the metric or the field before it. Several stand with commas between them.

```sentence
Show Revenue (last year) and Revenue (3 months ago) by Month as lines
Show Revenue (growth from previous period) by Month as columns
Show Revenue (share of total) by Shop as a doughnut
Show Revenue (average per Shop) by Month as lines
Show Revenue (largest per Month) as a big number
Show Revenue (last 28 days) by Date as lines
Show Revenue (year to date) and Revenue (running total) by Month as lines
Show Revenue (largest first) and Cost by Shop as a table
Show Revenue by Shop (bottom 3 by Profit) as bars
Show Revenue by Month (latest first) as a table
Show Orders by Opened (year) as columns
Show Orders by Cost as a histogram
Show Orders by Cost (in ranges of 50) as a histogram
Show Orders by Region and Cost (in ranges of 50 from 0 to 500) as a cross-tab
Show Revenue, Target and Revenue (growth from last year) as a big number
Show Revenue and Profit (as the change) as a big number
```

- **For a metric:** an earlier time, `change from` or `growth from` one, `share of total`, `last 28 days`, `year to date`,
  `running total`, and `largest first` or `smallest first`. Each is short for a formula of the metrics language. Growth from
  a time without any numbers is blank.
- **`average per Shop`** works the metric out for each shop and takes those numbers together. There are `median per`,
  `largest per` and `smallest per` too, with any field. An earlier time or a change beside it is that of the average.
- **A big number can have a target and a change beside it**, one of each. `change from` and `growth from` are the change by
  themselves. A metric of the model that says how the number moved has `as the change`, and any other is the target. Other
  charts show such a metric like the rest, and keep the words for when the chart is changed back.
- **For a field:** `top 5` or `bottom 5`, with `by` another metric and with `and the rest` as one more bar, and `last first`,
  which a time has as `latest first`. A date of a table has `week`, `month`, `quarter` or `year`.
- **For a number:** `in ranges of 50`. `from 0 to 500` puts everything below and above into one range each. `in ranges` alone
  picks a width that suits the field, and a histogram does that by itself.
- A widget has one order and one top. A time has no top.

### Which rows

```sentence
Show Revenue as a big number for Shop "Old Mill" or "Harbor"
Show Revenue as a big number for Shop not "Old Mill" and Month 2026-06
Show Revenue as a big number for Date from 2026-01-01 to 2026-03-31
Show Revenue as a big number for Date after 2026-06-30
Show Revenue as a big number for Opened blank
Show Revenue as a big number for Shop starting with "Old" and Region containing "or"
Show Revenue as a big number for Opened (year) 2020-01-01 or 2021-01-01
Show Revenue as a big number for Shop with Orders over 1
Show Revenue by Month as lines for Shop with Orders from 2 to 5 and Region "North"
```

- Texts are in quotes. Numbers, `true`, `false`, `blank` and dates are not. A month is `2026-06`, and that is also how the
  quarter with this month in it is written. A year of the calendar is a number.
- Numbers have `over`, `under`, `at least`, `at most` and `from … to …`. Dates have `after`, `before`, `from`, `up to` and
  `from … to …`, where both ends count.
- **`Shop with Orders over 1`** goes by a metric: it keeps the shops with more than one order. They are found once for the
  whole widget, among what the other conditions let through. Numbers take the same words as above.
- **`for all shops` leaves nothing out.** It says so, and is where a filter on shops goes.

### Formulas

What the words do not cover goes between `{` and `}`, in the language of the metrics. A formula that several widgets need is
better a metric of the model.

```sentence
Show {revenue / orders} called "Average sale" by Month as lines
Show Revenue by Shop as bars for {Sales[Revenue] > Sales[Cost]}
Show Revenue and {target UP TO Sales} called "Target so far" as a big number
```

## Names

- **People see labels, and the parts have names.** `Against target` is the metric `gap`, and `Month` the field
  `Calendar[Month]`. When a label or a column gets another name, the canvas reads its sentences with the old names and
  writes them with the new ones. B5 and the model's own menus have to do that, since the files hold the labels.
- **A column's name is enough where it is clear.** A column that links to one of the same name, such as `Sales[Shop]` to
  `Shops[Shop]`, is that one, unless a row can match several there (`<->`). The date that a table goes by is the calendar's. Where a name still means two things, the
  sentence is refused, with both to choose from, and `Shops[Shop]` says which. Nothing is guessed.
- **What reads back differently is written in full.** A label can hold any words, such as “Revenue by Month”. The writer
  reads what it wrote, and where that gives something else it takes the name: `'revenue'` or `Shops[Shop]`.
- **What is gone stays in the sentence** as it was, and is named as a problem. The rest can still be read and changed. A
  widget with a problem draws nothing and says why.

## The charts

`docs/CHARTS.md` in canvas-design has the charts and their settings. A sentence names one by these words, and that already
says its kind, its fields and what makes it that chart. `as a waterfall` therefore needs nothing in the widget's `chart`.

| After “as”              | Metrics                                               | Fields                                 |
| ----------------------- | ----------------------------------------------------- | -------------------------------------- |
| `columns`               | one or more                                           | along the axis, the colors (or none)   |
| `bars above and below`  | the value                                             | along the axis                         |
| `bars`                  | one or more                                           | along the axis, the colors (or none)   |
| `stacked columns`       | one or more                                           | along the axis, the colors             |
| `stacked bars`          | one or more                                           | along the axis, the colors             |
| `columns to 100%`       | one or more                                           | along the axis, the colors             |
| `bars to 100%`          | one or more                                           | along the axis, the colors             |
| `lines`                 | one or more                                           | along the axis, the colors (or none)   |
| `an area`               | one or more                                           | along the axis, the colors (or none)   |
| `a stacked area`        | one or more                                           | along the axis, the colors             |
| `columns and a line`    | one or more                                           | along the axis, the colors             |
| `a pie`                 | the value                                             | along the axis                         |
| `a doughnut`            | the value                                             | along the axis                         |
| `a waterfall`           | the value                                             | along the axis                         |
| `a funnel`              | the value                                             | along the axis                         |
| `a scatter`             | across, up                                            | the points, the colors (or none)       |
| `bubbles`               | across, up, the size                                  | the points, the colors (or none)       |
| `a table`               | one or more                                           | any number                             |
| `a cross-tab`           | the value                                             | along the axis, the colors             |
| `a heat table`          | the value                                             | along the axis, the colors             |
| `a table with trends`   | the value                                             | along the axis, the colors             |
| `a big number`          | the value, the target (or none), the change (or none) | along the axis (or none)               |
| `bars with a target`    | the value, the target                                 | along the axis                         |
| `columns with a target` | the value, the target                                 | along the axis                         |
| `a timeline`            | the start, the end (or none)                          | along the axis, the colors (or none)   |
| `a mekko`               | the value                                             | along the axis, the colors             |
| `a histogram`           | the value                                             | across                                 |
| `before and after`      | one or more                                           | along the axis, the colors             |
| `range bars`            | the low end, the high end                             | along the axis, the colors (or none)   |
| `bars back to back`     | one or more                                           | along the axis, the colors             |
| `a Pareto`              | the value                                             | along the axis                         |
| `an area to 100%`       | one or more                                           | along the axis, the colors             |
| `dots`                  | one or more                                           | along the axis, the colors (or none)   |
| `stacks in groups`      | the value                                             | along the axis, the groups, the colors |
| `a treemap`             | the value                                             | along the axis, the groups (or none)   |
| `a shaded map`          | the value                                             | the place                              |
| `a dot map`             | the size                                              | the place, the colors (or none)        |
| `a box plot`            | the value                                             | along the axis, the points             |
| `a breakdown`           | the value                                             | any number                             |
| `a rank over time`      | the value                                             | along the axis, the colors             |
| `steps`                 | one or more                                           | along the axis, the colors (or none)   |
| `a flow`                | the value                                             | from, to, the colors (or none)         |
| `a calendar`            | the value                                             | along the axis                         |

- **Several metrics side by side** are the colors, so there is one field less.
- **The order of the metrics counts:** the target is the second, and a scatter has the first across and the second up.
- **Dashboards say the order and the top in the sentence**, since they change what is asked. The settings `sort`, `top.count`,
  `top.rest` and `category.group` of the shared chart file are not used in a widget's `chart`. `largest first` becomes the
  order of the rows, or `sort` where a chart has several series and goes by the whole of each bar.
- `bars above and below` is no chart of its own there. It is columns with `good.*`, down for a metric that is better low.
- **Not settled yet:** the shapes of the box plot, the timeline and the flow are a first idea, to be settled when they are drawn.

**The rule, when nobody chose:** a big number without a field, lines over time, columns for weekdays and the like, bars for
other things, a histogram for a number in ranges, a cross-tab for two fields, and a table for more.

## Changing one part

A change is JSON with one name in it, such as `{ "add_group": { "field": "Calendar[Month]" } }`. Places count from 0.

| Change                                           | What it takes                                                               |
| ------------------------------------------------ | --------------------------------------------------------------------------- |
| `add_metric`, `add_group`                        | The metric or the field. A time goes before a field that is none            |
| `set_metric`, `set_group`, `replace_filter`      | `[place, the new one]`                                                      |
| `remove_metric`, `remove_group`, `remove_filter` | The place                                                                   |
| `move_metric`, `move_group`                      | `[from, to]`                                                                |
| `set_filter`                                     | A filter, in the place of the one on this field and of “all shops”          |
| `set_chart`, `set_each`, `set_total`             | The chart's name, a field, or `true`. `null` takes the first two away       |
| `set_order`                                      | `{ "metric": [0, "largest_first"] }`, `{ "group_last_first": 0 }` or `null` |

- **The rest stays word for word**, for a sentence as it is written here.
- **A chart that the rule picked goes on with the rule.** One that somebody chose stays for as long as it can show what is
  there. `also` in the answer says what else changed, such as “A pie takes only one metric. It is now shown as bars.”
- **A change that would break the widget is refused**, with the reason. What was wrong before does not stand in the way, so a
  broken sentence is mended one part at a time.

## In code

- A metric has `is`, `per` (`{ "take": "average", "field": "Shops[Shop]" }`), `how`, `order` and `change` (`true` for “as the change”) beside its name, and a field `each`, `ranges`, `top` and `last_first`. A filter has `is`, `not`,
  `over`, `under`, `at_least`, `at_most`, `between`, `contains` or `starts_with`, and `with` for the metric that the test is about. Or it is `{ "all": "shops" }` or
  `{ "formula": "…" }`. A sentence in parts:

  ```json
  {
    "show": {
      "metrics": [{ "metric": "gap" }],
      "by": [{ "field": "Calendar[Month]" }],
      "chart": "lines",
      "where": [{ "field": "Calendar[Year]", "is": [2026] }]
    }
  }
  ```

- **Values are as an answer gives them**, so a pressed bar needs no text: `{ "from": "2026-02-01", "to": …, "name": "Feb 2026" }`.
- `write` gives the text in pieces, each with the part it stands for, for a toolbar to press on.
- `draw` gives the question, what each column of the answer does, the settings under the chart's own, and a title.
- `pictures` lists the charts to pick from, with the reason for each that cannot show this. Which ones would mislead depends on
  the numbers, and is left to the shared chart code.
- `src/wire.rs` has all of it as JSON, for a WebAssembly build. `crates/dash-page` puts it in one module with
  the metrics engine, so that the page does not carry that twice.
