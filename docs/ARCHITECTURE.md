# Architecture

dashboard-canvas is one process: the shared canvas engine from canvas-design (see
`vendor/canvas-design/engine/ARCHITECTURE.md`) linked with the dashboard module. Claude Code starts it over stdio; it
also serves the page on 127.0.0.1.

What exists now:

| Part               | Where                     | What it does                                                                                                                                                      |
| ------------------ | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Files              | `crates/dash-model`       | What a dashboard is made of, as [FORMAT.md](FORMAT.md) has it: reading, writing, checking and merging its parts, and settling suggestions. No I/O                 |
| Sentence           | `crates/dash-sentence`    | What a widget shows, as [SENTENCE.md](SENTENCE.md) has it: reading, writing, changing one part, and the question for the metrics engine. No I/O                   |
| Page's module      | `crates/dash-page`        | The sentence and the metrics engine as one WebAssembly module, with its [README](../crates/dash-page/README.md)                                                   |
| Module and binary  | `crates/dashboard-canvas` | Claude's tools and hooks, the live document and its files, versions, drafts, and the page of all files                                                            |
| Page               | `canvas/`                 | The shared frame around a dashboard, with the board in it, on the live document                                                                                   |
| Board              | `board/`                  | Dragging, resizing and arranging widgets                                                                                                                          |
| First draft        | `crates/dash-draft`       | From the questions of a request to a whole page: which charts, titles, sizes, places and filters. No I/O. `draft_dashboard` runs on it                            |
| Totals of the file | `crates/dash-totals`      | What the HTML file keeps in place of rows, and the answers from that, with its [README](../crates/dash-totals/README.md)                                          |
| Widgets            | `widgets/`                | How numbers, tables, filters and dates look, from the answers of the metrics engine                                                                               |
| Clicks             | `clicks/`                 | What a click on a chart does to the questions of its page                                                                                                         |
| Metrics            | `metrics/`                | A metric as menus and as its line, the list of metrics and fields, and the picture of the tables with their links. `canvas/src/Metrics.tsx` puts them on the page |

A change in the page or by Claude goes into the live document (`live.rs`), and the engine saves it to the files that it
touches (`store.rs`). A change to the files, by hand or by Git, is merged into the live document field by field. A save that
stops halfway goes on from where it stopped, since what was saved is remembered file by file.

## Claude's side

All of it is in `crates/dashboard-canvas/src`:

- `tools.rs` has the tools. `asked.rs` works out what a call asks for, from the dashboard as it is to the dashboard as it
  should be. It only calculates, so a suggestion and a direct change come from the same code.
- `desk.rs` is what this Claude session knows of one dashboard: what it has read, which pages are still its own, and what
  it can take back. It decides whether a change lands at once or becomes a suggestion. All of it compares values, so it
  does not matter who changed the dashboard or how.
- **Nothing is written over unread.** A change to a field that somebody changed since Claude read it is refused, with the
  field as it is now. There is no version for Claude to pass along.
- **`draft_dashboard` makes a whole dashboard from one request**, in `drafting.rs`. The AI gives model lines and questions. On a
  copy of the model, the metrics engine answers each question on the real files, `dash-draft` makes the page of it, and `say.rs`
  writes the sentences with `dash-sentence`. Only when nothing is wrong are the model and the dashboard written. Everything
  that is wrong comes back at once, and with each widget the answer has its first and last rows, so that the AI sees
  whether the numbers can be right.
- **It never changes what others count on:** a line of the model that it did not add, or a number that such a line changes.
  It replaces an earlier draft only while nobody else changed it (`Desk::may_replace`).
- **`change_metrics` adds and changes metrics** through `model.rs`, as the page does. It tries them on the real files first, and
  says what each is made of, what uses it, and its number now. To change one that is there already it needs `confirmed`, which stands
  for the person's own word.
- **`change_model` changes the data under them** through `tables.rs`: tables, links, worked out fields, what a column holds, the calendar, the
  currency and hierarchies. It is all that a person can do in the Data model view. It tries the new model on the real files, and refuses what
  would break a metric, a link or a widget that works now. It says how each link fits the rows. `confirmed` is also needed when a number that is there can change.
  A widget whose words would mean two fields afterwards says which one it means, also when a person adds the table.
- `model.rs` writes metrics into the model file, for the page and for Claude, with the names in every dashboard on it. It keeps nothing for undo:
  the answer has what takes the change back. The desk keeps that for what the AI did, so its undo reaches the model
  too (`take_model_back`), as far as nobody needs those lines by then (`Needs`).
- `numbers.rs` answers `read_numbers`, and says of every metric its formula and its files. The draft, `change_metrics` and `reply`
  take their `sources` from there, so the AI never writes them itself.
- `look.rs` answers `look_at_page`, with which the AI sees and uses its work. It opens the real page in the machine's own browser
  without a window (`canvas-browser` in canvas-design) and answers all that the page asks for itself, so there is no port, no
  key and no live document, and nothing can be saved. The page is `canvas/src/see.tsx`: it shows one page as a reader has it,
  with the same widgets and numbers, does the steps that the AI asks for, and measures what is cut off, empty or out of sight.
  The clicks and keys are the browser's own.
- `data.rs` reads the files with `canvas-source` and `canvas-tables`, for the draft, for `read_data`, and for the page
  (`GET /api/dashboard/data`). It keeps what the page asked for, up to 200 MB, until the file or what the model says of its columns changes. A column that can mean two things is text and has a `doubt`, in the words of the reader.
- `talk.rs` has the comments that wait for Claude, its answers, and what the page shows of Claude.
- `hooks.rs` runs as `dashboard-canvas-engine hook <event>`, as `hooks/hooks.json` says. `listen` waits in the background
  and wakes Claude for a comment. The hooks say where a comment is and never what it says.

## The page

The page opens at `/k/dashboard/?dashboard=<path>` and asks `/api/dashboard/describe` whether the dashboard can be
opened. It then follows the live document:

- `src/dashboard.ts` is all that the frame knows about a dashboard. `src/live.ts` is that on the live document, and
  `demo/` has one that is made up, for the tests in `frame/`.
- `src/Frame.tsx` puts the shared parts together. What the other jobs build goes into its slots (`FrameProps`): the
  page itself, what is selected and its details, what can be inserted, the exports, and the data model.
- `src/Editor.tsx` joins the frame, the board and the document: what is selected, and what the menus and keys do to it.
- `src/widgets.ts` is the `BoardChanges` of the board on the live document. A drop, or a run of arrow keys, is one step of the
  same undo that the title and the pages have. A widget goes to its file with only the fields that changed.
- `src/Words.tsx` and `src/useWriting.ts` change a title or words where they stand. Each letter goes into the document,
  and all of them until the end are one step of undo. The widget grows with its words.
- `src/numbers.ts` works out what stands in braces in words, with `said` in `crates/dash-sentence` (`src/said.rs`): a value, a text that is
  chosen by a value, or the names that lead a list. The line of a chart (`words` of a widget with a sentence) is asked for as a words
  widget of its own that follows what the chart follows. The engine reads the same words for the AI, so both say the same.
- `src/adding.ts` is what is copied, and where new widgets go. The menus of it are in `src/Editor.tsx`, and a new kind
  of widget is a line in its `KINDS`, or in `kindsOf` if it has a sentence.
- `src/OnPage.tsx` shows on the page what waits for the person: outlines for new widgets, words before and after where
  they stand, and a chip on a widget with suggestions or comments.
- What the engine does for the person, such as Accept, Reject and Restore, is a step of undo as well: `asStep` in
  `src/live.ts` counts what arrives from the engine meanwhile as the person's own.
- `src/Metrics.tsx` joins `metrics/` to the page: the list under the pages, the panel on the right, Insert, the commands and
  what a drop does. A change goes to the engine through `editModel` in `src/live.ts`. It is an empty step in the same
  undo, which holds what the engine needs to take it back.
- `src/Versions.tsx` is the version history and the explorations, on `VersionActions` in `src/dashboard.ts`. The files and
  requests call an exploration a draft.
- `src/Widget.tsx` is what a widget shows, and `src/Content.tsx` the number, chart, table or filter in it.
  `src/SentenceBar.tsx` is the sentence on the toolbar, where each part has a menu.
- Pages, comments and suggestions show once `describe` answers with `drafts`, which says that the engine saves them.
- `src/carry.ts` puts back what was done while the engine was away. Where somebody else changed the same field
  meanwhile, theirs stays, and the page says so.

## The numbers of the page

`src/numbers.ts` is all that stands between the widgets and the metrics engine, which runs in the page (`crates/dash-page`).

- **The data comes once**, and again when the engine says that the model or one of its files changed. It comes from `GET /api/dashboard/data?path=<path>`: the JSON of `{ model, tables }`, where `model` is the
  `ModelView` of the model file and `tables` are `MetricTable`s. 404 says that there is no data, and any other error is a
  sentence that stands once at the top of the page. `stamp` says which files the answer is from: when it is not the one that the page hears of
  over the live connection, a file changed meanwhile, and the page asks once more. The engine answers it from the files of the model
  (`data.rs`). The tests in `live/numbers.spec.ts` answer it themselves, with the made-up shops of `alone/`.
- **The rows come as bytes,** in the form of `load` of the metrics engine, after the JSON that describes them (`data_of` in
  `requests.rs`, `loading.ts`). They go from the connection into the memory of the module, piece by piece, and are nowhere else in the page. As JSON, a
  table took ten times the memory. A table with an error among its dates, texts or yes and no still comes as JSON, as the bytes have no word for one.
- **A large CSV, TSV or Parquet file is read on all processors at once** (`scan_parts` of canvas-source), and gives what reading it from start to
  end gives. The columns become bytes side by side too.
- **Too much data is refused** by `data.rs`, before anything is sent, with the name of the largest table. The module can hold 4 GB. A browser that
  has less to give stops it earlier, and `memory.ts` in `crates/dash-page` says so.
- **From widget to number:** the sentence becomes a question, `clicks/` adds what is picked on the page, the engine answers,
  and `widgets/` draws the answer. A number is never worked out in the page itself.
- **One widget after the other.** After 12 ms of work the browser gets a turn, so the first widgets are drawn while the
  others are still asked, and a new pick starts over at once. On a page of twelve over a million rows, a click changed the first ones
  after about 0.02 seconds and the last after 0.09, in Chromium on Linux. An answer that is late by 0.15 seconds stands back.
- **Filters** go to `clicks/` as `chosen`: each widget that can follow them does, and any other has the small mark. A filter
  starts with the field `start` of its file. Two filters on one field are one. What the `ignores` of a widget's file names is
  `leaves` in its plan, also in a saved file.
- **Charts:** `chartPlan` in `numbers.ts` says what a chart asks, with a second question where it needs one: the totals of a cross-tab, or the months
  of the small line under a number. `widgets/src/chart.ts` turns the answer into categories and series, and `@canvas/design/charts` draws
  them in the page from a WebAssembly module of its own. The settings in the file are flat there (`chart.value.max`), and `nested` makes them what the shared code reads.
- **A click on a mark** comes back as the place of its category. `pickCategory` finds a row of the answer for it, and from there on it is a click on a
  row, as in a table. A widget that is not drawn from rows needs nothing else to take part.
- **Settings of a chart:** `canvas/src/ChartParts.tsx` says which charts are meant and writes what is chosen. The panel, the parts and the search are
  shared (`docs/CHARTS.md` in canvas-design). `LEAVE` names the settings that the sentence or the widget says already. A click on a part counts
  only in the one chart that is selected, so the first click still selects.
- **Colors:** `Numbers.colors` keeps the color of each value of a field for the whole dashboard, and a saved file has the same.
- **One widget large** (`canvas/src/Large.tsx`) lies over its page, which stays drawn below it and takes no press or key. It asks
  nothing of its own: it shows the same numbers, so a pick there is one on the page.
- **A page about one thing** has the field `about` in its file. Its thing is one more `chosen` for `clicks/`, held under the name
  `about`, and what came along from another page stands beside it (`along` in a `Reading`). A filter that both pages have takes over
  what came along for it. `Numbers.openPage` keeps the reading of the page that was left, and `goBack` puts it back.
  `canvas/src/OnePage.tsx` has the top of the page, the button and the menu entries, for the canvas, the saved file and `see.tsx`.
- **What a reader picks, sorts or opens is kept for each page** in memory, and never in the files.
- **When the module stops,** it starts again once, with the same data.
- **After a change to a metric here** the engine of the page takes the new model over the rows that it has (`take`), so no
  file is read again. When its tables are others, the page loads everything once more.
- **Files that somebody adds on the page** are found and turned into lines of the model by `adding.rs`. `sheet.rs` reads the published ranges
  of live workbooks. Nothing in a workbook is calculated here.
- `alone/` is the page without an engine: `pnpm -C canvas alone` makes one HTML file of it to try. `alone/model.ts` stands in for
  `model.rs` there.

## The HTML file

A page about one thing is asked in the file with more than its own filters. `withThings` in `numbers.ts` adds the field that it is
about, and all that can be picked on each page that opens it, through as many pages as can lead there. `crates/dash-totals` then
keeps totals for those as for any other filter of the page. In the address, `history.state` says how many pages were opened from
one another, so that the browser's Back leaves the last of them.

`canvas/file` is the page inside a saved file, and the screen before saving. `pnpm canvas` builds the page into
`canvas/dist/file.html`: one file with the styles, the script and the module of `crates/dash-totals` in it, compressed.

- **The canvas works everything out, and the file only shows it.** `Numbers.forFile` turns each widget into its plan: the
  question, the title and the looks, as JSON. The file has no sentences and no model of its own to read. `FromFile` is what
  the same `numbers.ts` takes there in place of the engine, so filters, clicks and tables run on the same code.
- **Whatever a widget asks has to be in `forFile` too,** as a question for `crates/dash-totals` to keep totals for. The days
  of This month and the like are worked out before, since they need the calendar.
- **`POST /api/dashboard/export/look`** says how large the file gets, what to point out and which columns can be ticked, and
  writes nothing. **`POST /api/dashboard/export`** writes `build/<name>.html` and answers with it (`export.rs`). What was looked
  at last stays in memory, so that saving does not work it out again. Both refuse when the data has changed since the page read it.
- **The totals of each page and the rows of each ticked table are elements of their own,** compressed and as base64. The page
  unpacks them all, and opens the totals of a page when somebody goes there.
- **It can reach no network.** Its content security policy allows only what is in the file.
- **A reader rearranges on the same board** (`arrangement.ts`), with fewer commands. The places are kept beside the pages of the file
  (`reader` in `content.ts`), which stay as they were, so a copy of a copy still says what the first file had.
- **A copy is the text of the file as it was opened,** with other content in it (`copies.ts`).
- **A copy comes back through `POST /api/dashboard/export/copy`** (`copies.rs`), with only what the page read in it: a name, a note and
  the places before and after. Each page gets one suggestion. The copy was in other hands, so a place that cannot be one is refused, and a
  widget that is elsewhere by now is left out.
- `live/export.spec.ts` saves real files, opens them from the disk, and does the same in the canvas and in the file: both must say
  the same after each step.

## The board

- **It knows places and not contents.** A widget is an id, a name, a place, a group and a lock, as in
  [FORMAT.md](FORMAT.md). What is in it comes from the page around the board, and a move draws none of it again.
- **`src/layout.ts` has every rule** of making room, swapping, resizing, lining up, Tidy and the narrow window, as
  functions from places to places. Mouse, keys and menus all use them.
- **A drag always starts from the page as it was before it.** So what made room goes back when the drag moves on, and
  nothing changes until the drop, which is one step to undo.
- **`BoardChanges` is all that it asks of the place where widgets are kept:** read, change several as one step, undo and
  redo. `Edits` does that in memory, for the made-up page, and `canvas/src/widgets.ts` does it on the live document.
- **A click is passed on.** The first one on a widget selects it. One in a widget that is selected already calls
  `onInside` with the part that was clicked, and the part gets the click itself as well.
- **`tools`, `moreTools` and `moreMenu`** are where the sentence, Comment and Ask AI go.

## Clicks

`clicks/` says what every widget shows after somebody clicked. It draws nothing, and needs only the questions of the
page, what the model says about its fields, and the metrics engine.

```ts
const page = pageOf(widgets, tiesOf(model, dates, isAlike), remembering(metrics));
let clicks = clickOn(page, NOTHING, 'quarters', row.mark); // Ctrl: a fifth argument, true
const shown = show(page, clicks); // for each widget its rows, what is picked, the path, and what it cannot follow
chipsOf(page, clicks); // the filters at the top of the page
clicks = back(clicks); // Escape. Also `remove` for an x, `close` for the path, and `clear`
```

- **A click is about a mark**, which is what a row stands for: a value for each field that divides the chart, and the
  opened bar that it is in. `show` gives each row its mark, and a mark goes back into `clickOn` as it is.
- **What is clicked is plain data of one reader.** It is never in the files of the dashboard.
- **The widget that was clicked keeps all of its rows**, and the others get the pick as filters of their question. Picks on
  two widgets hold together. Picks on one widget are one or the other.
- **An opened bar** asks for the finer level of the whole chart and takes its own rows out. With a filter on the bar, a
  share of the total would be one of that bar, next to bars with a share of everything. Only when the finer level is over the
  engine's 50,000 rows does it use a filter, and then the bar never stands beside the others.
- **A widget that cannot follow all of a pick follows none of it**, and says so in `loose`: its file says that it
  `ignores` them (`leavesOut` in `page.ts`), it has
  `no_link`, or the pick is `mixed`. That last one is several bars of a chart with two fields that are not all pairs of their
  values, such as January in the north and February in the south. The engine cannot move such a filter to last year.
- **Tests:** `pnpm test` has those without the engine. `pnpm test:clicks` builds the engine as WebAssembly, clicks at random
  and adds up every number again from the rows. `RUNS=1000 FROM=1` before the test says how much of it.

## From data to a widget

```
 sheet, CSV, Excel, JSON, Parquet ── data reading ─┐
                                                   ├─ metrics engine ── answers ─┬─ charts
 shop.model ── tables, links, metrics, calendar ───┘         ▲                   ├─ tables, numbers
                                                             │ questions         └─ rows
 shop-results.dash ── pages, widgets, sentences ── sentence ─┘
```

- **One question shape.** A widget's sentence, a `METRIC` formula in a cell and a workflow's step all become the same
  question: which metrics, by which fields, for which rows, in what order. Only the metrics engine answers one.
- **The same code in three places.** The metrics engine and the charts are pure Rust with no I/O. They run in the
  engine for Claude's look, and as WebAssembly in the page and in the HTML file, so that no two can differ.
- **Shared code lives in canvas-design:** metrics, model, data reading, charts, and the parts of the page that sheets
  can use. This repository has what is particular to dashboards.
