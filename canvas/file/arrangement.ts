// Where a reader has the widgets of a saved file, on every page of it. It holds what `board/` changes, and knows what is
// other than in the file as it was first saved.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Edits, samePlace, type Place } from '@dashboard-canvas/board';
import type { Shown } from '../src/widgets';
import type { Content } from './content';

type Places = Record<string, Place>;

const isAlike = (a: Places, b: Places): boolean => {
  const ids = Object.keys(a);
  return (
    ids.length === Object.keys(b).length && ids.every((id) => b[id] && samePlace(a[id]!, b[id]))
  );
};

export interface Arrangement {
  /** The widgets of a page, to give to the board. */
  on: (page: string) => Edits<Shown>;
  /** The widgets that are not where the file had them first. */
  moved: Places;
  isMoved: boolean;
  /** Whether some of it is in no copy yet. */
  isLoose: boolean;
  /** These are in a copy now. */
  keep: (places: Places) => void;
  /** Puts everything where the file had it first. On each page it is one step to undo. */
  putBack: () => void;
}

export function useArrangement({ pages, reader }: Content): Arrangement {
  const all = useMemo(() => {
    const places = reader?.places ?? {};
    const placed = (widget: Shown): Shown => ({
      ...widget,
      place: Object.hasOwn(places, widget.id) ? places[widget.id]! : widget.place,
    });
    return new Map(pages.map(({ id, widgets }) => [id, new Edits(widgets.map(placed))]));
  }, [pages, reader]);
  const first = useMemo(
    () => new Map(pages.flatMap(({ widgets }) => widgets.map(({ id, place }) => [id, place]))),
    [pages],
  );
  const subscribe = useCallback(
    (listener: () => void) => {
      const stops = [...all.values()].map((edits) => edits.subscribe(listener));
      return () => stops.forEach((stop) => stop());
    },
    [all],
  );
  const now = useSyncExternalStore(subscribe, () =>
    JSON.stringify(
      [...all.values()].flatMap((edits) =>
        edits
          .widgets()
          .flatMap(({ id, place }) => (samePlace(place, first.get(id)!) ? [] : [[id, place]])),
      ),
    ),
  );
  const moved = useMemo(() => Object.fromEntries(JSON.parse(now) as [string, Place][]), [now]);
  const [kept, keep] = useState<Places>(reader?.places ?? {});
  const isMoved = Object.keys(moved).length > 0;
  // With everything put back there is nothing to keep.
  const isLoose = isMoved && !isAlike(moved, kept);
  useEffect(() => {
    if (!isLoose) return;
    // The browser asks before the page goes.
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', ask);
    return () => removeEventListener('beforeunload', ask);
  }, [isLoose]);
  return {
    on: (page) => all.get(page)!,
    moved,
    isMoved,
    isLoose,
    keep,
    putBack: () => {
      for (const edits of all.values())
        edits.change(
          'Put back',
          new Map(edits.widgets().map((one) => [one.id, { ...one, place: first.get(one.id)! }])),
        );
    },
  };
}
