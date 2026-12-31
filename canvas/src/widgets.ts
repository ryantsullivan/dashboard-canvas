// The widgets of one page, as the board asks for them, on the live document. `docs/FORMAT.md` has their fields.
import {
  samePlace,
  type BoardChanges,
  type Place,
  type Places,
  type Widget,
} from '@dashboard-canvas/board';
import type { Sentences } from '@dashboard-canvas/dash-page';
import * as Y from 'yjs';

/** A widget on the board, with everything else that its file says. */
export interface Shown extends Widget {
  /** All but its place, group and lock. The same object until one of them changes. */
  fields: Record<string, unknown>;
}

/** The part of an open dashboard that this needs. */
export interface Source {
  /** The document as the page shows it. */
  doc: () => Y.Doc;
  /** Another number after every change of the document. */
  version: () => number;
  /** Changes the document as one step of undo. Steps in a row with the same `run` are one. */
  step: (title: string, work: () => void, run?: string) => void;
  endRun: () => void;
  undo: () => void;
  redo: () => void;
  undoes: () => string | undefined;
  redoes: () => string | undefined;
  subscribe: (listener: () => void) => () => void;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** What people call a widget. */
export const nameOf = (id: string, get: (field: string) => unknown): string =>
  text(get('title')) ||
  text(get('sentence')) ||
  // The number that stands in braces is on the page, and its name is enough here.
  text(get('words')).replaceAll(/\{([^{}]+)\}/g, (_, inner: string) =>
    /[("]/.test(inner) ? '…' : inner,
  ) ||
  (get('type') === 'words' ? 'Words' : id);

/** What a sentence is about, whatever chart, order and total it has. */
function about(sentences: Sentences, text: string): string | null {
  try {
    const { sentence } = sentences.read(text);
    if (!('show' in sentence)) return null;
    const { metrics, by, each, where } = sentence.show;
    return JSON.stringify([
      metrics.map(({ metric, is, how }) => [metric, is, how]),
      by.map(({ field, each, top }) => [field, each, top]),
      ...[each, where?.length ? where : null],
    ]);
  } catch {
    return null;
  }
}

/**
 * The fields that another sentence changes. A title that the AI wrote goes once the widget is about something else, and so
 * does the line under it, which would speak of what is gone.
 */
export function withSentence(
  { fields }: Shown,
  sentence: string,
  sentences: Sentences,
): Record<string, string> {
  const isOwn = text(fields.title) && fields.title === fields.aiTitle;
  const says = text(fields.words);
  if (!isOwn && !says) return { sentence };
  if (about(sentences, text(fields.sentence)) === about(sentences, sentence)) return { sentence };
  return { sentence, ...(isOwn && { title: '', aiTitle: '' }), ...(says && { words: '' }) };
}

/** Where a widget shows whose file has no place that can be read. It is not written until somebody moves it. */
const SOMEWHERE: Place = { x: 0, y: 0, w: 12, h: 8 };

function placeOf(value: unknown): Place {
  const place = (value ?? {}) as Place;
  const isPlace = [place.x, place.y, place.w, place.h].every(Number.isFinite);
  return isPlace ? place : SOMEWHERE;
}

/** A list is read anew each time, and is another one only when something else is in it. */
const alike = (a: unknown, b: unknown) =>
  a === b || (typeof a === 'object' && JSON.stringify(a) === JSON.stringify(b));

/** An empty text and an empty list are no value. */
const isNothing = (value: unknown) =>
  value === undefined || value === '' || (Array.isArray(value) && !value.length);

const sameFields = (a: Record<string, unknown>, b: Record<string, unknown>) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => alike(a[key], b[key]));
};

const NONE: Shown[] = [];

export class PageWidgets implements BoardChanges<Shown> {
  private all: Shown[] = NONE;
  private read = -1;

  constructor(
    private readonly source: Source,
    private readonly page: string | null,
  ) {}

  subscribe = (listener: () => void): (() => void) => this.source.subscribe(listener);

  widgets = (): Shown[] => {
    const version = this.source.version();
    if (version === this.read || this.page === null) return this.all;
    this.read = version;
    const had = new Map(this.all.map((widget) => [widget.id, widget]));
    const now: Shown[] = [];
    for (const [id, map] of this.source.doc().getMap('widgets').entries())
      if (map instanceof Y.Map && map.get('page') === this.page)
        now.push(shown(id, map, had.get(id)));
    // The order of a map is no order, and one that changes would draw everything again.
    now.sort((a, b) => (a.id < b.id ? -1 : 1));
    if (now.length !== this.all.length || now.some((widget, i) => widget !== this.all[i]))
      this.all = now;
    return this.all;
  };

  change = (title: string, next: Map<string, Shown | undefined>, run?: string): void => {
    const all = this.source.doc().getMap('widgets');
    const now = new Map(this.widgets().map((widget) => [widget.id, widget]));
    const work = [...next].flatMap(([id, to]) => {
      const was = now.get(id);
      if (!to) return was ? [() => all.delete(id)] : [];
      if (!was) return [() => void all.set(id, asMap(to, this.page!))];
      const map = all.get(id) as Y.Map<unknown>;
      const set = (field: string, value: unknown) => () =>
        value ? void map.set(field, value) : map.delete(field);
      return [
        ...(samePlace(was.place, to.place) ? [] : [set('place', to.place)]),
        ...((was.group || '') === (to.group || '') ? [] : [set('group', to.group)]),
        ...(!was.locked === !to.locked ? [] : [set('locked', to.locked)]),
      ];
    });
    if (work.length) this.source.step(title, () => work.forEach((one) => one()), run);
  };

  /**
   * Writes fields of a widget, and new places with them, as one step. An empty text is no text, and an empty list
   * no list, so its field goes. Only what is given is written: whatever others did to the rest of the widget stays.
   */
  edit = (
    title: string,
    id: string,
    fields: Record<string, unknown>,
    places: Places = new Map(),
    run?: string,
  ): void => {
    const all = this.source.doc().getMap('widgets');
    const map = all.get(id);
    if (!(map instanceof Y.Map)) return;
    const work = Object.entries(fields)
      .filter(([field, words]) => !alike(words, map.get(field) ?? ''))
      .map(
        ([field, words]) =>
          () =>
            isNothing(words) ? map.delete(field) : void map.set(field, words),
      );
    const moves = this.widgets().filter(
      (one) => places.has(one.id) && !samePlace(one.place, places.get(one.id)!),
    );
    if (!work.length && !moves.length) return;
    this.source.step(
      title,
      () => {
        for (const one of work) one();
        for (const one of moves)
          (all.get(one.id) as Y.Map<unknown>).set('place', places.get(one.id));
      },
      run,
    );
  };

  endRun = (): void => this.source.endRun();
  undo = (): void => this.source.undo();
  redo = (): void => this.source.redo();
  get undoes(): string | undefined {
    return this.source.undoes();
  }
  get redoes(): string | undefined {
    return this.source.redoes();
  }
}

/** The widget as the board has it: the one it had before, where nothing of it changed. */
const shown = (id: string, map: Y.Map<unknown>, had?: Shown): Shown =>
  shownOf(id, map.toJSON(), had);

/** The same from the fields of a file. */
export function shownOf(id: string, file: Record<string, unknown>, had?: Shown): Shown {
  const { place, group, locked, ...others } = file;
  const fields = had && sameFields(had.fields, others) ? had.fields : others;
  const now: Shown = {
    id,
    name: nameOf(id, (field) => fields[field]),
    place: placeOf(place),
    fields,
    ...(typeof group === 'string' && group && { group }),
    ...(locked === true && { locked }),
  };
  const isSame =
    had?.fields === fields &&
    had.place === now.place &&
    had.group === now.group &&
    had.locked === now.locked;
  return isSame ? had : now;
}

function asMap({ fields, place, group, locked }: Shown, page: string): Y.Map<unknown> {
  const all = { ...fields, page, place, ...(group && { group }), ...(locked && { locked }) };
  return new Y.Map(Object.entries(all));
}
