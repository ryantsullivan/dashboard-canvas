// The title and the words of a widget, which are changed where they stand.
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { TextArea, browserMenu } from '@canvas/design';
import { ROW } from '@dashboard-canvas/board';

export type Field = 'title' | 'words';

/** The words that somebody is changing right now. */
export interface Writing {
  at: { id: string; field: Field } | null;
  /** They are in the document with each letter, so others see them come and nothing is lost with the page. */
  write: (words: string) => void;
  /** The widget is too low for its words, by so many rows. */
  grow: (rows: number) => void;
  /** `back` gives the keys to the widget again. */
  end: (back: boolean) => void;
  /** A double-click is on this one, and not just on the widget. */
  point: (field: Field) => void;
}

export const WritingContext = createContext<Writing | null>(null);

const LABEL = { title: 'Title', words: 'Words' };

/** One text of a widget: `children` as it is read, and a field that looks the same while it is changed. */
export function Written({
  id,
  field,
  value,
  empty,
  children,
}: {
  id: string;
  field: Field;
  value: string;
  /** What the field says while nothing is in it. */
  empty: string;
  children: ReactNode;
}) {
  const writing = useContext(WritingContext);
  if (writing?.at?.id === id && writing.at.field === field)
    return <Field writing={writing} field={field} value={value} empty={empty} />;
  return (
    <div className="db-written" onDoubleClick={() => writing?.point(field)}>
      {children}
    </div>
  );
}

function Field({
  writing,
  field,
  value,
  empty,
}: {
  writing: Writing;
  field: Field;
  value: string;
  empty: string;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const typed = useRef(false);
  const isTitle = field === 'title';
  useLayoutEffect(() => {
    const el = box.current!;
    el.focus({ preventScroll: true });
    if (isTitle) el.select();
    else el.setSelectionRange(el.value.length, el.value.length);
  }, [isTitle]);
  // As high as its words, and the widget with it.
  useLayoutEffect(() => {
    const el = box.current!;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
    const widget = el.closest('.db-shown');
    const more = widget ? widget.scrollHeight - widget.clientHeight : 0;
    if (typed.current && more > 0) writing.grow(Math.ceil(more / ROW));
  });
  const keys = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const isDone = e.key === 'Enter' && (isTitle || e.ctrlKey || e.metaKey);
    if (e.key !== 'Escape' && !isDone) return;
    e.preventDefault();
    e.stopPropagation();
    writing.end(true);
  };
  return (
    <TextArea
      ref={box}
      className="db-writing"
      data-field={field}
      aria-label={LABEL[field]}
      placeholder={empty}
      rows={1}
      value={value}
      {...browserMenu}
      onKeyDown={keys}
      onChange={(e) => {
        typed.current = true;
        const words = e.currentTarget.value;
        writing.write(isTitle ? words.replaceAll(/\s*\n\s*/g, ' ') : words);
      }}
      onBlur={() => {
        // Another window in front is no end of it.
        if (document.hasFocus()) writing.end(false);
      }}
    />
  );
}
