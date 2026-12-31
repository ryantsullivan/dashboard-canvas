# The page's module

The sentence of a widget (`docs/SENTENCE.md`) and the metrics engine (`docs/METRICS.md` in canvas-design) in one
WebAssembly module, and the TypeScript that a page calls it with. It is the code that the engine runs, so a number is the
same in both.

```
rustup target add wasm32-unknown-unknown   once
pnpm -C crates/dash-page build             the module, in dist/
pnpm test:page                             builds it, and tries it in a browser
pnpm -C crates/dash-page speed             how long a million rows take in a browser
```

## Using it in a page

```ts
import { startPage } from '@dashboard-canvas/dash-page';
import wasm from '@dashboard-canvas/dash-page/module.wasm?url';

const module = await WebAssembly.compileStreaming(fetch(wasm));
const { metrics, sentences, take } = await startPage(module);

metrics.model(MODEL);
for (const table of tables) metrics.table(table); // or metrics.load(…) for a large one, or take(…) while it comes

const drawing = sentences.draw('Show Revenue by Month as lines');
const answer = metrics.ask(drawing.question);
```

- **`pnpm canvas` builds this module first,** since `dist/` is not in Git. It ships with the page, so `scripts/plugin.mjs` has it
  in `builds` for the notices.
- **`metrics` is the `PageMetrics` of `@canvas/design/metrics`,** so `widgets/` and `clicks/` take it as it is. A page that
  uses this does not call `createMetrics`, which would load the engine a second time.
- **The sentences know the model and the tables by themselves.** There is nothing to tell them. Until the model and the
  tables are in, a sentence says that it does not know its names, so ask nothing before that.
- **`sentences.list()`** has every metric and field that a sentence can speak of, with its label, for menus.
- **When labels change:** `read` each sentence with the old model, give `metrics` the new one, and `write` the parts.
- **Errors.** `SentenceError` and `MetricsError` have a `problem` with a sentence for the person. After a `MetricsError`
  that is `fatal`, start another one from the same `module` and give it the model and the tables again.
- **Compile once, and start one for each dashboard.** Each start has its own model, tables and memory.
- **On a large table, let the page breathe.** Each call holds the page until it is done. That is fine for one widget, but
  twelve on a million rows take 0.3 seconds together. Ask widget by widget and give way between them, or run this in
  a worker. It needs nothing that only a page has.
- **A saved HTML file has another module,** `@dashboard-canvas/dash-page/file.wasm`, with `startFile` from
  `@dashboard-canvas/dash-page/file`. It is `crates/dash-totals`, without sentences, and is built here too. It goes in compressed.
- **The charts are a third module,** `@dashboard-canvas/dash-page/charts.wasm`: `canvas-chart-wasm` of canvas-design, for `createCharts` from
  `@canvas/design/charts`. The page and the saved file both use it. It is 0.57 MB, or 0.23 MB compressed.

## Size

On December 30, 2026:

|                                  | Bytes     | With gzip |
| -------------------------------- | --------- | --------- |
| The metrics engine alone         | 835,907   | 310,855   |
| With the sentence, which is this | 1,200,586 | 388,312   |

The mark of 1 MB is for the metrics engine alone, and it is met. `scripts/build.mjs` fails when this
module is over 1.45 MB.

- **The sentence costs 0.36 MB,** or 0.08 MB compressed.
- **Read JSON with `canvas_metrics::from_json`,** and not with `serde_json::from_str` or `from_slice`. Each way of reading puts
  its own copy of the code for every type into the module, and so does an enum with `tag` or `untagged`. This took 0.23 MB
  away. `src/session.rs` is the exception: it reads names only, and so passes over the values of a table.
- **`wasm-opt` from Binaryen could take away another 10 percent,** measured on the engine alone, at the same speed. It is not
  used, because the compressed module hardly gets smaller and the build would need one more package.
- **Built for size alone** (`opt-level = "z"`) it was 12 percent smaller and about a quarter slower, so it is not.

## Speed

In Chromium on a four-core cloud machine, a million rows of five columns, in milliseconds. Each question starts as a
sentence, with another filter each of the seven times. The last column is Chromium's own slowing down of the processor to a
quarter, which is a rough stand-in for a slow laptop.

|                                         | Middle | Slowest | Middle, 4 times slower |
| --------------------------------------- | ------ | ------- | ---------------------- |
| The module compiles and starts, once    | 4      |         | 8                      |
| A million rows go in, once              | 53     |         | 249                    |
| By month, another shop                  | 8      | 14      | 38                     |
| By month, another region                | 16     | 17      | 72                     |
| By shop, another item                   | 5      | 10      | 27                     |
| By shop, over another amount            | 10     | 11      | 46                     |
| By shop, from another day               | 20     | 22      | 84                     |
| Against last year                       | 15     | 17      | 69                     |
| The last 28 days, for each day          | 11     | 12      | 54                     |
| Medians                                 | 27     | 30      | 123                    |
| Five of 500 items and the rest          | 35     | 37      | 161                    |
| Twelve widgets after one filter changed | 300    | 303     | 1,353                  |
| A sentence is changed                   | 0.4    | 1.5     | 2                      |

A filter on a million rows meets the 100 ms that it may take. With the slow processor it takes 27 to 84 ms, once 100, while medians
and a top five take longer. A whole page is over it on both.

## What is tried

`live/` runs in a real browser. `parity.spec.ts` puts the questions that canvas-design tests its engine with, and all sentences of
`docs/SENTENCE.md` with every kind of change, to the native build and to the module, and both must answer the same.
`page.spec.ts` goes from a sentence to numbers that were added up by hand. `tests/names.rs` checks that the names follow the
tables. Only Chromium on Linux was tried.

## For canvas-design

`js/index.ts` has its own copy of what `createMetrics` does with memory and with large tables, about 50 lines, because that
function starts an instance itself. If it could take one, the copy would go.
