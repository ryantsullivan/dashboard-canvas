// @ts-check
/** Asks the metrics engine, and reads the files of a request for it. Used by the scripts beside it. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** @typedef {null | number | string} Cell */
/** @typedef {{ metrics: (string | { name: string, is: string })[], by?: any[], where?: any[], [key: string]: any }} Question */

/** The rows of a CSV file, whose cells may be in quotes. @param {string} text */
function rowsOf(text) {
  return text
    .trimEnd()
    .split('\n')
    .map((line) =>
      [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(
        ([, quoted, plain]) => quoted?.replaceAll('""', '"') ?? plain,
      ),
    );
}

/**
 * A file as a table of the metrics engine. A column is dates or numbers only when all of it is.
 * @param {string} name
 * @param {string} path
 */
function tableOf(name, path) {
  const [head, ...rows] = rowsOf(readFileSync(path, 'utf8'));
  const columns = head.map((title, at) => {
    const cells = rows.map((row) => row[at]);
    const all = (/** @type {RegExp} */ form) => cells.every((cell) => !cell || form.test(cell));
    const kind = all(/^\d{4}-\d\d-\d\d$/)
      ? 'date'
      : all(/^-?\d+$/)
        ? 'number'
        : all(/^-?\d+(\.\d+)?$/)
          ? 'decimal'
          : 'text';
    const isText = kind === 'date' || kind === 'text';
    const values = cells.map((cell) => (cell === '' ? null : isText ? cell : Number(cell)));
    return { name: title, kind, values };
  });
  return { name, columns };
}

/**
 * Everything that is asked about the files of one request, in one go.
 * @param {string} wire the `wire` example of canvas-metrics, built
 * @param {string} folder the request
 * @param {string[]} model its lines
 * @param {object[]} requests
 * @returns {({ ok: any } | { error: { message: string } })[]}
 */
export function ask(wire, folder, model, requests) {
  const tables = model.flatMap((line) => {
    const [, name, file] = /^table (\S+) from (\S+)/.exec(line) ?? [];
    return name ? [{ op: 'table', table: tableOf(name, join(folder, 'files', file)) }] : [];
  });
  const start = [...tables, { op: 'model', text: model.join('\n') }];
  const input = [...start, ...requests].map((one) => JSON.stringify(one)).join('\n');
  const lines = execFileSync(wire, { input, encoding: 'utf8', maxBuffer: 2 ** 28 })
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
  const wrong = lines.slice(0, start.length).find((line) => line.error);
  if (wrong) throw new Error(`${folder}: ${wrong.error.message}`);
  return lines.slice(start.length);
}
