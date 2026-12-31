// What a widget shows on the board: its title, its words, and the number, table or filter that its sentence asks for.
// What this version has no picture for says what it is about, and never shows something made up in its place.
import { useContext } from 'react';
import { Content, Loose, NumbersContext, Told, WithNumbers, useDrawn } from './Content';
import { AsSuggested, IfSuggested, Waits, useGoes } from './OnPage';
import { WritingContext, Written } from './Words';
import { lineOf, type WordNumber } from './numbers';
import type { Shown } from './widgets';

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

const NOT_YET = 'This version cannot show it yet.';
const EMPTY = 'Write something';

/** The title. Where a widget has none it takes no room, but while somebody writes one. */
function Title({ id, title, name }: { id: string; title: string; name?: string }) {
  const at = useContext(WritingContext)?.at;
  if (!title && !name && !(at?.id === id && at.field === 'title')) return null;
  return (
    <Written id={id} field="title" value={title} empty={name || 'Title'}>
      <h2>
        <AsSuggested id={id} field="title">
          {title || name}
        </AsSuggested>
      </h2>
    </Written>
  );
}

function Words({
  id,
  title,
  words,
  numbers,
  isAnswer,
}: {
  id: string;
  title: string;
  words: string;
  numbers: Map<string, WordNumber>;
  /** The first line is large. */
  isAnswer: boolean;
}) {
  const at = useContext(WritingContext)?.at;
  const isHere = at?.id === id;
  // A heading is only a title.
  if (!words && !(isHere && at.field === 'words') && (title || isHere)) return null;
  const [first, ...rest] = words.split('\n');
  if (isAnswer && words)
    return (
      <Written id={id} field="words" value={words} empty={EMPTY}>
        <AsSuggested id={id} field="words">
          <p className="db-answer">
            <Told words={first!} numbers={numbers} />
          </p>
          {rest.some(Boolean) && (
            <p className="db-words">
              <Told words={rest.join('\n').trim()} numbers={numbers} />
            </p>
          )}
        </AsSuggested>
      </Written>
    );
  return (
    <Written id={id} field="words" value={words} empty={EMPTY}>
      <p className={words ? 'db-words' : 'db-quiet'}>
        <AsSuggested id={id} field="words">
          {words ? <WithNumbers words={words} numbers={numbers} /> : EMPTY}
        </AsSuggested>
      </p>
    </Written>
  );
}

const NO_NUMBERS = new Map<string, WordNumber>();

/** What the numbers below say, in words, under the title. */
function Line({ id, words }: { id: string; words: string }) {
  const drawn = useDrawn(lineOf(id));
  const at = useContext(WritingContext)?.at;
  if (!words && !(at?.id === id && at.field === 'words')) return null;
  return (
    <Written id={id} field="words" value={words} empty={EMPTY}>
      <p className="db-line">
        <AsSuggested id={id} field="words">
          <Told
            compares
            words={words}
            numbers={drawn.is === 'words' ? drawn.numbers : NO_NUMBERS}
          />
        </AsSuggested>
      </p>
    </Written>
  );
}

export function WidgetContent({ widget }: { widget: Shown }) {
  const { id, name } = widget;
  const { type } = widget.fields;
  const drawn = useDrawn(id);
  const goes = useGoes(id) || undefined;
  const plain = type === 'words' || type === 'filter' || undefined;
  // An earlier version shows what it was about. Its numbers would be those of today.
  const isLive = !!useContext(NumbersContext);
  const [title, sentence, words] = [
    text(widget.fields.title),
    text(widget.fields.sentence),
    text(widget.fields.words),
  ];
  if (type === 'words')
    return (
      <div className="db-shown" data-plain={plain} data-goes={goes}>
        <Title id={id} title={title} />
        <Words
          id={id}
          title={title}
          words={words}
          numbers={drawn.is === 'words' ? drawn.numbers : NO_NUMBERS}
          isAnswer={widget.fields.look === 'answer'}
        />
        <Loose drawn={drawn} />
        <Waits id={id} />
      </div>
    );
  if (drawn.is !== 'nothing' && drawn.is !== 'words') {
    const own =
      'title' in drawn ? drawn.title : drawn.is === 'input' ? drawn.input.label : drawn.name;
    const isOwn = drawn.is === 'filter' || drawn.is === 'input';
    return (
      <div className="db-shown db-drawn" data-is={drawn.is} data-plain={plain} data-goes={goes}>
        {/* A filter and an input have their name inside. */}
        <Title id={id} title={title} name={isOwn ? undefined : own} />
        {!isOwn && <Line id={id} words={words} />}
        <IfSuggested id={id} field="sentence" />
        <Content id={id} name={title || own} drawn={drawn} />
        <Loose drawn={drawn} />
        <Waits id={id} />
      </div>
    );
  }
  const says = drawn.is === 'nothing' ? drawn : undefined;
  const isAbout = says?.yet || says?.says || !isLive;
  // Until the data is here nobody can say more, and the bare sentence would look like the title.
  if (isLive && !isAbout)
    return (
      <div className="db-shown" data-plain={plain} data-goes={goes}>
        <Title id={id} title={title} />
        <IfSuggested id={id} field="sentence" />
        {says?.about ? (
          <p className="db-quiet">{sentence || name}</p>
        ) : (
          <div className="db-wait" aria-hidden="true" />
        )}
        <Waits id={id} />
      </div>
    );
  return (
    <div className="db-shown" data-plain={plain} data-goes={goes}>
      <Title id={id} title={title} name={title ? undefined : (says?.title ?? name)} />
      {isAbout && !says?.waits && (title || says?.title) ? (
        <p>
          <AsSuggested id={id} field="sentence">
            {sentence}
          </AsSuggested>
        </p>
      ) : (
        <IfSuggested id={id} field="sentence" />
      )}
      {says?.says ? (
        <p className="db-quiet">{says.says}</p>
      ) : (
        (says?.yet || !isLive) && <p className="db-quiet">{NOT_YET}</p>
      )}
      <Waits id={id} />
    </div>
  );
}
