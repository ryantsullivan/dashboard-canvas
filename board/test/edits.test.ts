import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Edits } from '../src/edits.ts';
import type { Widget } from '../src/place.ts';
import { at, shops } from './pages.ts';

const to = (edits: Edits, id: string, x: number) => {
  const w = edits.widgets().find((o) => o.id === id)!;
  return new Map([[id, { ...w, place: { ...w.place, x } }]]);
};
const x = (edits: Edits, id: string) => edits.widgets().find((w) => w.id === id)?.place.x;

test('undo and redo go through the steps, and a new step ends redo', () => {
  const edits = new Edits(shops());
  edits.change('Move', to(edits, 'sales', 3));
  edits.change('Move', to(edits, 'sales', 6));
  edits.undo();
  assert.equal(x(edits, 'sales'), 3);
  edits.redo();
  assert.equal(x(edits, 'sales'), 6);
  edits.undo();
  edits.change('Move', to(edits, 'orders', 20));
  assert.equal(edits.redoes, undefined);
  edits.undo();
  edits.undo();
  assert.deepEqual(edits.widgets(), new Edits(shops()).widgets());
  assert.equal(edits.undoes, undefined);
});

test('a run of keys is one step, and none when it ends where it began', () => {
  const edits = new Edits(shops());
  for (const n of [1, 2, 3]) edits.change('Move', to(edits, 'sales', n), 'arrows');
  edits.undo();
  assert.equal(x(edits, 'sales'), 0);
  assert.equal(edits.undoes, undefined);
  edits.change('Move', to(edits, 'sales', 1), 'arrows');
  edits.change('Move', to(edits, 'sales', 0), 'arrows');
  assert.equal(edits.undoes, undefined);
});

test('undo leaves alone what someone else changed since', () => {
  const edits = new Edits(shops());
  edits.change('Move', new Map([...to(edits, 'sales', 3), ...to(edits, 'orders', 20)]));
  edits.receive(
    edits.widgets().map((w) => (w.id === 'orders' ? { ...w, place: { ...w.place, x: 30 } } : w)),
  );
  edits.undo();
  assert.equal(x(edits, 'sales'), 0);
  assert.equal(x(edits, 'orders'), 30);
});

test('undo of a move keeps the sentence that was changed since', () => {
  type Told = Widget & { sentence: string };
  const edits = new Edits<Told>([{ ...at('a', 0, 0, 8, 8), sentence: 'Sales' }]);
  const [a] = edits.widgets();
  edits.change('Move', new Map([['a', { ...a!, place: { ...a!.place, x: 9 } }]]));
  edits.receive(edits.widgets().map((w) => ({ ...w, sentence: 'Sales by month' })));
  edits.undo();
  assert.equal(edits.widgets()[0]!.place.x, 0);
  assert.equal(edits.widgets()[0]!.sentence, 'Sales by month');
});

test('what was removed comes back, and every step is saved once', () => {
  const saved: string[] = [];
  const edits = new Edits(shops(), (changes, title) =>
    saved.push(`${title} (${[...changes.keys()].join(', ')})`),
  );
  edits.change('Delete', new Map([['table', undefined]]));
  assert.equal(edits.widgets().length, 6);
  edits.undo();
  assert.equal(edits.widgets().length, 7);
  assert.deepEqual(saved, ['Delete (table)', 'Undo: Delete (table)']);
});
