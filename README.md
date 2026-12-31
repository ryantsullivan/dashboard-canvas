# dashboard-canvas

Arrange dashboards with AI in a live canvas. dashboard-canvas is a plugin for Claude Code. You and the AI
work on the same dashboard at the same time: you in the browser, the AI through its tools. A dashboard is a
folder of small text files in your project.

It is for anyone who wants to put numbers on one page by hand, with help. It is not released yet.

![The canvas with a dashboard for made-up shops: big numbers, charts, a table and filters, with the pages on the left](assets/readme/canvas.png)

## Install

There is no release to install yet.

<!-- source-only -->

To try what is there, build it as "Develop" says. `pnpm -C canvas alone` makes `out/alone/index.html`, the page on made-up
shops with numbers, tables and filters that work.

<!-- /source-only -->

It needs Claude Code on 64-bit x86 Linux or Windows, and a browser, and it fetches nothing from the network when
it runs.

## Your first dashboard

1. Start Claude Code in your project and use the command:

   ```
   /dashboard-canvas:new Harbour shops
   ```

2. Claude Code makes the dashboard and gives you a link that starts with `http://127.0.0.1`. Open it in your browser.

3. Say what you want to know and which files have the numbers, such as "Are we on target, and which shop is behind? The numbers
   are in sales.csv and targets.csv". The AI makes a first draft of the whole page: numbers, charts, a table and filters. Then
   change what you like, or ask for more.

4. Choose Export, then HTML file, to share it. Anyone can open that file in a browser, without a connection.

To see every file in your project, choose All files at the top left. You can make a new dashboard there too.

## What it does

### Work with the AI on the same dashboards

You and the AI change the same page at the same time.

- **On a page that the AI builds, its changes show at once.** On your own pages they are suggestions. They show on the
  page where they would go: accept or reject each one there or under Review. The AI menu changes how its work arrives.
- **Your work stays.** The AI does not write over what you changed since it last looked.
- **The AI can look at its work.** It gets a picture of a page as you see it, with what is cut off or empty, and can pick in filters
  and tables to try them. Your own page stays as it is, and nothing is saved.
- **Undo the AI's last change** is in the AI menu, or press Alt+Z. It takes back all of the last request, and what you
  changed since stays.
- **A title that the AI wrote goes when you change what the widget is about.** The title then follows the widget. One that you wrote stays.
- **Undo of the AI's work takes its metrics back too,** except those that you changed or use somewhere by then. Metrics that a workbook
  or a slide reads are not noticed. The AI changes a metric that is there already only when you ask for that.

![A chart on a dashboard for made-up shops with a change that the AI suggests, and the buttons to accept or reject it](assets/readme/suggestion.png)

### Ask AI about anything

- **Ask on the page.** Select a widget and choose Ask AI, or write `@ai` in a comment. The AI answers there, and hears of it at once while Claude
  Code is open.
- **Only Ask AI and `@ai` reach the AI.** Other comments are for people, and are saved with the dashboard.

![A comment on a chart in which somebody asks which shop is furthest behind, with the answer of the AI under it](assets/readme/ask-ai.png)

### Start from a first draft

Say what you want to know and which files have the numbers. The AI makes the whole page from them.

- **A first draft is worked out on your files.** The AI writes how each number is calculated, and nothing is made until all of them
  work. The rules of the canvas choose the charts, titles and places. Check the numbers that matter: a calculation can work
  and still answer another question than yours. What was left out, and what your files cannot answer, stands at the end of the page.
- **The page opens with its answer.** A sentence at the top says what the numbers add up to, and a line under the title of each chart
  what it shows. Their numbers and names, and words such as “behind” and “ahead of”, follow the data and the filters. Read once whether
  the rest of the sentence still holds when your files have changed a lot.
- **A first draft reads CSV, TSV, JSON, Parquet and Excel files in the project.** It reads the ranges that a live workbook has published too. Databases and commands come later. From
  untidy files, such as names in two spellings or a list inside each row, the AI makes a tidy copy with a script beside it. After a change to your
  file, that script has to run again.
  A column that can mean two things, such as day or month first, stays text until you or the AI say which.

### Arrange the page

- **You can already arrange everything.** Drag, resize, group, copy and delete widgets, and add pages and comments. Insert
  adds words and headings, and numbers, charts, tables and filters.
- **A press on a group selects all of it.** Press once more to select one widget in it, such as one number of a first draft.
- **Words are changed where they stand.** Double-click them, or select the widget and press Enter. F2 changes its title.
  What stands in braces, such as `{Revenue}`, is worked out from your data.
- **Copies go to other pages and other dashboards.** Text copied from another program becomes a widget of its own.

![A selected chart on a dashboard, with handles at its corners and its toolbar under it](assets/readme/arrange.png)

### Charts and tables

- **It draws the charts that people use most:** columns, bars, lines, areas, stacks, columns with a line, pie, doughnut, waterfall,
  funnel, scatter, bubbles, bars with a target, before and after, dots, bars back to back, Pareto, range bars, steps, stacks in groups and histograms, besides cross-tabs and heat tables. Each can be drawn small, once for each shop or region, all on one scale: let
  a field go at the right edge of a chart. A big number divided by
  month has a small line under it. Others, such as a treemap or a map, show their name and say that they are not drawn yet.
- **Click a part of a selected chart to change it:** an axis, the values, the legend or the empty space around the bars. Its few
  settings open beside it, and Reset puts them back. The settings of a bar are in its right-click menu, with a callout and, in a
  waterfall, a subtotal. What a widget shows, and as which chart, you change in its toolbar.
- **Add a line or a callout** with Chart settings in the toolbar, such as the average, a target or the highest point. Each can have words
  of its own.
- **Show the change between two bars** with a right-click on one of them and Compare with. An arrow then has the percentage. Click what
  it says to see the difference or the growth for each year instead. A chart has room for three.
- **Search for any other setting** with Ctrl+K while a chart is selected: type “gridlines”, “reference line” or “axis minimum”.
  Several selected charts change together.
- **Give several charts one scale** so that their bars can be compared: select them with Shift, open Chart settings and switch on Same
  scale. It works for numbers of one kind, such as amounts of money, and follows the filters.
- **A histogram shows how a number is spread,** such as how many orders are from $0 to $50. The width of its bars suits the field by
  itself. To change it, press the field in the toolbar and choose Ranges. A click on a bar keeps the rows of that range. In any other
  chart, a number that you pick under By comes in ranges too.
- **A month that is not over is drawn as it is so far.** “Data to 17 Jun” under the chart says until when the data goes.
- **Amounts show the currency of your data model,** and a dollar sign while it names none. Set it in the data model, under Calendar and money. Nothing is converted.
- **Numbers in a table can have a color by a limit,** such as revenue below its target. Name the limit in your request, or right-click the
  table and choose Color by limit. The total has none, and neither has a number that the days still to come can put right, such as
  revenue at 99% of its target two days before the month ends. One at 82% has its color. The table says so.
- **A change of less than 1% has no color,** since it is neither good nor bad news. Its arrow stays.
- **A wide table scrolls sideways.** Its right edge fades while there is more. Rest the pointer on a cut name to read all of it.

![A selected chart with its chart settings open under it](assets/readme/chart.png)

### Filter with a click

- **Click a bar, a point or a slice to filter the page,** and click it again to open what is in it, such as the shops of a region. With Ctrl
  you pick one more. Escape goes back. The arrow keys read a chart, and Enter picks.
- **One widget can leave out a filter.** Right-click it, choose Follows, and take the tick off a filter or off Clicks. It has a small
  mark while something is picked that it does not follow.
- **Double-click a number, a chart or a table to see it as large as the page,** or press Open large in its toolbar or its right-click menu.
  The filters that change it stand above it, and its formulas below. A number shows its rows too. What you pick there is picked on
  the page as well. Back, Escape or the browser’s Back returns to the page. A double-click on a title still changes the title, and
  one on a name in a table or on a bar with something in it opens that.

![A dashboard on which one shop is picked in a chart, so that all the other numbers are about that shop](assets/readme/filter.png)

### A page about one thing

- **A page can be about one thing at a time,** such as one shop. Right-click the page in the list, choose About, and then Shop.
  Its top names the shop and has a menu to go to another one.
- **Right-click a row, a bar or a number to open the page about it,** such as Open Harbour. When one shop is picked, a button at the top
  of the page does the same. Filters and picks come along, but not what the shop has one of, such as its region. Back, Escape or
  the browser’s Back returns to where you were. An HTML file does this too. A
  median and other numbers that do not add up are kept there for each shop, and not for every mix of filters.

### Set up the data

- **The AI can set up the data model too.** Ask it to add a file, link tables, work out a field or build a hierarchy on a dashboard that is there.
  It tries all of it on your files first, tells you when rows find no match, and changes what is there only when you ask.
- **Data model, at the top, is the one place where the data is changed.** It shows your tables with the links between them. Add
  files there, make metrics, inputs and fields, and set the currency, and when the year and the week begin.
- **You can add data without the AI.** Choose Add data on the left or on the empty page, and pick a file of the project. A JSON file is added
  by the AI.
- **Link two tables by dragging a field onto the same field of the other.** It is checked against all rows at once: the line turns red when
  rows have no match, and the panel on the right says which. Files with a column of the same name are linked by themselves where the
  values fit. A link that would give two answers to one question is refused, and it says why.
- **A row can match several rows of another table,** such as a customer with two tags or an employee in two teams. When you link two fields
  that both repeat, choose Let a row match several. With a list that has each customer once, open its link and choose Divide Customers by Tags too.
  A sale then counts under each tag of its customer, and once in the total. The chart or table says “Parts overlap, so they do not add up to
  the total” when that happens, and never adds such parts up itself. Fields over such a link divide and filter your numbers. They cannot stand
  in a field that is worked out for each row.
- **Tables stand where you drag them,** on your computer only. Arrange tables in the right-click menu puts them back. A table is called as
  in the model file, and cannot be renamed here.
- **Put fields into a hierarchy,** such as Region, City and Shop. In the data model, press + beside Hierarchies, pick the fields, and drag
  them from broad to fine. Give it a name, such as Places. Then put the whole hierarchy on a page, a chart or a table in one go: it shows the
  first level, and a second click on a bar or a row opens the next one. Dates need none, since they go from year to day by themselves.
- **A field opens one thing only,** so two hierarchies cannot lead from Region to different fields. The panel says so when you try.
- **A question under Fields** means that a column can be read in two ways, such as 03/04/2026 or 1,250. Press it, and choose what it holds.
  You can change your answer in the panel of the field.
- **You can make fields of your own.** In the data model, press New field under a table, and pick the field to begin with. It can be a sum of others, days
  between two dates, minutes or the hour of a clock time, or groups such as Up to 7 and Over 7. Your files stay as they are. A new
  name for such a field goes into your widgets, and a field that something uses cannot be deleted.
- **A field with a warning sign** cannot be worked out. Press it to see why. Numbers that do not need it go on.
- **A live workbook gives the ranges that it has published,** as they were then. Publish a range again after a change in the workbook.

![The data model with the tables of the shops, the links between them and the list of metrics on the left](assets/readme/model.png)

### Build your metrics

- **Your metrics are on the left, under the pages.** Press one to put it on the page, drag it to a place or into a widget, or choose it under
  Insert. The small button beside it opens it in the data model, where menus change it. The number there is for all dates and
  without filters, so it can differ from the one on the page.
- **Metrics are building blocks.** In the data model, choose Combine with another, or drop one metric on another: revenue divided by orders
  is a new metric, and you can combine that again. Each says what it is built from and where it is used, and a change to one reaches all
  that are built from it.
- **Averages per customer** come from the same place. Choose Average per between a metric and a field, such as revenue and customer, or choose
  Average per under the name of a number in the toolbar of a widget. The middle one, the largest and the smallest work too, and so does
  any other field. Somebody without a single row is not in the average.
- **Count only some of your customers,** such as those with more than one order. Make a metric from the field Customer, choose Add, then Only
  where, and pick a metric.
- **A new name goes everywhere.** Every widget in every dashboard on the same metrics follows, and undo takes that back too. An earlier
  version keeps the old name when you restore it.
- **A metric in use cannot be deleted,** and neither can its data. Take it out of the widgets and metrics that use it first.
- **Mark a metric as verified** once you checked it. The mark has the name from your Git settings and the day, and everybody sees it. It goes when the metric
  changes, or anything that it is built from. The AI cannot give a mark. New rows in a file do not take it away.

### Try a what if

- **You can ask what if.** In the data model, press + beside What if on the left, and make a number to move, such as a price rise. Use it in a metric, and
  drag it onto the page as a slider or a number box. The numbers follow while you move it. What you pick is only yours, and is never saved.
- **Scenarios stand side by side.** Give a name to some values, such as Bold, and divide a table by Scenario. While you move something
  yourself, it has a row for that too.
- **Reach a target** on a number finds the value that gets there, such as the price rise for 2 million in revenue. It says so when none
  does.

![A slider for a price rise beside the revenue that follows it](assets/readme/what-if.png)

### Export

Choose Export, then HTML file. Anyone can open that file in a browser, without a connection.

- **An HTML file keeps the pages, filters and clicks.** It shows the numbers of the moment when you saved it, and does not follow
  your data. It is about 1.8 MB plus the data.
- **An HTML file has totals in place of rows.** Whoever has it can read everything in it, so the screen before saving says what to look
  at, such as columns with names of people. Totals of very detailed pages can come to the same as the rows, and it says that too.
- **Rows go into an HTML file only when you tick them.** A right-click on a number there then offers Show rows.
- **An HTML file opens widgets large too,** with a double-click or the button that shows in the corner of a widget. The Back
  button of the browser works there. It has no formulas, and shows rows only where you ticked them.
- **Readers can move and resize the widgets of an HTML file,** and save a copy that says so. It needs a window that is not narrow. They
  cannot delete or add anything. Turn it off with “Readers can rearrange it” before you save.
- **A reader’s copy comes back as suggestions.** In the canvas, open the menu beside Review and choose Take in a changed copy. A widget that
  somebody moved here since stays where it is. Under Review, “Show it this way” shows the page as the reader had it before you accept anything.

![The screen before an HTML file is saved, which says what will be in it](assets/readme/export.png)

### Undo, versions and explorations

- **Undo takes back every answer too.** After Accept, Reject or Restore, Ctrl Z brings back what was there.
- **Version history is in the View menu.** Keep a version by name. Choose one to see the dashboard as it was, with what
  changed since marked, and press Restore to go back to it.
- **Explorations are in the View menu too.** An exploration is a copy to try something on. Use this puts what you changed
  in it into the dashboard.

### Light and dark

The canvas follows your system, or the theme that you choose under View.

![The same dashboard in the dark theme](assets/readme/dark.png)

## Commands

| Command                 | What it does                           |
| ----------------------- | -------------------------------------- |
| `/dashboard-canvas:new` | Makes a dashboard and gives you a link |

### Keys

Press Ctrl K for the command menu, which finds every action. Ctrl / lists all the keyboard shortcuts.

| Key                  | What it does                                 |
| -------------------- | -------------------------------------------- |
| Ctrl K               | Opens the command menu                       |
| Ctrl Z, Ctrl Shift Z | Undo and redo                                |
| Alt Z                | Undoes the AI's last change                  |
| Alt M                | Comments on what you selected                |
| Alt A                | Asks AI about what you selected              |
| Tab                  | Goes to the next widget                      |
| Enter                | Edits a widget, or goes into a group         |
| F2                   | Changes the title of a widget                |
| Arrow keys           | Move a widget, and with Ctrl change its size |
| Ctrl D               | Copies a widget                              |

## Where a dashboard is kept

| File                         | What it holds                          |
| ---------------------------- | -------------------------------------- |
| `<name>.dash/dashboard.json` | The title                              |
| `<name>.dash/pages/`         | A file for each page                   |
| `<name>.dash/widgets/`       | A file for each widget, with its place |
| `<name>.dash/comments/`      | A file for each comment thread         |
| `<name>.dash/versions/`      | A file for each version you kept       |
| `<name>.dash/drafts/`        | A folder for each exploration          |
| `<name>.dash/suggestions/`   | A file for each open suggestion        |
| `<name>.model`               | How each number is calculated          |
| `build/<name>.html`          | The last HTML file that you saved      |

## Good to know

- **In an HTML file, some numbers cannot be moved.** Something that changes each row before the sum, and medians, need the
  rows. The widget says so there.
- **A median in an HTML file cannot follow every pick.** The same goes for percentiles, counts of different things, averages per customer, stages, and tags where a row can have several. A number that is not in
  the file says so. Readers cannot change its
  numbers.
- **Large files take a moment.** The page says that it is loading the data. A file of a million rows takes about a second, and more on a
  slow computer. For many millions of rows, Parquet opens faster than CSV.
- **A dashboard holds about 40 million rows of five columns,** or fewer rows with more columns. The browser needs memory for all of them, so
  a small computer holds less. Above that, the page says that the data is too large.
- **In a first draft, two groups side by side do not follow a click**, such as the north and the south beside each other. A click on a row of one
  of them would leave the other without a number. Filters still count, and you can change it for each widget.
- **The AI needs Chrome, Chromium or Edge on your computer to look at a page.** Without one it checks the numbers only, and says so.
- **The AI can take back its last 100 requests**, until Claude Code closes.
- **What you do while the canvas is stopped is kept in the open page.** It is saved once Claude Code opens the dashboard
  again. Leave the page open until then.
- **The format can change until the first release.** Do not keep work in it that you need.
- **Only your computer can open the link.** It holds a key of its own, so share the files and not the link.

## When something is wrong

**Some widgets say that they wait for a table.** The line at the top of the page says what is wrong with its data, such as a file that is gone.
Put it back, and the numbers return by themselves. All other widgets go on. A filter that cannot be read also stops the numbers that it
would change. When a file is gone for good, ask the AI to take it out of the data.

**The page shows a line at its top and no numbers.** None of its data can be read, and the line says why. The data model opens once a file is there.

**The page says the canvas has stopped, or the link does not open.** The canvas stops with Claude Code. Start it again and ask it to open the dashboard.

**The AI does not answer a comment.** Check that you chose Ask AI. If the page says that it is not listening,
write anything in Claude Code, and it hears of the comment then.

<!-- source-only -->

## Develop

You need [Rust](https://rustup.rs), Node 22.18 or newer, pnpm 10, and a C compiler such as `gcc`, which Rust links
with.

```sh
gh repo clone ryantsullivan/dashboard-canvas
cd dashboard-canvas
rustup target add x86_64-unknown-linux-musl wasm32-unknown-unknown
pnpm install
pnpm plugin
claude --plugin-dir out/plugin
```

To test:

```sh
cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
pnpm check
cargo build && pnpm canvas && pnpm test:live
```

Set `PW_CHROMIUM_PATH` to use a Chromium that is already installed. The parts of this file between `source-only`
marks are left out of the plugin people install.

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): how the parts fit
- [`docs/FORMAT.md`](docs/FORMAT.md): the files of a dashboard
- [`docs/DECISIONS.md`](docs/DECISIONS.md): defaults chosen along the way

<!-- /source-only -->

## License

[MIT](LICENSE). The fonts, icons and libraries it includes keep their own licenses, listed in
[THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).
