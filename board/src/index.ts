// The board: widgets that people place on a page. It knows where they are and not what they show.
export { Board, type BoardProps } from './Board';
export { BOARD_KEYS, useBoard, type BoardChanges, type Boarding } from './useBoard';
export { Edits, type Edit } from './edits';
export {
  COLUMNS,
  GAP,
  LEAST,
  ROW,
  readingOrder,
  samePlace,
  type Place,
  type Widget,
} from './place';
export { NARROW, makeRoom, reflow, tidy, type Places } from './layout';
