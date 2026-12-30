// The screen before a reader saves a copy: who it is from, and why. Both can stay empty.
import { useRef, useState } from 'react';
import { Dialog } from 'radix-ui';
import { Button, IconButton, TextArea } from '@canvas/design';
import { X } from '@canvas/design/icons';
import './saving.css';

/** As many letters as the canvas takes. */
const NAME = 80;
const NOTE = 500;

export function SaveCopy({
  name: first,
  onSave,
  onClose,
}: {
  name: string;
  /** It fails with a sentence for the reader. */
  onSave: (name: string, note: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(first);
  const [note, setNote] = useState('');
  const nameBox = useRef<HTMLInputElement>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const save = () =>
    onSave(name.trim(), note.trim()).then(onClose, (error: unknown) =>
      setFailed((error as Error).message),
    );
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="dc-dialog-overlay" />
        <Dialog.Content
          className="dc-dialog dc-file-dialog db-saving"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            nameBox.current?.focus();
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <header className="dc-dialog-header">
              <Dialog.Title className="dc-dialog-title">Save a copy</Dialog.Title>
              <Dialog.Close asChild>
                <IconButton label="Close" size="sm">
                  <X size={16} aria-hidden="true" />
                </IconButton>
              </Dialog.Close>
            </header>
            <div className="dc-dialog-body">
              <Dialog.Description>
                To suggest your changes, send the copy back to whoever gave you this file.
              </Dialog.Description>
              <label className="db-file-field">
                Your name
                <input
                  ref={nameBox}
                  className="dc-field"
                  value={name}
                  maxLength={NAME}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label className="db-file-field">
                What is better this way
                <TextArea
                  className="dc-field"
                  value={note}
                  maxLength={NOTE}
                  rows={2}
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
              {failed && <p role="alert">{failed}</p>}
            </div>
            <footer className="dc-dialog-footer">
              <Button type="button" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" variant="primary">
                Save
              </Button>
            </footer>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
