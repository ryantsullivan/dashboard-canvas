import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  align,
  alike,
  changed,
  makeRoom,
  neighbour,
  reflow,
  resized,
  snapped,
  snappedSides,
  spread,
  tidy,
  type Places,
} from '../src/layout.ts';
import { COLUMNS, LEAST, readingOrder, right, toPixels, type Widget } from '../src/place.ts';
import { anyPage, at, clashes, drawn, numbers, shops } from './pages.ts';

const move = (page: Widget[], id: string, x: number, y: number) => {
  const { place } = page.find((w) => w.id === id)!;
  return drawn(changed(page, makeRoom(page, new Map([[id, { ...place, x, y }]]))));
};
const placed = (page: Widget[], places: Places) =>
  page.map((w) => ({ ...w, place: places.get(w.id) ?? w.place }));

test('one that moves to an empty place moves nothing else', () => {
  assert.deepEqual(move([at('a', 0, 0, 12, 8), at('b', 0, 8, 12, 8)], 'a', 20, 3), {
    a: '20,3 12x8',
  });
});

test('one that moves over its neighbour gets its place, and the neighbour the one it left', () => {
  assert.deepEqual(move(shops(), 'sales', 12, 0), { sales: '12,0 12x7', orders: '0,0 12x7' });
  assert.deepEqual(move(shops(), 'table', 0, 7), {
    table: '0,7 48x18',
    months: '0,25 32x20',
    regions: '32,25 16x20',
  });
});

test('what is in the way goes down, and pushes only what is under it', () => {
  const page = [at('a', 0, 0, 12, 8), at('b', 24, 0, 12, 8), at('c', 24, 8, 12, 8)];
  page.push(at('d', 40, 8, 8, 8));
  assert.deepEqual(move(page, 'a', 24, 0), {
    a: '24,0 12x8',
    b: '24,8 12x8',
    c: '24,16 12x8',
  });
});

test('a group makes room as one', () => {
  const page = [
    at('a', 0, 0, 12, 8),
    at('b', 24, 0, 12, 8, { group: 'g' }),
    at('c', 36, 0, 12, 8, { group: 'g' }),
  ];
  assert.deepEqual(move(page, 'a', 20, 0), {
    a: '20,0 12x8',
    b: '24,8 12x8',
    c: '36,8 12x8',
  });
});

test('what is locked stays, and the one that moves goes to the nearer side of it', () => {
  const page = [at('a', 0, 0, 12, 8), at('lock', 24, 10, 12, 10, { locked: true })];
  assert.deepEqual(move(page, 'a', 24, 8), { a: '24,2 12x8' });
  assert.deepEqual(move(page, 'a', 24, 15), { a: '24,20 12x8' });
});

test('one placed freely moves nothing, and nothing moves it', () => {
  const page = [...shops(), at('note', 3.25, 2.5, 8, 4, { free: true })];
  assert.deepEqual(move(page, 'note', 13.5, 1), { note: '13.5,1 8x4' });
  assert.equal(move(page, 'sales', 0, 40).note, undefined);
});

test('pulled wider, it takes from its neighbour up to half, and then sends it down', () => {
  const page = [at('a', 0, 0, 24, 10), at('b', 24, 0, 24, 10)];
  const pull = (dx: number) => {
    const next = resized(new Map([['a', page[0]!.place]]), 'e', dx, 0);
    return drawn(changed(page, makeRoom(page, next, { gives: 'e' })));
  };
  assert.deepEqual(pull(6), { a: '0,0 30x10', b: '30,0 18x10' });
  assert.deepEqual(pull(12), { a: '0,0 36x10', b: '36,0 12x10' });
  assert.deepEqual(pull(13), { a: '0,0 37x10', b: '24,10 24x10' });
});

test('a size never goes under the least, nor over the edge of the page', () => {
  const one = new Map([['a', { x: 10, y: 5, w: 12, h: 8 }]]);
  assert.deepEqual(drawn(resized(one, 'nw', 99, 99)), { a: `18,9 ${LEAST}x${LEAST}` });
  assert.deepEqual(drawn(resized(one, 'e', 99, 0)), { a: '10,5 38x8' });
  assert.deepEqual(drawn(resized(one, 'nw', -99, -99)), { a: '0,0 22x13' });
});

test('several keep their shares when their size changes', () => {
  const two = new Map([
    ['a', { x: 0, y: 0, w: 12, h: 8 }],
    ['b', { x: 12, y: 0, w: 12, h: 8 }],
  ]);
  assert.deepEqual(drawn(resized(two, 'e', 12, 0)), { a: '0,0 18x8', b: '18,0 18x8' });
});

test('lining up never puts one over another', () => {
  const page = [at('a', 0, 0, 12, 8), at('b', 20, 3, 12, 8), at('c', 40, 20, 8, 8)];
  const ids = new Set(['a', 'b']);
  assert.deepEqual(drawn(changed(page, align(page, ids, 'top'))), { b: '20,0 12x8' });
  assert.deepEqual(drawn(changed(page, align(page, ids, 'left'))), { b: '0,8 12x8' });
});

test('spreading gives the same space between', () => {
  const page = [at('a', 0, 0, 8, 8), at('b', 9, 0, 8, 8), at('c', 40, 0, 8, 8)];
  assert.deepEqual(drawn(changed(page, spread(page, new Set(['a', 'b', 'c']), 'x'))), {
    b: '20,0 8x8',
  });
});

test('tidy closes gaps, evens rows and leaves a tidy page alone', () => {
  assert.equal(changed(shops(), tidy(shops())).size, 0);
  const loose = [
    at('sales', 1, 1, 10, 7),
    at('orders', 13, 2, 11, 6),
    at('basket', 25, 1, 10, 7),
    at('returns', 37, 0, 10, 8),
    at('months', 1, 11, 28, 20),
    at('regions', 31, 12, 15, 17),
    at('table', 2, 34, 40, 18, { free: true }),
  ];
  assert.deepEqual(drawn(tidy(loose)), {
    sales: '0,0 12x8',
    orders: '12,0 13x8',
    basket: '25,0 11x8',
    returns: '36,0 12x8',
    months: '0,8 31x20',
    regions: '31,8 17x20',
    table: '0,28 48x18',
  });
});

test('tidy keeps two that stand beside a tall one, and does not blow up a small one', () => {
  const page = [at('tall', 0, 0, 23, 21), at('top', 25, 1, 22, 9), at('low', 25, 12, 22, 9)];
  page.push(at('note', 3, 30, 10, 5));
  assert.deepEqual(drawn(tidy(page)), {
    tall: '0,0 25x21',
    top: '25,0 23x11',
    low: '25,11 23x10',
    note: '0,21 10x5',
  });
});

test('on any page: nothing is over anything, nothing leaves the page, and what is locked stays', () => {
  for (let seed = 1; seed <= 400; seed++) {
    const page = anyPage(seed);
    const next = numbers(seed * 7);
    const loose = page.filter((w) => !w.locked);
    const it = loose[next(loose.length)]!;
    const { w } = it.place;
    const to = new Map([[it.id, { ...it.place, x: next(COLUMNS - w + 1), y: next(70) }]]);
    const pulled = resized(new Map([[it.id, it.place]]), 'se', next(20), next(20));
    const all = {
      move: makeRoom(page, to),
      pull: makeRoom(page, pulled, { gives: 'se' }),
      tidy: tidy(page),
      left: align(page, new Set(loose.slice(0, 4).map((l) => l.id)), 'left'),
      narrow: reflow(page, 600),
    };
    for (const [what, places] of Object.entries(all)) {
      const say = `${what}, page ${seed}`;
      assert.deepEqual(clashes(places), [], say);
      assert.equal(places.size, page.length, say);
      for (const p of places.values()) {
        assert.ok(p.x >= 0 && p.y >= 0 && right(p) <= COLUMNS, say);
        assert.ok(p.w >= LEAST && p.h >= LEAST, say);
        assert.ok([p.x, p.y, p.w, p.h].every(Number.isInteger), say);
      }
      if (what === 'narrow') continue;
      for (const l of page) if (l.locked) assert.deepEqual(places.get(l.id), l.place, say);
    }
    // Pressing Tidy again is safe.
    const once = placed(page, all.tidy);
    if (!page.some((l) => l.locked))
      assert.deepEqual(drawn(changed(once, tidy(once))), {}, `twice, page ${seed}`);
  }
});

test('in a narrow window two small ones share a row, and a chart has its own', () => {
  assert.deepEqual(drawn(reflow(shops(), 600)), {
    sales: '0,0 24x7',
    orders: '24,0 24x7',
    basket: '0,7 24x7',
    returns: '24,7 24x7',
    months: '0,14 48x20',
    regions: '0,34 48x20',
    table: '0,54 48x18',
  });
});

test('the neighbour on a side is the nearest that is level', () => {
  const places = new Map(shops().map((w) => [w.id, w.place]));
  assert.equal(neighbour(places, 'orders', 'right'), 'basket');
  assert.equal(neighbour(places, 'sales', 'left'), undefined);
  assert.equal(neighbour(places, 'table', 'up'), 'months');
  assert.equal(neighbour(places, 'returns', 'down'), 'regions');
});

test('reading order goes by rows, also where they are a little uneven', () => {
  const page = [at('c', 0, 9, 9, 9), at('b', 20, 0, 9, 9), at('a', 0, 1, 9, 8)];
  assert.deepEqual(
    readingOrder(page).map((w) => w.id),
    ['a', 'b', 'c'],
  );
});

test('widgets that touch on the grid have the same space between them at every width', () => {
  for (const width of [701, 1000, 1217, 1440]) {
    const [a, b] = [toPixels(shops()[0]!.place, width), toPixels(shops()[1]!.place, width)];
    assert.ok(Math.abs(b.left - a.left - a.width - 12) <= 1);
  }
});

test('only those about alike change places when one is dropped on the other', () => {
  const [number, , , , chart, regions] = shops();
  assert.ok(!alike(number!.place, chart!.place));
  assert.ok(alike(number!.place, at('x', 0, 0, 16, 8).place));
  assert.ok(!alike(chart!.place, regions!.place));
});

test('a drag snaps to an edge that is near, and to the grid elsewhere', () => {
  const block = { x: 0, y: 0, w: 12, h: 7 };
  const others = [{ x: 20, y: 30, w: 10, h: 10 }];
  // Its left edge to the left one, its right edge to the left one, and neither.
  assert.deepEqual(snapped(block, others, 19.2, 3.4), [20, 3]);
  assert.deepEqual(snapped(block, others, 8.8, 3.4), [8, 3]);
  assert.deepEqual(snapped(block, others, 21.2, 3.4), [21, 3]);
  // A little over the top it goes in before, and further down it stays where the hand is.
  assert.deepEqual(snapped(block, others, 20, 33.1), [20, 30]);
  assert.deepEqual(snapped(block, others, 20, 35.3), [20, 35]);
  assert.deepEqual(snappedSides(block, others, 'e', 7.3, 0), [8, 0]);
  assert.deepEqual(snappedSides(block, others, 'se', 6.2, 22.4), [6, 23]);
});
