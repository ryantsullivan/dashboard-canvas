# Requests to test drafts on

Twenty-eight requests. The first eleven are written as people write, each with small files and with what a good page has to answer. All of it is made up.

| Request                | What is hard about it                                                    |
| ---------------------- | ------------------------------------------------------------------------ |
| `shops-against-target` | A target for the whole year beside half a year of sales                  |
| `support-backlog`      | Medians, a filter that was asked for, and tickets that are still open    |
| `where-buyers-leave`   | Stages, and a share that must not be added up                            |
| `spend-against-budget` | Steps from one number to another, and the exact numbers underneath       |
| `subscriptions`        | Customers at the end of a month, which are never added up over time      |
| `running-out-of-stock` | The lowest first, over two linked files                                  |
| `price-and-rating`     | Whether two numbers go together, and no date at all                      |
| `energy-by-hour`       | Where and when it is high, by two fields                                 |
| `where-the-money-went` | A pie that was asked for, with 14 parts                                  |
| `just-the-file`        | Nothing is asked. Growth needs a year to compare with                    |
| `hiring`               | Written after the rules were done, to see whether they fit something new |

Five more were written on 2026-12-30 by an AI helper that had seen neither the rules nor the skill, so they are the fairer test. Their files
are as untidy as people's files are:

| Request               | What it asks                                                | What is hard about it                                                             |
| --------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `beehive-scales`      | How six hives did, and which one to worry about             | One column for each hive, names in several spellings, pounds among kilos          |
| `bus-departures`      | A punctuality page, laid down to the last limit             | Clock times as text, some after midnight, and an average by hour                  |
| `missed-appointments` | Why people do not come, and what it costs                   | The file has neither reasons nor prices. A title above the header, rows twice     |
| `school-dinners`      | Which two dishes to drop, and whether one school is special | Dishes are found by week, weekday and option. Grams among kilos                   |
| `swim-squad`          | Who improved most, and who is close to a qualifying time    | A list inside each row of a JSON file, times such as 1:05.32, three keys to match |

Eight more came the same way on the same day, from another helper. Five were drafted before anything was changed. The last three were kept
aside, picked by lot before anybody read them, to check the changes on:

| Request                     | What it asks                                                     | What is hard about it                                                           |
| --------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `mobile-library-stops`      | Which two of 14 stops to drop, fairly compared                   | Four files, two of which count renewals in the loans. Month totals between rows |
| `winter-lapwing-counts`     | Whether the birds are fewer                                      | More visits to the small sites, rows twice, `c.40`, a 0 that nobody wrote down  |
| `podcast-growth`            | Whether it grows, and what to make more of                       | Old episodes had more weeks. One week is 0 for all, one is far too high         |
| `translator-client-review`  | Who pays late, who pays best, and who still owes                 | Four currencies, part payments, bank lines without a number. Tax is not in it   |
| `physics-mock-marks`        | Topics to teach again, and who has to come                       | A tab for each class, `a` for absent, 33 of 4 marks, totals that are wrong      |
| `shaft-diameter-capability` | Cpk by machine, part and week, laid down to the decimals         | 99.9999 for no reading and inches among mm, said only in the notes of a JSON    |
| `theatre-matinees`          | Whether matinees are worth it, and if musicals pay for the plays | Shows as headings between the rows. Matinees go to the best shows. No costs     |
| `weighbridge-queues`        | How long vehicles stay, when, and because of whom, on one page   | Lines above the header, reprints, void tickets. The queue outside is not in it  |

Four more came later that day, from a helper that had seen neither the skill nor any earlier request:

| Request           | What it asks                                                | What is hard about it                                                                     |
| ----------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `lambing-tups`    | Which tup does best, and which ewes have to go              | Tags that lost a zero, nine spellings of four tups, rows twice, two bad springs running   |
| `callout-turnout` | A fire crew's own three limits, and if weekdays are the bad | The crew as a list in a cell, headers and totals between rows, `1901` beside `19:01`      |
| `cheese-caves`    | Which cave dries the wheels out, and how much is lost       | Weeks as columns under a header of two lines, grams among kilos, a meter that stood still |
| `migraine-diary`  | Whether tablets help, and if short nights bring attacks     | `4/10`, `9h30`, naps among nights, stretches of unequal length, two months without a line |

They have `request.md`, `files/` and `truth.json`: the right answers, worked out from the files with a program, what the files cannot
answer, and what a careless reader gets wrong. They have no `asked.json`, so the rules are not tested on them alone.

In each folder of the first eleven:

- `request.md` and `files/`: what Claude gets. `make-files.mjs` writes the files.
- `expect.json`: what a good page has to answer, which charts are good for it, and what has to show without scrolling. It was
  written before the rules were.
- `asked.json`: the metrics and the questions that Claude should make of the request. Written by hand, to test the rules alone.
- `input.json`: the same with the answers of the metrics engine. `draft.json`: the page that the rules make of it.

## Check them

```sh
cargo test -p dash-draft                              # every draft against its expect.json, without the metrics engine
UPDATE_DRAFTS=1 cargo test -p dash-draft --test evals # after a change to a rule. Look at what changed in draft.json
```

These need the `wire` example of `canvas-metrics`, built with `cargo build --release -p canvas-metrics --example wire` in
`vendor/canvas-design/engine`:

```sh
node evals/answers.mjs <path of wire>    # after a change to a request, a file or a question
node evals/ask-again.mjs <path of wire>  # asks every question of every draft, with each value of each filter
```

`node evals/open.mjs <new folder>` puts all drafts into a real canvas with Claude's tools, to look at them there.

`cargo test -p dashboard-canvas --test drafts` runs `asked.json` of each through the AI's own tool on the real files.

## What AI made of them

On 2026-12-30, a fresh AI helper got each request with nothing but `request.md`, the files, the skill and the two tools. The helpers were
Claude in another tool than Claude Code, so they stand in for a real session and are none.

| Round                                          | Drafts | Refused calls               | Numbers that disagreed with the files                             |
| ---------------------------------------------- | ------ | --------------------------- | ----------------------------------------------------------------- |
| First, all eleven                              | 11     | 10 of 48, 3 of them wrongly | The open tickets, from a recipe in the skill. The helper found it |
| Second, the six with most trouble, after fixes | 6      | 3 of 28                     | The same number over time. The helper left it out                 |

- **Good:** each helper came to a whole page without help, and each checked its main numbers with a program of its own.
- **Not measured:** how much of a draft a person would keep. Nobody has judged these pages, and charts are not drawn yet.
- **In their favor:** the same hand wrote the requests, the rules and the skill, and the skill was mended after the first round on
  the same requests. A new request is the fairer test.
- **Weak then, and mended since in the metrics engine:** a funnel from a list with only the last stage of each, stages in their own order,
  and what is open at the end of each month (66 at the end of June, as in the file). No helper has drafted with these yet.
- **Still weak:** the way from a budget to what was spent, which waits for the charts.

### The five that were new

Reported apart, because nobody had seen them when the skill was written. One fresh helper each, on 2026-12-30, with the skill as it was
after the new part on titles:

| Request               | From the files as they were                             | Calls, and those refused |
| --------------------- | ------------------------------------------------------- | ------------------------ |
| `beehive-scales`      | A whole page, and its numbers are right                 | 8, 3 refused             |
| `bus-departures`      | A whole page, and its numbers are right                 | 68, 41 refused           |
| `school-dinners`      | A whole page, but no chart by dish, which was the point | 29, 20 refused           |
| `missed-appointments` | **No page.** The header is not in the first row         | 26, all refused          |
| `swim-squad`          | **No page.** The swims are a list inside each swimmer   | 1, refused               |

So three of five, and two of these with formulas that nobody could look after: one model had 55 KB of `IF`. The first eleven, all
with tidy files, had hidden this.

- **Mended since:** a header under a title is found by itself, and the skill now says to make a tidy copy of a file that needs it. Two
  other fresh helpers then drafted the two that had failed, in 2 and 3 calls with none refused, and their main numbers agree with
  `truth.json`. That shows that the wall is gone, and is no fair test any more. The other three were not drafted again.
- **A wrong number that no note warned of:** an empty cell counts as 0 inside a row, so a swimmer without a second time had improved by 100%.
  The helper found it. The metrics engine has mended it since: an average leaves out such rows.
- **Titles:** the AI gave each of the 18 charts and tables on the three pages a title of its own, such as “Dishes left on the plate” and
  “Too early or too late, by route”. None has a number that a filter could make wrong. Only the AI that wrote the skill has judged them.

- **Two of them need no copy any more.** The model can read clock times, name groups and link by weekday now.
  `crates/dashboard-canvas/tests/drafts.rs` drafts `bus-departures` and `school-dinners` from the files as they are, with lines written
  by hand, and compares numbers with `truth.json`. Whether the AI writes such lines by itself is not tried yet.

### The eight after that

Again one fresh helper for each, on 2026-12-30.

| Request                     | Skill and rules     | Page  | Drafts called, and refused | Numbers beside `truth.json`                                               |
| --------------------------- | ------------------- | ----- | -------------------------- | ------------------------------------------------------------------------- |
| `mobile-library-stops`      | As they were        | Whole | 3, none                    | Agree                                                                     |
| `winter-lapwing-counts`     | As they were        | Whole | 2, none                    | Same answer, but 38% fewer and not 42%: seven visits left out, and said   |
| `podcast-growth`            | As they were        | Whole | 2, none                    | Same answers, measured over the first 2 weeks and not 4                   |
| `translator-client-review`  | As they were        | Whole | 2, none                    | Agree but for what is owed, €4,970 and not €4,986: another rate, and said |
| `physics-mock-marks`        | As they were        | Whole | 3, none                    | Agree                                                                     |
| `shaft-diameter-capability` | **After the fixes** | Whole | 8, 5 refused               | Agree, all that were compared                                             |
| `theatre-matinees`          | **After the fixes** | Whole | 2, none                    | Agree                                                                     |
| `weighbridge-queues`        | **After the fixes** | Whole | 2, none                    | Agree, with medians beside the averages                                   |

So **five of five with nothing changed**, against three of five in the round before. The five refusals were one helper trying which
functions there are. All eight helpers wrote a tidy copy with a script, and each said what the files cannot answer.

- **What was wrong with the first five pages, and is mended:** a filter that did harm on four of them (who wrote a line down, a month
  over “owed today”), a page of 178 rows since long lists stood one below the other, 14 stops cut to 10, notes that were not true, and nothing on
  the page about what was left out. `read_data` now says rows that are there twice, totals between the rows, two spellings, days that are all 0 and
  a number far beyond the others.
- **On the three kept aside:** no filter that did harm came by itself, though two overlapped on one page, and a useful one was missed on another. Each page says at its end what was left out. The pages have
  98 to 128 rows.
- **Mended after the three, and so not tested on anything new:** the other sheets of a workbook and what a JSON file says beside its list are named,
  so is a code such as 99.9999, winters and shifts stay in their order, and the skill has `STDEV`, headings between rows and unlike groups.
- **Still weak:** a line at a limit on a chart, and `Season` or another word of the calendar as a
  column, which sentences write as `Table[Season]`.
- **Seen afterwards** with `look_at_page`, all eight on the newest rules: six had a table with columns out of sight, one a table that was half empty, and no text was
  cut. The skill now says about six columns, and to look at the page. No helper has drafted with that step yet.
- **Built afterwards:** a color for a cell under a limit, and a widget that ignores a filter. The skill has both, and no helper has used them yet.
- **Not measured:** how much a person would keep. The helpers themselves did not look at the pages, and charts are not drawn yet.

## Try it in a real Claude Code session

This is the check that nothing here replaces. It takes one request, and `pnpm plugin` once before it:

```sh
node evals/try.mjs hiring   # makes a folder with the files, and prints what to run and what to paste
```

Then look at three things: whether the numbers are right, what you would change, and what you missed.

### The four on the guide with model lines

On 2026-12-30, at 93c49fa, one fresh helper for each. The guide now asks for lines of the model before a tidy copy, and for a look at the page.

| Request           | Page  | Drafts called, and refused | Tidy copy by a script                         | Main numbers beside `truth.json` |
| ----------------- | ----- | -------------------------- | --------------------------------------------- | -------------------------------- |
| `lambing-tups`    | Whole | 3, none                    | Yes                                           | Agree                            |
| `callout-turnout` | Whole | 2, none                    | Yes                                           | Agree                            |
| `cheese-caves`    | Whole | 3, none                    | Yes                                           | Agree                            |
| `migraine-diary`  | Whole | 5, 1 refused               | No, only a small table that reads `4/10` as 4 | Agree                            |

- **Four of four with nothing changed.** Three still needed a copy, each for something that no line can do: lost zeros, lists in a cell, weeks as columns.
  The one for `lambing-tups` also worked out what a line can. The guide now says so.
- **What the look at the page caught**, and the answer of the draft did not show: a click on a batch made the headline say “Error” and emptied the number of
  the other cave, rows of the main table were hidden while `problems` was empty, a list stood in another order than was asked for, and two tables were half empty.
- **Mended since:** tables are as high as their rows, two groups side by side do not follow a click on one of them, the order by a field is kept, a title is never
  changed without a word, and at most one filter comes for something that the page is not divided by. `read_data` now says codes that lost their zeros, times in two
  forms, two units in one column, one meter that stood still, a long stretch without rows, and a header that looks like data. `look_at_page` counts rows that are out of sight.
- **How that was checked:** the first and the last draft of each helper were made again on the new rules, and `look_at_page` found nothing wrong but the
  `4/10` that one first draft had not dealt with yet. No helper has drafted with the changes, so whether they help is not known.
- **Since then:** `limits` in a question colors a table in the first draft, and a change of less than 1% has no color. Neither was tried with a helper.
- **Seen with charts drawn,** the first eleven: the right chart nearly everywhere. Stages stood by size or by the alphabet, three numbers had their names as
  a title, large numbers had decimals, and one change was there twice. All four are mended, in the rules, the page and the skill.
- **Then fewer big numbers:** the shared design rules ask for a big number only where somebody acts on it. The questions of ten requests lost theirs that
  only said how many there are, and `expect.json` of `where-the-money-went` no longer asks for the total that its table has.
- **Still weak:** a small change on a scale, such as 0.4 points out of 10, still has a green arrow. A sentence names a field with its table, such as `Batches[Cave]`, when two have the
  same name.
