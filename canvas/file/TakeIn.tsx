// Taking in a copy that a reader changed. What was moved in it becomes suggestions, and nothing changes before somebody
// accepts them.
import { useRef, useState } from 'react';
import { Dialog } from 'radix-ui';
import { Button, IconButton } from '@canvas/design';
import { X } from '@canvas/design/icons';
import type { Format } from '../src/Frame';
import type { LiveDashboard } from '../src/live';
import { readCopy } from './copies';
import { send } from './send';
import './saving.css';

interface Taken {
  suggested: number;
  had: number;
  moved: number;
  gone: number;
}

/** For the Review menu. */
export const changedCopy = (dashboard: LiveDashboard): Format => ({
  id: 'copy',
  title: 'Take in a changed copy',
  what: 'Changed copy',
  review: true,
  before: ({ close }) => <TakeIn path={dashboard.path} onClose={close} />,
});

const widgets = (count: number) => (count === 1 ? '1 widget' : `${count} widgets`);

/** What came of it, in sentences. */
function says({ suggested, had, moved, gone }: Taken, reader: string): string[] {
  return [
    suggested > 0 &&
      `${reader || 'The reader'} moved ${widgets(suggested)}. Look under Review, and accept what you like.`,
    !suggested && had > 0 && !moved && !gone && 'These changes are here already.',
    !suggested && (moved > 0 || gone > 0) && 'Nothing in this copy fits any more.',
    moved > 0 && `${widgets(moved)} moved here since, and ${moved === 1 ? 'stays' : 'stay'} there.`,
    gone > 0 && `${widgets(gone)} ${gone === 1 ? 'is' : 'are'} not here any more.`,
  ].filter((one): one is string => !!one);
}

function TakeIn({ path, onClose }: { path: string; onClose: () => void }) {
  const [said, setSaid] = useState<string[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const take = async (file: File | undefined) => {
    if (!file || busy) return;
    setBusy(true);
    setFailed(null);
    try {
      const copy = await readCopy(file);
      const answer = await send('export/copy', { path, ...copy });
      setSaid(says((await answer.json()) as Taken, copy.name.trim()));
      box.current?.focus();
    } catch (error) {
      setFailed((error as Error).message);
    }
    setBusy(false);
  };
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="dc-dialog-overlay" />
        <Dialog.Content
          ref={box}
          className="dc-dialog dc-file-dialog db-saving"
          aria-describedby={undefined}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (!said) void take(e.dataTransfer.files[0]);
          }}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            box.current?.focus();
          }}
          onCloseAutoFocus={(e) => {
            // The menu that it was opened from has gone.
            e.preventDefault();
            document.getElementById('dc-page')?.focus({ preventScroll: true });
          }}
        >
          <header className="dc-dialog-header">
            <Dialog.Title className="dc-dialog-title">Take in a changed copy</Dialog.Title>
            <Dialog.Close asChild>
              <IconButton label="Close" size="sm">
                <X size={16} aria-hidden="true" />
              </IconButton>
            </Dialog.Close>
          </header>
          <div className="dc-dialog-body">
            <div role="status">
              {(said ?? ['Choose the HTML file that a reader sent back.']).map((words) => (
                <p key={words}>{words}</p>
              ))}
            </div>
            {failed && <p role="alert">{failed}</p>}
            <input
              ref={picker}
              type="file"
              accept=".html,.htm"
              hidden
              onChange={(e) => {
                void take(e.target.files?.[0]);
                // The same file can be chosen again.
                e.target.value = '';
              }}
            />
          </div>
          <footer className="dc-dialog-footer">
            {said ? (
              <Button variant="primary" onClick={onClose}>
                Done
              </Button>
            ) : (
              <>
                <Button onClick={onClose}>Cancel</Button>
                <Button variant="primary" disabled={busy} onClick={() => picker.current?.click()}>
                  Choose a file
                </Button>
              </>
            )}
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
