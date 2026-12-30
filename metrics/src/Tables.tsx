// The panels of what the picture of the data shows: a table, a field that its file has, and a link.
import { useState } from 'react';
import { IconButton, PropertyGroup, PropertyRow, Select } from '@canvas/design';
import { Link, Plus, Sigma, Table as TableSign, Trash2, X } from '@canvas/design/icons';
import type { MetricLink } from '@canvas/design/metrics';
import type { ModelEdit, ModelView } from '@canvas/design/model';
import { numberText } from '@dashboard-canvas/widgets';
import type { About } from './about.ts';
import { ChipFinder, FinderButton, fieldSections } from './Choose.tsx';
import { Question, fieldIn } from './Data.tsx';
import { doingWith } from './doing.ts';
import { columnLine, holdsText, type Holds as Held } from './doubts.ts';
import { Holds, fieldKeyOf } from './Field.tsx';
import { joinField, splitField } from './formula.ts';
import { levelsName } from './levels.ts';
import {
  columnKeyOf,
  findLink,
  linkInKey,
  linkKeyOf,
  partsIn,
  saysOnce,
  tableOfSide,
  type LinkIn,
} from './links.ts';
import { keyOf } from './Metric.tsx';
import { CALENDAR, firstOf, metricLabel } from './naming.ts';
import { KIND_SIGNS, sortOfKind, upper } from './words.ts';

export interface TablesProps {
  view: ModelView;
  about: About;
  /** The key of what is open, from `columnKeyOf`, `linkKeyOf` or the line of a table. */
  open: string;
  editable?: boolean;
  onEdit: (edits: ModelEdit[]) => void | Promise<unknown>;
  onOpen: (key: string, isFresh?: boolean) => void;
}

const alike = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const ownIn = (field: string, table: string) => alike(splitField(field).table, table);

/** All fields of the tables that are there, by table. */
export const allFields = (about: About, isWanted: (table: string) => boolean = () => true) =>
  about.known.tables
    .filter(({ name }) => isWanted(name))
    .flatMap(({ name, columns }) => columns.map((column) => joinField(name, column.name)));

/** The links of a table or a field, each to open. */
function Links({
  about,
  links,
  onOpen,
}: {
  about: About;
  links: LinkIn[];
  onOpen: TablesProps['onOpen'];
}) {
  return (
    <div className="dm-used">
      {links.map((link) => (
        <button
          key={link.key}
          type="button"
          className="dm-chip"
          onClick={() => onOpen(linkKeyOf(link))}
        >
          {linkText(about, link)}
        </button>
      ))}
    </div>
  );
}

export const linkText = (about: About, { from, to }: Pick<LinkIn, 'from' | 'to'>): string => {
  const side = (fields: string[]) => fields.map((field) => fieldIn(about, field)).join(', ');
  return `${side(from)} is ${side(to)}`;
};

/** A table: where its rows come from, its date, its links, and taking it out. */
export function TablePanel(props: TablesProps) {
  const { view, about, open, editable = true, onEdit, onOpen } = props;
  const table = about.tables.find(({ key }) => key === open);
  if (!table) return <p className="dm-says">This table is not here any more.</p>;
  const doing = doingWith(about, view, onEdit, onOpen);
  const { name, from, date, columns } = table;
  const links = about.links.filter((link) =>
    [...link.from, ...link.to].some((field) => ownIn(field, name)),
  );
  const dates = (columns ?? []).filter(({ kind }) => sortOfKind(kind) === 'date');
  const by = about.dates[name];
  const count = columns && about.rowsOf(name);
  const setDate = (next: string) => {
    const line = { table: { name, ...(from && { from }), ...(next && { date: next }) } };
    void doing.edit([{ op: 'set', key: open, line }]);
  };
  return (
    <div className="dm-metric">
      <div className="dm-named">
        <h3>{name}</h3>
        {from && <p className="dm-says">{from}</p>}
        <p className="dm-says">
          {count === null ? 'It has no data yet.' : `${numberText(count)} rows`}
        </p>
      </div>
      {dates.length > 0 && (
        <PropertyGroup label="Calendar">
          <PropertyRow label="Goes by">
            <Select
              label="Goes by"
              value={date ?? ''}
              disabled={!editable}
              options={[
                ['', by && !date ? `${fieldIn(about, by)}, found by itself` : 'Found by itself'],
                ...dates.map((one): [string, string] => [one.name, one.name]),
              ]}
              onChange={setDate}
            />
          </PropertyRow>
        </PropertyGroup>
      )}
      {links.length > 0 && (
        <PropertyGroup label="Links">
          <Links about={about} links={links} onOpen={onOpen} />
        </PropertyGroup>
      )}
      {editable && (
        <div className="dm-built">
          {columns && (
            <FinderButton
              name="New field"
              sections={fieldSections(about.fieldsFor(name), (from) => doing.field(name, from))}
              trigger={
                <button type="button" className="dm-add">
                  <Plus size={14} aria-hidden="true" />
                  New field
                </button>
              }
            />
          )}
          <button type="button" className="dm-add" onClick={() => doing.removeTable(table)}>
            <Trash2 size={14} aria-hidden="true" />
            Remove from the data
          </button>
        </div>
      )}
    </div>
  );
}

/** A field that the file has. One that the model works out has a panel of its own, `Field`. */
export function ColumnPanel(props: TablesProps) {
  const { view, about, open, editable = true, onEdit, onOpen } = props;
  const [problem, setProblem] = useState<string | null>(null);
  const field = open.slice(columnKeyOf('').length);
  const own = splitField(field);
  const column = about.known.tables
    .find(({ name }) => alike(name, own.table))
    ?.columns.find(({ name }) => alike(name, own.field));
  if (!column) return <p className="dm-says">This field is not here any more.</p>;
  const doing = doingWith(about, view, onEdit, onOpen);
  const held = partsIn<{ field: string } & Held>(view, 'column').find(({ parts }) =>
    alike(parts.field, field),
  );
  const links = about.links.filter(({ from, to }) =>
    [...from, ...to].some((one) => alike(one, field)),
  );
  const uses = about.usesOf(field);
  return (
    <div className="dm-metric">
      <div className="dm-named">
        <h3>{own.field}</h3>
        <p className="dm-says">
          {held ? holdsText(held.parts) : upper(KIND_SIGNS[sortOfKind(column.kind)][1])}
        </p>
        {held && editable && (
          <button
            type="button"
            className="dm-add"
            onClick={() => void doing.edit([{ op: 'remove', key: held.key }])}
          >
            Ask again what it holds
          </button>
        )}
      </div>
      {column.doubt && !held ? (
        <ul className="dm-questions">
          <Question
            name="What does it hold?"
            doubt={column.doubt}
            editable={editable}
            onAnswer={(holds) => void doing.edit([{ op: 'add', line: columnLine(field, holds) }])}
          />
        </ul>
      ) : (
        <Holds field={field} is={{ field }} about={about} isSaved />
      )}
      {(links.length > 0 || (editable && about.known.tables.length > 1)) && (
        <PropertyGroup label="Links">
          {links.length > 0 && <Links about={about} links={links} onOpen={onOpen} />}
          {editable && (
            <FinderButton
              name="The same field elsewhere"
              sections={fieldSections(
                allFields(about, (table) => !alike(table, own.table)),
                (to) => setProblem(doing.link([field], [to])),
              )}
              trigger={
                <button type="button" className="dm-add">
                  <Link size={14} aria-hidden="true" />
                  Link to another table
                </button>
              }
            />
          )}
          {problem && (
            <p className="dm-problem" role="alert">
              {problem}
            </p>
          )}
        </PropertyGroup>
      )}
      {uses.metrics.length + uses.fields.length + uses.levels.length > 0 && (
        <PropertyGroup label="Used in">
          <div className="dm-used">
            {uses.metrics.map((metric) => (
              <button
                key={metric.name}
                type="button"
                className="dm-chip"
                onClick={() => onOpen(keyOf(metric.name))}
              >
                {metricLabel(metric)}
              </button>
            ))}
            {uses.fields.map((one) => (
              <button
                key={one}
                type="button"
                className="dm-chip"
                onClick={() => onOpen(fieldKeyOf(one))}
              >
                {splitField(one).field}
              </button>
            ))}
            {uses.levels.map((one) => (
              <button
                key={one.key}
                type="button"
                className="dm-chip"
                onClick={() => onOpen(one.key)}
              >
                {levelsName(one)}
              </button>
            ))}
          </div>
        </PropertyGroup>
      )}
      {editable && (
        <div className="dm-built">
          <button
            type="button"
            className="dm-add"
            onClick={() => doing.metric(firstOf({ field }, about.known.tables))}
          >
            <Sigma size={14} aria-hidden="true" />
            New metric
          </button>
          <button
            type="button"
            className="dm-add"
            onClick={() => doing.field(splitField(field).table, field)}
          >
            <TableSign size={14} aria-hidden="true" />
            New field from this
          </button>
        </div>
      )}
    </div>
  );
}

/** How a link fits the rows, in a sentence. */
export function fitText({ from, to, both, fits }: LinkIn): { says: string; isWrong: boolean } {
  if (!fits) return { says: 'One of the tables has no data yet.', isWrong: false };
  if (fits.problem) return { says: saysOnce(fits.problem.message), isWrong: true };
  const own = fitOf(tableOfSide(from), fits);
  const blank = 'They count under a blank.';
  if (!both || !fits.back || own.isNone)
    return {
      says: own.isAll || own.isNone ? own.says : `${own.says} ${blank}`,
      isWrong: !own.isAll,
    };
  // A customer without a tag is nothing wrong. Only a link that matches nothing is.
  const other = fitOf(tableOfSide(to), fits.back);
  const says = [own.says, other.says, ...(own.isAll && other.isAll ? [] : [blank])];
  return { says: says.join(' '), isWrong: false };
}

function fitOf(table: string, fits: MetricLink): { says: string; isAll?: true; isNone?: true } {
  const rows = `${numberText(fits.rows)} ${fits.rows === 1 ? 'row' : 'rows'} of ${table}`;
  if (!fits.unmatched) return { says: `All ${rows} have a match.`, isAll: true };
  const some = fits.examples.slice(0, 3).map((one) => (one === 'a blank' ? one : `“${one}”`));
  if (fits.unmatched === fits.rows)
    return { says: `None of the ${rows} has a match, such as ${some.join(', ')}.`, isNone: true };
  return {
    says: `${numberText(fits.unmatched)} of ${rows} have no match, such as ${some.join(', ')}.`,
  };
}

const oneText = (many: string, one: string) =>
  `Many rows of ${many} belong to one of ${one}, so what ${one} holds can divide ${many}.`;

/** What a link does to totals when a row matches several. */
function severalText({ from, to, fits }: LinkIn): string {
  const [a, b] = [tableOfSide(from), tableOfSide(to)];
  const says = [
    [a, b, fits],
    [b, a, fits?.back],
  ] as const;
  const found = says.flatMap(([one, other, fit]) =>
    fit?.several
      ? [
          `${numberText(fit.several)} of ${numberText(fit.rows)} rows of ${one} match more than one of ${other}, up to ${numberText(fit.most ?? 2)}.`,
        ]
      : [],
  );
  const end = found.length
    ? 'Such a row counts under each of them, and once in the total.'
    : 'No row matches more than one so far.';
  return [...found, end].join(' ');
}

/** A link: the fields that mean the same, and how it fits the rows. It can be one that is not saved yet. */
export function LinkPanel(props: TablesProps & { onClose: () => void }) {
  const { view, about, open, editable = true, onEdit, onOpen, onClose } = props;
  const [problem, setProblem] = useState<string | null>(null);
  const asked = linkInKey(open);
  if (!asked) return null;
  const saved = findLink(about.links, asked.from, asked.to);
  const { from, to } = saved ?? asked;
  const problemOf = saved ? saved.fits?.problem : about.fitOf(from, to)?.problem;
  const missing = saved ? undefined : problemOf?.message;
  if (!saved && !missing) return <p className="dm-says">This link is not here any more.</p>;
  const doing = doingWith(about, view, onEdit, onOpen);
  const [many, one] = [tableOfSide(from), tableOfSide(to)];
  const take = (from: string[], to: string[]) =>
    setProblem(saved?.both ? doing.several(from, to, saved) : doing.link(from, to, saved));
  const put = (all: string[], at: number, field: string) =>
    all.map((one, i) => (i === at ? field : one));
  const chip = (side: 'from' | 'to', at: number) => {
    const all = side === 'from' ? from : to;
    const field = all[at]!;
    const isCalendar = splitField(field).table === CALENDAR;
    const table = side === 'from' ? many : one;
    return (
      <ChipFinder
        name={`Field of ${isCalendar ? 'the calendar' : table}`}
        text={splitField(field).field}
        disabled={!editable || isCalendar}
        sections={fieldSections(
          allFields(about, (name) => alike(name, table)),
          (next) =>
            side === 'from' ? take(put(from, at, next), to) : take(from, put(to, at, next)),
          { now: [field] },
        )}
      />
    );
  };
  // One with a part of the calendar goes only from many rows to one.
  const isPlain =
    saved?.fits && !saved.fits.problem && !saved.both && !from.some((one) => ownIn(one, CALENDAR));
  const without = (all: string[], at: number) => all.filter((_, i) => i !== at);
  const fit = saved ? fitText(saved) : null;
  return (
    <div className="dm-metric">
      <div className="dm-pairs">
        <strong>{many}</strong>
        <span />
        <strong>{one}</strong>
        <span />
        {from.map((field, at) => (
          <div key={`${field} ${to[at]}`} role="group" aria-label={`Pair ${at + 1}`}>
            {chip('from', at)}
            <span className="dm-word">is</span>
            {chip('to', at)}
            {editable && from.length > 1 ? (
              <IconButton
                size="sm"
                label="Remove this pair"
                onClick={() =>
                  saved
                    ? take(without(from, at), without(to, at))
                    : onOpen(linkKeyOf({ from: without(from, at), to: without(to, at) }))
                }
              >
                <X size={14} aria-hidden="true" />
              </IconButton>
            ) : (
              <span />
            )}
          </div>
        ))}
      </div>
      {editable && (
        <NextPair
          about={about}
          tables={[many, one]}
          onPair={(a, b) => take([...from, a], [...to, b])}
        />
      )}
      {fit ? (
        <p className={fit.isWrong ? 'dm-problem' : 'dm-says'}>{fit.says}</p>
      ) : (
        <p className="dm-problem">
          {missing && saysOnce(missing)} Add another field that both have, so that each row finds
          its own.
        </p>
      )}
      {editable && problemOf?.code === 'repeated_key' && (
        <>
          <p className="dm-says">
            Or a row can belong to several, such as a customer with two tags.
          </p>
          <button
            type="button"
            className="dm-add"
            onClick={() => setProblem(doing.several(from, to, saved))}
          >
            <Link size={14} aria-hidden="true" />
            Let a row match several
          </button>
        </>
      )}
      {saved?.fits && !saved.fits.problem && (
        <p className="dm-says">{saved.both ? severalText(saved) : oneText(many, one)}</p>
      )}
      {editable && isPlain && (
        <button
          type="button"
          className="dm-add"
          onClick={() => setProblem(doing.several(from, to, saved))}
        >
          <Link size={14} aria-hidden="true" />
          Divide {one} by {many} too
        </button>
      )}
      {problem && (
        <p className="dm-problem" role="alert">
          {problem}
        </p>
      )}
      {editable && (
        <button
          type="button"
          className="dm-add"
          onClick={() =>
            saved
              ? void doing
                  .edit([{ op: 'remove', key: saved.key }])
                  .then((done) => done && onClose())
              : onClose()
          }
        >
          <Trash2 size={14} aria-hidden="true" />
          {saved ? 'Remove the link' : 'Do not link them'}
        </button>
      )}
    </div>
  );
}

/** Two more fields that mean the same. The second is asked for once there is a first. */
function NextPair({
  about,
  tables: [many, one],
  onPair,
}: {
  about: About;
  tables: [string, string];
  onPair: (a: string, b: string) => void;
}) {
  const [first, setFirst] = useState<string | null>(null);
  const sections = (table: string, onPick: (field: string) => void) =>
    fieldSections(
      allFields(about, (name) => alike(name, table)),
      onPick,
    );
  if (first)
    return (
      <div className="dm-words">
        <span>{splitField(first).field}</span>
        <span className="dm-word">is</span>
        <ChipFinder
          name={`Field of ${one}`}
          text="Choose"
          isOpen
          sections={sections(one, (second) => {
            setFirst(null);
            onPair(first, second);
          })}
        />
        <IconButton size="sm" label="Cancel" onClick={() => setFirst(null)}>
          <X size={14} aria-hidden="true" />
        </IconButton>
      </div>
    );
  return (
    <FinderButton
      name={`Field of ${many}`}
      sections={sections(many, setFirst)}
      trigger={
        <button type="button" className="dm-add">
          <Plus size={14} aria-hidden="true" />
          And another field
        </button>
      }
    />
  );
}
