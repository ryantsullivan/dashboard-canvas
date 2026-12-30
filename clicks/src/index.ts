// What a click on a chart does: the page follows it, and a second one opens the next level.
export { NOTHING, back, clear, close, remove, type Clicks, type Picked } from './clicks.ts';
export {
  fieldKey,
  finer,
  levelKey,
  levelOf,
  partKey,
  textOf,
  trailOf,
  type Level,
  type Mark,
  type Part,
} from './mark.ts';
export {
  CLICKS,
  chosenBy,
  chosenMarks,
  chosenValues,
  clickOn,
  leavesOut,
  opens,
  pageOf,
  remembering,
  sameAs,
  tiesOf,
  isWrittenAlike,
  type Asker,
  type Chosen,
  type Metrics,
  type Page,
  type Ties,
} from './page.ts';
export {
  IN_PLACE,
  behind,
  chipsOf,
  show,
  showOne,
  type Chip,
  type Loose,
  type Shown,
  type ShownRow,
} from './show.ts';
