// How big numbers, tables, filters and dates look and work. They take what the metrics engine answers and say what
// somebody picked. They ask nothing and keep nothing themselves; README.md says how a page connects them.
export { BigNumber } from './BigNumber.tsx';
export { Chart, Trend, categoryAt, type ChartProps } from './Chart.tsx';
export {
  CHARTS,
  CROSSED,
  chartOf,
  crossed,
  type ChartColumn,
  type Charted,
  type Grid,
} from './chart.ts';
export { DataTable, type DataTableProps, type Picked, type RowLook } from './DataTable.tsx';
export { Filter, type FilterAs, type FilterProps } from './Filter.tsx';
export { OneOf } from './OneOf.tsx';
export { nextOrder, pickedText, type Order } from './picks.ts';
export { Rows } from './Rows.tsx';
export { InputControl, type InputProps } from './InputControl.tsx';
export { inputText, typedNumber, type Aim, type Input, type InputAs } from './inputs.ts';
export { SearchFilter } from './Search.tsx';
export { Slider, type SliderProps } from './Slider.tsx';
export { containsFilter, endsQuestion, spanFilter, type Span } from './ends.ts';
export { DateFilter, type DateFilterProps } from './DateFilter.tsx';
export { Filtered, type Narrowed } from './Filtered.tsx';
export {
  choicesQuestion,
  numberQuestion,
  type Against,
  type Asked,
  type ColumnLook,
  type Moved,
} from './questions.ts';
export {
  PRESETS,
  datesOf,
  datesQuestion,
  pickText,
  type DatePick,
  type Dates,
  type Period,
} from './dates.ts';
export { cssColor, readRule, rulesOf, writeRule, type ColorRule } from './rules.ts';
export { settingsOf, type Settings } from './settings.ts';
export {
  ERRORS,
  columnName,
  dayText,
  fieldName,
  isError,
  keyOf,
  nameText,
  numberText,
  shortText,
} from './text.ts';
