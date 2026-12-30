// Making and changing metrics without typing: the panel of a metric, and the list of what there is. They take the
// model and the metrics engine, and say which edits to make. README.md says how a page connects them.
export { About, metricsIn } from './about.ts';
export {
  Chip,
  ChipPanel,
  Finder,
  FinderAt,
  FinderButton,
  Row,
  entry,
  placeSections,
  type Placeable,
  type Section,
} from './Choose.tsx';
export { AddData, Data, type DataFile, type DataFiles, type DataProps } from './Data.tsx';
export { NoTables, Picture, type PictureProps } from './Picture.tsx';
export { ColumnPanel, LinkPanel, TablePanel } from './Tables.tsx';
export { HierarchyPanel } from './Hierarchy.tsx';
export { beginInKey, levelsName } from './levels.ts';
export { columnKeyOf, linkInKey, linkKeyOf } from './links.ts';
export { textsIn, type Doubt } from './doubts.ts';
export { DataList, draggedIn, isDragged, type DataListProps, type Dragged } from './DataList.tsx';
export { InputPanel, ScenarioPanel } from './WhatIf.tsx';
export {
  alike,
  freeScenario,
  scenarioKeyOf,
  scenarioLine,
  whatIfOf,
  type Scenario,
  type WhatIf,
} from './whatif.ts';
export { Field, fieldKeyOf, type FieldProps } from './Field.tsx';
export { Metric, keyOf, type MetricProps, type Used, type UsedOn } from './Metric.tsx';
export {
  firstOf,
  metricLabel,
  newMetric,
  sortOfField,
  type Known,
  type TableShape,
} from './naming.ts';
export { metricNames } from './formula.ts';
export { NumberPanel } from './Values.tsx';
export type { Expr, Metric as MetricLine } from './formula.ts';
