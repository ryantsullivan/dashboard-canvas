// What is done to the model from more than one place: the list, the picture of the tables, and the panels.
import type { ModelEdit } from '@canvas/design/model';
import type { About } from './about.ts';
import { joinField, splitField, type Expr } from './formula.ts';
import { fieldKeyOf } from './Field.tsx';
import { linkKeyOf, linkOf, partsIn, severalOf, type LinkIn, type TableIn } from './links.ts';
import { beginKeyOf, levelsKeyOf, levelsProblem, settled, type LevelsIn } from './levels.ts';
import { keyOf } from './Metric.tsx';
import { freeField, newMetric } from './naming.ts';
import type { ModelView } from '@canvas/design/model';

export interface Doing {
  /** All of the edits, or none. Whoever has the model says why not. */
  edit: (edits: ModelEdit[]) => Promise<boolean>;
  metric: (is: Expr) => void;
  /** One more field of a table, which begins as another one of its rows. */
  field: (table: string, from: string) => void;
  /** Links two sides, in the order that fits the rows. `was` is the link that it takes the place of. */
  link: (one: string[], other: string[], was?: LinkIn) => string | null;
  /** The same where a row of either can match several of the other. */
  several: (one: string[], other: string[], was?: LinkIn) => string | null;
  /** Saves a hierarchy, or says why it cannot be. `was` is the one that it takes the place of. */
  levels: (next: Omit<LevelsIn, 'key'>, was?: LevelsIn) => string | null;
  /** One more hierarchy, which begins with this field. One that begins with it already opens. */
  hierarchy: (field: string) => void;
  /** The links of a table go with it, and what is said of its fields. */
  removeTable: (table: TableIn) => void;
}

export function doingWith(
  about: About,
  view: ModelView,
  onEdit: (edits: ModelEdit[]) => void | Promise<unknown>,
  /** `isFresh` where it was just made, so that its name is the first thing to change. */
  onOpen: (key: string, isFresh?: boolean) => void,
): Doing {
  const edit = async (edits: ModelEdit[]) => {
    try {
      await onEdit(edits);
      return true;
    } catch {
      return false;
    }
  };
  const { known, links } = about;
  const save = (next: Pick<LinkIn, 'from' | 'to' | 'both'>, was?: LinkIn) => {
    const line = { link: next };
    void edit([was ? { op: 'set', key: was.key, line } : { op: 'add', line }]).then(
      (done) => done && onOpen(linkKeyOf(next)),
    );
    return null;
  };
  return {
    edit,
    metric: (is) => {
      const metric = newMetric(is, known);
      void edit([{ op: 'add', line: { metric } }]).then(
        (done) => done && onOpen(keyOf(metric.name)),
      );
    },
    field: (table, from) => {
      const name = joinField(table, freeField(splitField(from).field, table, known));
      const line = { field: { name, is: { field: from } } };
      void edit([{ op: 'add', line }]).then((done) => done && onOpen(fieldKeyOf(name), true));
    },
    link: (one, other, was) => {
      const others = links.filter((link) => link !== was);
      const next = linkOf(one, other, others, (from, to) => about.fitOf(from, to));
      if ('problem' in next) return next.problem;
      if ('repeats' in next) {
        // It is not saved yet. Its panel says what is missing.
        if (was) return next.repeats;
        onOpen(linkKeyOf({ from: one, to: other }));
        return null;
      }
      return save(next, was);
    },
    several: (one, other, was) => {
      const others = links.filter((link) => link !== was);
      const next = severalOf(one, other, others);
      return 'problem' in next ? next.problem : 'repeats' in next ? next.repeats : save(next, was);
    },
    levels: (next, was) => {
      const others = about.levels.filter((one) => one !== was);
      const problem = levelsProblem(next.fields, others);
      if (problem) return problem;
      const line = { level: next };
      void edit([was ? { op: 'set', key: was.key, line } : { op: 'add', line }]).then(
        // It was just made, so its name is the first thing to change.
        (done) => done && onOpen(levelsKeyOf(next.fields), !was),
      );
      return null;
    },
    hierarchy: (picked) => {
      const field = settled(picked, links);
      const own = about.levels.find((one) => one.key === levelsKeyOf([field]));
      onOpen(own?.key ?? beginKeyOf(field));
    },
    removeTable: ({ key, name }) => {
      const isOwn = (field: string) => splitField(field).table.toLowerCase() === name.toLowerCase();
      const all = [
        ...links.filter(({ from, to }) => [...from, ...to].some(isOwn)),
        ...about.levels.filter(({ fields }) => fields.some(isOwn)),
        ...partsIn<{ name: string }>(view, 'field').filter(({ parts }) => isOwn(parts.name)),
        ...partsIn<{ field: string }>(view, 'column').filter(({ parts }) => isOwn(parts.field)),
      ].map((one) => one.key);
      void edit([...all, key].map((key) => ({ op: 'remove', key })));
    },
  };
}
