// What a link shows when its dashboard cannot be opened. It looks again by itself, so that a dashboard that is
// mended, or whose delete was undone, opens without another link.
import { useEffect } from 'react';
import { AI, projectFiles, useAllFiles } from '@canvas/design';
import type { Described } from './live';

/** How often it is looked for again, in milliseconds. */
const AGAIN = 3000;

export type Found =
  | ({ is: 'here' } & Described)
  | { is: 'gone' }
  | { is: 'damaged'; why: string }
  /** The engine does not answer. */
  | { is: 'stopped' };

/** Whether a dashboard can be opened, and why not. */
export async function look(path: string): Promise<Found> {
  try {
    const answer = await fetch(`/api/dashboard/describe?path=${encodeURIComponent(path)}`, {
      cache: 'no-store',
    });
    if (answer.ok) return { is: 'here', ...((await answer.json()) as Described) };
    if (answer.status !== 404) return { is: 'stopped' };
  } catch {
    return { is: 'stopped' };
  }
  // The page of all files knows the ones that are damaged, and why.
  const files = await projectFiles.list().catch(() => null);
  const file = files?.files.find((one) => one.kind === 'dashboard' && one.path === path);
  return file?.problem ? { is: 'damaged', why: file.problem } : { is: 'gone' };
}

const WORDS = {
  gone: ['This dashboard is not here.', 'It may have been renamed, moved or deleted.'],
  damaged: ['This dashboard cannot be opened.', `Ask ${AI} to repair it. It then opens here.`],
  stopped: ['The canvas has stopped.', `Ask ${AI} to open the dashboard again.`],
} as const;

export function Unopened({ path, found }: { path: string; found: Exclude<Found, { is: 'here' }> }) {
  const home = useAllFiles('/k/home/?kind=dashboard');
  const [title, next] = WORDS[found.is];
  useEffect(() => {
    document.title = title.slice(0, -1);
    const again = setInterval(async () => {
      if (!document.hidden && (await look(path)).is === 'here') location.reload();
    }, AGAIN);
    return () => clearInterval(again);
  }, [path, title]);
  return (
    <main className="db-unopened">
      <h1>{title}</h1>
      <p>{next}</p>
      <p className="dc-file-path">{path}</p>
      {found.is === 'damaged' && <p>{found.why}</p>}
      {/* Without the engine there is no page to go to. */}
      {found.is !== 'stopped' && (
        <a className="dc-button dc-button-primary dc-button-md" href={home}>
          All files
        </a>
      )}
    </main>
  );
}
