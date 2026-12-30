// The screen before a dashboard is saved as an HTML file: how large it gets, what to look at first, and the rows that
// somebody can add. Whoever has the file can read all of it.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog } from 'radix-ui';
import { Button, Checkbox, IconButton, readExport } from '@canvas/design';
import { ChevronDown, ChevronRight, X } from '@canvas/design/icons';
import type { Format } from '../src/Frame';
import type { LiveDashboard } from '../src/live';
import type { Numbers } from '../src/numbers';
import { contentOf } from './content';
import { send } from './send';
import './saving.css';

interface Warning {
  code: string;
  page?: string;
  widget?: string;
  table?: string;
  message: string;
}
interface Offered {
  table: string;
  rows: number;
  columns: { name: string; bytes: number; personal?: string }[];
}
interface Look {
  /** Of the file without any rows. */
  bytes: number;
  warnings: Warning[];
  offer: Offered[];
}

/** So many things to look at show at once. */
const FEW = 3;
/** Above this many bytes, a file is hard to send. */
const LARGE = 10_000_000;

const LOOKS_LIKE: Record<string, string> = {
  email: 'email addresses',
  phone: 'phone numbers',
  address: 'addresses',
  birthday: 'dates of birth',
  number: 'personal numbers',
  private: 'private details',
  name: 'names of people',
  person: 'codes of people',
  free_text: 'free text',
};

const sizeOf = (bytes: number): string =>
  bytes < 950_000
    ? `${Math.max(1, Math.round(bytes / 1000))} KB`
    : `${(bytes / 1e6).toFixed(bytes < 9.95e6 ? 1 : 0)} MB`;

/** For the Export menu. */
export const htmlFile = (dashboard: LiveDashboard, numbers: Numbers): Format => ({
  id: 'html',
  title: 'HTML file',
  what: 'HTML file',
  before: ({ make, close }) => (
    <Saving
      dashboard={dashboard}
      numbers={numbers}
      onClose={close}
      onSave={(body) =>
        make(async (stop) => {
          const answer = await send('export', body, stop);
          const [said, file] = await readExport<{ file: string; note: string | null }>(
            await answer.blob(),
          );
          return {
            file: said.file,
            content: new Blob([file], { type: 'text/html' }),
            looks: said.note ? [{ words: said.note }] : [],
          };
        })
      }
    />
  ),
});

function Saving({
  dashboard,
  numbers,
  onClose,
  onSave,
}: {
  dashboard: LiveDashboard;
  numbers: Numbers;
  onClose: () => void;
  onSave: (body: object) => void;
}) {
  // It is about the dashboard as it was when this was opened, whatever changes behind it.
  const [taken] = useState(() => {
    try {
      return contentOf(dashboard, numbers);
    } catch (error) {
      return error as Error;
    }
  });
  const [look, setLook] = useState<Look | null>(null);
  const [failed, setFailed] = useState(taken instanceof Error ? taken.message : null);
  const [rearrange, setRearrange] = useState(true);
  const [ticked, setTicked] = useState<Map<string, Set<string>>>(new Map());
  const box = useRef<HTMLDivElement>(null);
  const { path } = dashboard;
  useEffect(() => {
    if (taken instanceof Error) return;
    const stop = new AbortController();
    send('export/look', { path, ...taken.asking }, stop.signal)
      .then((answer) => answer.json())
      .then(setLook)
      .catch((error: unknown) => {
        if (!stop.signal.aborted) setFailed((error as Error).message);
      });
    return () => stop.abort();
  }, [taken, path]);

  const looks = useMemo(
    () =>
      look && !(taken instanceof Error)
        ? toLookAt(
            // Whoever adds the rows of a table knows that they can be read.
            look.warnings.filter(
              ({ code, table }) => code !== 'as_rows' || !ticked.get(table!)?.size,
            ),
            taken.content.pages,
          )
        : [],
    [look, taken, ticked],
  );
  const tables = (look?.offer ?? []).filter(({ table }) => ticked.get(table)?.size);
  const more = tables.flatMap(({ table, columns }) =>
    columns.filter(({ name }) => ticked.get(table)!.has(name)),
  );
  const bytes = (look?.bytes ?? 0) + more.reduce((sum, column) => sum + column.bytes, 0);

  const save = () => {
    if (!look || taken instanceof Error) return;
    const rows = tables.map(({ table, columns }) => ({
      table,
      columns: columns.flatMap(({ name }) => (ticked.get(table)!.has(name) ? name : [])),
    }));
    const content = { ...taken.content, rows: rows.map(({ table }) => table), rearrange };
    onSave({ path, ...taken.asking, rows, content });
  };
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="dc-dialog-overlay" />
        <Dialog.Content
          ref={box}
          className="dc-dialog dc-file-dialog db-saving"
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            box.current?.focus();
          }}
          onCloseAutoFocus={(e) => {
            // The menu that it was opened from has gone.
            e.preventDefault();
            document.getElementById('dc-page')?.focus({ preventScroll: true });
          }}
        >
          <header className="dc-dialog-header">
            <Dialog.Title className="dc-dialog-title">Save as an HTML file</Dialog.Title>
            <Dialog.Close asChild>
              <IconButton label="Close" size="sm">
                <X size={16} aria-hidden="true" />
              </IconButton>
            </Dialog.Close>
          </header>
          <div className="dc-dialog-body">
            <p role="status">
              {failed ??
                (look
                  ? `${sizeOf(bytes)}. It opens in any browser, also offline.`
                  : 'Adding up the numbers…')}
            </p>
            {look && !failed && (
              <>
                {bytes > LARGE && <p>This is large to send.</p>}
                {looks.length > 0 && <Looks all={looks} />}
                <Checkbox checked={rearrange} onChange={setRearrange}>
                  Readers can rearrange it
                </Checkbox>
                {look.offer.length > 0 && (
                  <Add offer={look.offer} ticked={ticked} onTick={setTicked} />
                )}
              </>
            )}
          </div>
          <footer className="dc-dialog-footer">
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" disabled={!look || !!failed} onClick={save}>
              Save
            </Button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const listed = new Intl.ListFormat('en', { type: 'conjunction' });
/** What can be said once for all tables that it is true of. */
const OF_TABLES: Record<string, (tables: string) => string> = {
  as_rows: (tables) => `The rows of ${tables} can be read from the totals.`,
  small: (tables) =>
    `Some totals of ${tables} are of fewer than five rows, which can point to one person.`,
};

/** Each thing once, with the widget that it is about. The size has a line of its own. */
function toLookAt(
  warnings: Warning[],
  pages: { id: string; title: string; widgets: { id: string; name: string }[] }[],
): string[] {
  const tables = (code: string) => [
    ...new Set(warnings.flatMap((one) => (one.code === code && one.table) || [])),
  ];
  const all = warnings
    .filter(({ code }) => code !== 'large')
    .map(({ code, page, widget, table, message }) => {
      const says = table && OF_TABLES[code];
      if (says) return says(listed.format(tables(code)));
      const on = pages.find(({ id }) => id === page);
      const about = widget && on?.widgets.find(({ id }) => id === widget)?.name;
      return about ? `${about}: ${message}` : message;
    });
  return [...new Set(all)];
}

function Looks({ all }: { all: string[] }) {
  const [showsAll, setShowsAll] = useState(false);
  const shown = showsAll ? all : all.slice(0, FEW);
  return (
    <section aria-label="Before you share it">
      <h3>Before you share it</h3>
      <ul>
        {shown.map((words) => (
          <li key={words}>{words}</li>
        ))}
      </ul>
      {all.length > shown.length && (
        <Button size="sm" variant="ghost" onClick={() => setShowsAll(true)}>
          Show {all.length - shown.length} more
        </Button>
      )}
    </section>
  );
}

function Add({
  offer,
  ticked,
  onTick,
}: {
  offer: Offered[];
  ticked: Map<string, Set<string>>;
  onTick: (next: Map<string, Set<string>>) => void;
}) {
  const [open, setOpen] = useState(false);
  const tick = (table: string, columns: string[]) =>
    onTick(new Map(ticked).set(table, new Set(columns)));
  const Icon = open ? ChevronDown : ChevronRight;
  return (
    <section aria-label="Rows">
      <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon size={16} aria-hidden="true" />
        Add rows
      </Button>
      {open && <p>With them, a number can show the rows behind it.</p>}
      {open &&
        offer.map(({ table, rows, columns }) => {
          const own = ticked.get(table) ?? new Set();
          const safe = columns.filter(({ personal }) => !personal).map(({ name }) => name);
          return (
            <div key={table} className="db-saving-table">
              <Checkbox
                checked={own.size > 0}
                onChange={(on) => tick(table, on ? (safe.length ? safe : [columns[0]!.name]) : [])}
              >
                {table}, {rows.toLocaleString()} {rows === 1 ? 'row' : 'rows'}
              </Checkbox>
              {own.size > 0 && (
                <ul aria-label={`Columns of ${table}`}>
                  {columns.map(({ name, bytes, personal }) => (
                    <li key={name}>
                      <Checkbox
                        checked={own.has(name)}
                        onChange={(on) =>
                          tick(table, on ? [...own, name] : [...own].filter((one) => one !== name))
                        }
                      >
                        {name}
                      </Checkbox>
                      <span>
                        {personal && `Looks like ${LOOKS_LIKE[personal] ?? 'something personal'}. `}
                        {sizeOf(bytes)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
    </section>
  );
}
