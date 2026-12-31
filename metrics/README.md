# Metrics from menus

A metric without typing: something to begin with, and one line for each step that changes it, where every word opens a
menu. The line of the language stands under it, and each follows the other. Beside that is the list of metrics and
fields for the left side, and the picture of the tables with their links.

```
pnpm -C metrics engine   once, builds the metrics engine
pnpm -C metrics demo     a made-up page; ?show=read is for reading only
pnpm test:metrics        builds the engine too, and drives the page in a browser
```

## The parts

| Part                                     | What it is                                                                                                                                                                      |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Metric`                                 | The panel of one metric: its number now, its words, how it looks, its line, and what is made of it                                                                              |
| `DataList`                               | Metrics, inputs, and the fields of each table. In the data model a press opens one. Beside a page (`isForPage`) it only finds and places                                        |
| `Combine`                                | Two metrics and what to do with them, or one and the field that it is averaged over, which makes a third. It opens from the list, from a metric, and by dropping one on another |
| `Field`                                  | The panel of a field that the model works out for each row: its name, what it holds, its words as menus, its line. `fieldKeyOf` gives the key of its line                       |
| `Data`                                   | The panel of all of the data: questions about doubtful columns, the calendar and the currency. `AddData` is the button for a file                                               |
| `HierarchyPanel`                         | The levels of a hierarchy, dragged into order. `src/levels.ts` has the rules. It takes fields of the list and of the picture (`src/drags.ts`)                                   |
| `WhatIf`                                 | `src/WhatIf.tsx` has the panels of an input and of a scenario. The list has both under What if                                                                                  |
| `Picture`                                | The tables as cards and a line for each link. A field that is dragged onto another table links the two. `NoTables` stands there without data                                    |
| `TablePanel`, `ColumnPanel`, `LinkPanel` | What opens on the right for a table, a field of a file, and a link. `src/links.ts` has the rules for links and where the cards stand                                            |
| `About`                                  | What both ask the metrics engine. It says which fields fit, what is wrong, and which values there are                                                                           |

## Connecting them to the page

1. **`canvas/`** gets `"@dashboard-canvas/metrics": "workspace:*"` and imports `@dashboard-canvas/metrics/styles.css`.
2. **`new About(engine, view, tables)`** is made again whenever the model or the rows change. `engine` is the `PageMetrics`
   of `crates/dash-page` and has the model and the rows already. `view` is the `ModelView`. `tables` are the
   names and kinds of the columns, because the view does not have them. A `doubt` on a column makes it a question.
3. **`DataList`** goes in the left `Rail`, under the pages. `onPlace` puts a metric or a field on the page. For a drop, the page
   asks `isDragged(e.dataTransfer)` while it is over it, and `draggedIn(e.dataTransfer)` at the end. `talk` gives the
   entries to comment and to ask the AI, from the frame, for the right-click menu.
4. **Insert** offers the same without dragging: `placeSections(about, onPlace)` has every metric and field, and `Finder` or
   `FinderButton` shows them as a list with a search field. In the list on the left, the right-click menu has “Add to the page”,
   which Shift+F10 opens too.
5. **`Metric`** goes in the `SidePanel` on the right. `open` is the key of its line. What stands inside it, such as Ask AI, comes last.
6. **`onEdit`** gets `ModelEdit`s, all or none, for the model file. The frame keeps undo. When an edit is refused, let
   the promise fail with an `Error`: its message shows beside the line, and what was chosen stays.
7. **After a rename** the sentences of widgets have to be written again, since they hold names and labels (`docs/SENTENCE.md`).
   In the canvas, the engine does it (`crates/dashboard-canvas/src/model.rs`).
8. **`usedOn`** says which widgets show a metric. The panel lists them under “Used in”, and the list then does not delete it.
9. **`FinderAt`** is the same finder at a place on the page, for a command that has no button.
10. **`Field`** goes there too, for a key that begins with `field `. The list gives `onOpen` a second argument for one that was just made.
    `new About` takes the kinds of worked out fields last, from `sentences.list()`.
11. **`Data`** goes in the same `SidePanel`. `onData` of the list and of the picture opens it.
12. **`Picture`** takes the place of the page. `files` lists what can be added and adds one. `new About` takes what `engine.model` said of the
    links last, which is how the picture knows the rows without a match. Panels are found by their key: `table …` is the key of the
    line, `columnKeyOf` and `linkKeyOf` make the others, and `linkInKey` says whether one is a link. A link that is not saved yet has a key too.
13. **`onVerify`** marks a metric for the person who pressed. It has a request of its own, so that no list of edits can hold a mark.

`canvas/src/Metrics.tsx` does all of this on the real page.
`demo/main.tsx` does most of it in about 100 lines, with `demo/model.ts` in place of the model file.

## Good to know

- **Metrics are built from metrics.** Combining writes both by name, such as `revenue / orders`, and so a change to one reaches all
  that are made of it.
- **Nothing is lost.** `src/formula.ts` turns a formula into steps and back into the same formula.
  `test/engine` checks that with every word of the language, and with the random questions of the engine.
- **Menus go one submenu deep.** What grows with the data, such as fields and metrics, is a list with a search field
  (`Finder` in `src/Choose.tsx`). Typing the name of a table finds its fields.
- **The engine has the rules, and not the menus.** Which fields can divide a metric, and that one is made of itself, come from `describe`.
- **Nothing half made is saved.** While a word is still to be chosen, the last number stays, fainter, and the line too.
- **One value in a list is written as that value:** `IN ("North")` becomes `= "North"`, once somebody changes it.
- **A hierarchy is a `level` line** of the model file, with its name at the end. The file needs two fields, so one with a single field is only
  open in its panel, under the key of `beginKeyOf`. A column that is linked to another table stands there as the one that it leads to, as in sentences.
- **A link is tried before it is saved.** `About.fitOf` gives the metrics engine a model with the link and takes it back, so its words
  about the rows are the same before and after. Only a person or the AI makes a link in which a row can match several (`severalOf`), since
  a value that repeats can also be a mistake in the file.
- **An earlier time needs a period.** In the panel, such a metric shows its last year and says which.
