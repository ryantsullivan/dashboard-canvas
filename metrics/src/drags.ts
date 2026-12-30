// What the drags of the list and of the picture are called, for whatever takes them.
export const FIELD_TYPE = 'application/x-dashboard-field';
/** What a field of the picture says to something with `data-takes-field` while it is over it, and when it is let go. */
export interface FromPicture {
  field: string;
  /** Null once it has left. */
  y: number | null;
  isDropped: boolean;
}
export const FROM_PICTURE = 'dm-field';
