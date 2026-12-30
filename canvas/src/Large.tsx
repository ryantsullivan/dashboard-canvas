// One widget as large as the page, over the page that it stands on: with the filters that change it, the formula of its
// numbers, and the rows behind a big number. What is picked here is picked on the page too.
import { useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { Button, typesIn } from '@canvas/design';
import { ArrowLeft } from '@canvas/design/icons';
import { Rows } from '@dashboard-canvas/widgets';
import { useDrawn } from './Content';
import { WidgetContent } from './Widget';
import type { Numbers } from './numbers';
import type { Shown } from './widgets';

/** Whether a widget can be shown large. Words are read where they are, and a filter is no more when it is large. */
export const opensLarge = ({ fields }: Shown): boolean => fields.type === 'data';

/** The page, and one widget over it. The page stays as it is, so that nothing has moved on the way back. */
export function WithLarge({ large, children }: { large: ReactNode; children: ReactNode }) {
  return (
    <div className="db-here">
      <div className="db-beneath" inert={!!large}>
        {children}
      </div>
      {large}
    </div>
  );
}

export function Large({
  widget,
  widgets,
  numbers,
  mayShowRows = true,
  onBack,
}: {
  widget: Shown;
  /** The page, in the order in which it is read. */
  widgets: Shown[];
  numbers: Numbers;
  /** Whether the rows are there to be shown. */
  mayShowRows?: boolean;
  onBack: () => void;
}) {
  const { id } = widget;
  const drawn = useDrawn(id);
  const standing = useSyncExternalStore(numbers.subscribe, numbers.getStanding);
  const model = useSyncExternalStore(numbers.subscribe, numbers.getModel);
  const controls = useMemo(
    () => {
      const ids = new Set(numbers.controlsOf(id));
      return widgets.filter((one) => ids.has(one.id));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- what is drawn and the data say when it is another
    [numbers, id, widgets, drawn, standing],
  );
  const formulas = useMemo(
    () => numbers.formulasOf(id),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as above
    [numbers, id, widget, drawn, model],
  );
  const rows = useMemo(() => {
    if (!mayShowRows || drawn.is !== 'number' || !drawn.asked.answer) return null;
    const found = numbers.behind(id, null, 0);
    return typeof found === 'string' ? null : found;
  }, [numbers, id, mayShowRows, drawn]);

  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => back.current?.focus({ preventScroll: true }), [id]);
  const latest = useRef(onBack);
  latest.current = onBack;
  useEffect(() => {
    // What has a use for Escape takes it first: a menu, a field, or the last pick in a table.
    const keys = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || typesIn(e.target)) return;
      const at = document.activeElement;
      // A press beside a button gives the keys to the page.
      if (at && at !== document.body && !at.closest('.db-main')) return;
      e.preventDefault();
      latest.current();
    };
    addEventListener('keydown', keys);
    return () => removeEventListener('keydown', keys);
  }, []);

  return (
    <div className="db-large" role="group" aria-label={`${numbers.nameOf(widget)}, large`}>
      <div className="db-large-head">
        <Button ref={back} variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft size={16} aria-hidden="true" />
          Back
        </Button>
        {controls.map((one) => (
          <div
            key={one.id}
            className="db-large-control"
            style={{ width: `${one.place.w * 18}px`, height: `${one.place.h * 16 - 12}px` }}
          >
            <WidgetContent widget={one} />
          </div>
        ))}
      </div>
      <div className="db-large-widget" data-widget={id} data-rows={rows ? '' : undefined}>
        <WidgetContent widget={widget} />
      </div>
      {rows && (
        <div className="db-large-rows">
          <h3>Rows</h3>
          <Rows name="Rows" rows={rows} />
        </div>
      )}
      {formulas.length > 0 && (
        <dl className="db-large-formulas" aria-label="Formulas">
          {formulas.map(({ name, is }) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{is}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
