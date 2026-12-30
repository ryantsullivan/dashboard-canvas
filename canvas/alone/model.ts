// A stand-in for the part of the engine that changes the model, so that metrics can be made, combined, renamed and
// taken back in the page to try. The real one is `crates/dashboard-canvas/src/model.rs`.
import type { ModelEdit, ModelView } from '@canvas/design/model';
import { startPage, type PageModule, type Sentence } from '@dashboard-canvas/dash-page';
import type * as Y from 'yjs';
import { changed, forEngine, viewOf } from '../../metrics/demo/model.ts';
import { joinField, splitField } from '../../metrics/src/formula.ts';
import { ENGINE, open } from './y-websocket';
import type { Data } from '../src/numbers';
import { shops, visitors } from './shops';

/** A field of a widget, and what it says there. Without a value, it goes. */
type Said = [widget: string, field: string, value: unknown];
type Marks = Record<string, { by: string; on: string }>;
interface Back {
  text: string;
  marks: Marks;
  said: Said[];
}
interface Asked {
  edits?: ModelEdit[];
  back?: Back;
  metric?: string;
  on?: string;
  files?: string[];
}

const API = '/api/dashboard/';
const CELLS = 'chart.cells.';
const VISITORS = [
  'table Visitors from visitors.csv date:Date',
  'link Visitors[Shop] -> Shops[Shop]',
];
/** What the made-up project has, as the lines that take it into the model. */
const FILES: Record<string, string[]> = {
  'visitors.csv': VISITORS,
  'sales.csv': ['table Sales from sales.csv date:Date', 'link Sales[Shop] -> Shops[Shop]'],
  'shops.csv': ['table Shops from shops.csv'],
  'targets.csv': ['table Targets from targets.csv date:Month', 'link Targets[Shop] -> Shops[Shop]'],
};
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const tablesIn = (text: string) => [...text.matchAll(/^table (\w+)/gm)].map(([, name]) => name!);

export class Model {
  private text = `${shops().model.metrics!.trimEnd()}\nlevel Shops[Region] > Shops[Shop] "Places"\n`;
  private marks: Marks = {};
  private times = 0;

  private constructor(private readonly page: PageModule) {}

  static async start(module: WebAssembly.Module): Promise<Model> {
    const page = await startPage(module);
    const own = new Model(page);
    const { model, tables } = own.data();
    page.metrics.model(model.metrics!);
    for (const table of tables) page.metrics.table(table);
    const real = window.fetch.bind(window);
    window.fetch = async (to, init) => {
      const [what = ''] =
        typeof to === 'string' && to.startsWith(API) ? to.slice(API.length).split('?') : [];
      if (what === 'data/files') return own.files();
      if (!['model', 'model/verify', 'data/add'].includes(what)) return real(to, init);
      return own.answer(JSON.parse(String(init?.body)) as Asked);
    };
    return own;
  }

  /** What the page loads: the model, and the rows of its tables. */
  data(): Data {
    const names = tablesIn(this.text);
    const { tables } = shops([visitors()]);
    const view = viewOf(this.text, this.page.metrics);
    const lines = view.lines.map((line) => {
      const mark = this.marks[line.key];
      return mark ? { ...line, verified: mark } : line;
    });
    const links = lines.flatMap(({ parts }) =>
      parts && 'link' in parts ? [parts.link as ModelView['links'][number]] : [],
    );
    return {
      model: { ...view, lines, links },
      tables: tables.filter(({ name }) => names.includes(name)),
      stamp: String(this.times),
    };
  }

  private files(): Response {
    const files = Object.keys(FILES)
      .filter((from) => !this.text.includes(` from ${from}`))
      .map((from) => ({ from, file: from }));
    const budget = { from: 'budget.sheet', file: 'budget.sheet', problem: 'Nothing published yet' };
    return Response.json({ files: [...files, budget] });
  }

  private answer({ edits = [], back, metric, on, files }: Asked): Response {
    const [was, marks] = [this.text, this.marks];
    const had = tablesIn(was).join();
    try {
      const added = (files ?? []).flatMap((from) => FILES[from] ?? []);
      // A link needs both of its tables.
      const lines = added.filter(
        (line) =>
          !line.startsWith('link') ||
          had.split(',').includes('Shops') ||
          files!.includes('shops.csv'),
      );
      const all = [...edits, ...lines.map((line): ModelEdit => ({ op: 'add', line }))];
      const next = back?.text ?? changed(was, all, this.page.metrics);
      if (!back && all.some((one) => one.op === 'remove' && /^(table|field) /.test(one.key)))
        this.isFree(next);
      const said = back?.said ?? this.sentences(all, next);
      this.page.metrics.model(forEngine(next));
      this.text = next;
      this.marks = back?.marks ?? this.marksIn(was, next);
      if (metric) {
        const { [`metric ${metric.toLowerCase()}`]: _, ...others } = this.marks;
        const mark = on && { [`metric ${metric.toLowerCase()}`]: { by: 'You', on } };
        this.marks = { ...others, ...mark };
      }
      const rows = tablesIn(next).join() !== had;
      if (rows) this.use(next);
      const before = this.say(said);
      return Response.json({
        back: { text: was, marks, said: before } satisfies Back,
        moved: [],
        leftBehind: [],
        model: this.data().model,
        data: String(++this.times),
        rows,
        notes: [],
      });
    } catch (error) {
      this.text = was;
      this.use(was);
      return new Response(error instanceof Error ? error.message : 'This was not done.', {
        status: 400,
      });
    }
  }

  /** The marks that stay: those of metrics that are as they were, with all that they are made of. */
  private marksIn(was: string, next: string): Marks {
    const under = (text: string) => text.replace(/^\w+ = .*$/gm, '').replace(/\n+/g, '\n');
    if (under(was) !== under(next)) return {};
    const lineOf = (text: string, name: string) =>
      text.split('\n').find((line) => same(line.split(' = ')[0]!, name));
    const isSame = (name: string): boolean => {
      const line = lineOf(was, name);
      if (!line || line !== lineOf(next, name)) return false;
      const others = line.split(' = ')[1]!.match(/\w+/g) ?? [];
      return others.every((one) => same(one, name) || !lineOf(was, one) || isSame(one));
    };
    const kept = Object.entries(this.marks).filter(([key]) => isSame(key.slice('metric '.length)));
    return Object.fromEntries(kept);
  }

  /** Gives the engine a model with the rows of its tables, and none of the others. */
  private use(text: string): void {
    const names = tablesIn(text);
    this.page.metrics.model(forEngine(text));
    for (const { name, columns } of shops([visitors()]).tables)
      this.page.metrics.table({ name, columns: names.includes(name) ? columns : [] });
  }

  /** Fails while a metric or a widget needs what is not in `next`. */
  private isFree(next: string): void {
    const works = () => {
      const { metrics, sentences } = this.page;
      const own = this.data().model.lines.flatMap(({ sort, text }) =>
        sort === 'metric' && !metrics.describe(text).problem ? [text] : [],
      );
      const said = this.widgets().flatMap(([, widget]) => {
        const text = String(widget.get('sentence') ?? '');
        try {
          return text && !sentences.read(text).problems.length ? [text] : [];
        } catch {
          return [];
        }
      });
      return own.length + said.length;
    };
    const before = works();
    this.use(next);
    if (works() < before)
      throw new Error('A widget or a metric still uses this data. Change that first.');
  }

  private widgets(): [string, Y.Map<unknown>][] {
    return [...open!.getMap('widgets').entries()] as [string, Y.Map<unknown>][];
  }

  /** What widgets say of the metrics in other words, once these are called something else. */
  private sentences(edits: ModelEdit[], next: string): Said[] {
    const { sentences, metrics } = this.page;
    const called = (name: string) =>
      edits.reduce(
        (now, edit) =>
          edit.op === 'rename' && edit.what === 'metric' && same(edit.name, now) ? edit.to : now,
        name,
      );
    /** The same parts, with the new names of worked out fields. */
    const fields = <T>(x: T): T => {
      let text = JSON.stringify(x);
      for (const edit of edits) {
        if (edit.op !== 'rename' || edit.what !== 'field') continue;
        const { table } = splitField(edit.name);
        text = text.replaceAll(
          JSON.stringify(edit.name),
          JSON.stringify(joinField(table, edit.to)),
        );
      }
      return JSON.parse(text) as T;
    };
    const old = sentences.list().metrics;
    const read = this.widgets().flatMap(([id, widget]): [string, Sentence][] => {
      try {
        return [[id, sentences.read(String(widget.get('sentence') ?? '')).sentence]];
      } catch {
        return [];
      }
    });
    metrics.model(forEngine(next));
    const now = sentences.list().metrics;
    const word = (text: string): string => {
      const by = old.find(({ name }) => same(name, text));
      if (by) return called(by.name);
      const shown = old.find(({ label }) => same(label ?? '', text));
      return (shown && now.find(({ name }) => same(name, called(shown.name)))?.label) ?? text;
    };
    const said: Said[] = [];
    for (const [id, sentence] of read) {
      if ('show' in sentence) {
        for (const one of sentence.show.metrics) if (!one.is) one.metric = called(one.metric);
        for (const { top } of [...sentence.show.by, sentence.show.each ?? { top: undefined }])
          if (top?.by) top.by = called(top.by);
      }
      try {
        said.push([id, 'sentence', sentences.write(fields(sentence)).text]);
      } catch {
        // It speaks of a metric that is gone, and the widget says so.
      }
    }
    for (const [id, widget] of this.widgets()) {
      const words = widget.get('words');
      if (typeof words === 'string')
        said.push([
          id,
          'words',
          words.replace(/\{([^{}]+)\}/g, (_, is: string) => `{${word(is)}}`),
        ]);
      for (const [field, value] of widget.entries()) {
        const cell = field.startsWith(CELLS) && field.slice(CELLS.length);
        if (cell && word(cell) !== cell)
          said.push([id, field, undefined], [id, CELLS + word(cell), value]);
      }
    }
    return said.filter(([id, field, value]) => {
      const widget = this.widgets().find(([one]) => one === id)![1];
      return widget.get(field) !== value;
    });
  }

  /** Writes them, and says what was there. Nothing comes back from the page as null. */
  private say(said: Said[]): Said[] {
    const all = new Map(this.widgets());
    const before: Said[] = [];
    open!.transact(() => {
      for (const [id, field, value] of said) {
        const widget = all.get(id);
        if (!widget) continue;
        before.unshift([id, field, widget.get(field)]);
        if (value === undefined || value === null) widget.delete(field);
        else widget.set(field, value);
      }
    }, ENGINE);
    return before;
  }
}
