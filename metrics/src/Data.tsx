// Where the numbers come from: adding a file, what doubtful columns hold, and what a year, a week and money are.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Popover } from 'radix-ui';
import { PropertyGroup, PropertyRow, Select } from '@canvas/design';
import { FilePlus } from '@canvas/design/icons';
import type { ModelEdit, ModelView } from '@canvas/design/model';
import type { About } from './about.ts';
import { Finder, Panel, entry, type Section } from './Choose.tsx';
import { askedOf, columnLine, type Doubt, type Holds } from './doubts.ts';
import { splitField } from './formula.ts';
import { partsIn } from './links.ts';

/** A file that data can come from, or a part of one, such as a sheet of a workbook. */
export interface DataFile {
  /** What is handed back to add it. */
  from: string;
  file: string;
  part?: string;
  /** Why it cannot be added. */
  problem?: string;
}

/** The files that there are, and adding one. What they throw shows beside the button. */
export interface DataFiles {
  list: () => Promise<DataFile[]>;
  onAdd: (from: string) => Promise<unknown>;
}

const says = (problem: unknown) =>
  problem instanceof Error ? problem.message.replaceAll('`', '') : 'This was not changed.';

function sectionsOf(files: DataFile[], onPick: (from: string) => void): Section[] {
  const item = ({ from, part, problem }: DataFile) =>
    entry(from, [part ?? from, problem].filter(Boolean).join(': '), () => onPick(from), {
      enabled: !problem,
    });
  const whole = files.filter(({ part }) => part === undefined);
  const books = [...new Set(files.flatMap(({ file, part }) => (part === undefined ? [] : [file])))];
  return [
    { items: whole.map(item) },
    ...books.map((title) => ({
      title,
      items: files.filter(({ file, part }) => file === title && part !== undefined).map(item),
    })),
  ];
}

/** A button with the files of the project under it. They are looked for each time. */
export function AddData({
  list,
  onAdd,
  name = 'Add data',
  asked = false,
  onAsked,
}: DataFiles & {
  name?: string;
  /** Whether something else asks to open it, and what is called once it is. */
  asked?: boolean;
  onAsked?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<DataFile[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [waits, setWaits] = useState(false);
  const show = (next: boolean) => {
    setOpen(next);
    if (!next) return;
    setFiles(null);
    setProblem(null);
    list().then(setFiles, (failed: unknown) => {
      setOpen(false);
      setProblem(says(failed));
    });
  };
  useEffect(() => {
    if (!asked) return;
    show(true);
    onAsked?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- it opens once for each time it is asked
  }, [asked]);
  const add = (from: string) => {
    setWaits(true);
    onAdd(from)
      .catch((failed: unknown) => setProblem(says(failed)))
      .finally(() => setWaits(false));
  };
  let content: ReactNode = <p className="dm-says dm-alone">Looking for files…</p>;
  if (files?.length)
    content = (
      <Finder name="Files" sections={sectionsOf(files, add)} onDone={() => setOpen(false)} />
    );
  else if (files)
    content = (
      <p className="dm-says dm-alone">
        Put a CSV or Excel file into the project, and it shows here.
      </p>
    );
  return (
    <div className="dm-files">
      <Popover.Root open={open} onOpenChange={show}>
        <Popover.Trigger className="dm-add" disabled={waits}>
          <FilePlus size={14} aria-hidden="true" />
          {waits ? 'Reading the file…' : name}
        </Popover.Trigger>
        <Panel name="Files">{content}</Panel>
      </Popover.Root>
      {problem && (
        <p className="dm-problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

export interface DataProps {
  view: ModelView;
  about: About;
  editable?: boolean;
  onEdit: (edits: ModelEdit[]) => Promise<unknown> | void;
}

/** The parts of a calendar line, as the metrics engine has them. */
interface Calendar {
  /** From 1. */
  first_month: number;
  /** Monday is 0. */
  week_start: number;
  pattern: string | null;
  named_by_start: boolean;
}
const USUAL: Calendar = { first_month: 1, week_start: 0, pattern: null, named_by_start: false };

const MONTHS = Array.from({ length: 12 }, (_, at): [string, string] => [
  String(at + 1),
  new Date(Date.UTC(2026, at, 1)).toLocaleString('en', { month: 'long', timeZone: 'UTC' }),
]);
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map(
  (day, at): [string, string] => [String(at), day],
);
const CURRENCIES =
  'USD EUR GBP JPY CNY AUD BRL CAD CHF CZK DKK HKD ILS INR KRW MXN NOK NZD PLN SEK SGD TRY ZAR'.split(
    ' ',
  );
const currencyNames = new Intl.DisplayNames('en', { type: 'currency' });

/** The panel of all of the data: its questions, its calendar and its currency. */
export function Data({ view, about, editable = true, onEdit }: DataProps) {
  const [problem, setProblem] = useState<string | null>(null);
  const edit = async (edits: ModelEdit[]) => {
    setProblem(null);
    try {
      await onEdit(edits);
      return true;
    } catch (failed) {
      setProblem(says(failed));
      return false;
    }
  };
  const put = (sort: 'calendar' | 'currency', parts: unknown, isNew: boolean) => {
    const line = { [sort]: parts };
    return edit([isNew ? { op: 'add', line } : { op: 'set', key: sort, line }]);
  };
  const calendar = partsIn<Calendar>(view, 'calendar')[0]?.parts ?? USUAL;
  const currency = partsIn<string>(view, 'currency')[0];
  // One choice can follow the other before the model here has the first, and goes on from it. A saved one can take a
  // while to come back, as while the page loads its data.
  const sent = useRef<Calendar | null>(null);
  const saving = useRef(0);
  useEffect(() => {
    if (!saving.current) sent.current = null;
  }, [view]);
  const set = (change: Partial<Calendar>) => {
    const next = { ...(sent.current ?? calendar), ...change };
    const isNew = !sent.current && !partsIn(view, 'calendar').length;
    sent.current = next;
    saving.current++;
    void put('calendar', next, isNew).then((isSaved) => {
      saving.current--;
      if (!isSaved && sent.current === next) sent.current = null;
    });
  };
  return (
    <div className="dm-metric">
      {problem && (
        <p className="dm-problem" role="alert">
          {problem}
        </p>
      )}
      {about.doubts.length > 0 && (
        <PropertyGroup label={about.doubts.length === 1 ? 'Question' : 'Questions'}>
          <ul className="dm-questions">
            {about.doubts.map(({ field, doubt }) => (
              <Question
                key={field}
                name={fieldIn(about, field)}
                doubt={doubt}
                editable={editable}
                onAnswer={(holds) => void edit([{ op: 'add', line: columnLine(field, holds) }])}
              />
            ))}
          </ul>
        </PropertyGroup>
      )}
      {about.wrongDates.map(({ message }) => (
        <p key={message} className="dm-problem">
          {message}
        </p>
      ))}
      <PropertyGroup label="Calendar">
        <PropertyRow label="Year from">
          <Select
            label="Year from"
            value={String(calendar.first_month)}
            options={MONTHS}
            disabled={!editable}
            onChange={(month) => set({ first_month: +month })}
          />
        </PropertyRow>
        {calendar.first_month !== 1 && (
          <PropertyRow label="Named by">
            <Select
              label="Named by"
              value={calendar.named_by_start ? 'start' : 'end'}
              options={[
                ['end', 'The year it ends in'],
                ['start', 'The year it starts in'],
              ]}
              disabled={!editable}
              onChange={(name) => set({ named_by_start: name === 'start' })}
            />
          </PropertyRow>
        )}
        <PropertyRow label="Months">
          <Select
            label="Months"
            value={calendar.pattern ?? ''}
            options={[
              ['', 'As in the calendar'],
              ...['4-4-5', '4-5-4', '5-4-4'].map((weeks): [string, string] => [
                weeks,
                `${weeks} weeks`,
              ]),
            ]}
            disabled={!editable}
            onChange={(weeks) => set({ pattern: weeks || null })}
          />
        </PropertyRow>
        <PropertyRow label="Week from">
          <Select
            label="Week from"
            value={String(calendar.week_start)}
            options={DAYS}
            disabled={!editable}
            onChange={(day) => set({ week_start: +day })}
          />
        </PropertyRow>
      </PropertyGroup>
      <PropertyGroup label="Money">
        <PropertyRow label="Currency">
          <Select
            label="Currency"
            value={currency?.parts ?? ''}
            options={[
              ...(currency ? [] : [['', 'Not set'] as [string, string]]),
              ...CURRENCIES.map((code): [string, string] => [
                code,
                `${currencyNames.of(code)} (${code})`,
              ]),
            ]}
            disabled={!editable}
            onChange={(code) => void put('currency', code, !currency)}
          />
        </PropertyRow>
      </PropertyGroup>
    </div>
  );
}

/** A field by its name, with its table where there is another one. */
export const fieldIn = (about: About, field: string) => {
  const own = splitField(field);
  return about.tables.length > 1 && own.table ? `${own.field} in ${own.table}` : own.field;
};

/** What a column holds, where its texts can mean two things. */
export function Question({
  name,
  doubt,
  editable,
  onAnswer,
}: {
  name: string;
  doubt: Doubt;
  editable: boolean;
  onAnswer: (holds: Holds) => void;
}) {
  const id = useId();
  const { why, answers } = askedOf(doubt);
  return (
    <li aria-labelledby={id}>
      <strong id={id}>{name}</strong>
      <p>{why}</p>
      {editable &&
        answers.map(({ title, so, holds }) => (
          <button key={title} type="button" className="dm-answer" onClick={() => onAnswer(holds)}>
            <span>{title}</span>
            {so && <small>{so}</small>}
          </button>
        ))}
    </li>
  );
}
