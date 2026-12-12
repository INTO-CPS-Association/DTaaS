/**
 * What a stream remembers for the next one: the id of the last event the
 * gateway sent, which goes back as `Last-Event-ID` so the gateway fills the
 * gap from its history, and whether the stream ended on purpose.
 *
 * The gateway ends a stream at its age with an `end` event. That end is
 * planned, so the next stream opens at once and not after the wait that
 * follows a failure.
 */

import type { SseEvent } from 'viz/sseStream';

export interface StreamResume {
  /** A handler that notes each event's id and planned end, then hands it on. */
  watching(handle: (event: SseEvent) => void): (event: SseEvent) => void;
  /** The header that names the last event received, when there is one. */
  headers(): Record<string, string>;
  /** Whether the stream that just ended said it would end, then forget it. */
  takePlannedEnd(): boolean;
}

/** What has been noted of the streams so far. */
interface Memory {
  lastId?: string;
  plannedEnd: boolean;
}

/** Note the id of an event, and whether it is the gateway's planned end. */
function note(memory: Memory, event: SseEvent) {
  if (event.id !== undefined) memory.lastId = event.id;
  if (event.event === 'end') memory.plannedEnd = true;
}

function headersOf(memory: Memory): Record<string, string> {
  return memory.lastId === undefined ? {} : { 'Last-Event-ID': memory.lastId };
}

function takePlannedEnd(memory: Memory) {
  const planned = memory.plannedEnd;
  memory.plannedEnd = false;
  return planned;
}

export default function createStreamResume(): StreamResume {
  const memory: Memory = { plannedEnd: false };
  return {
    watching: (handle) => (event) => {
      note(memory, event);
      handle(event);
    },
    headers: () => headersOf(memory),
    takePlannedEnd: () => takePlannedEnd(memory),
  };
}
