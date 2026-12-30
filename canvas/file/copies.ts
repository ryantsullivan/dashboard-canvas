// A copy of a saved file with the places that a reader gave its widgets, and reading such a copy when it comes back. The
// copy is the whole file again with other content, so whoever gets it opens it like the first one.
import type { Place } from '@dashboard-canvas/board';
import type { Content } from './content';

/** Where the content stands in the text of a file. */
const CONTENT = /(<script type="text\/plain" data-part="content">)([A-Za-z0-9+/=\s]*)(<\/script>)/;
/** More than any content has. A file from somewhere else could unpack to much more. */
const MOST = 50_000_000;

/** What a reader moved, as the engine takes it. */
export interface Copied {
  name: string;
  note: string;
  moves: { widget: string; before: Place; after: Place }[];
}

async function packed(content: Content): Promise<string> {
  const stream = new Blob([JSON.stringify(content)])
    .stream()
    .pipeThrough(new CompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let letters = '';
  for (let at = 0; at < bytes.length; at += 32_768)
    letters += String.fromCharCode(...bytes.subarray(at, at + 32_768));
  return btoa(letters);
}

/** The file with other content. `html` is its text as it was opened. */
export async function copyOf(html: string, content: Content): Promise<Blob> {
  const fresh = await packed(content);
  if (!CONTENT.test(html)) throw new Error('The copy could not be made.');
  const text = html.replace(CONTENT, (_, open: string, __, close: string) => open + fresh + close);
  return new Blob([text], { type: 'text/html' });
}

/** What the copy is called: `shops (changed).html` for `shops.html`, and the same for a copy of that. */
export function nameOfCopy(path: string): string {
  let last = path.split('/').at(-1) ?? '';
  try {
    last = decodeURIComponent(last);
  } catch {
    // A name with a lone % is taken as it is.
  }
  const stem = last.replace(/\.html?$/i, '').replace(/ \(changed\)( ?\(\d+\))?$/, '');
  return `${stem || 'dashboard'} (changed).html`;
}

const NOT_OURS = 'This is not a dashboard that was saved as an HTML file.';
const UNCHANGED = 'Nobody moved anything in this file, so there is nothing to take in.';

async function unpacked(text: string): Promise<string> {
  const bytes = Uint8Array.from(atob(text.trim()), (letter) => letter.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const [reader, words] = [stream.getReader(), new TextDecoder()];
  let [out, size] = ['', 0];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out + words.decode();
    size += value.length;
    if (size > MOST) throw new Error(NOT_OURS);
    out += words.decode(value, { stream: true });
  }
}

/** Reads what a reader moved in a copy. It throws a sentence for the person. The engine checks each place. */
export async function readCopy(file: Blob): Promise<Copied> {
  let content: Content;
  try {
    const found = CONTENT.exec(await file.text());
    content = JSON.parse(await unpacked(found![2]!)) as Content;
    if (!Array.isArray(content.pages)) throw new Error(NOT_OURS);
  } catch {
    throw new Error(NOT_OURS);
  }
  const { reader, pages } = content;
  const places = reader?.places ?? {};
  const moves = pages
    .flatMap(({ widgets }) => widgets)
    .flatMap(({ id, place }) =>
      Object.hasOwn(places, id) ? [{ widget: id, before: place, after: places[id]! }] : [],
    );
  if (!moves.length) throw new Error(UNCHANGED);
  return { name: String(reader?.name ?? ''), note: String(reader?.note ?? ''), moves };
}
