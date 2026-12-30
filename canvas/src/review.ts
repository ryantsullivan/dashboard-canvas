// What a review goes by: where a question to Claude stands, and what nobody has read yet.
import { asksAi } from '@canvas/design';
import type { Place as Spot } from '@dashboard-canvas/board';
import { same } from './carry';
import type { Change, Comment, Place, State, Suggestion, Thread } from './dashboard';

const asksClaude = (comment: Comment) => !!comment.toClaude || asksAi(comment.body);

/** Whether a thread is a talk with Claude. */
export const withClaude = ({ comments }: Thread): boolean =>
  comments.some((comment) => comment.author.kind === 'claude' || asksClaude(comment));

/** Where the last question of a thread stands, or null where none waits. */
export function questionOf(
  thread: Thread,
  { hears, seen }: Pick<State, 'hears' | 'seen'>,
): 'waiting' | 'seen' | 'away' | null {
  const last = thread.comments.at(-1);
  const first = thread.comments[0];
  if (thread.status !== 'open' || !last || last.author.kind === 'claude') return null;
  const answered = thread.comments.some((comment) => comment.author.kind === 'claude');
  if (!asksClaude(last) && !(first && asksClaude(first)) && !answered) return null;
  if (seen.includes(thread.id)) return 'seen';
  return hears === false ? 'away' : 'waiting';
}

/** Claude's answers that end an open thread, by the ids of their comments. */
export const answersIn = (threads: Thread[]): string[] =>
  threads
    .filter((thread) => thread.status === 'open')
    .map((thread) => thread.comments.at(-1))
    .filter((last) => last?.author.kind === 'claude')
    .map((last) => last!.id);

const KEPT = 500;

/** Lists of ids that only this browser keeps: `mine` are the person's comments, and `read` the answers they read. */
export const keptHere = {
  key: (what: 'mine' | 'read', path: string) => `dashboard:${what}:${path}`,
  read(what: 'mine' | 'read', path: string): string[] {
    try {
      const kept: unknown = JSON.parse(localStorage.getItem(keptHere.key(what, path)) ?? '[]');
      return Array.isArray(kept) ? kept.filter((id) => typeof id === 'string') : [];
    } catch {
      return [];
    }
  },
  add(what: 'mine' | 'read', path: string, ...ids: string[]): void {
    try {
      const all = [...new Set([...keptHere.read(what, path), ...ids])];
      localStorage.setItem(keptHere.key(what, path), JSON.stringify(all.slice(-KEPT)));
    } catch {
      // Without storage a comment has the person's own name, and an answer stays new.
    }
  },
};

/** "Just now", "5 min ago", "3 h ago", and the day after that. */
export function ago(time: string, now = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(time)) / 60_000);
  if (!(minutes >= 1)) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return new Date(time).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export const many = (count: number, one: string): string =>
  `${count} ${one}${count === 1 ? '' : 's'}`;

/** What a suggestion is about: the one part it changes, or the whole dashboard where it changes several. */
export function placeOf({ changes }: Suggestion): Place {
  const parts = new Set(changes.map((change) => change.part));
  const [kind, id] = [...parts][0]?.split('/') ?? [];
  if (parts.size !== 1 || !id) return {};
  return kind === 'pages' ? { page: id } : { widget: id };
}

/** A part with every value under its whole name, so that it does not matter how deep each one is written. */
export function flat(value: unknown, name = ''): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { [name]: value };
  const inside = Object.entries(value).map(([key, one]) =>
    flat(one, name ? `${name}.${key}` : key),
  );
  return Object.assign({}, ...inside) as Record<string, unknown>;
}

/** Whether somebody changed that place since, going by the part as it is now. The engine decides the same way. */
export function isStale({ field, before, after }: Change, now: unknown): boolean {
  const whole = field === undefined;
  if (now === undefined && !whole) return true;
  const is = whole ? now : (now as Record<string, unknown>)[field];
  const alike = (side: unknown) =>
    side === undefined || is === undefined ? side === is : same(flat(side), flat(is));
  return !alike(before) && !alike(after);
}

/** Whether something in it can still be accepted. */
export const canAccept = ({ changes, stale = [] }: Suggestion): boolean =>
  stale.length < changes.length;

const KINDS: Record<string, string> = { pages: 'page', widgets: 'widget' };

/** A change in a few words, such as "New widget" or "Title". */
export function changeWords({ part, field, before }: Change): string {
  const kind = KINDS[part.split('/')[0]!] ?? 'dashboard';
  if (field === undefined) return before === undefined ? `New ${kind}` : `Remove the ${kind}`;
  if (field === 'place') return 'Move or resize';
  const words = field.replace(/^(chart|options|marks|look)\./, '').replaceAll(/[-_]/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Where a suggestion puts the widgets that are there already. */
export const movesIn = ({ changes, stale = [] }: Suggestion): Map<string, Spot> =>
  new Map(
    changes.flatMap((change, at) =>
      change.field === 'place' && newPlace(change) && !stale.includes(at)
        ? [[change.part.slice('widgets/'.length), change.after as Spot]]
        : [],
    ),
  );

/** What stood there and what comes, as words: the text itself, or what a whole widget or page is called. */
export function wordsOf(value: unknown): string | null {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (typeof value !== 'object' || value === null) return null;
  const { title, sentence, words } = value as Record<string, unknown>;
  const all = [title, sentence, words].filter((one) => typeof one === 'string' && one);
  return all.length ? all.join(': ') : null;
}

/** The place that a change gives a widget, where it gives one that can be shown. */
export function newPlace({ part, field, after }: Change): Spot | null {
  const place = field === undefined ? (after as { place?: unknown } | undefined)?.place : after;
  if (!part.startsWith('widgets/') || (field !== undefined && field !== 'place')) return null;
  const { x, y, w, h } = (place ?? {}) as Spot;
  return [x, y, w, h].every(Number.isFinite) ? { x, y, w, h } : null;
}
