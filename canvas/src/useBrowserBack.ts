// Back in the browser, on a canvas whose pages have no addresses of their own. Without this it would leave the canvas from
// a widget that is large, or from a page that was opened from another one.
import { useEffect, useRef, useState } from 'react';

const isIn = () => !!(history.state as { isIn?: boolean } | null)?.isIn;

/** While somebody is some steps in, one entry of the browser's history stands for the way back. */
export function useBrowserBack(steps: number, onBack: () => void): void {
  const latest = useRef({ steps, onBack });
  latest.current = { steps, onBack };
  // A step back can lead to a widget that is large, and then there are as many as before.
  const [times, setTimes] = useState(0);
  useEffect(() => {
    if (steps > 0 && !isIn()) history.pushState({ ...history.state, isIn: true }, '');
    // Somebody went back on the page itself.
    if (steps === 0 && isIn()) history.back();
  }, [steps, times]);
  useEffect(() => {
    const moved = () => {
      const { steps, onBack } = latest.current;
      if (steps === 0 || isIn()) return;
      onBack();
      setTimes((before) => before + 1);
    };
    addEventListener('popstate', moved);
    return () => removeEventListener('popstate', moved);
  }, []);
}
