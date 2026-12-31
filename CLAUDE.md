# dashboard-canvas

A live dashboard editor packaged as a Claude Code plugin. One local process, the shared canvas engine (Rust, from
canvas-design) linked with the dashboard module, is both the stdio MCP server and the web canvas on 127.0.0.1.
Every dashboard is a folder of small text files in the repo, and the main export is one HTML file.

## Layout

- `docs/ARCHITECTURE.md`: how the parts fit. `docs/FORMAT.md`: the contract for a dashboard's files.
  `docs/DECISIONS.md`: defaults chosen without asking.
- `crates/dash-model`: what a dashboard's files hold, how they are checked and merged. Pure Rust with no I/O.
- `crates/dash-sentence`: the one line that says what a widget shows: read, written, changed one part at a time, and
  turned into a question for the metrics engine. Pure Rust with no I/O. `docs/SENTENCE.md` has its words, and its tests
  read every example there.
- `crates/dash-page`: the sentence and the metrics engine as one WebAssembly module for the page. Start with its
  `README.md`. `pnpm test:page` tries it in a browser.
- `crates/dash-totals`: what the HTML file keeps in place of rows, and how it answers from that. No I/O. Start with its
  `README.md`. `pnpm test:totals` clicks through random pages, on the rows and on the totals.
- `crates/dashboard-canvas`: the dashboard module for the engine and the plugin's binary.
- `canvas/`: the page, on the shared design system. `pnpm canvas` builds it into `canvas/dist`, and
  `pnpm test:live` drives it against a real engine (`cargo build` first). `canvas/file` is the page inside a saved HTML
  file, and the screen before saving.
- `board/`: the part of the page where widgets are dragged, resized and arranged. `pnpm -C board demo` opens it on a
  made-up page, `pnpm test:board` drives that, and `pnpm -C board speed` measures how smooth it is.
- `clicks/`: what a click on a chart does to the questions of its page, without how it looks. `pnpm test:clicks` checks it
  on the real metrics engine, which it builds first.
- `crates/dash-draft`: the rules that turn questions into a whole page. Pure Rust with no I/O. `evals/` has the requests that
  its drafts are tested on; start with `evals/README.md`.
- `widgets/`: how big numbers, tables, filters and dates look, from the answers of the metrics engine. Start with
  `widgets/README.md`. `pnpm test:widgets` drives them on a made-up page.
- `metrics/`: a metric built from menus, its line, and the list of metrics and fields to drag from. Start with
  `metrics/README.md`. `pnpm test:metrics` drives them on a made-up page.
- Plugin files at the root: `.claude-plugin/`, `.mcp.json`, `skills/`, `hooks/`, `assets/`. `scripts/plugin.mjs` says what is
  particular to this plugin for the release and check scripts that all canvases share, which are in
  `vendor/canvas-design/plugin`. `docs/PLUGIN.md` in canvas-design lists them.
- `site/site.json`: what the documentation site shows beside `README.md`, which it is made from. Its pictures are in
  `assets/readme/`. `.github/workflows/site.yml` checks it, and publishes it from main.
- `scripts/checks.mjs`: which checks CI runs for a change, and what each of them reads.
- `vendor/canvas-design`: the shared design system and engine, vendored with
  `node scripts/design-sync.mjs <tag-or-full-commit>`. Never edit it here: change canvas-design and sync again.

## Rules

- **Shared first.** Before you design a frame, menu, panel, toolbar or review control, use the one in `@canvas/design`.
  Where there is none, follow `docs/UX-STANDARD.md` and `docs/PRINCIPLES.md` in canvas-design. A shared part that
  falls short is improved there, for every canvas.
- **Simple screens.** One idea at a time, and very few words.
- No views for phones. A narrow window still has to work.
- Linux and Windows, on 64-bit x86. The release binaries need nothing installed and ship in `scripts/`, never in a
  top-level `bin/` and never through Git LFS. Nothing is fetched at run time.
- Pure Rust dependencies for the engine; pure JavaScript or WebAssembly for the page. Pin exact versions of
  JavaScript packages.
- After a change to `Cargo.lock` or `pnpm-lock.yaml`, run `node scripts/plugin.mjs notices` and commit
  `THIRD-PARTY-NOTICES.txt`; CI fails when it is out of date.
- Run `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test` and `pnpm check` before pushing,
  and `pnpm test:live` after a change to the page or the module. Set `PW_CHROMIUM_PATH` to a Chromium that is there.
- A number that cannot be calculated shows an error. Never show a guess in its place.
- A change to a dashboard's files changes `docs/FORMAT.md` in the same PR.
- A change to what a person sees or does updates `README.md` in the same PR, limits included. Keep the headings and
  their order: every canvas follows `docs/README-TEMPLATE.md` in canvas-design. What only developers need goes
  between `source-only` marks.
- Test locally, and push once. A PR first gets only the quick checks. When its review has no open findings, bring main
  in once, push, and add the label `ready to merge`: that runs the slow ones, such as Rust, browsers and Windows. Merge
  only when the check `Ready to merge` is green. It is red until then on purpose.
- Write user-facing copy in plain, calm sentences, in sentence case; no exclamation marks in the UI.
- Use made-up companies, people and figures everywhere: in code, comments, docs, tests, fixtures, evals, commit
  messages, branch names and PR text. Say "your organization" for whoever uses the plugin, and use `*.example` hosts in
  tests. CI's `names` job checks this.
