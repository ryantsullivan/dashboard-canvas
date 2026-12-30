// Everything that waits for the person: what Claude suggests, and the comments, on the cards of every canvas.
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import {
  AI,
  ASK_CLAUDE,
  Button,
  ChangePreview,
  CommentHeader,
  CommentItem,
  CommentList,
  CommentText,
  Composer,
  ContextMenu,
  IconButton,
  Kbd,
  QuestionStatus,
  REVIEW_KEYS,
  ResolvedSummary,
  SuggestionCard,
  ThreadCard,
  ThreadKicker,
  ThreadQuote,
  asksAi,
  authorName,
  browserMenu,
  offer,
  whoTalked,
} from '@canvas/design';
import { Check, CornerDownRight, RotateCcw, X } from '@canvas/design/icons';
import type { Change, Place, ReviewActions, State, Suggestion, Thread } from './dashboard';
import {
  ago,
  canAccept,
  changeWords,
  many,
  movesIn,
  placeOf,
  questionOf,
  withClaude,
  wordsOf,
} from './review';

/** A comment that is being written. */
export interface Draft {
  place: Place;
  toClaude: boolean;
  /** Words it begins with. */
  words?: string;
}

export interface ReviewOf {
  state: State;
  actions: ReviewActions;
  /** The suggestion or thread that the person is on. */
  active: string | null;
  draft: Draft | null;
  /** What was typed and not sent, by what it is for. */
  words: RefObject<Map<string, string>>;
  /** What a place is called, or null when it is gone. */
  nameOf: (place: Place) => string | null;
  onActive: (id: string | null) => void;
  onDraft: (draft: Draft | null) => void;
  /** Shows a place in the dashboard. */
  onShow: (place: Place) => void;
  onSettle: (ids: string[], accept: boolean) => void;
  /** The suggestion whose places the page shows, and showing those of another one or of none. */
  tried: string | null;
  onTry: (id: string | null) => void;
}

const GONE = 'Something that is gone';

export function Review(review: ReviewOf) {
  const { state, draft, active } = review;
  const { suggestions, threads } = state;
  const [showResolved, setShowResolved] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useMinute();
  // It stays in sight when Claude answers there, or when a suggestion comes above it.
  const length = suggestions.length + threads.reduce((sum, one) => sum + one.comments.length, 0);
  useEffect(() => {
    if (!active) return;
    const card = box.current?.querySelector(`[data-card="${CSS.escape(active)}"]`);
    card?.scrollIntoView({ block: 'nearest' });
  }, [active, length]);
  const open = threads.filter((thread) => thread.status === 'open');
  const resolved = threads.length - open.length;
  const nothing = !suggestions.length && !open.length && !draft;
  return (
    <div className="db-review" ref={box}>
      {draft && (
        <NewComment key={JSON.stringify([draft.place, draft.toClaude])} {...review} draft={draft} />
      )}
      {nothing && (
        <p className="db-quiet">
          Nothing waits for you. Press <Kbd keys="Alt-M" /> to comment, or <Kbd keys="Alt-A" /> to
          ask {AI}.
        </p>
      )}
      {suggestions.length > 0 && (
        <section aria-label="Suggestions">
          <h3>Suggestions</h3>
          {suggestions.map((one) => (
            <Suggested key={one.id} {...review} suggestion={one} />
          ))}
        </section>
      )}
      {threads.length > 0 && (
        <section aria-label="Comments">
          <h3>Comments</h3>
          {(showResolved ? threads : open).map((thread) => (
            <Talk key={thread.id} {...review} thread={thread} />
          ))}
          {resolved > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setShowResolved(!showResolved)}>
              {showResolved ? 'Hide resolved' : `Show ${resolved} resolved`}
            </Button>
          )}
        </section>
      )}
    </div>
  );
}

const OUT_OF_DATE = 'This was changed since the suggestion was made, so it can only be rejected.';

function Suggested({
  suggestion,
  active,
  nameOf,
  onActive,
  onShow,
  onSettle,
  tried,
  onTry,
}: ReviewOf & { suggestion: Suggestion }) {
  const { id, author, reason, changes, stale = [] } = suggestion;
  const only = changes.length === 1 ? changes[0]! : null;
  const place = placeOf(suggestion);
  const summary = only ? changeWords(only) : many(changes.length, 'change');
  const isActive = active === id;
  const acceptable = canAccept(suggestion);
  const where = nameOf(place);
  // What is new is nowhere yet, so its page is named.
  const isNew = !!only && only.field === undefined && only.before === undefined;
  const page = isNew && (only.after as { page?: string } | undefined)?.page;
  const about = page ? nameOf({ page }) : isNew ? null : (where ?? GONE);
  const moves = movesIn(suggestion).size;
  // Widgets that only move are counted, since a line for each would say the same.
  const isMove = ({ part, field }: Change) => field === 'place' && part.startsWith('widgets/');
  const named = moves > 1 ? changes.filter((change) => !isMove(change)) : changes;
  const settle = (accept: boolean) => onSettle([id], accept);
  const show = () => {
    onActive(id);
    if (where !== null) onShow(place);
    else if (page) onShow({ page });
  };
  const keys = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key !== 'Enter' && e.key !== 'Backspace') return;
    e.preventDefault();
    if (e.key === 'Backspace' || acceptable) settle(e.key === 'Enter');
  };
  /** The widget or page that one of several changes is about, where it is there already. */
  const aboutOf = ({ part, field }: Change) => {
    if (field === undefined) return null;
    const [kind, one] = part.split('/');
    const name = one && nameOf(kind === 'pages' ? { page: one } : { widget: one });
    return name && `${name}: `;
  };
  const icon = { accept: <Check size={16} />, reject: <X size={16} /> };
  const groups = [
    where === null
      ? []
      : [offer('show', 'Show where', show, { icon: <CornerDownRight size={16} /> })],
    [
      offer('accept', 'Accept', () => settle(true), {
        icon: icon.accept,
        enabled: acceptable,
      }),
      offer('reject', 'Reject', () => settle(false), { icon: icon.reject }),
    ],
  ];
  return (
    <ContextMenu label={summary} groups={groups}>
      <div data-stale={!acceptable || undefined}>
        <p className="db-where">{[about, summary].filter(Boolean).join(': ')}</p>
        <SuggestionCard
          data-card={id}
          author={authorName(author)}
          claude={author.kind === 'claude'}
          active={isActive}
          reason={reason}
          deleted={only && wordsOf(only.before)}
          inserted={only && wordsOf(only.after)}
          summary={summary}
          acceptShortcut={isActive ? REVIEW_KEYS.accept : undefined}
          rejectShortcut={isActive ? REVIEW_KEYS.reject : undefined}
          onAccept={() => settle(true)}
          onReject={() => settle(false)}
          onClick={(e) => {
            if (!(e.target as Element).closest('button')) show();
          }}
          onKeyDown={keys}
        />
        {moves > 0 && (
          <Button
            className="db-try"
            size="sm"
            aria-pressed={tried === id}
            onClick={() => onTry(tried === id ? null : id)}
          >
            {tried === id ? 'Show it as it is' : 'Show it this way'}
          </Button>
        )}
        {!only && (
          <ul className="db-changes">
            {named.length < changes.length && (
              <li>Move or resize {many(changes.length - named.length, 'widget')}</li>
            )}
            {named.map((change) => (
              <li key={`${change.part} ${change.field}`}>
                {aboutOf(change)}
                {changeWords(change)}{' '}
                <ChangePreview deleted={wordsOf(change.before)} inserted={wordsOf(change.after)} />
                {acceptable && stale.includes(changes.indexOf(change)) && ' (changed since)'}
              </li>
            ))}
          </ul>
        )}
        {!acceptable && <p className="db-where">{OUT_OF_DATE}</p>}
      </div>
    </ContextMenu>
  );
}

function Talk(review: ReviewOf & { thread: Thread }) {
  const { thread, state, actions, active, words, nameOf, onActive, onShow } = review;
  const { id, anchor, comments, status } = thread;
  const [unfolded, setUnfolded] = useState(false);
  const where = nameOf(anchor);
  const isResolved = status === 'resolved';
  const label = `Comment on ${where ?? GONE.toLowerCase()}`;
  const claude = withClaude(thread);
  const question = questionOf(thread, state);
  const resolve = () => {
    actions.resolve(id, !isResolved);
    setUnfolded(false);
  };
  if (isResolved && !unfolded)
    return (
      <ThreadCard data-thread={id} data-card={id} status="resolved" collapsed aria-label={label}>
        <ResolvedSummary onExpand={() => setUnfolded(true)} onReopen={resolve}>
          Resolved, with {whoTalked(comments.map((comment) => authorName(comment.author)))}
        </ResolvedSummary>
      </ThreadCard>
    );
  const show = () => {
    onActive(id);
    if (where !== null) onShow(anchor);
  };
  const Icon = isResolved ? RotateCcw : Check;
  const act = isResolved ? 'Reopen' : 'Resolve';
  const groups = [
    where === null
      ? []
      : [offer('show', 'Show where', show, { icon: <CornerDownRight size={16} /> })],
    [offer('resolve', act, resolve, { icon: <Icon size={16} /> })],
  ];
  return (
    <ContextMenu label={label} groups={groups}>
      <ThreadCard
        data-thread={id}
        data-card={id}
        tabIndex={-1}
        active={active === id}
        status={status}
        claude={claude}
        detached={where === null}
        aria-label={label}
        onClick={(e) => {
          if (!(e.target as Element).closest('button, textarea')) show();
        }}
      >
        <ThreadQuote>{where ?? GONE}</ThreadQuote>
        <CommentList>
          {comments.map((comment, at) => (
            <CommentItem key={comment.id} kind={comment.author.kind}>
              <CommentHeader
                name={authorName(comment.author)}
                kind={comment.author.kind}
                dateTime={comment.createdAt}
                time={ago(comment.createdAt)}
                actions={
                  at === 0 && (
                    <IconButton size="sm" label={act} onClick={resolve}>
                      <Icon size={16} aria-hidden="true" />
                    </IconButton>
                  )
                }
              />
              <CommentText>{comment.body}</CommentText>
              {question && at === comments.length - 1 && <QuestionStatus state={question} />}
            </CommentItem>
          ))}
        </CommentList>
        <div {...browserMenu}>
          <Composer
            compact
            label={`Reply to the ${label.toLowerCase()}`}
            placeholder="Reply"
            submitLabel="Reply"
            toClaude={claude}
            mentionsClaude={asksAi}
            kept={words.current.get(id)}
            onWords={(typed) => words.current.set(id, typed)}
            onSubmit={(body) => actions.reply(id, body)}
            onCancel={() => words.current.delete(id)}
          />
        </div>
      </ThreadCard>
    </ContextMenu>
  );
}

function NewComment({
  draft,
  actions,
  words,
  nameOf,
  onActive,
  onDraft,
}: ReviewOf & { draft: Draft }) {
  const { place, toClaude } = draft;
  const where = nameOf(place) ?? GONE;
  const about = `new:${JSON.stringify([place, toClaude])}`;
  return (
    <ThreadCard active claude={toClaude} aria-label="New comment">
      {toClaude && <ThreadKicker>Ask {AI} about this</ThreadKicker>}
      <ThreadQuote>{where}</ThreadQuote>
      <div {...browserMenu}>
        <Composer
          autoFocus
          label={toClaude ? `Ask ${AI} about ${where}` : `Comment on ${where}`}
          placeholder={toClaude ? ASK_CLAUDE.placeholder : 'Add a comment'}
          submitLabel={toClaude ? `Ask ${AI}` : 'Comment'}
          toClaude={toClaude}
          mentionsClaude={asksAi}
          kept={draft.words ?? words.current.get(about)}
          onWords={(typed) => words.current.set(about, typed)}
          onSubmit={(body) => {
            words.current.delete(about);
            onDraft(null);
            const made = actions.start(place, body, toClaude);
            onActive(made);
            // The keys go on to what was sent, once its card is there.
            setTimeout(() =>
              document.querySelector<HTMLElement>(`[data-thread="${CSS.escape(made)}"]`)?.focus(),
            );
          }}
          onCancel={() => {
            words.current.delete(about);
            onDraft(null);
          }}
        />
      </div>
    </ThreadCard>
  );
}

/** Draws again every minute, so that "5 min ago" stays true. */
export function useMinute(): void {
  const [, set] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => set((n) => n + 1), 60_000);
    return () => clearInterval(timer);
  }, []);
}
