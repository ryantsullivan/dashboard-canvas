// The pages of a dashboard on the left: opened, named, put in order, and a new one always in reach.
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import {
  AI,
  Button,
  type Command,
  CommandDropdown,
  ContextMenu,
  IconButton,
  type MenuEntry,
  browserMenu,
} from '@canvas/design';
import {
  ArrowDown,
  ArrowUp,
  CopyPlus,
  Info,
  MoreHorizontal,
  PencilLine,
  Plus,
  Trash2,
} from '@canvas/design/icons';
import type { Page, PageActions } from './dashboard';

/** Where a page goes to move up or down by one: right after which, null for first. */
export function stepsFor(pages: Page[], id: string): { up?: string | null; down?: string } {
  const at = pages.findIndex((page) => page.id === id);
  return {
    ...(at > 0 && { up: pages[at - 2]?.id ?? null }),
    ...(at >= 0 && at < pages.length - 1 && { down: pages[at + 1]!.id }),
  };
}

export interface PagesOf {
  pages: Page[];
  /** The one that is open. Empty where there is none yet. */
  open: string;
  actions: PageActions;
  editable: boolean;
  onOpen: (id: string) => void;
  /** The one whose name is being typed. */
  naming: string | null;
  onNaming: (id: string | null) => void;
  /** The fields that a page can be about. */
  fields?: { field: string; name: string }[];
}

/** What can be done to a page. The keys are for the open one. */
export function pageCommands(
  { pages, open, actions, editable, onOpen, onNaming, fields = [] }: PagesOf,
  id = open,
): { add: Command; edit: Command[]; about: MenuEntry[]; move: Command[]; remove: Command } {
  const { up, down } = stepsFor(pages, id);
  const command = (
    name: string,
    title: string,
    keys: string,
    icon: Command['icon'],
    run: () => void,
    enabled = true,
  ): Command => ({
    id: `page.${name}`,
    title,
    group: 'Pages',
    keys: id === open ? keys : '',
    icon,
    enabled: editable && enabled,
    run,
  });
  const remove = () => {
    const at = pages.findIndex((page) => page.id === id);
    const next = pages[at + 1] ?? pages[at - 1];
    actions.remove(id);
    if (id === open && next) onOpen(next.id);
  };
  const now = pages.find((page) => page.id === id)?.about;
  const isNow = (field: string) => field.toLowerCase() === now?.toLowerCase();
  // One that the data has no longer can still be seen, and be changed.
  const offered =
    now && !fields.some(({ field }) => isNow(field))
      ? [{ field: now, name: now }, ...fields]
      : fields;
  const about = (field: string | null, title: string): Command => ({
    ...command(`about.${field ?? ''}`, title, '', undefined, () => actions.setAbout(id, field)),
    checked: field === null ? !now : isNow(field),
  });
  return {
    about: offered.length
      ? [
          {
            ...{ id: 'page.about', title: 'About', icon: <Info size={16} /> },
            within: [
              [about(null, 'Everything')],
              offered.map(({ field, name }) => about(field, name)),
            ],
          },
        ]
      : [],
    add: command('new', 'New page', 'Alt-N', <Plus size={16} />, () => {
      const made = actions.add(id || null);
      onOpen(made);
      onNaming(made);
    }),
    edit: [
      command('rename', 'Rename page', 'F2', <PencilLine size={16} />, () => onNaming(id), !!id),
      command(
        'duplicate',
        'Duplicate page',
        'Alt-Shift-D',
        <CopyPlus size={16} />,
        () => onOpen(actions.duplicate(id)),
        !!id,
      ),
    ],
    move: [
      command(
        'up',
        'Move page up',
        'Alt-ArrowUp',
        <ArrowUp size={16} />,
        () => actions.move(id, up!),
        up !== undefined,
      ),
      command(
        'down',
        'Move page down',
        'Alt-ArrowDown',
        <ArrowDown size={16} />,
        () => actions.move(id, down!),
        down !== undefined,
      ),
    ],
    remove: command(
      'delete',
      'Delete page',
      'Alt-Backspace',
      <Trash2 size={16} />,
      remove,
      pages.length > 1,
    ),
  };
}

const DRAGGED = 'application/x-dashboard-page';

export function Pages({
  about,
  talk,
  claude,
  isAway = false,
}: {
  about: PagesOf;
  /** Commenting on a page, and asking Claude about it. Without it the pages are only looked at. */
  talk?: (page: Page) => Command[];
  /** The page that Claude works on. */
  claude?: string;
  /** Whether something else is in the place of the page, so that none of them is the one shown. */
  isAway?: boolean;
}) {
  const { pages, open, actions, editable, onOpen, naming, onNaming } = about;
  const list = useRef<HTMLOListElement>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  /** The page that it would go after, null for first. */
  const [target, setTarget] = useState<string | null | undefined>();
  const button = (id: string) =>
    list.current?.querySelector<HTMLElement>(`[data-page="${CSS.escape(id)}"] .db-page-open`);
  const { add } = pageCommands(about, pages.at(-1)?.id);

  const stop = () => {
    setDragged(null);
    setTarget(undefined);
  };
  const over = (e: DragEvent, at: number) => {
    if (!dragged) return;
    e.preventDefault();
    const { top, height } = e.currentTarget.getBoundingClientRect();
    const isAfter = e.clientY > top + height / 2;
    setTarget((isAfter ? pages[at] : pages[at - 1])?.id ?? null);
  };
  const go = (e: KeyboardEvent, at: number) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const to = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: pages.length - 1 }[e.key];
    const page = to === undefined ? undefined : pages[to];
    if (!page) return;
    e.preventDefault();
    onOpen(page.id);
    button(page.id)?.focus();
  };
  const groupsOf = (page: Page): MenuEntry[][] => {
    const { edit, about: subject, move, remove } = pageCommands(about, page.id);
    return [[...edit, ...(talk ? subject : [])], move, talk?.(page) ?? [], [remove]];
  };

  return (
    <nav className="db-pages" aria-label="Pages">
      <ol
        ref={list}
        onDragOver={(e) => dragged && e.preventDefault()}
        onDrop={(e) => {
          if (!dragged) return;
          e.preventDefault();
          const stays = target === dragged || target === stepsBefore(pages, dragged);
          if (target !== undefined && !stays) actions.move(dragged, target);
          stop();
        }}
      >
        {pages.map((page, at) => (
          <li
            key={page.id}
            data-page={page.id}
            data-drop={
              target === page.id ? 'after' : target === null && at === 0 ? 'before' : undefined
            }
            data-claude={claude === page.id || undefined}
            onDragOver={(e) => over(e, at)}
          >
            {naming === page.id ? (
              <Name
                title={page.title}
                onDone={(title) => {
                  if (title && title !== page.title) actions.rename(page.id, title);
                  onNaming(null);
                  // Once the button is there again.
                  setTimeout(() => {
                    if (document.activeElement === document.body) button(page.id)?.focus();
                  });
                }}
              />
            ) : (
              <>
                <ContextMenu label={page.title} groups={groupsOf(page)} disabled={!talk}>
                  <button
                    type="button"
                    className="db-page-open"
                    aria-current={page.id === open && !isAway ? 'page' : undefined}
                    tabIndex={page.id === open ? 0 : -1}
                    draggable={editable}
                    onDragStart={(e) => {
                      e.dataTransfer.setData(DRAGGED, page.id);
                      e.dataTransfer.effectAllowed = 'move';
                      setDragged(page.id);
                    }}
                    onDragEnd={stop}
                    onClick={() => onOpen(page.id)}
                    onDoubleClick={() => editable && onNaming(page.id)}
                    onKeyDown={(e) => go(e, at)}
                  >
                    {page.title}
                    {claude === page.id && (
                      <span className="db-page-ai">
                        <span className="dc-sr-only">, </span>
                        {AI}
                        <span className="dc-sr-only"> is here</span>
                      </span>
                    )}
                  </button>
                </ContextMenu>
                {talk && (
                  <CommandDropdown
                    align="start"
                    groups={groupsOf(page)}
                    trigger={
                      <IconButton
                        size="sm"
                        className="db-page-more"
                        label={`Actions for ${page.title}`}
                        tabIndex={page.id === open ? 0 : -1}
                      >
                        <MoreHorizontal size={14} aria-hidden="true" />
                      </IconButton>
                    }
                  />
                )}
              </>
            )}
          </li>
        ))}
      </ol>
      {talk && (
        <Button size="sm" variant="ghost" disabled={!add.enabled} onClick={add.run}>
          {add.icon}
          {add.title}
        </Button>
      )}
    </nav>
  );
}

/** The page that one stands after now. */
const stepsBefore = (pages: Page[], id: string): string | null =>
  pages[pages.findIndex((page) => page.id === id) - 1]?.id ?? null;

/** A page's name while it is typed. Enter or leaving it takes the words, and Escape leaves the name as it was. */
function Name({ title, onDone }: { title: string; onDone: (title: string | null) => void }) {
  const field = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    // After a menu has given the focus back.
    const later = setTimeout(() => field.current?.select());
    field.current?.focus();
    return () => clearTimeout(later);
  }, []);
  const finish = (words: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(words?.trim() || null);
  };
  return (
    <input
      ref={field}
      className="dc-field db-page-name"
      aria-label="Name of the page"
      defaultValue={title}
      maxLength={200}
      {...browserMenu}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key !== 'Enter' && e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        finish(e.key === 'Enter' ? e.currentTarget.value : null);
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}
