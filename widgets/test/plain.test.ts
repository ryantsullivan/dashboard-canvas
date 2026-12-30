// What docs/UX-STANDARD.md in canvas-design says of a plain look (C10, L8, L10 and X11), as far as the sources of the
// page can show it.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '../..');
const FOLDERS = [
  'canvas/src',
  'canvas/file',
  'board/src',
  'widgets/src',
  'metrics/src',
  'clicks/src',
];
const files = FOLDERS.flatMap((folder) =>
  readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.(css|tsx?)$/.test(name))
    .map((name) => ({ name, text: readFileSync(join(root, folder, name), 'utf8') })),
);
/** The lines with `pattern`, in the files that end so. */
const found = (ending: RegExp, pattern: RegExp) =>
  files
    .filter(({ name }) => ending.test(name))
    .flatMap(({ name, text }) =>
      text
        .split('\n')
        .filter((line) => pattern.test(line))
        .map((line) => `${name}: ${line.trim()}`),
    );

test('nothing goes on moving, and no words are in capitals or spaced out', () => {
  assert.ok(files.length > 50, 'the sources are found');
  assert.deepEqual(
    found(/css$/, /\binfinite\b|text-transform:\s*uppercase|letter-spacing:(?! inherit)/),
    [],
  );
});

test('no card has a stripe along one side', () => {
  assert.deepEqual(
    found(/css$/, /border-(left|right|inline-start|inline-end):\s*[2-9]px|inset -?[2-9]px 0 /),
    [],
  );
});

test('no dots stand between words', () => {
  assert.deepEqual(found(/./, /^(?!\s*(\/\/|\*|\/\*)).*·/), []);
});

test('the sparkle stands only beside asking the AI', () => {
  assert.deepEqual(found(/tsx$/, /<Sparkles/), [
    'Frame.tsx: icon: toClaude ? <Sparkles size={16} /> : <MessageSquare size={16} />,',
  ]);
});
