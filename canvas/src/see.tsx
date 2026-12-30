// The page as the AI sees and uses it. The engine opens it in a browser that nobody sees (`look.rs`), answers what it asks for,
// and takes the pictures. It is what a reader has: filters and rows can be picked, and nothing is ever saved.
//
// The engine calls `lookAtPage` again and again. Each answer has the parts to take a picture of, and what to press or to
// type next, which the engine does with the real mouse and keys. The last one says what was found.
import { useLayoutEffect, useMemo } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { TooltipProvider } from '@canvas/design';
import { drawingOf } from '@canvas/design/charts';
import { readingOrder } from '@dashboard-canvas/board';
import { Bar, NumbersContext } from './Content';
import type { Page } from './dashboard';
import { openNumbers } from './loading';
import { Numbers } from './numbers';
import { About, OpenPicked } from './OnePage';
import { placeStyle } from './OnPage';
import './see.css';
import { WidgetContent } from './Widget';
import { shownOf, type Shown } from './widgets';

/** One thing that a reader does. */
interface Step {
  /** Another page is opened. */
  page?: string;
  /** Where to look for what is pressed, or for the field that takes the words and keys. */
  widget?: string;
  /** What is pressed, by the words on it. */
  click?: string;
  /** With Ctrl held, which picks one more. */
  add?: boolean;
  type?: string;
  key?: string;
  times?: number;
}

/** What `GET /api/dashboard/see` answers. */
interface Asked {
  pages: Page[];
  page: string;
  widgets: Record<string, Record<string, unknown>>;
  /** The picture is of this one alone. */
  widget?: string;
  steps: Step[];
  /** A picture after each step, too. */
  every: boolean;
  /** How the data comes: it can be too long for one answer. */
  data: { status: number; parts: number };
}

type Act =
  | { press: { x: number; y: number; ctrl?: boolean } }
  | { move: { x: number; y: number } }
  | { key: string }
  | { type: string };
interface Clip {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
}
interface Problem {
  widget?: string;
  name?: string;
  says: string;
}
interface Did {
  step: Step;
  changed?: { widget: string; name: string; before?: string; now: string }[];
  problem?: string;
}
interface Answer {
  clips?: Clip[];
  /** What each of the clips shows. */
  shows?: string[];
  act?: Act[];
  found?: Record<string, unknown>;
}

declare global {
  interface Window {
    lookAtPage?: () => Promise<Answer>;
  }
}

/** A row of the grid, in pixels. */
const ROW = 16;
/** A picture is no higher, so that it need not be made smaller to be looked at. */
const HIGHEST = 1400;
const MOST_PICTURES = 4;
const MOST_LETTERS = 160;
/** So many cut texts of one widget are named. */
const NAMED = 3;
/** A table with no more rows than this can stand on the page in full. */
const SHORT = 12;
/** So many rows with nothing in them look like the end of the page. */
const EMPTY_ROWS = 12;
const PATIENCE = 20_000;

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const frame = () => new Promise((done) => requestAnimationFrame(done));
const plain = (words: string) => words.replaceAll(/\s+/g, ' ').trim();
const short = (words: string, most = MOST_LETTERS) =>
  words.length > most ? `${words.slice(0, most)}…` : words;
const quoted = (words: string) => `“${short(words, 60)}”`;
const isSeen = (el: Element) =>
  el.checkVisibility({ visibilityProperty: true, opacityProperty: true });

function StillPage({
  numbers,
  pages,
  page,
  widgets,
  onOpen,
}: {
  numbers: Numbers;
  pages: Page[];
  page: Page;
  widgets: Shown[];
  onOpen: (page: string) => void;
}) {
  const shown = useMemo(() => readingOrder(widgets), [widgets]);
  useLayoutEffect(() => numbers.show(page.id, shown, page.about), [numbers, page, shown]);
  const rows = Math.max(0, ...widgets.map(({ place }) => place.y + place.h));
  return (
    <main className="db-see">
      <Bar
        before={<About numbers={numbers} onBack={() => onOpen(numbers.goBack()!.page)} />}
        after={
          <OpenPicked
            numbers={numbers}
            pages={pages}
            onOpen={(one) => {
              const { about } = pages.find(({ id }) => id === one.page)!;
              numbers.openPage(one, about!, { page: page.id }, null);
              onOpen(one.page);
            }}
          />
        }
      />
      <div className="db-earlier-page" style={{ height: `${rows * ROW + 12}px` }}>
        {shown.map((one) => (
          <div
            key={one.id}
            className="db-placed db-earlier-widget"
            data-free={one.place.free || undefined}
            style={{ ...placeStyle(one.place), zIndex: one.place.free ? 1 : undefined }}
            data-widget={one.id}
          >
            <WidgetContent widget={one} />
          </div>
        ))}
        {!shown.length && <p className="db-quiet">Nothing is on this page.</p>}
      </div>
    </main>
  );
}

const HEARD = '.dc-sr-only';

/** The texts in an element, each with where it is. What only a screen reader says, such as “Down”, is among them. */
function* textsIn(root: Element): Generator<{ node: Text; words: string }> {
  const all = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = all.nextNode() as Text | null; node; node = all.nextNode() as Text | null) {
    const words = plain(node.data);
    const at = node.parentElement;
    if (words && at && !at.closest('[inert], style') && isSeen(at)) yield { node, words };
  }
}
const PICTURE = '.dc-chart-picture';
/** What one of several small charts is about, as its name above it says. */
const aboutOf = (picture: Element) =>
  plain(picture.closest('.dc-charts-one')?.querySelector('h3')?.textContent ?? '');
/** A chart has its numbers in its marks, so what it says are all of them, and not what stands along its axes. */
const textOf = (root: Element) => {
  const words = [...textsIn(root)]
    .filter(({ node }) => !node.parentElement!.closest(PICTURE))
    .map(({ words }) => words);
  for (const one of root.querySelectorAll(PICTURE))
    for (const { label, values } of drawingOf(one)?.spots ?? [])
      words.push(
        [aboutOf(one), label, ...values.map(({ text }) => text)].filter(Boolean).join(' '),
      );
  return plain(words.join(' ')).replaceAll(/ (?=[.,;:!?])/g, '');
};

/** Whether a text does not show in full where it stands. What can be scrolled to is not cut. */
function isCut(node: Text, root: Element): boolean {
  const range = document.createRange();
  range.selectNodeContents(node);
  const rects = [...range.getClientRects()].filter((one) => one.width > 0 && one.height > 0);
  let [left, top, right, bottom] = [-Infinity, -Infinity, Infinity, Infinity];
  let [scrollsX, scrollsY] = [false, false];
  for (let at = node.parentElement; at; at = at === root ? null : at.parentElement) {
    const { overflowX, overflowY, display } = getComputedStyle(at);
    if (display.startsWith('inline') && display === 'inline') continue;
    const box = at.getBoundingClientRect();
    const scrolls = (how: string) => how === 'auto' || how === 'scroll';
    scrollsX ||= scrolls(overflowX) && at.scrollWidth > at.clientWidth;
    scrollsY ||= scrolls(overflowY) && at.scrollHeight > at.clientHeight;
    if (overflowX !== 'visible' && !scrollsX)
      [left, right] = [Math.max(left, box.left), Math.min(right, box.right)];
    if (overflowY !== 'visible' && !scrollsY)
      [top, bottom] = [Math.max(top, box.top), Math.min(bottom, box.bottom)];
  }
  return rects.some((one) => {
    const wide = Math.min(one.right, right) - Math.max(one.left, left);
    const high = Math.min(one.bottom, bottom) - Math.max(one.top, top);
    // The box of a line is higher than its letters.
    return wide < one.width - 2 || high < one.height * 0.8;
  });
}

const elementOf = (id: string) =>
  document.querySelector<HTMLElement>(`[data-widget="${CSS.escape(id)}"]`);
const popup = () =>
  [...document.querySelectorAll<HTMLElement>('.db-popup, [role="menu"], [role="listbox"]')]
    .filter(isSeen)
    .at(-1);

/** Two texts of a widget from shortly before the first place where they differ. */
function apart(before: string, now: string): { before: string; now: string } {
  let same = 0;
  while (same < before.length && before[same] === now[same]) same++;
  const from = same > 60 ? before.lastIndexOf(' ', same - 20) + 1 : 0;
  const part = (words: string) => short(`${from ? '…' : ''}${words.slice(from)}`);
  return { before: part(before), now: part(now) };
}

/** What does not look right in a widget. `yet` are the things that this version cannot draw. */
function lookAt(
  { id, fields, place }: Shown,
  numbers: Numbers,
  used: boolean,
): { says: string[]; yet: string[] } {
  const root = elementOf(id)!;
  const drawn = numbers.get(id);
  const [says, yet]: string[][] = [[], []];
  if (drawn.is === 'nothing' && drawn.yet)
    yet!.push(`${fields.sentence as string}: this version has no picture for it yet.`);
  if (drawn.is === 'nothing' && drawn.says) says!.push(drawn.says);
  for (const one of root.querySelectorAll('.db-says, .db-failed'))
    if (isSeen(one))
      says!.push(`It shows ${quoted(plain(one.textContent ?? ''))} in place of a number.`);
  if (drawn.is === 'words' && !textOf(root)) says!.push('It is empty.');

  /** The name on a filter gives way to what is picked, and what somebody picks can be long. An error is told already. */
  const mayBeCut = (node: Text, words: string) => {
    const at = node.parentElement!;
    const gives = used ? '.db-picker' : '.db-picker > span';
    return !!at.closest(`${HEARD}, ${gives}`) || (drawn.is === 'nothing' && drawn.says === words);
  };
  const inner = root.querySelector('.db-shown');
  const over = inner ? inner.scrollHeight - inner.clientHeight : 0;
  const cut = [
    ...new Set(
      [...textsIn(root)]
        .filter(({ node, words }) => !mayBeCut(node, words) && isCut(node, root))
        .map(({ words }) => words),
    ),
  ];
  if (cut.length) {
    const more = cut.length > NAMED ? ` and ${cut.length - NAMED} more` : '';
    const inTable = root.querySelector('.db-table');
    const needs = inTable
      ? ' A wider widget shows more of them.'
      : over > 2
        ? ` It needs a height of about ${place.h + Math.ceil(over / ROW)}.`
        : '';
    says!.push(
      `${cut.slice(0, NAMED).map(quoted).join(', ')}${more} cannot be read in full.${needs}`,
    );
  }

  const table = root.querySelector('.db-table');
  const rows = root.querySelector('.db-rows');
  if (table && rows) {
    const { left, right, top, bottom } = rows.getBoundingClientRect();
    const heads = [...rows.querySelectorAll('thead th')];
    const out = heads.filter(
      (one) =>
        one.getBoundingClientRect().right > right + 4 ||
        one.getBoundingClientRect().left < left - 4,
    );
    if (out.length)
      says!.push(
        `${out.length} of ${heads.length} columns are out of sight until somebody scrolls: ${out.map((one) => quoted(textOf(one))).join(', ')}.`,
      );
    const lines = [...rows.querySelectorAll('tbody tr')];
    const from = rows.querySelector('thead')?.getBoundingClientRect().bottom ?? top;
    const to = rows.querySelector('tfoot')?.getBoundingClientRect().top ?? bottom;
    const fit = lines.filter((one) => {
      const at = one.getBoundingClientRect();
      return at.top >= from - 2 && at.bottom <= Math.min(to, bottom) + 6;
    });
    if (lines.length > fit.length && fit.length < 3)
      says!.push(
        fit.length
          ? `Only ${fit.length} of its ${lines.length} rows ${fit.length === 1 ? 'fits' : 'fit'}.`
          : 'None of its rows fits.',
      );
    else if (lines.length > fit.length && lines.length <= SHORT && !used) {
      const more = Math.ceil((rows.scrollHeight - rows.clientHeight) / ROW);
      says!.push(
        `${lines.length - fit.length} of its ${lines.length} rows ${lines.length - fit.length === 1 ? 'is' : 'are'} out of sight until somebody scrolls. A height of about ${place.h + Math.max(1, more)} shows them all.`,
      );
    }
    spare(
      table.getBoundingClientRect().height,
      [...table.children].reduce((sum, one) => sum + one.getBoundingClientRect().height, 0),
    );
  } else if (inner && drawn.is === 'words') {
    const low = Math.max(...[...inner.children].map((one) => one.getBoundingClientRect().bottom));
    const box = inner.getBoundingClientRect();
    spare(box.height, low - box.top);
  }
  /** Much more room than it uses. */
  function spare(has: number, takes: number) {
    const left = Math.floor((has - takes) / ROW);
    // A filter that somebody uses leaves fewer rows.
    if (left >= 6 && takes < has / 2 && !used)
      says!.push(`More than half of it is empty. A height of about ${place.h - left} is enough.`);
  }
  return { says: [...new Set(says)], yet: yet! };
}

const NAMES =
  'button, input, a[href], [role="button"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], label';
const nameOfControl = (el: Element) =>
  plain(textOf(el) || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '');

type At = { x: number; y: number };
/** What a step presses: a control, or a mark of a chart, by where it is. */
type Pressed = HTMLElement | (() => At);

/** Where the mark of a category can be pressed: at its first point, or anywhere on a slice. */
function onMark(picture: Element, spot: number): At {
  picture.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const { label, values } = drawingOf(picture)!.spots[spot]!;
  const box = picture.getBoundingClientRect();
  const isOurs = ({ x, y }: At) => picture.contains(document.elementFromPoint(x, y));
  const point = values.find(({ at }) => at)?.at;
  if (point) {
    const at = { x: box.x + point[0], y: box.y + point[1] };
    if (isOurs(at)) return at;
  }
  const mark = picture.querySelector(`[data-entry="${values[0]?.entry}"]`);
  const { x, y, width, height } = mark?.getBoundingClientRect() ?? box;
  const steps = 16;
  const hits: At[] = [];
  for (let i = 0; mark && i < steps * steps; i++) {
    const at = {
      x: x + (width * ((i % steps) + 0.5)) / steps,
      y: y + (height * (Math.floor(i / steps) + 0.5)) / steps,
    };
    if (mark.contains(document.elementFromPoint(at.x, at.y))) hits.push(at);
  }
  // Well within it, and not on its edge.
  const mean = (of: (at: At) => number) => hits.reduce((sum, at) => sum + of(at), 0) / hits.length;
  const middle = { x: mean((at) => at.x), y: mean((at) => at.y) };
  const away = (at: At) => Math.hypot(at.x - middle.x, at.y - middle.y);
  if (hits.length) return hits.reduce((best, at) => (away(at) < away(best) ? at : best));
  throw new Error(`${quoted(label)} has no mark that can be pressed.`);
}

/** What a step presses. The error is a sentence for the AI. */
function toPress(words: string, scope: Element, where: string): Pressed {
  const all = [...scope.querySelectorAll<HTMLElement>(NAMES)].filter(
    (el) =>
      isSeen(el) &&
      !el.closest('[inert]') &&
      // A name in a legend only brings its marks forward, and a slice of that name is what is meant.
      !el.closest('.dc-chart-legend') &&
      !el.closest('label label') &&
      !(el.matches('input') && el.closest('label')),
  );
  const named: { el: Pressed; names: string[] }[] = all.map((el) => ({
    el,
    names: [nameOfControl(el), plain(el.getAttribute('aria-label') ?? '')],
  }));
  for (const picture of scope.querySelectorAll(PICTURE))
    drawingOf(picture)?.spots.forEach(({ label, made }, spot) => {
      const about = aboutOf(picture);
      const names = about ? [`${label}, ${about}`, label] : [label];
      if (!made) named.push({ el: () => onMark(picture, spot), names: names.map(plain) });
    });
  const key = plain(words).toLowerCase();
  const found = [
    (name: string) => name === key,
    (name: string) => name.startsWith(key),
    (name: string) => name.includes(key),
  ]
    .map((is) => named.filter(({ names }) => names.some((name) => name && is(name.toLowerCase()))))
    .find((some) => some.length);
  if (!found) {
    const there = [
      ...new Set(named.map(({ names }) => names.find(Boolean)).filter((name) => !!name)),
    ];
    const list = there
      .slice(0, 20)
      .map((name) => quoted(name!))
      .join(', ');
    throw new Error(
      `Nothing called ${quoted(words)} can be pressed ${where}. ${there.length ? `There is ${list}${there.length > 20 ? ' and more' : ''}.` : 'Nothing there can be pressed.'}`,
    );
  }
  if (found.length > 1 && scope === document.body)
    throw new Error(`${found.length} things are called ${quoted(words)}. Say in which widget.`);
  return found[0]!.el;
}

/** The middle of an element, once it is in view and nothing lies over it. */
function middleOf(el: Pressed): At {
  if (typeof el === 'function') return el();
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const { x, y, width, height } = el.getBoundingClientRect();
  const at = { x: x + width / 2, y: y + height / 2 };
  const top = document.elementFromPoint(at.x, at.y);
  if (!top || !(el.contains(top) || top.contains(el)))
    throw new Error(
      `${quoted(nameOfControl(el))} is cut off or lies under something, so it cannot be pressed.`,
    );
  return at;
}

export async function see(path: string, element: HTMLElement): Promise<void> {
  const asked = (await (await fetch('/api/dashboard/see')).json()) as Asked;
  const { pages, steps } = asked;
  const numbers = new Numbers(() =>
    openNumbers(path, async () => {
      // One after the other, so that they are never here twice.
      let part = 0;
      const parts = new ReadableStream<Uint8Array>({
        pull: async (to) => {
          if (part === asked.data.parts) return to.close();
          const one = await fetch(`/api/dashboard/data?part=${part++}`);
          to.enqueue(new Uint8Array(await one.arrayBuffer()));
        },
      });
      return new Response(parts, { status: asked.data.status });
    }),
  );
  const every = Object.entries(asked.widgets).map(([id, fields]) => shownOf(id, fields));
  const root = createRoot(element);
  let page!: Page;
  let widgets: Shown[] = [];
  const show = (id: string) => {
    page = pages.find((one) => one.id === id)!;
    widgets = every.filter(({ fields }) => fields.page === id);
    flushSync(() =>
      root.render(
        <TooltipProvider>
          <NumbersContext value={numbers}>
            <StillPage key={id} {...{ numbers, pages, page, widgets }} onOpen={show} />
          </NumbersContext>
        </TooltipProvider>,
      ),
    );
  };
  const open = (id: string) => {
    numbers.leaveFor(id);
    show(id);
  };
  open(asked.page);

  /** Until every number is there, and drawn. */
  const settled = async () => {
    const until = performance.now() + PATIENCE;
    await document.fonts.ready;
    do {
      await wait(30);
      await frame();
      await frame();
    } while (numbers.isBusy && performance.now() < until);
    // A menu that opens is put in its place after it is drawn.
    await wait(50);
  };
  const nameOf = (id: string) => short(numbers.nameOf(widgets.find((one) => one.id === id)!), 60);
  const texts = () => new Map(widgets.map(({ id }) => [id, textOf(elementOf(id)!)]));

  /** The parts to take pictures of, and what each shows. A picture ends between two widgets where it can. */
  const pictures = (after = '', changed?: string): Required<Pick<Answer, 'clips' | 'shows'>> => {
    const [dx, dy] = [scrollX, scrollY];
    if (popup())
      return {
        clips: [{ x: dx, y: dy, width: innerWidth, height: innerHeight, scale: 1 }],
        shows: [`${after}The window, with what is open in it.`],
      };
    const only =
      asked.widget !== undefined && widgets.some((one) => one.id === asked.widget)
        ? elementOf(asked.widget)
        : null;
    if (only) {
      const { x, y, width, height } = only.getBoundingClientRect();
      const scale = Math.max(width, height) <= 750 ? 2 : 1;
      const clip = { x: x + dx - 4, y: y + dy - 4, width: width + 8, height: height + 8, scale };
      return {
        clips: [clip],
        shows: [
          `${after}The widget ${quoted(nameOf(asked.widget!))}, ${scale === 2 ? 'twice as large as on the page' : 'as large as on the page'}.`,
        ],
      };
    }
    const box = document.querySelector('.db-see')!.getBoundingClientRect();
    const total = Math.ceil(box.height);
    const spans = widgets
      .map(({ id }) => elementOf(id)!.getBoundingClientRect())
      .map((one) => [one.top + dy, one.bottom + dy] as const);
    const clips: Clip[] = [];
    const shows: string[] = [];
    let top = 0;
    // After a step there is one picture, from the top or, on a long page, from what changed.
    const most = changed === undefined ? MOST_PICTURES : 1;
    const first = changed ? elementOf(changed)?.getBoundingClientRect() : undefined;
    if (first && first.bottom + dy > HIGHEST) top = Math.max(0, Math.floor(first.top + dy) - 12);
    while (top < total && clips.length < most) {
      let end = Math.min(total, top + HIGHEST);
      if (end < total) {
        const between = spans
          .map(([, bottom]) => Math.ceil(bottom) + 3)
          .filter((y) => y > top + 200 && y <= end && !spans.some(([a, b]) => a < y && y < b));
        end = Math.max(...between, -1) > 0 ? Math.max(...between) : end;
      }
      clips.push({ x: 0, y: top, width: Math.ceil(box.width), height: end - top, scale: 1 });
      const cuts = end < total && spans.some(([a, b]) => a < end && end < b);
      shows.push(
        `${after}${top === 0 && end === total ? 'The whole page' : `The page from ${top} to ${end} of ${total} pixels`}, as large as a reader has it.${cuts ? ' Its lower edge goes through a widget, which the next one goes on with.' : ''}`,
      );
      top = end;
    }
    if (top < total && changed === undefined)
      shows[shows.length - 1] +=
        ` What is below ${top} is in no picture. Look at one of its widgets.`;
    return { clips, shows };
  };

  const found = () => {
    const [problems, notDrawn]: Problem[][] = [[], []];
    const standing = numbers.getStanding();
    if (standing.is !== 'ready' && numbers.needsData)
      problems!.push({
        says: standing.is === 'none' ? standing.says : 'The data did not come in time.',
      });
    const waiting = numbers.getWaiting();
    if (waiting) problems!.push({ says: waiting });
    if (!widgets.length) problems!.push({ says: 'Nothing is on this page.' });
    let low = 0;
    for (const { place } of [...widgets].sort((a, b) => a.place.y - b.place.y)) {
      if (place.y - low >= EMPTY_ROWS)
        problems!.push({ says: `Nothing is on the page from y ${low} to ${place.y}.` });
      low = Math.max(low, place.y + place.h);
    }
    for (const one of widgets) {
      if (asked.widget && one.id !== asked.widget && widgets.some(({ id }) => id === asked.widget))
        continue;
      const about = { widget: one.id, name: nameOf(one.id) };
      const { says, yet } = lookAt(
        one,
        numbers,
        steps.some((step) => step.page === undefined),
      );
      problems!.push(...says.map((says) => ({ ...about, says })));
      notDrawn!.push(...yet.map((says) => ({ ...about, says })));
      const box = elementOf(one.id)!.getBoundingClientRect();
      for (const other of widgets) {
        if (one.place.free || other.place.free || one.id >= other.id) continue;
        const its = elementOf(other.id)!.getBoundingClientRect();
        const lies =
          Math.min(box.right, its.right) - Math.max(box.left, its.left) > 2 &&
          Math.min(box.bottom, its.bottom) - Math.max(box.top, its.top) > 2;
        if (lies)
          problems!.push({
            ...about,
            says: `It and ${quoted(nameOf(other.id))} lie over one another.`,
          });
      }
    }
    return {
      page: { id: page.id, title: page.title },
      ...(steps.length && { steps: did }),
      problems,
      ...(notDrawn!.length && { notDrawn }),
      widgets: readingOrder(widgets).map(({ id }) => {
        const { x, y, width, height } = elementOf(id)!.getBoundingClientRect();
        return {
          id,
          name: nameOf(id),
          box: [x + scrollX, y + scrollY, width, height].map(Math.round),
        };
      }),
    };
  };

  const did: Did[] = [];
  let before = new Map<string, string>();
  let doing: Did | undefined;

  /** What the engine has to do for a step. A page is opened here. */
  const actsOf = ({ page: to, widget, click, add, type, key, times = 1 }: Step): Act[] => {
    if (to !== undefined) {
      const next = pages.find(
        (one) => one.id === to || one.title.toLowerCase() === to.toLowerCase(),
      );
      if (!next)
        throw new Error(
          `There is no page ${quoted(to)}. There is ${pages.map(({ title }) => quoted(title)).join(', ')}.`,
        );
      open(next.id);
    }
    if (widget !== undefined && !elementOf(widget))
      throw new Error(`There is no widget \`${widget}\` on the page ${quoted(page.title)}.`);
    const at = widget === undefined ? document.body : elementOf(widget)!;
    const where = widget === undefined ? 'on this page' : `in ${quoted(nameOf(widget))}`;
    const acts: Act[] = [];
    if (click !== undefined) {
      // What is open lies over the page, and is where a reader looks first.
      const shown = popup();
      let el: Pressed;
      if (!shown) el = toPress(click, at, where);
      else {
        try {
          el = toPress(click, shown, 'in what is open');
        } catch (none) {
          if (widget === undefined) throw none;
          el = toPress(click, at, where);
          acts.push({ key: 'Escape' });
        }
      }
      const spot =
        acts.length && el instanceof HTMLElement ? el.getBoundingClientRect() : undefined;
      const middle = spot
        ? { x: spot.x + spot.width / 2, y: spot.y + spot.height / 2 }
        : middleOf(el);
      // The pointer goes away again, so that nothing in the picture looks as if it were pointed at.
      acts.push({ press: { ...middle, ctrl: add === true } }, { move: { x: 1, y: 1 } });
    } else if (type !== undefined || key !== undefined) {
      const scope = popup() ?? at;
      if (!scope.contains(document.activeElement) || document.activeElement === document.body) {
        const field = [
          ...scope.querySelectorAll<HTMLElement>(
            type === undefined
              ? 'input, button'
              : 'input:not([type="range"], [type="checkbox"], [type="radio"])',
          ),
        ].find((el) => isSeen(el) && !el.closest('[inert]'));
        if (field) field.focus();
        else if (type !== undefined || widget !== undefined)
          throw new Error(`Nothing ${where} takes ${type === undefined ? 'keys' : 'words'}.`);
      }
      if (type !== undefined && document.activeElement instanceof HTMLInputElement)
        document.activeElement.select();
    }
    if (type !== undefined) acts.push({ type });
    if (key !== undefined) for (let i = 0; i < Math.min(times, 50); i++) acts.push({ key });
    return acts;
  };

  window.lookAtPage = async () => {
    for (;;) {
      await settled();
      const now = texts();
      const after: Partial<Answer> = {};
      if (doing) {
        const changed = [...now].filter(
          ([id, words]) => before.has(id) && before.get(id) !== words,
        );
        if (changed.length)
          doing.changed = changed.map(([id, words]) => ({
            widget: id,
            name: nameOf(id),
            ...apart(before.get(id)!, words),
          }));
        if (asked.every && did.length < steps.length)
          Object.assign(after, pictures(`After step ${did.length}. `, changed[0]?.[0] ?? ''));
        doing = undefined;
      }
      before = now;
      const step = steps[did.length];
      if (step && !did.some(({ problem }) => problem)) {
        doing = { step };
        did.push(doing);
        try {
          const act = actsOf(step);
          if (act.length) return { ...after, act };
        } catch (error) {
          doing.problem = error instanceof Error ? error.message : String(error);
          doing = undefined;
        }
        // Another page has other widgets, and nothing to compare them with.
        if (step.page !== undefined) before = new Map();
        // Nothing for the engine to do. A picture that was due goes with the next answer.
        if (after.clips) return { ...after, act: [{ move: { x: 1, y: 1 } }] };
        continue;
      }
      const last = pictures();
      return {
        clips: [...(after.clips ?? []), ...last.clips],
        shows: [...(after.shows ?? []), ...last.shows],
        found: found(),
      };
    }
  };
}
