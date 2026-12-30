// A stand-in for the model file, which only the engine of a canvas can read and write. It takes the edits that the
// menus send, without the checks of the real one, and gives the page the same `ModelView`.
import type { PageMetrics } from '@canvas/design/metrics';
import type {
  ModelEdit,
  ModelLine,
  ModelSort,
  ModelView,
  ModelWritten,
} from '@canvas/design/model';
import { joinField, splitField } from '../src/formula.ts';

const nameOf = (line: string) => /^(\w+)\s*=/.exec(line)?.[1];
const fieldOf = (line: string) => /^(\S[^=]*\[[^\]]*\])\s*=/.exec(line)?.[1];
/** The metrics engine knows no hierarchies. The model file does, and here that is this. */
const levelIn = (line: string) => {
  const [, fields, label] = /^level (.+?)(?:\s+"(.*)")?$/.exec(line) ?? [];
  return fields ? { fields: fields.split(/\s*>\s*/), ...(label && { label }) } : undefined;
};
export const forEngine = (text: string) => text.replace(/^level .*\n?/gm, '');

const keyOf = (line: string) => {
  const field = fieldOf(line);
  if (field) return `field ${field.toLowerCase()}`;
  const name = nameOf(line);
  if (name) return `metric ${name.toLowerCase()}`;
  const [sort, second] = line.split(' ');
  if (sort === 'level') return `level ${levelIn(line)!.fields[0]!.toLowerCase()}`;
  if (sort === 'column') return line.split(' is ')[0]!.toLowerCase();
  if (sort === 'table') return `table ${second!.toLowerCase()}`;
  if (sort === 'input') return `input ${second!.toLowerCase()}`;
  if (sort === 'scenario') return `scenario ${/"(.*?)"/.exec(line)![1]!.toLowerCase()}`;
  return sort === 'calendar' || sort === 'currency' ? sort : line;
};

export function viewOf(text: string, engine: PageMetrics): ModelView {
  const lines = text
    .split('\n')
    .filter(Boolean)
    .map((one, at): ModelLine => {
      const sort = nameOf(one)
        ? 'metric'
        : fieldOf(one)
          ? 'field'
          : (one.split(' ')[0] as ModelSort);
      let parts;
      const level = levelIn(one);
      try {
        parts = level ? { level } : engine.read(one);
      } catch {
        // It is shown as it is.
      }
      return { key: keyOf(one), sort, line: at + 1, text: one, ...(parts && { parts }) };
    });
  const levels = lines
    .flatMap(({ text }) => [levelIn(text)?.fields ?? []])
    .filter((one) => one.length);
  const metrics = forEngine(text);
  return { lines, suggestions: [], levels, links: [], dates: [], problems: [], metrics };
}

/** All of the edits, or an error and none. */
export function changed(text: string, edits: ModelEdit[], engine: PageMetrics): string {
  let lines = text.split('\n').filter(Boolean);
  const written = (line: ModelWritten) => {
    if (typeof line === 'string') return levelIn(line) ? line : engine.write(engine.read(line));
    if (!('level' in line)) return engine.write(line);
    const { fields, label } = line.level as { fields: string[]; label?: string };
    return `level ${fields.join(' > ')}${label ? ` "${label}"` : ''}`;
  };
  const find = (key: string) => {
    const at = lines.findIndex((one) => keyOf(one) === key);
    if (at < 0) throw new Error('This line is not there any more.');
    return at;
  };
  for (const edit of edits) {
    if (edit.op === 'add') {
      const line = written(edit.line);
      if (lines.some((one) => keyOf(one) === keyOf(line)))
        throw new Error('The model has one of this name already.');
      lines.push(line);
    } else if (edit.op === 'set') lines[find(edit.key)] = written(edit.line);
    else if (edit.op === 'remove') lines.splice(find(edit.key), 1);
    else if (edit.op === 'rename' && edit.what === 'metric') {
      const { name, to } = edit;
      if (
        name.toLowerCase() !== to.toLowerCase() &&
        lines.some((one) => nameOf(one)?.toLowerCase() === to.toLowerCase())
      )
        throw new Error(`The model has “metric ${to}” already.`);
      lines = lines.map((one) => (nameOf(one) ? renamed(one, name, to, engine) : one));
    } else if (edit.op === 'rename' && edit.what === 'field') {
      const { name, to } = edit;
      const own = splitField(name);
      const next = joinField(own.table, to);
      if (
        name.toLowerCase() !== next.toLowerCase() &&
        lines.some((one) => fieldOf(one)?.toLowerCase() === next.toLowerCase())
      )
        throw new Error('The table has a field of this name already.');
      lines = lines.map((one) =>
        nameOf(one) || fieldOf(one) ? otherField(one, name, next, engine) : one,
      );
    } else throw new Error('The made-up page cannot do this.');
  }
  return `${lines.join('\n')}\n`;
}

/** A line with another name for a field, wherever it stands. */
function otherField(line: string, name: string, to: string, engine: PageMetrics): string {
  const walk = (x: unknown): unknown => {
    if (typeof x === 'string') return x.toLowerCase() === name.toLowerCase() ? to : x;
    if (Array.isArray(x)) return x.map(walk);
    if (typeof x !== 'object' || !x) return x;
    return Object.fromEntries(Object.entries(x).map(([key, value]) => [key, walk(value)]));
  };
  return engine.write(walk(engine.read(line)) as Record<string, unknown>);
}

function renamed(line: string, name: string, to: string, engine: PageMetrics): string {
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk);
    if (typeof x !== 'object' || !x) return x;
    return Object.fromEntries(
      Object.entries(x).map(([key, value]) => [
        key,
        key === 'name' && String(value).toLowerCase() === name.toLowerCase() ? to : walk(value),
      ]),
    );
  };
  return engine.write(walk(engine.read(line)) as Record<string, unknown>);
}
