import { writeFileSync } from 'node:fs';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { middle, widget } from './hands';

// How smooth twelve widgets are to move and resize (mark 2e). The browser draws without a graphics card here, so
// a laptop does better. `SLOWER=4` measures as on a processor that is four times slower.
const SLOWER = Number(process.env.SLOWER ?? 1);

interface Took {
  what: string;
  frames: number;
  /** From one frame to the next, in milliseconds: the usual one, the slowest of a hundred, and the slowest. */
  usual: number;
  slow: number;
  slowest: number;
  /** Of those, how many came later than the next picture of the screen but one. */
  late: number;
  /** All the work of the page for one frame: the board, the layout and the painting. The mean of all. */
  work: number;
  /** What the board itself does in a frame, at most. */
  script: number;
  /** Pictures that the browser says it left out, of those that it drew. */
  dropped: string;
}
const all: Took[] = [];

/** What the browser says of the pictures that it drew. */
async function pictures(cdp: CDPSession, during: () => Promise<void>) {
  const count: Record<string, number> = { DrawFrame: 0, DroppedFrame: 0 };
  const note = ({ value }: { value: Record<string, unknown>[] }) => {
    for (const { name } of value) if (String(name) in count) count[String(name)]! += 1;
  };
  cdp.on('Tracing.dataCollected', note);
  await cdp.send('Tracing.start', {
    transferMode: 'ReportEvents',
    traceConfig: {
      includedCategories: [
        'disabled-by-default-devtools.timeline.frame',
        'devtools.timeline.frame',
      ],
    },
  });
  await during();
  const done = new Promise<void>((end) => cdp.once('Tracing.tracingComplete', () => end()));
  await cdp.send('Tracing.end');
  await done;
  cdp.off('Tracing.dataCollected', note);
  return `${count.DroppedFrame} of ${count.DrawFrame}`;
}

const busy = async (cdp: CDPSession) => {
  const { metrics } = await cdp.send('Performance.getMetrics');
  return metrics.find((m) => m.name === 'TaskDuration')!.value * 1000;
};

async function measure(
  page: Page,
  cdp: CDPSession,
  what: string,
  from: { x: number; y: number },
  way: (t: number) => [dx: number, dy: number],
) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  // The hand moves in the page itself, once a frame, since a message from outside for each comes unevenly.
  let gaps: number[] = [];
  let script: number[] = [];
  let work = 0;
  const hand = async () => {
    const before = await busy(cdp);
    ({ gaps, script } = await page.evaluate(
      async ({ from, points }) => {
        const gaps: number[] = [];
        const script: number[] = [];
        const real = window.requestAnimationFrame.bind(window);
        // What the board asks for, timed.
        window.requestAnimationFrame = (run) =>
          real((now) => {
            const began = performance.now();
            run(now);
            script.push(performance.now() - began);
          });
        let last = 0;
        for (const [dx, dy] of points) {
          const now = await new Promise<number>((next) => real(next));
          if (last) gaps.push(now - last);
          last = now;
          const about = {
            clientX: from.x + dx!,
            clientY: from.y + dy!,
            pointerId: 1,
            isPrimary: true,
          };
          document.dispatchEvent(
            new PointerEvent('pointermove', { ...about, bubbles: true, pointerType: 'mouse' }),
          );
        }
        window.requestAnimationFrame = real;
        if (!document.querySelector('[data-dragging] [data-held]')) throw new Error('No drag');
        return { gaps, script };
      },
      { from, points: Array.from({ length: 120 }, (_, i) => way(i / 120)) },
    ));
    work = ((await busy(cdp)) - before) / gaps.length;
  };
  const dropped = await pictures(cdp, hand);
  await page.mouse.up();
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(300);
  const at = (list: number[], share: number) =>
    Math.round([...list].sort((a, b) => a - b)[Math.floor((list.length - 1) * share)]! * 10) / 10;
  const took: Took = {
    what,
    frames: gaps.length,
    usual: at(gaps, 0.5),
    slow: at(gaps, 0.99),
    slowest: at(gaps, 1),
    late: gaps.filter((g) => g > 34).length,
    work: Math.round(work * 10) / 10,
    script: at(script, 1),
    dropped,
  };
  all.push(took);
  return took;
}

test('twelve widgets stay smooth', async ({ page }) => {
  await page.goto('/');
  await expect(widget(page, 'sales')).toBeVisible();
  test.setTimeout(120_000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOWER });
  const turn = Math.PI * 2;
  const around =
    (wide: number, high: number) =>
    (t: number): [number, number] => [
      Math.sin(t * turn) * wide,
      ((1 - Math.cos(t * turn)) / 2) * high,
    ];
  await measure(page, cdp, 'Move a number', await middle(page, 'sales'), around(300, 500));
  await measure(page, cdp, 'Move a chart', await middle(page, 'months'), around(200, 300));
  await measure(page, cdp, 'Move a table', await middle(page, 'shops'), around(300, -300));
  await widget(page, 'months').click();
  const corner = (await page.locator('[data-sides="se"]').boundingBox())!;
  await measure(
    page,
    cdp,
    'Resize a chart',
    { x: corner.x + 12, y: corner.y + 12 },
    around(200, 200),
  );
  await page.keyboard.press('Control+a');
  await measure(page, cdp, 'Move all twelve', await middle(page, 'months'), around(0, 200));
  // eslint-disable-next-line no-console -- the numbers are what this is for
  console.table(all);
  if (process.env.SPEED_OUT) writeFileSync(process.env.SPEED_OUT, JSON.stringify(all, null, 2));
  for (const took of all) {
    // At 60 pictures a second there are 16.7 ms for each.
    expect(took.usual, took.what).toBeLessThan(18);
    expect(took.late, took.what).toBeLessThanOrEqual(took.frames * 0.02);
  }
});
