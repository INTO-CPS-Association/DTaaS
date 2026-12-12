/**
 * The events of a signals gateway stream, and what each one does.
 *
 * `state` is the gateway's own connection to the broker, `sample` one broker
 * message forwarded as the raw text the broker carried, or a past reading
 * marked `backfill`, and `refused` the paths the signed-in user may not read. Anything else, or data that is not
 * JSON, is skipped, so a newer gateway can add events.
 */

import type {
  Channel,
  ConnectionState,
  SignalSink,
} from '@into-cps-association/dtaas-extensions';
import { recordDelivery } from 'viz/deliveryTimings';
import { channelOf, sampleFrom } from 'viz/payload';
import type { SseEvent } from 'viz/sseStream';

/** Where the events of one stream go. */
export interface StreamTarget {
  sinksOf(path: string): ReadonlySet<SignalSink>;
  setState(state: ConnectionState): void;
  /** Called for a refused path, so a reconnect does not ask for it again. */
  refuse(path: string): void;
  /** The channel of a sample whose message names none. */
  readonly channel: Channel;
}

const STATES: ReadonlySet<unknown> = new Set(['connecting', 'live', 'down']);

function parsed(data: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(data);
    return value && typeof value === 'object'
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** When the gateway received a message, as a number or as ISO 8601 text. */
function receivedTime(value: unknown): number {
  const time = typeof value === 'string' ? Date.parse(value) : value;
  return typeof time === 'number' && Number.isFinite(time) ? time : Date.now();
}

/** The twin whose committed declaration lists the path, as the gateway names it. */
function twinOf(data: Record<string, unknown>): string {
  return typeof data.twin === 'string' ? data.twin : '';
}

/** The sample a forwarded broker message carries, or undefined. */
function forwardedSample(
  data: Record<string, unknown>,
  target: StreamTarget,
  receivedAt: number,
) {
  if (typeof data.path !== 'string' || typeof data.payload !== 'string') {
    return undefined;
  }
  const channel = channelOf(data.channel) ?? target.channel;
  return sampleFrom(data.path, data.payload, channel, receivedAt, twinOf(data));
}

/** Hand one forwarded broker message to the sinks of its path. */
function deliverSample(data: Record<string, unknown>, target: StreamTarget) {
  const arrivedAt = Date.now();
  const receivedAt = receivedTime(data.receivedAt);
  const sample = forwardedSample(data, target, receivedAt);
  if (!sample) return;
  const path = sample.signalPath;
  // A past reading the gateway sent from its history to fill a gap did not
  // travel live, so it is left out of the delivery timings.
  if (data.backfill !== true)
    recordDelivery({ path, ts: sample.ts, receivedAt, arrivedAt });
  target.sinksOf(path).forEach((sink) => sink(sample));
}

type EventAction = (
  data: Record<string, unknown>,
  target: StreamTarget,
) => void;

function setState(data: Record<string, unknown>, target: StreamTarget) {
  if (STATES.has(data.state)) target.setState(data.state as ConnectionState);
}

function refusePaths(data: Record<string, unknown>, target: StreamTarget) {
  if (Array.isArray(data.paths)) {
    data.paths.forEach((path) => target.refuse(String(path)));
  }
}

// A Map and not an object, so an event named like an Object method is skipped.
const ACTIONS = new Map<string, EventAction>([
  ['state', setState],
  ['sample', deliverSample],
  ['refused', refusePaths],
]);

/** What each event of the stream does. */
export default function eventHandler(target: StreamTarget) {
  return (event: SseEvent) => {
    const data = parsed(event.data);
    const action = ACTIONS.get(event.event);
    if (data && action) action(data, target);
  };
}
