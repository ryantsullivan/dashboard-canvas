// The inputs of the model and its scenarios, for asking what if. An input is a number that whoever looks can move. A
// scenario is saved: values for some inputs, under a name.
import type { MetricFormat } from '@canvas/design/metrics';
import type { ModelView } from '@canvas/design/model';
import type { Input } from '@dashboard-canvas/widgets';

export interface Scenario {
  name: string;
  /** By the name of the input. The others are at their start. */
  set: Record<string, number>;
}

/** All of it, as JSON for a saved file. */
export interface WhatIf {
  inputs: Input[];
  scenarios: Scenario[];
}

/** An input as its line has it, with its numbers as they are written. */
export interface InputLine {
  name: string;
  start: string;
  lowest: string;
  highest: string;
  step: string;
  label?: string | null;
  format?: MetricFormat | null;
  note?: string | null;
}

export interface ScenarioLine {
  name: string;
  set: { input: string; to: string }[];
}

/** What they are called by in an edit. */
export const inputKeyOf = (name: string): string => `input ${name.toLowerCase()}`;
export const scenarioKeyOf = (name: string): string => `scenario ${name.toLowerCase()}`;

export const alike = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** A number as the language writes it, which has no powers of ten. */
export function written(n: number): string {
  const text = String(Number(n.toPrecision(12)));
  return text.includes('e') ? n.toFixed(12).replace(/\.?0+$/, '') : text;
}

const partsOf = (line: ModelView['lines'][number]) =>
  (line.parts ?? {}) as { input?: InputLine; scenario?: ScenarioLine };

const inputOf = ({ name, label, format, ...own }: InputLine): Input => ({
  ...{ name, label: label?.trim() || name, start: Number(own.start), step: Number(own.step) },
  ...{ lowest: Number(own.lowest), highest: Number(own.highest), ...(format && { format }) },
});

export function whatIfOf({ lines }: Pick<ModelView, 'lines'>): WhatIf {
  const all = lines.map(partsOf);
  const inputs = all.flatMap(({ input }) => (input ? [inputOf(input)] : []));
  const find = (name: string) => inputs.find((one) => alike(one.name, name));
  const scenarios = all.flatMap(({ scenario }): Scenario[] => {
    if (!scenario) return [];
    const set = scenario.set.map(({ input, to }) => ({ input: find(input), to: Number(to) }));
    // One that names an input that is gone, or a value that it cannot have, is not there, as in the metrics engine.
    const isWhole = set.every(
      ({ input, to }) => input && to >= input.lowest && to <= input.highest,
    );
    if (!isWhole) return [];
    return [
      { name: scenario.name, set: Object.fromEntries(set.map((one) => [one.input!.name, one.to])) },
    ];
  });
  return { inputs, scenarios };
}

/** The line of a scenario. What is at its start is left out, but a scenario names at least one input. */
export function scenarioLine({ name, set }: Scenario, inputs: Input[]): ScenarioLine {
  const own = inputs.map((input) => ({ input, to: set[input.name] ?? input.start }));
  const moved = own.filter(({ input, to }) => to !== input.start);
  return {
    name,
    set: (moved.length ? moved : own.slice(0, 1)).map(({ input, to }) => ({
      input: input.name,
      to: written(to),
    })),
  };
}

/** A name that no other scenario has: `Scenario 2`. */
export function freeScenario(scenarios: string[], name = 'Scenario'): string {
  let n = 1;
  while (scenarios.some((one) => alike(one, `${name} ${n}`))) n += 1;
  return `${name} ${n}`;
}

/** An input to begin with: up to a fifth more or less, in percent. */
export const newInput = (name: string, label: string): InputLine => ({
  ...{ name, label, start: '0', lowest: '-0.2', highest: '0.2', step: '0.01' },
  format: { kind: 'percent' },
});
