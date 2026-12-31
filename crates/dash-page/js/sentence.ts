// The JSON of `crates/dash-sentence`, whose src/wire.rs and src/sentence.rs say it in Rust. docs/SENTENCE.md has the
// words and the changes.
import type {
  MetricField,
  MetricFormat,
  MetricKind,
  MetricQuestion,
  MetricRanges,
  MetricUnit,
  MetricValue,
} from '@canvas/design/metrics';

/** What a widget shows, in parts. */
export type Sentence = { show: SentenceShow } | { filter: SentenceControl } | { set: SentenceSet };

export interface SentenceShow {
  metrics: SentenceMetric[];
  by: SentenceGroup[];
  /** One small chart for each of its values. */
  each?: SentenceGroup;
  /** Without one, a rule picks it. */
  chart?: string;
  where?: SentenceFilter[];
  total?: boolean;
}

/** `Filter by Year as a menu` */
export interface SentenceControl {
  by: SentenceGroup;
  as?: string;
  where?: SentenceFilter[];
}

/** `Set Price rise as a slider` */
export interface SentenceSet {
  input: string;
  as?: string;
}

export interface SentenceMetric {
  /** The metric of the model, or with `is` what this one is called. */
  metric: string;
  is?: string;
  how?: SentenceHow;
  /** `(average per Customer)`: worked out for each of them, and then taken together. */
  per?: { take: SentenceTake; field: MetricField };
  order?: SentenceOrder;
  /** `(as the change)` */
  change?: boolean;
}

export type SentenceTake = 'average' | 'median' | 'largest' | 'smallest';
export type SentenceOrder = 'largest_first' | 'smallest_first';

type Earlier = 'previous' | { ago: { n: number; unit: MetricUnit } };
type Window =
  'all_to_date' | { last: { n: number; unit: MetricUnit } } | { to_date: { unit: MetricUnit } };

/** What stands in brackets after a metric. */
export type SentenceHow =
  'share' | { at: Earlier } | { change: Earlier } | { growth: Earlier } | { over: Window };

export interface SentenceGroup {
  field: MetricField;
  each?: MetricUnit;
  top?: { count: number; by?: string; lowest?: boolean; rest?: boolean };
  /** For a number: the width of its ranges, or `auto` for one that suits the field. */
  ranges?: number | 'auto' | MetricRanges;
  last_first?: boolean;
}

/** A value as an answer gives it, `"2026-06"` for a month, or a text that only looks like a date. */
export type SentenceValue = MetricValue | { text: string };

export type SentenceFilter =
  | { all: string }
  | { formula: string }
  /** `with` a metric, the test is about that metric of each value, and not about the value: `Customer with Orders over 1`. */
  | ({ field: MetricField; each?: MetricUnit; with?: string } & (
      | { is: SentenceValue[] }
      | { not: SentenceValue[] }
      | { over: SentenceValue }
      | { under: SentenceValue }
      | { at_least: SentenceValue }
      | { at_most: SentenceValue }
      | { between: [SentenceValue, SentenceValue] }
      | { contains: string }
      | { starts_with: string }
    ));

/** One thing to do. Places count from 0. */
export type SentenceChange =
  | { add_metric: SentenceMetric }
  | { set_metric: [at: number, metric: SentenceMetric] }
  | { remove_metric: number }
  | { move_metric: [from: number, to: number] }
  | { add_group: SentenceGroup }
  | { set_group: [at: number, group: SentenceGroup] }
  | { remove_group: number }
  | { move_group: [from: number, to: number] }
  | { set_each: SentenceGroup | null }
  | { set_chart: string | null }
  | { set_filter: SentenceFilter }
  | { replace_filter: [at: number, filter: SentenceFilter] }
  | { remove_filter: number }
  | { set_total: boolean }
  | {
      set_order:
        { metric: [at: number, order: SentenceOrder] } | { group_last_first: number } | null;
    };

/** Which part of a sentence. Places count from 0. */
export type SentencePart =
  'each' | 'chart' | 'total' | { metric: number } | { group: number } | { filter: number };

export interface SentenceProblem {
  code:
    | 'syntax'
    | 'unknown_metric'
    | 'unknown_field'
    | 'unknown_chart'
    | 'two_meanings'
    | 'twice'
    | 'does_not_fit'
    | 'wrong_value'
    | 'no_such_part';
  /** A sentence for the person. */
  message: string;
  part?: SentencePart;
  /** Where in the text, in characters from 0. */
  at?: number;
  /** What could stand there instead. */
  choices?: string[];
}

/** A sentence with all that a toolbar shows of it. */
export interface SentenceView {
  text: string;
  /** The text in pieces. A press on one with a `part` opens its menu. */
  pieces: { text: string; part?: SentencePart }[];
  sentence: Sentence;
  title: string;
  /** While there is one, the widget draws nothing. */
  problems: SentenceProblem[];
  /** After a change: what else had to change, for the person. */
  also?: string[];
}

export interface SentencePicture {
  name: string;
  /** `a waterfall` */
  words: string;
  /** The chart in the code that all canvases share. */
  id: string;
  chosen: boolean;
  /** Why it cannot show this. Those that can have none. */
  why_not?: string;
}

export type SentenceRole =
  | 'category'
  | 'value'
  | 'series'
  | 'size'
  | 'label'
  | 'each'
  | 'group'
  | 'target'
  | 'change'
  | 'low'
  | 'high'
  | 'across'
  | 'up'
  | 'start'
  | 'end'
  | 'from'
  | 'to'
  | 'place';

/** What to ask, and how to draw the answer. */
export interface SentenceDrawing {
  question: MetricQuestion;
  /** The chart by its word in a sentence, by its id in the shared chart code, and the kind it is drawn as. */
  chart: string;
  id: string;
  kind: string;
  /** They lie under those of the widget's `chart`. */
  settings: Record<string, unknown>;
  /** One for each column of the answer. */
  columns: { role: SentenceRole; label: string; format?: MetricFormat; good?: 'up' | 'down' }[];
  title: string;
}

/** What a menu can offer. */
export interface SentenceNames {
  /** With the inputs of the model, which are shown like metrics. */
  metrics: { name: string; label: string; input?: boolean }[];
  /** Those of the calendar first. A column that only leads to another table is left out. */
  fields: { field: MetricField; label: string; kind: MetricKind }[];
}

/** What to ask for `{gap}`, `{IF(gap < 0, "behind", "ahead")}` or `{LOWEST(Shops[Shop], gap)}` in some words. */
export interface SaidInWords {
  question: MetricQuestion;
  /** The answer is the place of one of these, from 1. */
  texts?: string[];
  /** The first of so many rows are names. One more is there to see whether it is as high. */
  names?: number;
  /** How the number of a formula is written, such as `ABS(gap)`. */
  format?: MetricFormat;
}

export interface Sentences {
  read(text: string): SentenceView;
  write(sentence: Sentence): SentenceView;
  /** Do one thing to a sentence and leave the rest. */
  change(text: string, change: SentenceChange): SentenceView;
  /** The charts to pick from. A filter and an input have none. */
  pictures(text: string): SentencePicture[];
  /** For a widget that shows numbers, and not for a filter or an input. */
  draw(text: string): SentenceDrawing;
  /** What stands in braces within words. */
  said(text: string): SaidInWords;
  /** Every metric and field that a sentence can speak of. */
  list(): SentenceNames;
}

/** A sentence that cannot be read, changed or drawn. Nothing has changed. */
export class SentenceError extends Error {
  readonly problem: SentenceProblem;

  constructor(problem: SentenceProblem) {
    super(problem.message);
    this.name = 'SentenceError';
    this.problem = problem;
  }
}
