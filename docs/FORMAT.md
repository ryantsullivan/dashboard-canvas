# The files of a dashboard

A dashboard is a folder of small text files whose name ends in `.dash`. The files are the source: the page, Claude's
tools, an editor and Git all change the same ones.

```
reports/harbour-shops.dash/
  dashboard.json         title, model and look. It makes the folder a dashboard
  pages/<id>.json        one file per page
  widgets/<id>.json      one file per widget, with its page and its place there
  comments/<id>.json     one file per comment thread
  suggestions/<id>.json  changes that wait to be accepted or rejected
  versions/<id>.json     earlier versions that somebody kept
  drafts/<id>.dash/      copies to try something on, each a dashboard of its own
```

[`examples/harbour-shops.dash`](../examples/harbour-shops.dash) uses each of them but a version and a draft.

The format is `dashboard.v0` until the first release. Until then it can change freely, and nothing old is converted.

## A widget

`widgets/revenue-by-month.json`

```json
{
  "page": "overview",
  "place": { "x": 0, "y": 12, "w": 32, "h": 20 },
  "type": "data",
  "title": "Against target",
  "sentence": "Show Against target by Month as bars above and below for all shops",
  "chart": {
    "labels": {
      "show": "ends"
    },
    "marks": {
      "best": "callout highest \"{month}: {value}\"",
      "window": "callout at Month = 2026-04 \"New window display\""
    }
  }
}
```

| Field      | What it holds                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------ |
| `page`     | The id of its page                                                                                                       |
| `place`    | Where it is on the page, see below                                                                                       |
| `type`     | `data` (a chart, a number or a table: the sentence says which), `filter` or `words`                                      |
| `sentence` | The one line that says what it shows. Dragging, menus and Claude all change this line                                    |
| `words`    | The text of a `words` widget, or one line under the title of a `data` widget. For what stands in braces, see below       |
| `look`     | `answer` for a `words` widget that a page opens with. Its first line is large                                            |
| `start`    | What a `filter` widget starts with, see below                                                                            |
| `ignores`  | What a `data` or `words` widget does not follow, see below                                                               |
| `title`    | Its title, when somebody wrote one. Without it, the title comes from the sentence                                        |
| `aiTitle`  | The title as the AI wrote it. While `title` is the same, it goes when somebody changes the metrics, fields or conditions |
| `chart`    | The settings of its chart, in the format that all canvases share, see below                                              |
| `group`    | An id that the widgets of one group share. Nothing else is stored about a group                                          |
| `locked`   | `true` when it is not to be moved or resized                                                                             |

Only `page`, `place` and `type` are always there.

### Words that follow the data

| In braces                             | What the page shows                                                                                        |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `{gap}`                               | The value of a metric, by its name or its label, or of a formula                                           |
| `{IF(gap < 0, "behind", "ahead of")}` | One of these texts. An `IF` can stand within an `IF`, and both ways are texts                              |
| `{LOWEST(Shops[Shop], gap)}`          | The name with the lowest value, and with `HIGHEST` the one with the highest. What has no value is left out |
| `{HIGHEST(Shops[Shop], revenue, 3)}`  | One to five names. When the next one is just as high, “others” stands at the end                           |

They follow the filters of the page like a number, and those that `ignores` names are left out. The words of a `data`
widget follow what the widget follows, but not the conditions in its sentence. In the words of a `data` widget and in an
`answer`, one value that is missing replaces the whole text by a line that says so, since half a sentence can say
something wrong. So does a `HIGHEST` in the words of a `data` widget while there is only one to choose from. A text within
the braces has no braces of its own.

### The chart

`chart` belongs to the chart format in canvas-design, which sheets, slides and dashboards share. That format says what a
chart can be set to, its callouts and lines included, and this one only makes room for it. **The names are in
`docs/CHARTS.md` there**, and can still change until the first release. What this format promises:

- What `chart` holds is kept as it is, whether or not this version knows it. A new kind of chart, a new mark or a new
  setting changes neither this format nor the code that reads and saves it.
- It has only what differs from the default, and a new chart has none. What the sentence says already, such as the
  fields and the kind of chart, is not said again. So `sort`, `top` and `category.group` are not used: see
  [SENTENCE.md](SENTENCE.md#the-charts).
- When a chart changes its kind, settings that the new kind does not use stay, so changing back loses nothing.
- What this version cannot draw is said on the widget, and nothing else is drawn in its place.

**Colors by a limit** are `shade.rules` of a table, a line each, with `shade.by` as `rules`:

```json
"shade": { "by": "rules", "rules": ["Revenue below Target danger", "Margin above 0.35 success"] }
```

- A rule is a column, `below` or `above`, a limit and a color. The limit is a number, where `0.35` and `35%` are the same,
  or the name of another column in the same row. Without a column, the rule is about all numbers.
- A name of more than one word is in quotes. The color is `danger`, `warning`, `success` or `accent` of the kit, or `#rrggbb`.
- The first rule that holds counts. A blank or an error has no color, and neither has the total.
- A period that is not over has no color when its number still grows with every day, such as revenue. Neither has a number beside
  a target that is about other days. Both have one all the same when they are beyond the limit whatever the missing days bring,
  counting each of those for two. The table says under it when a color is left out. A rate, such as a margin, has its color all the same.
- Rules without `shade.by` count too. With another `shade.by` they do not.
- When a metric gets a new name, its rules follow. A rule that cannot be read is said under the table and kept.

The AI's tools set `chart` as well. Only the settings that a call names change, and `null` clears one.

### The start of a filter

`start` is what a filter has when the page opens. Without it, nothing is filtered. What a reader picks is never saved.

| The filter          | What `start` holds                                                                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Menu, buttons, list | A list of values as an answer of the metrics engine gives them: `["Harbor"]`, or `[{ "name": "2026", "from": "2026-01-01", "to": "2026-12-31" }]` for a year |
| Slider              | `{ "from": 10, "to": 50 }`                                                                                                                                   |
| Search box          | The text                                                                                                                                                     |
| Dates               | `{ "last": 28 }`, `{ "this": "month" }`, `{ "before": "year" }` or `{ "from": "2026-01-01", "to": "2026-03-31" }`                                            |

A year that is written here stays that year: the first form does not move on in January, and the form for dates does.

### A widget that moves an input

`"type": "filter"` with `"sentence": "Set Price rise as a slider"` moves an input of the model, for all widgets that go by
it. It has no `start`: the model file says where an input begins, in its line `input price_rise = 0 from -0.2 to 0.5 step 0.01`.
What a reader moves it to is never saved. A scenario is a line of the model file too, and `by Inputs[Scenario]` in a
sentence puts them side by side.

### What a widget ignores

`"ignores": ["Shops[Region]"]` is a list of fields. The widget follows neither a filter over such a field nor a click on
one, wherever it is picked. The same shop or date in another table is the same field, and `Calendar[Date]` stands for a
date range over the calendar. `clicks` in the list leaves out all that is clicked in other widgets, and filters go on
counting. Without the list, a widget follows all that it can. Such a widget has a small mark while something is picked that
it does not follow.

The words of a sentence are in [SENTENCE.md](SENTENCE.md). The files hold it as text and do not look into it.

### Place

A page has 48 columns over its whole width, and rows of 16 pixels that go down without end.

- `x` and `y` are the left and the top edge, counted from 0. `w` and `h` are the size. All four count columns and rows.
- On the grid they are whole numbers. The gap between widgets is drawn inside their places, so two that touch have
  `x + w` of the one equal to `x` of the other.
- `"free": true` is a widget placed freely. Its numbers can have two decimals, and it lies over those on the grid.
  Of two free ones, the one with the higher `layer` is in front. Without a `layer` it is 0.
- `x` is at least 0, `x + w` at most 48, `y` at least 0, and `w` and `h` at least 4. A place outside of that is
  reported, and it is kept until somebody moves the widget.
- What a narrow window shows is worked out and never saved. Reading order is by `y`, then `x`, then the id.

## A page

`pages/overview.json`: `{ "title": "Overview", "order": 1 }`

Pages stand by `order`, any number, and those with the same one by their ids. A page without an `order` comes last. To
put a page between two others, give it a number between theirs, so only one file changes. When a page is deleted, its
widgets go too. A widget whose page is not there is reported and kept.

`pages/one-shop.json`: `{ "title": "One shop", "about": "Shops[Shop]", "order": 2 }`

`about` is a field with its table, and makes it a page about one thing at a time. All its widgets show only that one shop, but
for those that have the field in `ignores`. Which shop is what a reader picks, so it is never in the files, and neither is what
came along from the page that it was opened from. Without anything picked, it is the first shop that has a row.

## `dashboard.json`

| Field    | What it holds                                                                                      |
| -------- | -------------------------------------------------------------------------------------------------- |
| `format` | `dashboard.v0`. A folder with another format is neither opened nor written to                      |
| `title`  | The title, as people see it                                                                        |
| `model`  | The path of the model with its metrics, from the root of the project, such as `shop.model`         |
| `look`   | Settings of the look of the whole dashboard, each by its name, such as `kit`                       |
| `mode`   | How Claude's changes arrive: `auto` (the default), `suggest` or `direct`, as in the other canvases |
| `state`  | `draft` (the default), `review` or `approved`, as in the other canvases                            |

The model is a file of its own beside the dashboard, in the format of `docs/MODEL.md` in canvas-design. Other dashboards and
sheets can use the same one. A first draft makes `shop.model` for `shop.dash`, unless it is told to use another. It adds
lines, and changes or removes only those that it added itself. People change its metrics on the page, and Claude with
`change_metrics` and `change_model`.

## Rules for every file

- An id is the name of a file without its ending: lowercase letters, digits and hyphens, starting with a letter or a
  digit, at most 64 characters, and no name that Windows keeps for itself, such as `con`. It never changes. A new
  one made in the page has a random part, so that two people never pick the same.
- Fields that this version does not know are kept, and so are files.
- Numbers, `true` and `false` are written as JSON has them. A whole number has no `.0`.
- Each field is on a line of its own, and so is each entry of `chart`, of `look` and of a list of objects. So two
  changes in different places merge in Git.
- A file is written only when something in it changed.
- A file that cannot be read is reported, and is never written over or removed. The rest still opens. Only
  `dashboard.json` has to be there and be readable.

## The live document

One Yjs document per open dashboard, at `/ws?doc=dashboard:<path>`. It has a root map for each kind of file:

| Root map      | Key                         | Value                               |
| ------------- | --------------------------- | ----------------------------------- |
| `dashboard`   | a field of `dashboard.json` | its value                           |
| `pages`       | the id of a page            | a `Y.Map` with a key for each field |
| `widgets`     | the id of a widget          | the same                            |
| `comments`    | the id of a thread          | the same                            |
| `suggestions` | the id of a suggestion      | the same                            |

- **Values are plain JSON**, set as a whole: `widgets.get(id).set('place', { x: 0, y: 12, w: 32, h: 20 })`.
- **What is inside `chart` and `look` has a key for each entry**, with a dot: `look.kit`, `chart.sort`, and in `chart` one
  step deeper too: `chart.labels.show`, `chart.marks.best`. So two people who change different ones both keep theirs, and
  nobody has to make an inner map first. A name with a dot in it keeps what it is in whole.
- **The comments of a thread** are the same, by their ids: `comments.c-1`. The value has no `id`, as the key says it.
- **A new widget** is a new `Y.Map` with its fields. **Several at once** are one step when they are written in one
  `doc.transact`. To hear which changed, use `observeDeep` on the root map: `event.path[0]` is the id.
- `null` is a value. To take a field away, delete its key.
- Undo in the page: a `Y.UndoManager` over the root maps `dashboard`, `pages` and `widgets`.
- A change is in the files about half a second later. A change to a file is in the document right after, field by field. When
  a field was changed in both at the same moment, the file wins.
- An entry whose id cannot be the name of a file is not saved, and `describe` says so.

## Comments

The threads of `canvas-talk`, the same as in the other canvases. `anchor` says what a thread is about:
`{ "page": "overview" }`, or `{ "widget": "revenue-by-month" }`, and with a point of it
`{ "widget": "revenue-by-month", "point": { "Month": "2026-04" } }`. A point is named by its values and never by its position.

### What Claude knows of them

The engine's own client has in its awareness
`{ claude: { status, page?, widget? } | null, hears, seen, undo, data }`: what Claude is at, whether it gets a question at once, the
ids of the threads whose last question it has read, how many of its changes can be taken back, and a text
that is another one once the model or one of its files changed. A page then asks for the data again.
`POST /api/dashboard/claude/undo` with `{ path }` takes back the last one, and answers `{ undone, kept }`. `kept` says that
some of it stays, since somebody else changed it after Claude or still uses it.

This reaches the model file as well. The lines that the change wrote there go or get their old text back, except one that somebody
changed since, and one that a metric, a widget or an open suggestion on the same model still needs. A model that is left empty, and
that no dashboard names, is deleted. Rejecting or withdrawing a suggestion takes back what came into the model with it. The engine
remembers this only while it runs, and it cannot see what a workbook or a slide reads from the model.

## Suggestions

`suggestions/clearer-title.json`

```json
{
  "author": { "kind": "claude", "name": "AI" },
  "createdAt": "2026-07-02T09:05:00Z",
  "reason": "The title says what happened",
  "changes": [
    {
      "part": "widgets/revenue-by-month",
      "field": "title",
      "before": "Against target",
      "after": "The gap to target closed in June"
    }
  ]
}
```

- `part` is `dashboard`, `pages/<id>` or `widgets/<id>`. `field` is a key as the live document has it, such as
  `chart.marks.best`. Without a `field` the change is about the whole part: only `after` for a new one, only `before` for one
  that goes.
- Each change can be accepted or rejected alone. A new widget brings the new page that it is on with it.
- A change is `open` while the dashboard still has what `before` says, `done` when it has what `after` says already, and
  `stale` when somebody changed that place since. A stale one can only be rejected.
- The file goes once every change in it is settled. Changes of one request share a `batch`.

## Drafts and earlier versions

- **A draft**, which the page calls an exploration, is a copy inside the folder of its dashboard, and opens like any other. `start.json` in it has what the
  dashboard was when the draft was made. Using the draft puts only what changed in it into the dashboard, so what others did to
  the dashboard meanwhile stays. Where both changed one field, the draft wins, and the answer names the place. The
  draft stays, and starts anew from what it is now. The page deletes it with `POST home/delete` once no page shows it, and
  it can come back from the deleted files.
- **A version** holds the pages, widgets and fields of the dashboard at one moment: `name`, `createdAt`, and `parts`, by
  the names that `part` has above. Comments and suggestions are not in it.
- Versions that somebody keeps by name are in `versions/`, and Git has them. The engine also keeps one by itself before
  a change is saved, when the last one is more than ten minutes old, and before an earlier version or a draft is put in place. Those are in `.canvas-engine/`, which Git
  leaves out, at most 50 for a dashboard.
- Going back changes the live document, so everybody sees it. Undo takes it back, and so does going back once more.

## Requests

All under `/api/dashboard/`. An error is a plain sentence for the person: 404 when the dashboard or the version is not here,
and 409 when it cannot be done now.

| Request                   | Body or query                                                        | Answer                                                                                                     |
| ------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `GET describe`            | `path`                                                               | `{ path, title, person, problems, drafts, draftOf, suggestions }`                                          |
| `GET data`                | `path`                                                               | `{ model, tables }`, for the metrics engine in the page, see below                                         |
| `POST model`              | `{ path, edits }` or `{ path, back }`                                | `{ back, moved, leftBehind, model, data, rows }`, see below                                                |
| `POST model/verify`       | `{ path, metric, on? }`                                              | As `POST model`. `on` is the day, and without it the mark goes                                             |
| `GET data/files`          | `path`                                                               | `{ files: [{ from, file, part?, problem? }] }`, without those that the model has                           |
| `POST data/add`           | `{ path, files }`, each a `from`                                     | As `POST model`, and `notes` for the person                                                                |
| `POST suggestions/settle` | `{ path, id, accept, changes? }`                                     | `{ settled, refused }`. `changes` are numbers from 0, and all of them without it                           |
| `POST export/copy`        | `{ path, name, note, moves }`, each move `{ widget, before, after }` | `{ suggested, had, moved, gone }`: how many widgets are suggested, here already, moved here since, or gone |
| `GET versions`            | `path`                                                               | `{ versions: [{ id, name, createdAt, kept }] }`, the newest first                                          |
| `GET version`             | `path`, `id`                                                         | The version, to show before it is put in place                                                             |
| `POST versions/keep`      | `{ path, name }`                                                     | `{ id }`                                                                                                   |
| `POST versions/restore`   | `{ path, id }`                                                       | `{ before }`: the id of the version that undoes it                                                         |
| `POST drafts/begin`       | `{ path, name }`                                                     | `{ path }` of the draft                                                                                    |
| `POST drafts/use`         | `{ path }` of the draft                                              | `{ path, before, both }`: the dashboard, the version that undoes it, and what both changed                 |

`GET data` has the model as `ModelView` and its tables as `MetricTable`, both from `@canvas/design`: each column is a list of
values, with days as `2026-06-30`, `null` for a blank and `{ error }` for a value that is an error in the file. It is 404 when
the dashboard has no model or its file is not here, and 409 with the reason when the model or none of its tables can be read. The engine
keeps each table until its file has another size or time. `stamp` is the same text as `data` in what the page hears of Claude, from
before the files were read. When the page hears another one, what it has is old.
When some of the tables cannot be read, the others are there, and `missing` has `{ name, says }` for each of those. Only the widgets that need one wait:
through a metric, a link, a date, or a filter of the page that reaches them through it. The metrics engine says which these are. A saved HTML file
has the same widgets waiting.
A column whose texts can mean two things is text and has a `doubt`: why, in the words of whoever read the file. A `column` line in the model settles it.

`POST model` changes the metrics of the dashboard's model, all of the `edits` or none. They are `ModelEdit`s from `@canvas/design`:
`add`, `set` and `remove` a line, and `rename` a metric or a worked out field (`Sales[Size]`, to a name without its table). The answer has the model as it is then, `data` as the page hears it from
the engine, and in `moved` the metrics whose numbers can be different. `rows` says that the tables are others, so that `GET data` has to
be asked again. A table or a worked out field that something needs is not removed.

- **Undo:** `back` is for the engine alone. Sent in place of `edits`, it takes the change back, and that answer has the `back` that does it
  again. It is refused when somebody changed one of the same lines since.
- **A metric or a field with another name or label** is written again in the sentences, the words, `ignores` and `chart.cells` of every widget, in each
  dashboard and draft on the same model. `leftBehind` has the dashboards where that did not work. Kept versions and open suggestions
  keep the old name.

`POST model/verify` is for a person who pressed the button. The engine fills in the name, `edits` with a mark are refused, and no tool of
Claude reaches it.

`POST data/add` adds a line `table` for each file, and links it to each table that has a column of the same name, when the values there stand
once and at least nine in ten of the others are among them. A dashboard without a model gets `shop.model` beside it. `from` is
`data/shops.xlsx!Shops` for a sheet, and `shops.sheet!sales` for the range `sales` that a live workbook has published
(`shops.sheet/publish/sales.json`, in the format `sheet-range.v1` of sheet-canvas).
A table can also come from a step of a flow, by the name it has in `flow.sql`, as in `weekly.flow!clean_orders`, or from a query of the
model, `query weekly_orders`. Both run elsewhere. Without a result, `GET data` says that the table has no data yet and what to check. A
result whose rows and note don't belong together is read again, and is an error when that lasts. Nothing says that a result is up to
date. `docs/MODEL.md` in canvas-design says where results are.

A link of the model is `link Sales[Shop] -> Shops[Shop]`, from many rows to one, or `link Tags[Customer] <-> Customers[Customer]`, where a row
of either table can match several of the other. `ModelView` has `both: true` for the second. Numbers by a field over it come with the note
`overlap` when some row counts under more than one value. `docs/METRICS.md` in canvas-design has the rules.

`person` is the name in the person's Git settings, for the comments they write. `drafts` is always there, as a list of
`{ path, title }`. `suggestions` in `describe` gives for each open suggestion how each of its changes stands: `open`, `done` or `stale`. A
draft that is not wanted is deleted like any file, with `POST home/delete`.
