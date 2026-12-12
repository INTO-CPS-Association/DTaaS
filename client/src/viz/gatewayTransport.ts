/**
 * Live signals from the DTaaS signals gateway, as server-sent events.
 *
 * The gateway subscribes to the broker on the server and forwards what the
 * signed-in user may read, so the browser needs no broker login. One stream
 * carries every path in use. When the set of paths changes, the stream is
 * opened again with the new set, a moment later, so a page that subscribes to
 * twenty sensors as it renders opens one stream and not twenty.
 *
 * The gateway reports its own connection to the broker in `state` events.
 * A stream that fails or ends reads `down` until the next one opens, five
 * seconds later unless the gateway asked for another wait with `retry:`. A
 * stream the gateway ended at its age opens again at once, and every stream
 * names the last event received (`streamResume`). A stream whose token the
 * gateway refused is not opened again with that token.
 */

import type { Channel } from '@into-cps-association/dtaas-extensions';
import {
  openSse,
  RefusedError,
  type SseEvent,
  type SseResult,
} from 'viz/sseStream';
import eventHandler from 'viz/gatewayEvents';
import {
  authorization,
  endpoint,
  FORBIDDEN,
  UNAUTHORISED,
  type GatewaySettings,
} from 'viz/gateway';
import type { LiveTransport } from 'viz/transport';
import createStreamResume, { type StreamResume } from 'viz/streamResume';
import laterTimer from 'viz/laterTimer';
import {
  pathBook,
  stateCell,
  type PathBook,
  type StateCell,
} from 'viz/transportState';

/** How long a change of paths waits for the next one, in milliseconds. */
export const REOPEN_DELAY_MS = 100;
/** How long a failed or ended stream waits before the next one. */
export const RECONNECT_DELAY_MS = 5000;

interface Stream {
  schedule(delayMs: number): void;
  stop(): void;
}

/**
 * How long to wait after a failure, or undefined when nothing should be asked
 * again: the token was refused, or none of the paths may be read. The gateway
 * answers 403 only when it refuses every path, so those paths are refused
 * here as a `refused` event would, until the page asks for them again.
 */
function retryAfter(
  error: unknown,
  refuseToken: () => void,
  refusePaths: () => void,
) {
  if (error instanceof RefusedError && error.status === UNAUTHORISED) {
    refuseToken();
    return undefined;
  }
  if (error instanceof RefusedError && error.status === FORBIDDEN) {
    refusePaths();
    return undefined;
  }
  return RECONNECT_DELAY_MS;
}

/** How long to wait after a stream ended without an error. */
function delayAfterEnd(resume: StreamResume, result: SseResult) {
  return resume.takePlannedEnd()
    ? REOPEN_DELAY_MS
    : (result.retryMs ?? RECONNECT_DELAY_MS);
}

/** What every stream of one transport shares. */
interface StreamLink {
  readonly settings: GatewaySettings;
  readonly onEvent: (event: SseEvent) => void;
  readonly refuse: (path: string) => void;
  readonly resume: StreamResume;
}

/** Open one stream, and resolve how long to wait before the next one. */
function openStream(
  { settings, onEvent, refuse, resume }: StreamLink,
  paths: readonly string[],
  signal: AbortSignal,
): Promise<number | undefined> {
  const token = settings.token();
  if (settings.session?.isRefused(token)) return Promise.resolve(undefined);
  resume.takePlannedEnd();
  return openSse(
    endpoint(settings, 'stream'),
    { paths },
    { ...authorization(settings), ...resume.headers() },
    onEvent,
    signal,
    settings.fetch,
  ).then(
    (result) => delayAfterEnd(resume, result),
    (error: unknown) =>
      retryAfter(
        error,
        () => settings.session?.refuse(token),
        () => paths.forEach(refuse),
      ),
  );
}

type Connect = (
  paths: string[],
  signal: AbortSignal,
) => Promise<number | undefined>;

/**
 * After a stream ends on its own, read down and open the next one later. A
 * stream without a delay had its token refused, so none is opened until a
 * change of paths asks again, and that one opens only with another token.
 */
function afterEnd(
  own: AbortController,
  state: StateCell,
  schedule: (delayMs: number) => void,
) {
  return (delayMs: number | undefined) => {
    if (own.signal.aborted) return;
    state.set('down');
    if (delayMs !== undefined) schedule(delayMs);
  };
}

/** One stream at a time, opened again on request or after it ends. */
function streamRunner(
  wanted: () => string[],
  connect: Connect,
  state: StateCell,
): Stream {
  const later = laterTimer();
  let current: AbortController | undefined;
  const schedule = (delayMs: number) => later.after(delayMs, open);
  function open() {
    current?.abort();
    const paths = wanted();
    current = paths.length > 0 ? new AbortController() : undefined;
    if (!current) return;
    state.set('connecting');
    const ended = afterEnd(current, state, schedule);
    // openStream already turns a failure into a delay. A rejection that still
    // got through is read the same way, so the stream is never left closed.
    connect(paths, current.signal).then(ended, () => ended(RECONNECT_DELAY_MS));
  }
  const stop = () => {
    later.stop();
    current?.abort();
  };
  return { schedule, stop };
}

/** Forget the refusal of paths no sink wants, and reopen without them. */
function forgetGone(refused: Set<string>, stream: Stream) {
  return (gone: readonly string[]) => {
    gone.forEach((path) => refused.delete(path));
    if (gone.length > 0) stream.schedule(REOPEN_DELAY_MS);
  };
}

/** Subscribe sinks, and open the stream again when the set of paths changes. */
function subscriber(
  book: PathBook,
  refused: Set<string>,
  stream: Stream,
): LiveTransport['subscribe'] {
  const forget = forgetGone(refused, stream);
  return (paths, sink) => {
    if (book.add(paths, sink)) stream.schedule(REOPEN_DELAY_MS);
    return () => forget(book.remove(paths, sink));
  };
}

/** Deliver the events of a stream to the sinks of their paths. */
function liveHandler(
  settings: GatewaySettings & { readonly channel?: Channel },
  live: { book: PathBook; state: StateCell; refuse: (path: string) => void },
) {
  return eventHandler({
    sinksOf: live.book.sinksOf,
    setState: live.state.set,
    refuse: live.refuse,
    channel: settings.channel ?? 'measured',
  });
}

export default function createGatewayTransport(
  settings: GatewaySettings & { readonly channel?: Channel },
): LiveTransport {
  const book = pathBook();
  const state = stateCell();
  const refused = new Set<string>();
  const refuse = (path: string) => refused.add(path);
  const resume = createStreamResume();
  const onEvent = resume.watching(
    liveHandler(settings, { book, state, refuse }),
  );
  const wanted = () => book.paths().filter((path) => !refused.has(path));
  const link: StreamLink = { settings, onEvent, refuse, resume };
  const connect: Connect = (paths, signal) => openStream(link, paths, signal);
  const stream = streamRunner(wanted, connect, state);
  return {
    id: `signals gateway ${settings.url}`,
    subscribe: subscriber(book, refused, stream),
    state: state.get,
    onState: state.on,
    close: stream.stop,
  };
}
