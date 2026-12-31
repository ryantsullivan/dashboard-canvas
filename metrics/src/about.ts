// What the menus know of the model and of the tables, and what they ask the metrics engine. The engine says which
// fields can divide a number and what is wrong with a formula, so the menus never have rules of their own for that.
import { createContext, useContext } from 'react';
import {
  currencySign,
  type MetricDescribed,
  type MetricLink,
  type MetricKind,
  type MetricProblem,
  type MetricQuestion,
  type MetricValue,
  type PageMetrics,
} from '@canvas/design/metrics';
import type { ModelView } from '@canvas/design/model';
import { nameText } from '@dashboard-canvas/widgets';
import type { Doubt } from './doubts.ts';
import {
  isWhole,
  mentions,
  joinField,
  num,
  splitField,
  type Expr,
  type Literal,
  type Metric,
} from './formula.ts';
import { levelsIn, settled, type LevelsIn } from './levels.ts';
import { partsIn, tablesIn, type LinkIn, type TableIn } from './links.ts';
import { whatIfOf, type WhatIf } from './whatif.ts';
import { CALENDAR, sortOf, sortOfField, type Known, type TableShape } from './naming.ts';

const alike = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Another name than any metric has, for what is only asked here. */
const SHOWN = 'shown_here';

export interface Choice {
  literal: Literal;
  name: string;
}

export class About {
  readonly known: Known;
  /** The numbers that readers move, and the values of them that have a name. */
  readonly whatIf: WhatIf;
  private readonly described = new Map<string, MetricDescribed | null>();
  private readonly chosen = new Map<string, Choice[]>();
  private readonly found = new Map<string, MetricValue[] | null>();
  private readonly fits = new Map<string, MetricLink | null>();
  readonly engine: PageMetrics;
  /** The fields that the model works out from others, by its names, and why one cannot be worked out. */
  readonly worked: { field: string; is: Expr; problem?: string }[];
  /** What is wrong with the dates that tables go by. */
  readonly wrongDates: MetricProblem[];
  /** The columns that somebody has to say something about. */
  readonly doubts: { field: string; doubt: Doubt }[];
  /** The tables that the model names, also those whose rows are not there. */
  readonly tables: TableIn[];
  readonly links: LinkIn[];
  /** The hierarchies, each from broad to fine. */
  readonly levels: LevelsIn[];
  private readonly lines: string;
  /** The sign of the currency that the model names. */
  readonly money: string | undefined;

  /**
   * The engine has the model of `view` and the rows of `tables` already. Make a new one when either changes. `kinds` says
   * what the worked out fields hold, where whoever asks knows it. Otherwise their formulas say it.
   */
  constructor(
    engine: PageMetrics,
    view: ModelView,
    tables: TableShape[],
    kinds: { field: string; kind: MetricKind }[] = [],
    /** How the links fit the rows, as the engine said it when it took the model or its last table. */
    fits: MetricLink[] = [],
  ) {
    this.engine = engine;
    this.lines = view.metrics ?? '';
    this.links = partsIn<Pick<LinkIn, 'from' | 'to' | 'both'>>(view, 'link').map(
      ({ key, parts }) => {
        const link = engine.write({ link: parts });
        const own = fits.find((one) => one.link === link);
        return { key, ...parts, ...(own && { fits: own }) };
      },
    );
    this.levels = levelsIn(view);
    const wrong = engine.wrongFields();
    this.wrongDates = engine.wrongDates();
    this.worked = fieldLinesIn(view).map(({ name, is }) => {
      const problem = wrong.find(({ field }) => field?.toLowerCase() === name.toLowerCase());
      return { field: name, is, ...(problem && { problem: problem.message }) };
    });
    this.whatIf = whatIfOf(view);
    this.known = {
      tables: tables.map((table) => ({ ...table })),
      metrics: metricsIn(view),
      inputs: this.whatIf.inputs,
    };
    for (const { field, is, problem } of this.worked) {
      const own = splitField(field);
      const table = this.known.tables.find((one) => alike(one.name, own.table));
      if (problem || !table) continue;
      const kind = kinds.find((one) => alike(one.field, field))?.kind ?? sortOf(is, this.known);
      table.columns = [...table.columns, { name: own.field, kind, isWorkedOut: true }];
    }
    this.tables = tablesIn(view, this.known.tables);
    this.doubts = tables.flatMap(({ name, columns }) =>
      columns.flatMap((one) =>
        one.doubt ? [{ field: joinField(name, one.name), doubt: one.doubt }] : [],
      ),
    );
    const [, code] = /^\s*currency\s+([a-z]{3})\b/im.exec(view.metrics ?? '') ?? [];
    this.money = code && currencySign(code.toUpperCase());
  }

  /** A formula as it is written, or null while something is still to be chosen. */
  text(is: Expr): string | null {
    if (!isWhole(is)) return null;
    try {
      return this.engine.write({ metric: { name: SHOWN, is } }).slice(SHOWN.length + 3);
    } catch {
      return null;
    }
  }

  /** How a link would fit the rows. The engine takes it for a moment, and the model stays as it is. */
  fitOf(from: string[], to: string[]): MetricLink | null {
    const key = JSON.stringify([from, to]);
    const known = this.fits.get(key);
    if (known !== undefined) return known;
    const found = this.tryLink(from, to);
    this.fits.set(key, found);
    return found;
  }

  private tryLink(from: string[], to: string[]): MetricLink | null {
    try {
      const link = this.engine.write({ link: { from, to } });
      const fits = this.engine.model(`${this.lines.trimEnd()}\n${link}\n`);
      return fits.find((one) => one.link === link) ?? null;
    } catch {
      return null;
    } finally {
      this.engine.model(this.lines);
    }
  }

  /** The date that each table goes by. */
  get dates(): Record<string, string> {
    try {
      return this.engine.dates();
    } catch {
      return {};
    }
  }

  /** How many rows a table has, or null while they are not there. */
  rowsOf(table: string): number | null {
    const is = this.text({ aggregate: { what: 'count', of: { name: table } } });
    const count = is && this.first({ metrics: [{ name: SHOWN, is }] })?.[0];
    return typeof count === 'number' ? count : null;
  }

  /** How many different values a field has, or null while its rows are not there. */
  countOf(field: string): number | null {
    const is = this.text({ aggregate: { what: 'countunique', of: { field } } });
    const count = is && this.first({ metrics: [{ name: SHOWN, is }] })?.[0];
    return typeof count === 'number' ? count : null;
  }

  /** The fields that can stand in a hierarchy with these: some table has them all in its rows, or is linked to them. */
  levelFields(fields: string[]): string[] {
    const isIn = (all: string[], field: string) => all.some((one) => alike(one, field));
    const found = new Set<string>();
    for (const { name } of this.known.tables) {
      const own = this.fields({ aggregate: { what: 'count', of: { name } } });
      if (fields.every((field) => isIn(own, field))) own.forEach((field) => found.add(field));
    }
    return this.known.tables
      .flatMap(({ name, columns }) => columns.map((column) => joinField(name, column.name)))
      .filter(
        (field) =>
          isIn([...found], field) &&
          !isIn(fields, field) &&
          alike(settled(field, this.links), field) &&
          sortOfField(field, this.known.tables) !== 'date',
      );
  }

  /** Why a field cannot be one more level of these, or null. */
  whyNoLevel(field: string, fields: string[]): string | null {
    const name = splitField(field).field;
    if (fields.some((one) => alike(one, field))) return `${name} is in it already.`;
    if (sortOfField(field, this.known.tables) === 'date')
      return 'Dates go from year to day by themselves.';
    if (this.levelFields(fields).some((one) => alike(one, field))) return null;
    return `No table has ${name} together with the others. Link their tables first.`;
  }

  /** What is wrong with a formula that is worked out for each row, or null. */
  wrongInRow(is: Expr): string | null {
    const text = this.text(is);
    if (text === null) return null;
    try {
      return this.engine.describe(`${SHOWN} = COUNT(${text})`).problem?.message ?? null;
    } catch (failed) {
      return failed instanceof Error ? failed.message : null;
    }
  }

  /** The smallest and the largest value of a formula for each row. */
  endsOf(is: Expr): [MetricValue, MetricValue] | null {
    const text = this.text(is);
    return text === null ? null : this.ends(text);
  }

  /** Whether the texts of a field are clock times or lengths of time. */
  isClock(field: string): boolean {
    if (sortOfField(field, this.known.tables) !== 'text') return false;
    const some = this.choices(field, splitField(field).table).slice(0, 50);
    return some.some(({ name }) => /^\d{1,3}(:\d\d|\s*(h|min)\b)/i.test(name));
  }

  describe(is: Expr, name = SHOWN): MetricDescribed | null {
    const text = this.text(is);
    if (text === null) return null;
    const line = `${name} = ${text}`;
    const known = this.described.get(line);
    if (known !== undefined) return known;
    let found: MetricDescribed | null = null;
    try {
      found = this.engine.describe(line);
    } catch {
      // It cannot be read, and the line says why.
    }
    this.described.set(line, found);
    return found;
  }

  /** The fields that can divide and filter a formula, the calendar last. */
  fields(is: Expr): string[] {
    return this.describe(is)?.fields ?? [];
  }

  /** The table whose rows are added up, or nothing where there is none. */
  tableOf(is: Expr): string | undefined {
    return this.describe(is)?.tables[0];
  }

  /** The metrics that can stand in one: not itself, nor one that is made of it. */
  others(self: string): Metric[] {
    const own = self.toLowerCase();
    return this.known.metrics.filter(({ name }) => {
      if (name.toLowerCase() === own) return false;
      const uses = this.describe({ name })?.uses ?? [];
      return !uses.some((one) => one.toLowerCase() === own);
    });
  }

  /** The metrics that are made of this one. */
  usedBy(self: string): Metric[] {
    const others = this.others(self);
    return this.known.metrics.filter(
      (one) => one.name.toLowerCase() !== self.toLowerCase() && !others.includes(one),
    );
  }

  /** The metrics that an input moves. */
  movedBy(input: string): Metric[] {
    return this.known.metrics.filter(({ name }) =>
      this.describe({ name })?.inputs?.some((one) => alike(one, input)),
    );
  }

  /** The first row of an answer, or null when the question is refused. */
  first(question: MetricQuestion): MetricValue[] | null {
    const key = JSON.stringify(question);
    const known = this.found.get(key);
    if (known !== undefined) return known;
    let row: MetricValue[] | null = null;
    try {
      row = this.engine.ask(question).rows[0] ?? null;
    } catch {
      // There is nothing to go by then, and the person can still choose.
    }
    this.found.set(key, row);
    return row;
  }

  /** The values of a field that the rows have. `table` is the one that is added up, for the calendar. */
  choices(field: string, table?: string): Choice[] {
    const own = splitField(field);
    const isCalendar = own.table === CALENDAR;
    const of = isCalendar ? (table ?? this.known.tables[0]?.name) : own.table;
    const key = `${of} ${field}`;
    const known = this.chosen.get(key);
    if (known) return known;
    const choices: Choice[] = [];
    const is = of && this.text({ aggregate: { what: 'count', of: { name: of } } });
    if (is)
      try {
        const answer = this.engine.ask({
          metrics: [{ name: SHOWN, is }],
          by: [field],
          limit: 1000,
        });
        for (const [value] of answer.rows) {
          const literal = literalOf(value!, own.field, sortOfField(field, this.known.tables));
          if (literal) choices.push({ literal, name: nameText(value!) });
        }
      } catch {
        // The rows are not there yet. Letters and numbers can still be typed.
      }
    this.chosen.set(key, choices);
    return choices;
  }

  /** The first and the last day that a table has, by the date that it goes by. */
  days(table?: string): [MetricValue, MetricValue] | null {
    const own = this.dates;
    const field = own[table ?? ''] ?? Object.values(own)[0];
    return field ? this.ends(field) : null;
  }

  /** The metrics and the worked out fields that name a field. */
  usesOf(field: string): { metrics: Metric[]; fields: string[]; levels: LevelsIn[] } {
    return {
      metrics: this.known.metrics.filter(({ is }) => mentions(is, field)),
      fields: this.worked.filter((one) => mentions(one.is, field)).map((one) => one.field),
      levels: this.levels.filter(({ fields }) => fields.some((one) => alike(one, field))),
    };
  }

  /** What a worked out field of a table can be made of: not itself, nor one that is made of it. */
  fieldsFor(table: string, self = ''): string[] {
    const not = new Set([self.toLowerCase()]);
    for (const one of not) {
      if (one) for (const field of this.usesOf(one).fields) not.add(field.toLowerCase());
    }
    return this.fields({ aggregate: { what: 'count', of: { name: table } } }).filter(
      (field) => splitField(field).table !== CALENDAR && !not.has(field.toLowerCase()),
    );
  }

  /** The smallest and the largest value of a field, or of a formula for each row. */
  ends(field: string): [MetricValue, MetricValue] | null {
    const row = this.first({
      metrics: [
        { name: 'shown_low', is: `MIN(${field})` },
        { name: 'shown_high', is: `MAX(${field})` },
      ],
    });
    return row && [row[0]!, row[1]!];
  }
}

/** A field that the model works out for each row, as its line has it. */
export interface FieldLine {
  name: string;
  is: Expr;
  note?: string;
}

const fieldLinesIn = (view: ModelView): FieldLine[] =>
  view.lines.flatMap(({ parts }) => (parts && 'field' in parts ? [parts.field as FieldLine] : []));

export function metricsIn(view: ModelView): Metric[] {
  return view.lines.flatMap(({ parts }) =>
    parts && 'metric' in parts ? [parts.metric as Metric] : [],
  );
}

/** A value of an answer as the language writes it. A blank has words of its own. */
function literalOf(value: MetricValue, field: string, sort: string): Literal | null {
  if (typeof value === 'number') return num(value);
  if (typeof value === 'boolean') return { bool: value };
  if (typeof value === 'string')
    return sort === 'date' ? { date: value.slice(0, 10) } : { text: value };
  if (value && 'n' in value) return { text: value.name };
  if (!value || !('from' in value)) return null;
  if (field === 'Year') {
    const year = /\d{4}/.exec(value.name);
    return year && num(year[0]);
  }
  if (field !== 'Month') return { date: value.from };
  // With months of whole weeks one can begin some days before the first.
  const middle = new Date(Date.parse(`${value.from}T00:00:00Z`) + 14 * 864e5);
  return { month: `${middle.toISOString().slice(0, 7)}-01` };
}

/** What the parts of one metric share. */
export interface Here {
  about: About;
  /** The name of the metric that is open. */
  self: string;
  editable: boolean;
}

export const HereContext = createContext<Here | null>(null);
export const useHere = (): Here => useContext(HereContext)!;
