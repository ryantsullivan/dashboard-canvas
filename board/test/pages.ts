import { overlap, type Place, type Widget } from '../src/place.ts';

export const at = (
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  more: Partial<Widget> & { free?: boolean } = {},
): Widget => {
  const { free, ...rest } = more;
  return { id, name: id, place: { x, y, w, h, ...(free ? { free } : {}) }, ...rest };
};

/** Four numbers over two charts, and a table under them. */
export const shops = () => [
  at('sales', 0, 0, 12, 7),
  at('orders', 12, 0, 12, 7),
  at('basket', 24, 0, 12, 7),
  at('returns', 36, 0, 12, 7),
  at('months', 0, 7, 32, 20),
  at('regions', 32, 7, 16, 20),
  at('table', 0, 27, 48, 18),
];

/** "0,0 12x7" for each, to read in a test. */
export const drawn = (places: Map<string, Place>) =>
  Object.fromEntries([...places].map(([id, p]) => [id, `${p.x},${p.y} ${p.w}x${p.h}`]));

export const clashes = (places: Map<string, Place>) => {
  const all = [...places].filter(([, p]) => !p.free);
  return all.flatMap(([a, p], i) =>
    all.slice(i + 1).flatMap(([b, q]) => (overlap(p, q) ? [`${a} and ${b}`] : [])),
  );
};

/** The same numbers every time, so that a failure can be repeated. */
export function numbers(seed: number) {
  let n = seed;
  return (below: number) => {
    n = (n * 1103515245 + 12345) % 2147483648;
    return Math.floor((n / 2147483648) * below);
  };
}

export function anyPage(seed: number): Widget[] {
  const next = numbers(seed);
  const page: Widget[] = [];
  // Not every page has room for twelve.
  for (let tries = 0; page.length < 12 && tries < 200; tries++) {
    const w = 4 + next(28);
    const it = at(`w${page.length}`, next(49 - w), next(60), w, 4 + next(16), {
      ...(next(10) === 0 ? { locked: true } : {}),
      ...(next(5) === 0 ? { group: `g${next(2)}` } : {}),
    });
    if (!page.some((o) => overlap(o.place, it.place))) page.push(it);
  }
  return page;
}
