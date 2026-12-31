// Changing the title or the words of a widget by hand. From the first letter to the end it is one step of undo.
import { useCallback, useMemo, useRef, useState } from 'react';
import { makeRoom, type Boarding } from '@dashboard-canvas/board';
import type { Field, Writing } from './Words';
import type { PageWidgets, Shown } from './widgets';

let runs = 0;
/** A name for steps that are one step of undo together. */
export const newRun = (): string => `write ${++runs}`;

export function useWriting(
  widgets: PageWidgets,
  board: Boarding<Shown>,
): {
  /** For the texts themselves. The same object until the writing begins or ends. */
  writing: Writing;
  /** Goes into a text. With the `run` of the step that made the widget, undo takes back both at once. */
  begin: (id: string, field: Field, run?: string) => void;
  /** What a double-click was on, or what a widget has where it was none of its texts. */
  pointed: (widget: Shown) => Field;
} {
  const [wants, setWants] = useState<{ id: string; field: Field; run: string } | null>(null);
  // It can be deleted, or be on a page that was left.
  const at = wants && board.widgets.some((one) => one.id === wants.id) ? wants : null;
  // Undo and redo then bring back the widget, and not the writing.
  if (wants && !at) setWants(null);
  const latest = useRef({ at, widgets, narrow: board.narrow });
  latest.current = { at, widgets, narrow: board.narrow };
  const pointedAt = useRef<Field | null>(null);

  const begin = useCallback((id: string, field: Field, run = newRun()) => {
    setWants({ id, field, run });
  }, []);
  const write = useCallback((words: string) => {
    const { at, widgets } = latest.current;
    const title = at?.field === 'title' ? 'Title' : 'Words';
    if (at) widgets.edit(title, at.id, { [at.field]: words }, undefined, at.run);
  }, []);
  const grow = useCallback((rows: number) => {
    const { at, widgets, narrow } = latest.current;
    const all = widgets.widgets();
    const widget = all.find((one) => one.id === at?.id);
    // In a narrow window the sizes that show are not the real ones.
    if (!at || !widget || widget.locked || narrow) return;
    const place = { ...widget.place, h: widget.place.h + rows };
    const next = makeRoom(all, new Map([[at.id, place]]), { gives: 's' });
    widgets.edit('Words', at.id, {}, next, at.run);
  }, []);
  const end = useCallback((back: boolean) => {
    const { at, widgets } = latest.current;
    if (!at) return;
    widgets.endRun();
    setWants(null);
    if (back)
      document
        .querySelector<HTMLElement>(`.db-board > [data-widget="${CSS.escape(at.id)}"]`)
        ?.focus({ preventScroll: true });
  }, []);
  const point = useCallback((field: Field) => {
    // Only for the double-click that is on its way to the board.
    pointedAt.current = field;
    setTimeout(() => (pointedAt.current = null));
  }, []);
  const pointed = (widget: Shown): Field => {
    const { type, title, words } = widget.fields;
    // The line under a title is changed where it stands.
    if (type !== 'words') return words ? (pointedAt.current ?? 'title') : 'title';
    return pointedAt.current ?? (title && !words ? 'title' : 'words');
  };
  const [id, field] = [at?.id, at?.field];
  const writing = useMemo(
    () => ({ at: id && field ? { id, field } : null, write, grow, end, point }),
    [id, field, write, grow, end, point],
  );
  return { writing, begin, pointed };
}
