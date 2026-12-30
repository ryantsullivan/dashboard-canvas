// In place of the connection to an engine: the made-up dashboard is there at once, and everything counts as saved.
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { CHART_PAGES, CHART_WIDGETS, ONE_PAGES, ONE_WIDGETS, PAGES, TRY_WIDGETS } from './shops';

/** The document that is open, for what the engine would do in it. */
export let open: Y.Doc | undefined;
/** Who made such a change. */
export const ENGINE = Symbol('engine');

type Listener = (what: never) => void;

export class WebsocketProvider {
  readonly awareness: Awareness;
  readonly params: Record<string, string> = {};
  readonly messageHandlers: ((
    encoder: encoding.Encoder,
    decoder: decoding.Decoder,
    ...others: unknown[]
  ) => void)[] = [];
  private readonly listeners = new Map<string, Listener[]>();

  constructor(_base: string, _room: string, doc: Y.Doc) {
    open = doc;
    this.awareness = new Awareness(doc);
    setTimeout(() => {
      doc.transact(() => {
        doc.getMap('dashboard').set('title', 'Harbour shops');
        for (const [root, all] of Object.entries({
          pages: { ...PAGES, ...CHART_PAGES, ...ONE_PAGES },
          widgets: { ...TRY_WIDGETS, ...CHART_WIDGETS, ...ONE_WIDGETS },
        }))
          for (const [id, fields] of Object.entries(all))
            doc.getMap(root).set(id, new Y.Map(Object.entries(fields)));
      }, this);
      this.tell('sync', true);
      this.saved();
      doc.on('update', () => setTimeout(() => this.saved()));
    });
  }

  on(event: string, listener: Listener): void {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
  }
  destroy(): void {}

  private tell(event: string, what: unknown): void {
    this.listeners.get(event)?.forEach((listener) => listener(what as never));
  }
  /** The message of the engine that everything is in the files. */
  private saved(): void {
    const message = encoding.createEncoder();
    encoding.writeVarUint8Array(message, Uint8Array.of(1));
    const decoder = decoding.createDecoder(encoding.toUint8Array(message));
    this.messageHandlers[100]?.(encoding.createEncoder(), decoder);
  }
}
