// The inputs of the model and its scenarios, for asking what if. An input is a number that whoever looks can move. Where
// they move it to is theirs, like a filter, and never saved. A scenario is saved: values for some inputs, under a name.
import type { MetricField, MetricQuestion } from '@canvas/design/metrics';
import { fieldKey } from '@dashboard-canvas/clicks';

export { alike, whatIfOf, type Scenario, type WhatIf } from '@dashboard-canvas/metrics';

/** The field that all scenarios are together, and two of its values that no line of the model has. */
export const SCENARIO: MetricField = 'Inputs[Scenario]';
export const BASE = 'Base';
export const YOURS = 'Yours';
export const isScenario = (field: MetricField): boolean => fieldKey(field) === fieldKey(SCENARIO);

const nameIn = (group: NonNullable<MetricQuestion['by']>[number]): MetricField =>
  typeof group === 'string' ? group : group.field;

/** Whether a question has a row for each scenario. */
export const comparesScenarios = ({ by }: Pick<MetricQuestion, 'by'>): boolean =>
  !!by?.some((group) => isScenario(nameIn(group)));

/** The scenario that the filters of a question pick, if there is one. */
export const isSettled = (where: MetricQuestion['where'] = []): boolean =>
  where.some((filter) => {
    const text = JSON.stringify(filter).toLowerCase();
    return text.includes('inputs[scenario]') && !text.includes(`"${YOURS.toLowerCase()}`);
  });
