import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askedOf, holdsText, textsIn } from '../src/doubts.ts';

const asked = (says: string, ...texts: string[]) => {
  const { why, answers } = askedOf({ says, texts });
  return [
    why,
    ...answers.map(({ title, so, holds }) => [title, so, holdsText(holds)].filter(Boolean)),
  ];
};
// The words are those of `infer.rs` and `json.rs` in canvas-design.
const EITHER =
  'its dates can be read day first or month first, such as `03/04/2026`; choose date with the order dmy or mdy';

test('a date that can be read in two ways says what each makes of it', () => {
  assert.deepEqual(asked(EITHER, '03/04/2026', '05/04/2026'), [
    'Its dates can be read day first or month first, such as “03/04/2026”.',
    ['Dates, day first', '“03/04/2026” is 3 April', 'Dates, day first'],
    ['Dates, month first', '“03/04/2026” is 4 March', 'Dates, month first'],
    ['Text', 'Text'],
  ]);
});

test('a comma or a point stands between thousands or before a fraction', () => {
  const comma =
    'the comma in numbers such as `1,250` can stand between thousands or before a fraction; choose number if it stands between thousands, or set `decimal` to a comma';
  assert.deepEqual(asked(comma), [
    'The comma in numbers such as “1,250” can stand between thousands or before a fraction.',
    ['“1,250” is 1250', 'Numbers'],
    ['“1,250” is 1.25', 'Numbers, decimal comma'],
    ['Text', 'Text'],
  ]);
  const point =
    'the point in numbers such as `1.250` can stand between thousands, as other numbers in the file have a decimal comma; set `decimal` to a comma, or choose number if it stands before a fraction';
  assert.deepEqual(asked(point), [
    'The point in numbers such as “1.250” can stand between thousands, as other numbers in the file have a decimal comma.',
    ['“1.250” is 1250', 'Numbers, decimal comma'],
    ['“1.250” is 1.25', 'Numbers'],
    ['Text', 'Text'],
  ]);
  const fraction =
    'its numbers seem to have a decimal comma, such as `0,75`; set `decimal` to a comma';
  assert.deepEqual(asked(fraction).slice(1), [
    ['“0,75” is 0.75', 'Numbers, decimal comma'],
    ['Text', 'Text'],
  ]);
});

test('a text without a digit can be a blank, and one with a digit is not passed over', () => {
  const most =
    'most of it is numbers, but not `n/a` in row 4, `12 pcs` in row 9; list the texts that mean nothing in `empty`, or keep it as text';
  assert.deepEqual(asked(most, '4', 'n/a', '12 pcs', '-'), [
    'Most of it is numbers, but not “n/a” in row 4, “12 pcs” in row 9.',
    ['Numbers', '“n/a”, “-” are blank', 'Numbers, “n/a”, “-” are blank'],
    ['Text', 'Text'],
  ]);
  assert.deepEqual(asked(most, '4', '12 pcs')[1], ['Numbers', 'Numbers']);
  const dates =
    'most of it is dates, but not `open` in row 2; list the texts that mean nothing in `empty`, or keep it as text';
  assert.deepEqual(asked(dates, '13/04/2026', '03/04/2026', 'open').slice(1), [
    [
      'Dates, day first',
      '“13/04/2026” is 13 April, “open” is blank',
      'Dates, day first, “open” is blank',
    ],
    ['Text', 'Text'],
  ]);
});

test('codes stay text first, a list is only text, and a published range is asked about too', () => {
  const codes =
    'it holds digits that look like codes, such as `007`, so they are kept as text; choose number if they are quantities';
  assert.deepEqual(asked(codes), [
    'It holds digits that look like codes, such as “007”, so they are kept as text.',
    ['Text', 'Text'],
    ['Numbers', 'Numbers'],
  ]);
  const range =
    'it has numbers and texts; list the texts that mean nothing in `empty`, or keep it as text';
  assert.deepEqual(asked(range, '4', 'n/a').slice(0, 2), [
    'It has numbers and texts.',
    ['Numbers', '“n/a” is blank', 'Numbers, “n/a” is blank'],
  ]);
  assert.deepEqual(asked('some of its values are lists, which a cell cannot hold').slice(1), [
    ['Text', 'Text'],
  ]);
  assert.equal(asked('it mixes amounts in $ and in €').length, 3);
});

test('a rare word is found among many numbers', () => {
  const values = [...Array.from({ length: 5000 }, (_, at) => String(at)), null, 'n/a'];
  const texts = textsIn(values);
  assert.equal(texts.length, 201);
  assert.ok(texts.includes('n/a'));
});
