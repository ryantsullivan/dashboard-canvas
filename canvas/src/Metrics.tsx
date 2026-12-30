// The metrics and fields of a dashboard: the list under the pages, putting them on the page by dragging, from Insert and
// with the keys, and the data model, which is the one view where they are made and changed, in the model file.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Command } from '@canvas/design';
import { FilePlus, Lightbulb, Sigma } from '@canvas/design/icons';
import type { ModelEdit } from '@canvas/design/model';
import {
  ColumnPanel,
  Data,
  DataList,
  Field,
  FinderAt,
  HierarchyPanel,
  InputPanel,
  LinkPanel,
  Metric,
  NoTables,
  Picture,
  ScenarioPanel,
  TablePanel,
  beginInKey,
  draggedIn,
  freeScenario,
  firstOf,
  isDragged,
  levelsName,
  linkInKey,
  metricLabel,
  metricNames,
  placeSections,
  scenarioKeyOf,
  scenarioLine,
  sortOfField,
  type DataFiles,
  type Dragged,
  type Expr,
  type Placeable,
  type Used,
} from '@dashboard-canvas/metrics';
import {
  SentenceError,
  type Sentence,
  type SentenceChange,
  type SentenceMetric,
} from '@dashboard-canvas/dash-page';
import { fieldName } from '@dashboard-canvas/widgets';
import { SCENARIO } from './inputs';
import { NO_DATA, inWords } from './numbers';
import type { Model, Numbers } from './numbers';
import type { FrameProps, Inside, Panel } from './Frame';
import type { LiveDashboard } from './live';

type DataModel = NonNullable<FrameProps['dataModel']>;

/** A new widget for something from the list. */
export interface Placed {
  title: string;
  size: { w: number; h: number };
  type: 'data' | 'filter';
  sentence: string;
}

const spotOf = (x: number, y: number) => new DOMRect(x, y, 0, 0);
const TARGET = 'data-drop';
/** So wide is the edge of a chart that a field can be let go on. */
const EDGE = 72;
/** The panel of all of the data, in the place of the key of a metric. */
const DATA = 'data';

type Number = { metric: string } | { field: string };

const hierarchyOf = (key: string, { about }: Model) => about.levels.find((one) => one.key === key);

/** A number for a widget: a metric, or what a column of numbers adds up to. */
function numberFor(one: Number, { about }: Model): SentenceMetric {
  if ('metric' in one) return { metric: one.metric };
  const is = about.text(firstOf({ field: one.field }, about.known.tables))!;
  return { metric: fieldName(one.field), is };
}

const isNumber = (one: Number, { about }: Model) =>
  'metric' in one || sortOfField(one.field, about.known.tables) === 'number';

/** The first look of something on the page. The toolbar of its widget changes it. */
function firstLook(one: Placeable, model: Model): { sentence: Sentence } & Pick<Placed, 'size'> {
  if ('input' in one)
    return { size: { w: 16, h: 6 }, sentence: { set: { input: one.input, as: 'slider' } } };
  if ('scenarios' in one) {
    const { metrics } = model.about.known;
    const moved = metrics.filter(({ name }) => model.about.describe({ name })?.inputs?.length);
    // The last ones are what somebody made with an input most lately.
    const shown = moved.length ? moved.slice(-3) : metrics.slice(0, 1);
    if (one.scenarios === 'choose' || !shown.length)
      return {
        size: { w: 12, h: 4 },
        sentence: { filter: { by: { field: SCENARIO }, as: 'menu' } },
      };
    return {
      // A row for each, with those for the start and for the reader.
      size: { w: 24, h: Math.min(28, 10 + 2 * model.about.whatIf.scenarios.length) },
      sentence: {
        show: {
          metrics: shown.map(({ name }) => ({ metric: name })),
          by: [{ field: SCENARIO }],
          chart: 'table',
        },
      },
    };
  }
  if ('hierarchy' in one) {
    // Its first level. A click goes down the others.
    const field = hierarchyOf(one.hierarchy, model)!.fields[0]!;
    const { about } = model;
    const metric = about.known.metrics.find(({ name }) => about.fields({ name }).includes(field));
    if (!metric)
      return { size: { w: 12, h: 4 }, sentence: { filter: { by: { field }, as: 'menu' } } };
    const metrics = [{ metric: metric.name, order: 'largest_first' as const }];
    return {
      size: { w: 24, h: 20 },
      sentence: { show: { metrics, by: [{ field }], chart: 'bars' } },
    };
  }
  if (isNumber(one, model))
    return {
      size: { w: 12, h: 8 },
      sentence: { show: { metrics: [numberFor(one, model)], by: [], chart: 'big number' } },
    };
  const { field } = one as { field: string };
  const { about } = model;
  if (sortOfField(field, about.known.tables) === 'date')
    return { size: { w: 16, h: 4 }, sentence: { filter: { by: { field }, as: 'date range' } } };
  const metric = about.known.metrics.find(({ name }) => about.fields({ name }).includes(field));
  if (!metric)
    return { size: { w: 12, h: 4 }, sentence: { filter: { by: { field }, as: 'menu' } } };
  return {
    size: { w: 24, h: 20 },
    sentence: {
      show: {
        metrics: [{ metric: metric.name, order: 'largest_first' }],
        by: [{ field }],
        chart: 'table',
      },
    },
  };
}

function titleOf(one: Placeable, model: Model): string {
  const { known } = model.about;
  if ('hierarchy' in one) return levelsName(hierarchyOf(one.hierarchy, model)!);
  if ('metric' in one)
    return metricLabel(
      known.metrics.find(({ name }) => name === one.metric) ?? { name: one.metric },
    );
  if ('input' in one)
    return known.inputs?.find(({ name }) => name === one.input)?.label ?? one.input;
  return 'scenarios' in one ? 'Scenarios' : fieldName(one.field);
}

/** What the lists give, by the id of its entry there. */
function placeableOf(id: string): Placeable {
  const at = id.indexOf(' ');
  return { [id.slice(0, at)]: id.slice(at + 1) } as Placeable;
}

/** The metrics and inputs that a text of a widget names. */
function namesIn(text: string, isWords: boolean, { about }: Model, numbers: Numbers): string[] {
  const inFormula = (is: string): string[] => {
    try {
      const read = about.engine.read(`shown_here = ${is}`);
      return metricNames((read.metric as { is: Expr }).is);
    } catch {
      return [];
    }
  };
  if (isWords)
    return inWords(text).flatMap((inner) => {
      const same = (one: string) => one.toLowerCase() === inner.trim().toLowerCase();
      const own = about.known.metrics.find((one) => same(one.name) || same(metricLabel(one)));
      return own ? [own.name] : inFormula(inner);
    });
  try {
    const { sentence } = numbers.sentences!.read(text);
    if ('filter' in sentence) return [];
    if ('set' in sentence) return [sentence.set.input];
    const { metrics, by, each } = sentence.show;
    return [
      ...metrics.flatMap(({ metric, is }) => (is === undefined ? [metric] : inFormula(is))),
      ...[...by, ...(each ? [each] : [])].flatMap(({ top }) => top?.by ?? []),
    ];
  } catch (error) {
    if (error instanceof SentenceError) return [];
    throw error;
  }
}

export function useMetrics({
  dashboard,
  numbers,
  page,
  selected,
  onPlace,
  onChange,
  sentenceOf,
}: {
  dashboard: LiveDashboard;
  numbers: Numbers;
  page: string | null;
  /** What is selected on the page. Something else there takes the place of an open metric. */
  selected: string;
  onPlace: (one: Placed, where: 'spot' | 'next') => void;
  /** Another sentence for a widget. */
  onChange: (widget: string, sentence: string) => void;
  /** The sentence of a widget that shows data. */
  sentenceOf: (widget: string) => string | null;
}) {
  const model = useSyncExternalStore(numbers.subscribe, numbers.getModel);
  const standing = useSyncExternalStore(numbers.subscribe, numbers.getStanding);
  const state = useSyncExternalStore(dashboard.subscribe, dashboard.getState);
  const inside = useRef<Inside | null>(null);
  const say = (words: string) => inside.current?.say(words);
  // The engine has the model file, so nothing changes in it while that is away.
  const canEdit = state.connection === 'connected';

  const [open, setOpen] = useState<string | null>(null);
  /** What was just made, so its name is the first thing to change. */
  const [fresh, setFresh] = useState<string | null>(null);
  /** Whether the data model is in the place of the page. */
  const [isInModel, setInModel] = useState(false);
  const [had, setHad] = useState(selected);
  if (had !== selected) {
    setHad(selected);
    if (selected && !isInModel) setOpen(null);
  }
  const openHere = (key: string, isFresh = false) => {
    setOpen(key);
    setFresh(isFresh ? key : null);
  };
  /** The one way to where the data is changed, with something of it open. */
  const goToModel = (key: string | null) => {
    setInModel(true);
    setOpen(key);
    setFresh(null);
  };

  const place = (one: Placeable, where: 'spot' | 'next' = 'next') => {
    if (!model || page === null) return;
    try {
      const { sentence, size } = firstLook(one, model);
      const title = titleOf(one, model);
      const { text } = numbers.sentences!.write(sentence);
      onPlace({ title, size, type: 'show' in sentence ? 'data' : 'filter', sentence: text }, where);
    } catch (error) {
      if (!(error instanceof SentenceError)) throw error;
      say(error.problem.message);
    }
  };
  /** Let go over a widget, it goes into what that shows. */
  const into = (
    widget: string,
    text: string,
    one: Number | { hierarchy: string },
    isEach: boolean,
  ) => {
    const levels = 'hierarchy' in one && hierarchyOf(one.hierarchy, model!);
    const by = () => ({ field: levels ? levels.fields[0]! : (one as { field: string }).field });
    const change: SentenceChange =
      !('hierarchy' in one) && isNumber(one, model!)
        ? { add_metric: numberFor(one, model!) }
        : isEach
          ? { set_each: by() }
          : { add_group: by() };
    try {
      const next = numbers.sentences!.change(text, change);
      const [problem] = next.problems;
      if (problem) return say(problem.message);
      onChange(widget, next.text);
      if (next.also?.length) say(next.also.join(' '));
    } catch (error) {
      if (!(error instanceof SentenceError)) throw error;
      say(error.problem.message);
    }
  };

  // The board draws itself, so what is dragged over it is heard here.
  const latest = useRef({ place, into, sentenceOf, numbers });
  latest.current = { place, into, sentenceOf, numbers };
  useEffect(() => {
    let over: Element | null = null;
    const show = (next: Element | null, how = '') => {
      if (next === over && next?.getAttribute(TARGET) === how) return;
      over?.removeAttribute(TARGET);
      next?.setAttribute(TARGET, how);
      over = next;
    };
    /** The widget that it would go into, or the page. */
    const at = (e: DragEvent) => {
      if (!e.dataTransfer || !isDragged(e.dataTransfer) || !(e.target instanceof Element)) return;
      const main = e.target.closest('.db-main');
      if (!main || main.querySelector('.db-earlier')) return;
      const widget = e.target.closest<HTMLElement>('.db-board > [data-widget]');
      const text = widget && latest.current.sentenceOf(widget.dataset.widget!);
      // An input is set in a widget of its own.
      const isIn = isDragged(e.dataTransfer) !== 'input';
      if (!text || !isIn) return { element: main };
      // At the right edge of a chart, a field makes one small chart for each of its values.
      const { right, width } = widget.getBoundingClientRect();
      const hasEdge =
        isDragged(e.dataTransfer) === 'field' &&
        latest.current.numbers.get(widget.dataset.widget!).is === 'chart';
      const isEach = hasEdge && e.clientX > right - Math.min(EDGE, width / 4);
      return { element: widget, widget: widget.dataset.widget!, text, hasEdge, isEach };
    };
    const drag = (e: DragEvent) => {
      const found = at(e);
      show(found?.element ?? null, found?.isEach ? 'each' : found?.hasEdge ? 'edge' : '');
      if (!found) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'copy';
    };
    const drop = (e: DragEvent) => {
      const found = at(e);
      show(null);
      const one = found && draggedIn(e.dataTransfer!);
      if (!one) return;
      e.preventDefault();
      if ('widget' in found && !('input' in one))
        latest.current.into(found.widget!, found.text!, one, !!found.isEach);
      else latest.current.place(one, 'spot');
    };
    const end = () => show(null);
    addEventListener('dragover', drag);
    addEventListener('drop', drop);
    addEventListener('dragend', end);
    return () => {
      removeEventListener('dragover', drag);
      removeEventListener('drop', drop);
      removeEventListener('dragend', end);
    };
  }, []);

  // Which widgets show a metric, on every page.
  const read = useMemo(() => new Map<string, string[]>(), [model]); // eslint-disable-line react-hooks/exhaustive-deps -- its words mean something else in another model
  const usedOn = (metric: string): Used[] => {
    if (!model) return [];
    const own = metric.toLowerCase();
    const { pages } = dashboard.getState();
    const all = dashboard.sayings().flatMap(({ id, name, page, sentence, words }) => {
      const text = sentence || words;
      const key = `${sentence ? 's' : 'w'}${text}`;
      const names = read.get(key) ?? namesIn(text, !sentence, model, numbers);
      read.set(key, names);
      const isUsed = names.some((one) => one.toLowerCase() === own);
      return isUsed
        ? [
            {
              id,
              title: numbers.nameOf({ name, fields: { sentence } }),
              page: pages?.find((one) => one.id === page)?.title,
              onOpen: () => inside.current?.show({ widget: id }),
            },
          ]
        : [];
    });
    // Two of the same name are told apart by their pages.
    const isTwice = (title: string) => all.filter((one) => one.title === title).length > 1;
    return all.map(({ page, ...one }) => ({
      ...one,
      title: page && isTwice(one.title) ? `${one.title}, ${page}` : one.title,
    }));
  };

  const edit = (edits: ModelEdit[]) => dashboard.editModel(edits);
  /** Tells it at the bottom too, since the button that was pressed can be gone by then. */
  const files: DataFiles = {
    list: dashboard.dataFiles,
    onAdd: async (from) => {
      // What a column can mean is a question in the list and in the panel.
      const all = await dashboard.addData(from);
      const notes = all.filter((note) => !note.includes(' is text for now: '));
      if (notes.length < all.length) setOpen(DATA);
      say(notes.length ? notes.join(' ').replaceAll('`', '') : 'The data was added.');
    },
  };
  const [asksData, setAsksData] = useState(false);
  const isData = !!model && (model.about.known.tables.length > 0 || model.view.lines.length > 0);
  /** Without data there is nothing wrong with, as while it loads. */
  const canBegin = !!model || (standing.is === 'none' && standing.says === NO_DATA);
  const editTold = (edits: ModelEdit[]) =>
    edit(edits).catch((failed: Error) => {
      say(failed.message.replaceAll('`', ''));
      throw failed;
    });
  const addFirst = () => {
    goToModel(null);
    setAsksData(true);
  };
  const list = isData
    ? (within: Inside) => (
        <DataList
          view={model.view}
          about={model.about}
          editable={within.editable && canEdit}
          isForPage={!isInModel}
          {...(open && { open })}
          onOpen={isInModel ? openHere : goToModel}
          onEdit={editTold}
          {...(!isInModel &&
            within.editable &&
            page !== null && { onPlace: (one: Dragged) => place(one) })}
          usedOn={usedOn}
          talk={(metric) => within.about(`${metricLabel(metric)}: `)}
          onData={() => goToModel(DATA)}
        />
      )
    : canBegin && !isInModel
      ? (within: Inside) =>
          within.editable &&
          canEdit && (
            <div className="dm-data">
              <button type="button" className="dm-add" onClick={addFirst}>
                <FilePlus size={14} aria-hidden="true" />
                Add data
              </button>
            </div>
          )
      : undefined;
  /** Fields and links that are open have no line that goes by their key. Their panels say when they are gone. */
  const hasLine =
    !!open && open !== DATA && !open.startsWith('in ') && !linkInKey(open) && !beginInKey(open);
  const opened = hasLine ? model?.view.lines.find(({ key }) => key === open) : undefined;
  // One that is gone, as after an undo, leaves no empty panel. A new name takes a moment to come.
  const isGone = hasLine && !!model && !opened;
  useEffect(() => {
    if (!isGone) return;
    const wait = setTimeout(() => setOpen(null), 500);
    return () => clearTimeout(wait);
  }, [isGone]);
  const metric = opened?.parts?.metric as { name: string; label?: string } | undefined;
  const settings: Panel | null = model && {
    id: DATA,
    title: 'Data',
    onClose: () => setOpen(null),
    content: (within) => (
      <Data
        view={model.view}
        about={model.about}
        editable={within.editable && canEdit}
        onEdit={edit}
      />
    ),
  };
  const field = (key: string): Panel | null =>
    model && {
      id: key,
      title: 'Field',
      onClose: () => setOpen(null),
      content: (within) => (
        <Field
          view={model.view}
          about={model.about}
          open={key}
          isFresh={fresh === key}
          editable={within.editable && canEdit}
          onEdit={edit}
          onOpen={setOpen}
          onClose={() => setOpen(null)}
        />
      ),
    };
  const ofTables = (key: string): Panel | null => {
    if (!model) return null;
    const [title, Shown] = key.startsWith('table ')
      ? ['Table', TablePanel]
      : key.startsWith('in ')
        ? ['Field', ColumnPanel]
        : linkInKey(key)
          ? ['Link', LinkPanel]
          : ['Hierarchy', HierarchyPanel];
    const close = () => setOpen(null);
    return {
      ...{ id: key, title, onClose: close },
      content: (within) => (
        // It begins anew for each one. A hierarchy is called by its first level, and that can change in its panel.
        <Shown
          key={key.startsWith('level ') ? 'level' : key}
          {...{ view: model.view, about: model.about, open: key, onEdit: editTold }}
          isFresh={fresh === key}
          editable={within.editable && canEdit}
          onOpen={openHere}
          onClose={close}
        />
      ),
    };
  };
  const whatIf = (key: string): Panel | null => {
    if (!model) return null;
    const isInput = key.startsWith('input ');
    return {
      id: key,
      title: isInput ? 'Input' : 'Scenario',
      onClose: () => setOpen(null),
      content: (within) => {
        const own = {
          ...{ view: model.view, about: model.about, open: key, isFresh: fresh === key },
          ...{ editable: within.editable && canEdit, onEdit: edit, onOpen: setOpen },
          onClose: () => setOpen(null),
        };
        // It begins anew for each one.
        return isInput ? (
          <InputPanel key={key} {...own} usedOn={usedOn} />
        ) : (
          <ScenarioPanel key={key} {...own} />
        );
      },
    };
  };
  /** Keeps where the inputs are now, under a name. */
  const saveScenario = () => {
    if (!model) return;
    const { inputs, scenarios } = model.about.whatIf;
    const name = freeScenario(scenarios.map((one) => one.name));
    const line = { scenario: scenarioLine({ name, set: numbers.getMoved() }, inputs) } as never;
    edit([{ op: 'add', line }]).then(
      () => {
        numbers.hasSaved(name);
        setOpen(scenarioKeyOf(name));
        setFresh(scenarioKeyOf(name));
      },
      (failed: Error) => say(failed.message),
    );
  };
  // On a page only a scenario opens that was just saved there, to be named.
  const isShown = isInModel || !!open?.startsWith('scenario ');
  const panel: Panel | null = !isShown
    ? null
    : open === DATA
      ? settings
      : open?.startsWith('input ') || open?.startsWith('scenario ')
        ? whatIf(open)
        : open?.startsWith('field ')
          ? field(open)
          : open?.startsWith('table ') ||
              open?.startsWith('in ') ||
              open?.startsWith('level ') ||
              (open && (linkInKey(open) || beginInKey(open)))
            ? ofTables(open)
            : open && model
              ? {
                  id: open,
                  title: 'Metric',
                  onClose: () => setOpen(null),
                  content: (within) => (
                    <Metric
                      view={model.view}
                      about={model.about}
                      open={open}
                      editable={within.editable && canEdit}
                      onEdit={edit}
                      onOpen={setOpen}
                      usedOn={usedOn}
                      {...(metric && {
                        onVerify: (is: boolean) => dashboard.verify(metric.name, is),
                      })}
                    >
                      {metric && (
                        <div className="db-talk">
                          {within
                            .about(`${metricLabel(metric)}: `)
                            .map(({ id, title, icon, enabled, run }) => (
                              <button
                                key={id}
                                type="button"
                                className="dm-add"
                                disabled={!enabled}
                                onClick={run}
                              >
                                {icon}
                                {title}
                              </button>
                            ))}
                        </div>
                      )}
                    </Metric>
                  ),
                }
              : null;

  // Everything that can be placed, in a list with a search field, and by name in the command menu.
  const [finds, setFinds] = useState<{ at: DOMRect; where: 'spot' | 'next' } | null>(null);
  const pressed = useRef(spotOf(0, 0));
  useEffect(() => {
    const note = (e: MouseEvent) => (pressed.current = spotOf(e.clientX, e.clientY));
    addEventListener('contextmenu', note, true);
    return () => removeEventListener('contextmenu', note, true);
  }, []);
  const canPlace = isData && page !== null;
  const insert = (atSpot: boolean): Command[] =>
    isData
      ? [
          {
            id: 'insert.metric',
            title: 'Metric or field…',
            group: 'Insert',
            keys: '',
            icon: <Sigma size={16} />,
            keywords: ['data', 'column', 'number'],
            enabled: canPlace,
            run: () => {
              const button = document.querySelector('button[aria-label="Insert"]');
              const at = atSpot ? pressed.current : button?.getBoundingClientRect();
              // The menu gives the keys back first.
              setTimeout(() =>
                setFinds({
                  at: at ?? spotOf(innerWidth / 2, 64),
                  where: atSpot ? 'spot' : 'next',
                }),
              );
            },
          },
        ]
      : [];
  const sections = useMemo(
    () =>
      model
        ? placeSections(model.about, (one) => latest.current.place(one, finds?.where ?? 'next'))
        : [],
    [model, finds?.where],
  );
  const places: Command[] = canPlace
    ? sections.flatMap(({ title, items }) =>
        items.map((one) => ({
          ...one,
          id: `place.${one.id}`,
          title: `Add ${one.title}`,
          group: 'Insert',
          keywords: title ? [title] : [],
          run: () => place(placeableOf(one.id)),
        })),
      )
    : [];
  const isNew = useSyncExternalStore(numbers.subscribe, () => numbers.isNewScenario);
  const saves: Command[] =
    isNew && canEdit
      ? [
          {
            ...{ id: 'scenario.save', title: 'Save as scenario', group: 'Edit', keys: '' },
            ...{ icon: <Lightbulb size={16} />, keywords: ['what if', 'input'], enabled: true },
            run: saveScenario,
          },
        ]
      : [];
  const commands = [...saves, ...places];
  const finder = (
    <FinderAt
      name="Metric or field"
      at={finds?.at ?? null}
      sections={sections}
      onClose={() => setFinds(null)}
    />
  );
  const canAdd = !isData && canBegin && canEdit;
  const firsts: Command[] = canAdd
    ? [
        {
          ...{ id: 'data.add', title: 'Add data', group: 'Insert', keys: '' },
          ...{ icon: <FilePlus size={16} />, keywords: ['file', 'csv', 'excel'], enabled: true },
          run: addFirst,
        },
      ]
    : [];
  const dataModel: DataModel = {
    open: isInModel,
    onOpen: (isOpen) => {
      setInModel(isOpen);
      setAsksData(false);
      setOpen(null);
      setFresh(null);
    },
    content: (within) => {
      const shared = {
        ...{ files, editable: within.editable && canEdit, asksFile: asksData },
        onAsked: () => setAsksData(false),
      };
      if (model)
        return (
          <Picture
            {...shared}
            view={model.view}
            about={model.about}
            {...(open && { open })}
            onOpen={openHere}
            onLeave={() => setOpen(null)}
            onData={() => setOpen(open === DATA ? null : DATA)}
            onEdit={editTold}
            talk={within.about}
            keptAs={dashboard.path}
          />
        );
      if (canBegin) return <NoTables {...shared} />;
      return standing.is === 'none' && <p className="db-model-gone">{standing.says}</p>;
    },
  };
  return {
    list,
    panel,
    dataModel,
    insert,
    firsts,
    commands,
    /** For the bar at the top of the page, while the inputs are not as they were saved. */
    save: saves[0],
    finder,
    hear: (now: Inside) => (inside.current = now),
  };
}
