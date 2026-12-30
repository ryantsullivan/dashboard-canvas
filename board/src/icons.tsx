// Pictures that the shared icons do not have yet, drawn as those are: on 24 by 24, with one round stroke. They
// move to `@canvas/design/icons` with its next round, and this file goes.
import type { ReactNode } from 'react';

const drawn = (shape: ReactNode) =>
  function Icon({ size = 16 }: { size?: number }) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {shape}
      </svg>
    );
  };

const body = <rect x="3" y="11" width="18" height="11" rx="2" />;

export const Lock = drawn(
  <>
    {body}
    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
  </>,
);
export const Unlock = drawn(
  <>
    {body}
    <path d="M7 11V7a5 5 0 0 1 9.9-1" />
  </>,
);
/** A dashed box around one with a full line. */
export const SelectAll = drawn(
  <>
    <path d="M3 7V5a2 2 0 0 1 2-2h2M11 3h2M17 3h2a2 2 0 0 1 2 2v2M21 11v2M21 17v2a2 2 0 0 1-2 2h-2M13 21h-2M7 21H5a2 2 0 0 1-2-2v-2M3 13v-2" />
    <rect x="7.5" y="7.5" width="9" height="9" rx="1" />
  </>,
);
