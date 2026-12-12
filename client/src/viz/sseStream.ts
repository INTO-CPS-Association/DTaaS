/**
 * Server-sent events read through fetch, so a stream can carry a header.
 *
 * `EventSource` sends no `Authorization` header, and the signals gateway needs
 * the user's token on every stream. So the stream is a POST read through
 * fetch, and its text is cut into events here by the rules of the event
 * stream format: a blank line ends an event, a line that starts with `:` is a
 * comment (the gateway's keep-alive), `retry:` names how long to wait
 * before connecting again, and `id:` names the event for a later
 * `Last-Event-ID`.
 *
 * The body is decoded with a streaming `TextDecoder` and not with a
 * `TextDecoderStream`, because the test environment has no `TextDecoderStream`
 * and the two decode the same way.
 */

export interface SseEvent {
  readonly event: string;
  readonly data: string;
  /** The last `id:` the server sent, kept from one event to the next. */
  readonly id?: string;
}

export interface SseResult {
  /** The last `retry:` the server sent, in milliseconds. */
  readonly retryMs?: number;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** The name and value of one field line, with the one optional space cut. */
function fieldOf(line: string): [string, string] {
  const colon = line.indexOf(':');
  if (colon === -1) return [line, ''];
  const value = line.slice(colon + 1);
  return [line.slice(0, colon), value.startsWith(' ') ? value.slice(1) : value];
}

/** What the lines read so far say about the event being built. */
interface EventDraft {
  name: string;
  data: string[];
  retryMs?: number;
  id?: string;
}

type FieldAction = (draft: EventDraft, value: string) => void;

// A Map and not an object, so a field named like an Object method is ignored.
const FIELDS = new Map<string, FieldAction>([
  [
    'event',
    (draft, value) => {
      draft.name = value;
    },
  ],
  ['data', (draft, value) => draft.data.push(value)],
  [
    'retry',
    (draft, value) => {
      if (/^\d+$/.test(value)) draft.retryMs = Number(value);
    },
  ],
  [
    'id',
    (draft, value) => {
      if (!value.includes('\0')) draft.id = value;
    },
  ],
]);

/** Record one field line in the draft. Unknown or invalid fields are ignored. */
function applyField(draft: EventDraft, field: string, value: string) {
  FIELDS.get(field)?.(draft, value);
}

/**
 * Hand on the event the draft holds, if it has data, and start the next.
 * The id and the retry carry on to the next event.
 */
function endEvent(draft: EventDraft, onEvent: (event: SseEvent) => void) {
  if (draft.data.length > 0)
    onEvent({
      event: draft.name || 'message',
      data: draft.data.join('\n'),
      id: draft.id,
    });
  draft.name = '';
  draft.data = [];
}

/** Turn lines into events, keeping the last `retry:` the server sent. */
function eventBuilder(onEvent: (event: SseEvent) => void) {
  const draft: EventDraft = { name: '', data: [] };
  // A blank line ends the event, and a line that starts with `:` is a comment.
  const line = (text: string) => {
    if (text === '') endEvent(draft, onEvent);
    else if (!text.startsWith(':')) applyField(draft, ...fieldOf(text));
  };
  return { line, retryMs: () => draft.retryMs };
}

/**
 * A parser fed text as it arrives, in chunks that may end inside a line.
 *
 * Lines end in `\n`, and a `\r` before it is dropped. A line ended by `\r`
 * alone, which the format also allows, is not split, since the gateway never
 * writes one.
 */
export function createSseParser(onEvent: (event: SseEvent) => void) {
  const builder = eventBuilder(onEvent);
  let buffer = '';
  return {
    push(text: string) {
      buffer += text;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      lines.forEach((line) => builder.line(line.replace(/\r$/, '')));
    },
    retryMs: builder.retryMs,
  };
}

async function readText(
  body: ReadableStream<Uint8Array>,
  push: (text: string) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  for (;;) {
    // Each chunk can only be read once the one before it has arrived. A loop
    // and not a recursion, so a stream open for hours holds no promise chain.
    // eslint-disable-next-line no-await-in-loop
    const { done, value } = await reader.read();
    if (done) break;
    push(decoder.decode(value, { stream: true }));
  }
  push(decoder.decode());
}

/** The server answered with an error status, which the caller may act on. */
export class RefusedError extends Error {
  constructor(
    url: string,
    readonly status: number,
  ) {
    super(`${url} refused the stream with ${status}`);
  }
}

/**
 * POST `body` as JSON to `url` and hand each event of the answer to
 * `onEvent`. Resolves when the server ends the stream, and rejects when the
 * request fails, is refused or is aborted through `signal`.
 */
type OpenSseArgs = [
  url: string,
  body: unknown,
  headers: Record<string, string>,
  onEvent: (event: SseEvent) => void,
  signal: AbortSignal,
  fetchImpl?: FetchLike,
];

export async function openSse(
  ...[
    url,
    body,
    headers,
    onEvent,
    signal,
    fetchImpl = (target, init) => fetch(target, init),
  ]: OpenSseArgs
): Promise<SseResult> {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      ...headers,
      Accept: 'text/event-stream',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok || !response.body) {
    throw new RefusedError(url, response.status);
  }
  const parser = createSseParser(onEvent);
  await readText(response.body, parser.push);
  return { retryMs: parser.retryMs() };
}
