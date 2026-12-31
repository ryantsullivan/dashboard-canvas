// What a saved file holds beside its totals: the pages as they looked, and what the canvas worked out for each widget.
import { readingOrder, type Place } from '@dashboard-canvas/board';
import type { LiveDashboard } from '../src/live';
import type { AsksOf, Numbers, Saved } from '../src/numbers';
import type { Shown } from '../src/widgets';

export interface FilePage {
  id: string;
  title: string;
  /** The field that it is about. */
  about?: string;
  widgets: Shown[];
}

export interface Content {
  title: string;
  /** When it was saved, in milliseconds since 1970. */
  at: number;
  /** In the order of their totals in the file. */
  pages: FilePage[];
  saved: Saved;
  /** The tables whose rows are in the file, in their order there. */
  rows: string[];
  /** Whether a reader can move and resize the widgets, and save a copy. */
  rearrange?: boolean;
  /** In a copy: who changed it, and where the widgets are that this reader moved. `pages` stays as it was. */
  reader?: Reader;
}

export interface Reader {
  /** Empty where the reader gave none. */
  name: string;
  note: string;
  /** In milliseconds since 1970. */
  at: number;
  places: Record<string, Place>;
}

/** What the engine needs beside the content: the questions of every page, and which data they are about. */
export interface Asking {
  pages: AsksOf[];
  stamp: string | null | undefined;
}

/** The fields of a widget that its page draws. Everything else in its file stays out of what somebody shares. */
const DRAWN = ['type', 'title', 'sentence', 'words', 'look'];

/** The dashboard as it is now, as a file has it. It throws a sentence while its numbers are not there. */
export function contentOf(
  dashboard: LiveDashboard,
  numbers: Numbers,
): { content: Omit<Content, 'rows' | 'rearrange'>; asking: Asking } {
  const { title, pages } = dashboard.getState();
  const all = (pages ?? []).map((page) => ({
    ...page,
    widgets: readingOrder(dashboard.widgetsOn(page.id).widgets()),
  }));
  const { saved, pages: asks, stamp } = numbers.forFile(all);
  return {
    content: {
      title,
      at: Date.now(),
      saved,
      pages: all.map(({ id, title, about, widgets }) => ({
        id,
        title,
        ...(about && { about }),
        widgets: widgets.map((widget) => ({
          id: widget.id,
          name: numbers.nameOf(widget),
          place: widget.place,
          ...(widget.group && { group: widget.group }),
          ...(widget.locked && { locked: true }),
          fields: Object.fromEntries(
            DRAWN.flatMap((field) =>
              widget.fields[field] === undefined ? [] : [[field, widget.fields[field]]],
            ),
          ),
        })),
      })),
    },
    asking: { pages: asks, stamp },
  };
}
