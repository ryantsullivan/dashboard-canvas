# Draft a whole dashboard

You write the metrics and the questions. `draft_dashboard` checks them on the files and chooses the charts, titles,
places and filters. Aim for a page that the person keeps nearly as it is.

1. **Read the request for what they will do with the page.** Note what they ask, whom it is for, what they want first, and
   any chart, filter or number they name.
2. **Look at every file with `read_data`.** `values` is every value of a column, and `examples` only some. Mind `rhythm` (weekly
   dates) and periods of unequal length, such as "00 to 06" beside "06 to 09": divide by their hours. Its `models` are there already: use their metrics, and do not write them again.
3. **Ask only when an answer changes the numbers and the files do not have it**, such as which of two amounts counts. Ask
   everything in one message. Otherwise decide, draft, and say what you took for granted.
4. **Call `draft_dashboard`** with the model lines and the questions. When it refuses, mend everything it lists and call again.
5. **Look at the title of each widget, what its words read as (`reads`) and what it shows** in the answer. Is it possible, does it answer the question, and do the numbers agree with
   each other? Does each filter help the reader? Follow up the `notes`. If something is wrong or missing, call again with the whole draft.
6. **Look at the page with `look_at_page`**, and at the pictures it gives. Mend what `problems` says and what looks wrong to you: cut text, a crowded or empty
   widget, a title that does not fit what is below it. Where there are filters, try one with `steps`, and click a row of the main table too: the numbers should
   still make sense beside each other. Look again after each time that you mended something. Leave what is under `notDrawn` as it is. When no browser is there, the tool says so: then tell
   the person that you have not seen the page.
7. **Give the person the link** and two or three sentences: the answer to their first question, what you took for granted, and what
   the files could not answer. Take the numbers from what the draft shows, or from `read_numbers`.

## When a file is not tidy

Look for it in what `read_data` shows. Its `notes` name rows that are there twice, totals between the rows, names in two spellings, codes that lost
the zeros in front, times in two forms, two units in one column, days on which everything is 0, a long stretch without rows, and a number far beyond the
others. Look into each: some are right. It does not find short forms (`Mdw` for `Meadow`), one column for each shop or week, or a list inside each row.

**First see if a line of the model is enough.** It follows the file by itself, and a copy does not. These need no copy:

| In the file                                                         | A line of the model                                                                                                  |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| A `doubt` on a column: day or month first, a decimal comma, `n/a`   | `column Orders[Placed] is date, day first`, `column Orders[Price] is number, decimal comma, empty "n/a"`             |
| Days between two dates                                              | `Orders[Days to deliver] = Orders[Delivered] - Orders[Placed]`                                                       |
| A clock time such as `07:45`                                        | `Runs[Hour] = HOUR(Runs[Planned])`                                                                                   |
| From one time to another, or a length such as `2 h 10` or `1:05.32` | `Runs[Minutes late] = SECONDS(Runs[Planned], Runs[Left]) / 60`, `Swims[Seconds] = SECONDS(Swims[Time])`              |
| Groups of a number                                                  | `Orders[Speed] = IF(Orders[Days to deliver] <= 5, "To 5 days", "Over 5 days")`. They stand as the formula names them |
| Marks such as `4/10`                                                | `Diary[Mark] = IF(Diary[Pain] = "4/10", 4, IF(Diary[Pain] = "5/10", 5, …))`                                          |
| Before and after a day                                              | `Diary[When] = IF(Diary[Date] < 2026-05-12, "Before", "Since")`                                                      |
| A column of a linked list, to count it or group by it               | `Diary[Slept] = Sleep[Hours]`                                                                                        |
| Only some rows of the linked list, such as nights and not naps      | `Diary[Kind] = "main"`, then `link Diary[Date], Diary[Kind] -> Sleep[Woke on], Sleep[Type]`                          |
| A menu or opening hours by weekday                                  | `link Meals[Week], Calendar[Weekday] -> Menu[Week], Menu[Day]`. `Mon` is Monday                                      |

- `SECONDS` and `HOUR` read `19:01`, `7:05 pm` and `2 h 10`, and not `1901`.
- When the doubt is not settled by the file, such as days that all are under 13, ask the person, or say what you took for granted.
- `SECONDS` over midnight, from `23:58` to `00:04`, is far below zero. Put it right with a second field:
  `Runs[Late] = IF(Runs[Raw] < -43200, Runs[Raw] + 86400, Runs[Raw])`.
- Such a field is blank where something that it needs is blank. `IF(T[Closed] IS BLANK, "Open", …)` gives those a group too.
- It divides, filters and stands in metrics like a column of the file, and takes fields of linked tables:
  `Downloads[Age] = Downloads[Date] - Episodes[Published]`. It has no metrics in it, and needs a name that the file does not have.

**For the rest make a tidy copy.** Write a short script and run it. It reads the person's files, which you never change, and writes
new CSV files into a folder `tidy` beside the dashboard. It does only what a line cannot: days between dates, hours and bands stay in the model, also for a
table that comes from a copy. Keep the script there too, since it has to run again when the files change.

- One header, one row for each thing, and one column for each fact. Columns for shops
  become one column `Shop` and one with the value.
- Names are spelled in one way, and so are units. Codes get back the zeros that they lost.
- A list in a cell, such as the crew of a call, becomes a second table with a row for each, linked to the first. When both sides have a value more than once, link them with `<->`.
- To say who did how much of what they could, make a row for each person and each thing since they joined, with a yes or no.
- **Several files of one thing**, such as a file for each quarter, become one table. Compare what their columns mean and not only their names: one may
  count renewals in the loans and the other not. A jump just where one file ends and the next begins is mostly that.
- **Names that stand as headings** between the rows, such as a show with its evenings below, become a column. So do lines above the header or
  below the end that say something of the whole file, and codes such as “void” or “reprint”.
- When a total in the file differs from its rows, say so, and count the rows.
- Leave out what is there twice and rows that hold totals. When two people counted the same thing on one day, decide which counts, and say so.
- A day that was not counted is empty and not 0, and a real 0 that was not written down is 0 and not missing. So a visit without a line for a bird
  is a 0 for that bird, and a week that is 0 for everything is a hole.
- One number far beyond the others stays in the file, with a column that marks it, so that a metric can leave it out: `WHERE Downloads[Odd] = "No"`.
- What is missing stays empty. A value that cannot be, such as an age of 0, becomes empty too. Say how many there were.
- Keep single rows, and leave adding up to the metrics, so that filters work. What a filter should not change, such as a first
  order of each customer, can be a column. So can what a field of the model cannot work out: the winter a day
  belongs to (`2025-26`), or the share that a pupil got, so that “who is under 40%” is a condition.
- Give columns the names that a person reads, because they stand over tables and on filters. Groups in a copy sort as text: `5 to 9`
  comes after `10 to 19`, so write `05 to 09`.

Do not do it for a file that works as it is, and never write the names and values of a file into dozens of `IF` or one field or metric for
each: the next file breaks that without a word. Tell the person that there is a copy, what you changed in it, and that numbers
follow a new file only after the script has run.

## The questions

Five to ten, the most important first. Each is one thing that the person wants to know:

- **First the number that somebody would act on, if there is one:** it has a target, a change or a limit, or the person asked for it. Two at most three.
  How many there are in all is no such number: the total of a table has it, and a number that is one is left out. When the person asked for just that number, put
  `"as": "number"` on it. A page can begin with a chart.
- Then how that moved over time, when there are dates.
- Then what explains it: by shop, team, product or reason, whatever the person can act on.
- Every question in the request, and every chart, table or list it names. Then what they would ask next.
- `for` says what a question is after, where the metrics and fields alone do not:

| `for`      | It asks                                              | It needs                                                      |
| ---------- | ---------------------------------------------------- | ------------------------------------------------------------- |
| `target`   | Whether the first metric reaches the second          | two metrics, such as spent and budget                         |
| `change`   | The first metric, and the second says how it moved   | two metrics and no field                                      |
| `parts`    | What a whole is made of                              | a metric that adds up                                         |
| `mix`      | How the shares differ, whatever the totals are       | two fields                                                    |
| `steps`    | What a difference is made of, starting at zero       | the difference as the metric, by one field                    |
| `stages`   | How many are left at each stage                      | a metric with `REACHING`, by the field of the stages          |
| `together` | Whether two metrics go together, a third is the size | two or three metrics, by the thing with a name, and its group |
| `pattern`  | Where or when it is high                             | two fields, such as weekday and hour                          |
| `exact`    | The exact numbers, as a table                        | all metrics worth a column                                    |

- To show how a number is spread, such as how large the orders are, put the number itself in `by`, count something in `metrics`, and say
  `"as": "histogram"`. Its ranges come by themselves.
- `by` has at most two fields, but for a table. Along time, up to five metrics are lines. By anything else, two are columns and more
  are a table.
- Give a period with `where` in **every** question or in none. `Calendar[Year] = 2026`, or another field with one value, becomes a
  filter that the reader can change; `>=` and `IN` do not. A condition of another kind can stand on one question alone.
- Files with several years get a filter for the year, and growth makes it start at the last one, so trends show that year only. When
  they ask how something went all along, put `Calendar[Year]` in `noFilters` and give growth its own period, around the whole formula and never inside it:
  `((mrr - (mrr AT LAST YEAR)) / (mrr AT LAST YEAR)) OVER LAST 12 MONTHS`.
- `order` and `top` take only what the question has. For what is worst or lowest, use `order` with `down: false`, and `down: true` for the largest first. For a long list, `top`
  with `count`. The largest single rows, such as payments, are a `where` with a limit: `Spending[Amount] >= 200`.
- A chart with many bars is cut to the top ones by itself. `top` with a larger `count` shows more.
- A click on a row of a table filters the rest of the page, and so does one on a mark of a chart. For “click on somebody”, name that field
  in `filters` too, and have a table by it near the top.
- **A table shows about six columns**, and the others only after scrolling. Put those first that answer the question, and leave out what a chart says already.
- **A list needs a metric too.** “Who has to come” is `COUNT(Pupils)` or their score, by the pupil and the class, with a condition. More than two long lists make a
  page that nobody reads to the end.
- A table has a total where its rows add up. Put `total` to `false` where a sum means nothing, such as over people who were at the same call.
- **Filters come by themselves** for what the page is divided by. `noFilters: ["*"]` leaves only those that you name in `filters`. Put one into `noFilters` when a choice in it makes the page wrong or senseless: a month, when
  the first number is what is owed today, or a year, when the question is how things went over all years.
- **A limit that the person names**, such as a target or a lowest allowed value, goes in `limits` of its question: `["revenue below target danger", "margin below 20% warning"]`.
  A rule is a metric of that question, `below` or `above`, a number or another metric of it, and `danger`, `warning` or `success`. The first that holds counts. Such a question
  becomes a table, since nothing else has these colors yet. The total has none, and neither has a number that the days still to come can put right.
  Set the limit on the number or on its share of the target. The gap in money has no color while the target runs further than the data. Never make up a limit.
- **Numbers that a filter must not change** come last: once the draft stands, set `ignores` with `change_widgets`, as SKILL.md says under “Add to a page”.
  A new draft replaces it, so set it again after one.
- **Two groups side by side**, such as the north and the south, or before and since, do not follow a click on a row of one of them, since the other would have
  no number. The draft sees to that, and the answer shows `ignores`. Set it yourself where a big number stands beside its own list, and only one of them follows a click.
- `as` and `page` only where the person asked for them.
- `title` for every chart and table. See below.
- **Say each thing once.** A number beside its target already says by how many percent it is over or under, so a number for the difference needs no `change`
  that says the same percentage again.
- `headline`, `summary` and `says` give the answers in words. See “The answers in words”.
- `note` when the reader has to know something to trust the numbers: what was left out and why, what you took for granted, and what they asked that the files
  cannot answer. One to three short sentences. They stand at the end of the page.

## The answers in words

People open a page to get an answer, and most of them read no further than the first line. So **the page opens with it**: `headline` is one
short sentence that answers the request, with a clear yes, no, better or worse and the number that shows it. `summary` adds one to three short sentences: what is behind
it, and where to look or whom to talk to. Then each chart and table has its own answer in `says`, one short sentence under its title.

They have to stay true under every filter and with the next file. So **every number, every name and every word that depends on the numbers stands in braces**:

| In braces                                                     | On the page                                                                        |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `{revenue}`                                                   | The number, in the format of the metric                                            |
| `{IF(gap < 0, "behind", IF(gap = 0, "on", "ahead of"))}`      | One of these texts. The condition is that of a metric. No braces within the texts  |
| `{LOWEST(Shops[Shop], gap)}` `{HIGHEST(Shops[Shop], gap, 2)}` | The name that comes last or first by a metric, or up to five: “Harbor and Station” |

- `"headline": "We are {IF(gap < 0, \"behind\", \"ahead of\")} target by {ABS(gap)}, or {ABS(gap_share)}."`,
  `"summary": "Most of it comes from {LOWEST(Shops[Shop], gap)}, at {MIN(gap BY Shops[Shop])}. Without it the others are {IF(gap_others < 0, \"behind too\", \"on target\")}."`
- A formula works too, and is written like the metric in it: `{ABS(gap)}` is the size without its sign, and `{MIN(gap BY Shops[Shop])}` the number of
  the shop that comes last.
- **Leave room for “about the same”.** Three ways need two limits: `IF(change > 0.01, "better", IF(change < -0.01, "worse", "about the same"))`. Take a limit
  that chance alone does not reach: with 50 cases a rate moves by ten points for no reason. Say how many cases it is about when they are few.
- **Name only what has enough cases.** Rank by a metric that is blank for the others: `rate_enough = IF(COUNT(Trips) >= 20, on_time)`.
- **Say what the reader would get wrong**: that the total hides one part, that one large gift makes the whole difference, that the last week is not over.
  When a total and its parts say different things, the headline says both. This is what somebody who knows the data would say first. So look into the numbers with `read_data`,
  a script or a first draft before you write it: by each field, before and after a change, with and without the largest one.
- The words follow the filters of the page, but not the `where` of a question. For a question with a condition, use metrics that have the same condition.
  `HIGHEST` and `LOWEST` take a field of a table or `Calendar[Month]`, and leave out what has no number. By month, use a rate or an average: a month that is not over is low in every sum.
- Read `reads` in the answer: it is what the page says when it opens. Is it right, does it answer the request, and is it good English with each text of an `IF`?
- Short, plain words, as you would say it across a table. The headline has at most 20 words, `says` at most 15. No chart's `says` repeats the headline.
- Leave `says` out where a table is only there to look things up, and for a big number, which is its own answer.

## The titles

A reader looks at the titles first, to find the answer to their question. So a title says **what they find out here, in their words**,
and not which columns are in it. The axes and the heads of the columns name those already.

| Instead of                           | Write                              |
| ------------------------------------ | ---------------------------------- |
| Against target by shop               | Shops against their target         |
| Reached by reached                   | Where candidates drop out          |
| Weeks left by product, lowest 10     | The 10 products that run out first |
| Price and rating by tour             | Do dearer tours rate higher?       |
| All numbers by department            | Each department in numbers         |
| Median days to first answer by month | How long people wait for an answer |

- Two to seven words, with a capital at the start only. A short question is fine for one or two of them, where the answer is yes or no.
- A title names the question, and `says` below it the answer. A title has no braces, so it holds no number, no name of the best or worst, and no “falling”,
  “behind” or “better”. “Shops against their target” is right on every day, and “Harbor is behind” is not.
- Use the words of the request. When they write “plots” and “crops”, so do you.
- When the question has a condition, a period or a `top` of its own, say it: “Weekend nights by building”, “New tickets, last 12 weeks”.
- When the unit or the measure is not clear from the title and the metric's label together, mend the label.
- A single number shows its label, so leave `title` out and write the label well: “Median days to hire”, and not “Median days”.
- Read all titles from top to bottom: together they tell what the page is about, and no two could be swapped.

## The model

One line for each thing. `change_model` and `change_metrics` take the same lines later on. Table and metric names are yours, and column names are exactly those of the file.

```model
table Sales from data/sales.csv date:Date
table Shops from data/shops.csv
table Targets from data/targets.csv date:Month
link Sales[Shop] -> Shops[Shop]
link Targets[Shop] -> Shops[Shop]
revenue = SUM(Sales[Revenue]) "Revenue" currency good:up
target = SUM(Targets[Target]) UP TO Sales "Target" currency
gap = revenue - target "Against target" currency good:up
average_order = revenue / SUM(Sales[Orders]) "Average order" currency2 good:up
growth = (revenue - (revenue AT LAST YEAR)) / (revenue AT LAST YEAR) "Growth from last year" percent good:up
Orders[Days] = Orders[Delivered] - Orders[Placed]
late_share = COUNT(Orders WHERE Orders[Days] > 5) / COUNT(Orders) "Late orders" percent good:down
input price_rise = 0 from -0.2 to 0.3 step 0.01 "Price rise" percent
planned = revenue * (1 + price_rise) "Planned revenue" currency good:up
scenario "Bold" price_rise 0.1
```

- `table Name from file`: the path starts at the folder of the model, which is that of the dashboard. A sheet is `shops.xlsx!Shops`, and a range that a live workbook has published is `shops.sheet!sales`. What a step of a flow gave is `weekly.flow!clean_orders`, by the name of the step in `flow.sql`, not its title. The step has to be marked `@result` there, and the flow has to have run: you cannot run it from here. Never say that such a result is up to date. Never verify a metric for a person: they have a button for it.
  `date:` names the date that the calendar goes by, needed when a table has several.
- `link` goes from the many rows to the one. The far side has each value once. Two tables with the same shops but no list of
  shops cannot be linked to each other: compare them only by the calendar. Several columns go together like this:
  `link Meals[Date], Meals[School] -> Waste[Date], Waste[School]`. `Calendar[Weekday]` or another part of the calendar can stand before the arrow.
- **Where a row can belong to several**, such as a customer with two tags or an employee in two teams, the arrow goes both ways:
  `link Sales[Customer] <-> Tags[Customer]`. A sale then counts under each tag of its customer, and once in the total, so the parts come to more
  than the total. With a list of customers it is `link Tags[Customer] <-> Customers[Customer]`, beside the plain link of the sales to that list. The page says so under the chart, and you say it too. Take it only when that is what the rows mean, and not to get rid of a
  value that is in a list twice by mistake. Fields over such a link divide and filter numbers. They cannot stand in a formula for a row.
- **Fields from broad to fine** are a hierarchy: `level Shops[Region] > Shops[Shop] "Places"`. A click on a region then opens its shops. Add one where the
  files have such fields. Dates need none.
- `Table[New field] = formula` gives a table one more field, worked out for each row, and `column Table[Field] is …` says what a column
  holds. See “When a file is not tidy”.
- **Every metric that can have decimals gets a format**, such as `number` for kWh. Without one a table shows two decimals.
- After the formula: the label in quotes, as people say it, then `currency`, `currency2` (two decimals), `percent`, `percent1`,
  `number`, `number1` or `number2` (up to `number9` for very small ones), then `good:up` or `good:down` when one is clearly better. A unit such as kWh goes in the label. The line
  `currency EUR` says what every amount is in, once for the whole model. When nothing says which it is, tell the person that
  you took dollars.
- **Every number that a question needs is a metric with a label.** Build metrics from metrics: simple ones first, such as revenue and
  orders, then others from their names, `average_order = revenue / orders`. People combine them again later. No two have the same
  label, and a label is not the name of another metric.

| Words                                                                                 | What they do                                                                                                                         |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `SUM` `AVERAGE` `MIN` `MAX` `MEDIAN` `STDEV`                                          | Over a field: `SUM(Sales[Price] * Sales[Units])`. `STDEV` is that of a sample (n - 1). No roots or powers                            |
| `PERCENTILE(Orders[Days], 0.9)`                                                       | What nine in ten do not pass                                                                                                         |
| `COUNT(Orders)` `COUNT(Orders[Code])` `COUNTUNIQUE(…)`                                | Rows, rows where the field is filled, different values                                                                               |
| `LAST(Stock[Units])`                                                                  | What there was on the last day. Never added up over time                                                                             |
| `LAST(Stock[Units] BY Stock[Shop])`                                                   | The same, with a last day of its own for each shop                                                                                   |
| `AVERAGE(revenue BY Orders[Customer])`                                                | What each customer brings, on average. Any field, also `Calendar[Month]`, and `MAX`, `MEDIAN` and so on. Before `BY` stands a metric |
| `COUNTUNIQUE(Orders[Customer] WHERE orders > 1)`                                      | How many customers have more than one order                                                                                          |
| `COUNT(Orders WHERE Orders[Days] > 5)` `revenue WHERE …`                              | Only some rows                                                                                                                       |
| `HOUR(Runs[Planned])` `SECONDS(Runs[From], Runs[To])` `DAY(Runs[Left at])`            | The hour of a time, the seconds between two, the day of a date with a time                                                           |
| `= <> < <= > >=` `AND` `OR` `NOT` `IN ("A", "B")` `BETWEEN` `IS BLANK` `CONTAINS "a"` | Conditions. Texts in double quotes                                                                                                   |
| `IF(a > 0, b, c)` `IFBLANK(a, 0)` `ROUND(a, 1)` `ABS(a)`                              | As in a sheet. Without `c` there is nothing where a is 0. The smaller of two is `IF(a < b, a, b)`                                    |
| `x AT LAST YEAR` `AT 3 MONTHS AGO` `AT PREVIOUS PERIOD`                               | The same, earlier                                                                                                                    |
| `COUNT(Tickets) OPEN UNTIL Tickets[Closed]`                                           | What had begun and not ended, at the end of each period                                                                              |
| `COUNT(People) REACHING People[Reached]`                                              | All who got at least that far. Needs a `stages` line                                                                                 |
| `x OVER LAST 28 DAYS` `OVER YEAR TO DATE` `OVER ALL TO DATE`                          | A window that ends where the period ends                                                                                             |
| `target UP TO Sales`                                                                  | Only up to the last day that the table has                                                                                           |
| `x SHARE OF TOTAL` `x OF ALL Shops[Shop]`                                             | The part of the whole, or the whole itself                                                                                           |

`Calendar[Date]`, `[Week]` (from Monday), `[Month]`, `[Quarter]`, `[Year]`, `[Month of year]` and `[Weekday]` are always there for a
table with a date. They divide and can stand in conditions (`Calendar[Weekday] IN ("Saturday", "Sunday")`), but cannot be counted.

Dates in conditions have no quotes: `Sales[Date] >= 2026-08-01`. “Only with at least 6 cases” is `IF(COUNT(Trips) >= 6, on_time)`.

A condition is about the fields of a row, also of a linked table. One about a metric says for each of what:

- “How many products have less than two weeks left” is `COUNTUNIQUE(Products[Name] WHERE weeks_left < 2)`, and not
  `COUNT(Products WHERE weeks_left < 2)`.
- “What regular customers spend” is `AVERAGE(revenue BY Orders[Customer] WHERE orders > 1)`. Conditions on fields pick rows first, and
  those on metrics then pick customers.
- “Who never ordered” counts in the table of the customers: `COUNTUNIQUE(Customers[Name] WHERE orders = 0)`. It has no date, so it cannot stand by month or follow a
  filter for the year.
- A whole question about only some of them has `"where": ["orders > 1 BY Orders[Customer]"]`.
- Somebody without a row is not in an average, and rows without a customer are left out.

## What if

Only when they ask what happens if something changes, such as prices, costs or staff.

- `input` is a number that a reader moves on the page: where it starts, the lowest, the highest and the step. Each one that moves something on
  a page gets a slider there by itself. Start it where things are today, so that the page opens with the real numbers.
- Metrics use its name like that of another metric. Keep the real metric, and add a planned one beside it, so that both can be compared. Say in the `note`
  what the plan takes for granted, such as that nobody buys less when prices rise.
- `scenario "Bold" price_rise 0.1, cost_cut 0.05` keeps values under a name. `by: ["Inputs[Scenario]"]` shows them side by side, `Base` with every
  input at its start first. Make scenarios only from values that the person named, or say that yours are examples.
- An input can stand in a condition or inside a sum too: `COUNT(Orders WHERE Orders[Amount] > limit)`. It cannot stand in a field that is worked out for
  each row (`Table[New field] = …`).
- A saved HTML file has totals and no rows. There an input that stands inside a sum cannot be moved, and the page says so. So write
  `SUM(Sales[Revenue]) * (1 + price_rise)` and not `SUM(Sales[Revenue] * (1 + price_rise))`.
- For what it takes to get to a goal, `read_numbers` has `reach`. People have a button for it on the slider.

## What goes wrong most

- **Customers, stock, open tickets and other levels** are `LAST(…)`, never `SUM`: a sum over months counts them many times.
- **A rate, a share or an average** is one sum divided by another. Never average a column of averages or percentages when the file
  has what they were made of.
- **What is open**, from a list with a start and an end, is `COUNT(Tickets) OPEN UNTIL Tickets[Closed]`, with the file there once and
  `date:` on the start. By month it is what was open at the end of each. For ends that are only planned, such as those of
  contracts, write `(COUNT(Contracts) OPEN UNTIL Contracts[Ends]) UP TO Contracts`.
- **How far each got**, from one column with the last stage of each: a plain count by stage says who stopped there, and is no funnel.
  Add a line with the order wherever a page has such a field, also for plain counts, since every chart and table then keeps to it: `stages People[Reached] "Applied" > "Interview" > "Offer" > "Hired"`, and count with
  `COUNT(People) REACHING People[Reached]`. That metric by the same field is a question for `stages`. The share that got to one is
  `COUNT(People WHERE People[Reached] >= "Offer") / COUNT(People)`. When the file has a row for each stage with all who came that
  far, a plain sum by stage is right.
- **An empty cell.** `AVERAGE((T[Before] - T[After]) / T[Before])` leaves out rows without `After`, and `SUM(T[Before] - T[After])` takes
  it for nothing. So the parts of a rate have to be over the same rows: `SUM(T[Kilos]) / SUM(T[Meals] WHERE NOT T[Kilos] IS BLANK)`.
- **With and without something**, such as a discount: compare only those who could have had it, and those alike in what
  matters more. Otherwise the difference is between two kinds of people. It is a sign and no proof.
- **A target or a budget that runs to December** beside sales that end in June needs `UP TO Sales`. A running total needs it
  outside: `target OVER YEAR TO DATE UP TO Sales`. A month that has begun counts in full.
- **Growth** compares with the same days a year ago. When dates come once a week, use `AT 364 DAYS AGO`: the same dates would hold one
  week more or less. Say so when the files have less than two years.
- **Is it getting worse**, with less than a year of dates: one metric for the last weeks and one for as many weeks before, or a line
  by week. Take periods long enough that chance does not decide, and both within the dates of the file: a window that begins before the
  data has nothing in it. A season that goes over New Year needs a column of its own, since `Calendar[Year]` cuts it in two.
- **A week or a month that is not over** stands beside full ones as if everything had fallen. “The last 7 days” does not help when it goes across two weeks, of which each looks
  different by week. For “last week”, end every number on the same last day: in the model `WHERE Sales[Date] <= 2026-12-27` for the last Sunday when the file is a one-off, or for a page that gets new files a field
  of the copy that says which rows are in full weeks. When you use the last 7 days all the same, compare them with the 7 before, `x OVER LAST 7 DAYS` and
  `(x OVER LAST 7 DAYS) AT 7 DAYS AGO`, and say in `summary` or `says` which days they are.
- **Two years or two groups side by side**, by month or by thing: one metric for each, `raised_2025 = raised WHERE Calendar[Year] = 2025` and `raised_2026`, by that field. For what moved, one
  metric with the difference and `good:up` or `good:down`: its bars then have one color above zero and another below.
- **Things of different age or size** need the same measure: downloads in the first four weeks of each episode (a field `Age`, and `WHERE Downloads[Age] < 28`) and not all so far, loans for an hour at
  the stop and not all loans. Leave out those that have not had their four weeks.
- **An average over groups that were looked at unequally often** follows whoever was looked at most. When more visits went to the small sites, the average of
  all visits falls although no site did. Give each site the same say: `AVERAGE(birds BY Counts[Site])`, where `birds` is the average of a visit. Say so in the label.
- **Two groups that are not alike**, such as matinees and evenings when mostly the best shows have a matinee: compare them within the same kind, and let the
  headline say that number.
- **One group beside the rest**, such as one class: a metric with `WHERE T[Class] = "D"` and one with `<>`. Show them by question, so that one sees whether it is
  everywhere or in two places.
- **Late** is counted from the day it was due, and not from the day of the invoice. What is still open has no days yet: show it beside the average, since the
  slowest may be in there. “Today” is the day they name, or the last day of the files. Say which.
- **A rating or share beside its own group** needs the group in `by`: `rating - (rating OF ALL Tours[Tour])` by tour and kind.
- **More or less since a day**, such as a new tablet: the stretches before and after are of different length, so count for each 30 days:
  `COUNT(Diary WHERE Diary[When] = "Before") / 496 * 30`, with the days that you counted. Say from when to when, and look at the same months a year ago too.
- **Naming people** who do badly: ask who sees the page when the request does not say, or show it without names.
- **Few cases:** a median of three hires proves little. Put the count beside it, and say so.
- **A person who bought twice** is one customer: `COUNTUNIQUE`.
- **What the files do not have is not on the page.** Say it, and never make up a number or a stand-in. When they ask what it costs and
  there is no price, show the hours or the pieces that a price would multiply, and ask for the price.
