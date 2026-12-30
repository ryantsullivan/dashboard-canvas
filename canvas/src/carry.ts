// What a person did while the engine was away, brought over to the document of an engine that opened the
// dashboard anew. Its document cannot be merged with the page's own, so this goes by the values.

/** Everything in a document that people change: by root map, by entry, and there by field. */
export type Content = Record<string, Record<string, unknown>>;

export interface Edit {
  root: string;
  key: string;
  /** Left out where the edit is about the whole entry, or about a value that has no fields. */
  field?: string;
  /** Undefined where it goes. */
  value?: unknown;
}

const isFields = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether two JSON values are the same, in whatever order their fields are. */
export function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((one, i) => same(one, b[i]));
  if (!isFields(a) || !isFields(b)) return a === b;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => k in b && same(a[k], b[k]));
}

/**
 * The edits that lead from `agreed` to `mine`, as far as they fit `theirs`. `lost` says whether somebody
 * changed the same thing meanwhile. Theirs then stays. `flat` names the root map whose values have no fields.
 */
export function carry(
  agreed: Content,
  mine: Content,
  theirs: Content,
  flat: string,
): { edits: Edit[]; lost: boolean } {
  const edits: Edit[] = [];
  let lost = false;
  const compare = (was: unknown, is: unknown, now: unknown, edit: Edit) => {
    if (same(was, is) || same(is, now)) return;
    if (same(was, now)) edits.push({ ...edit, ...(is !== undefined && { value: is }) });
    else lost = true;
  };
  for (const root of Object.keys({ ...agreed, ...mine })) {
    const [was, is, now] = [agreed[root] ?? {}, mine[root] ?? {}, theirs[root] ?? {}];
    for (const key of Object.keys({ ...was, ...is })) {
      const all = [was[key], is[key], now[key]];
      if (root === flat || !all.every(isFields)) {
        compare(was[key], is[key], now[key], { root, key });
        continue;
      }
      const [a, b, c] = all as Record<string, unknown>[];
      for (const field of Object.keys({ ...a, ...b }))
        compare(a![field], b![field], c![field], { root, key, field });
    }
  }
  return { edits, lost };
}
