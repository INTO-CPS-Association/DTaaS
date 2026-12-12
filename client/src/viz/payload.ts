/**
 * Turn one broker message into a `SignalSample`, the one shape every transport
 * normalises to (layer 1).
 *
 * Three payloads are understood, in the order they are tried:
 *
 * - JSON with a `value`, and optionally `ts` or `timestamp`, `quality`,
 *   `unit` and `channel`. A `run` is not kept, since a `SignalSample` has no
 *   field for it.
 * - A bare number, such as `21.4`.
 * - The comma-separated line of the DTaaS examples,
 *   `timestamp,measurement,type,unit,value`, as in
 *   `20261013T10:00:00,temperature,simulation,°C,21.40`. A `simulation` type
 *   is the `simulated` channel, so a simulated reading is never shown as a
 *   measured one. The unit of the line is kept.
 *
 * A message carries the time it was measured when it can, and the time it
 * arrived otherwise.
 */

import {
  CHANNELS,
  type Channel,
  type SignalQuality,
  type SignalSample,
  type SignalValue,
} from '@into-cps-association/dtaas-extensions';

export interface Decoded {
  readonly value: SignalValue;
  readonly ts?: number;
  readonly channel?: Channel;
  readonly quality?: SignalQuality;
  readonly unit?: string;
}

/** `20261013T10:00:00`, local time as the publisher wrote it. */
function compactTime(text: string): number | undefined {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(text);
  if (!match) return undefined;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  return new Date(year, month - 1, day, hour, minute, second).getTime();
}

function timeOf(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return undefined;
  const parsed = compactTime(value) ?? Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

const QUALITIES: ReadonlySet<unknown> = new Set(['good', 'stale', 'bad']);
const KNOWN_CHANNELS: ReadonlySet<unknown> = new Set(CHANNELS);

/** A channel the contract names, or undefined for any other value. */
export function channelOf(value: unknown): Channel | undefined {
  return KNOWN_CHANNELS.has(value) ? (value as Channel) : undefined;
}

/** A quality the contract names, or undefined for any other value. */
export function qualityOf(value: unknown): SignalQuality | undefined {
  return QUALITIES.has(value) ? (value as SignalQuality) : undefined;
}

/** The longest unit kept. Longer text is not a unit, so it is dropped. */
const UNIT_MAX_LENGTH = 32;

/** The unit a source gave, trimmed, or undefined when it gave none. */
export function unitOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const unit = value.trim();
  return unit && unit.length <= UNIT_MAX_LENGTH ? unit : undefined;
}

/** A value of a type the contract allows: a number, text, a flag or numbers. */
export function isSignalValue(value: unknown): value is SignalValue {
  if (Array.isArray(value)) return value.every((v) => typeof v === 'number');
  return ['number', 'string', 'boolean'].includes(typeof value);
}

/** The fields of a JSON object payload, when its value is one the contract allows. */
function fromObject(data: Record<string, unknown>): Decoded | undefined {
  if (!isSignalValue(data.value)) return undefined;
  // A quality the contract does not name is dropped, and the reading still counts.
  // A publisher that names its channel, such as a simulator writing to the
  // same topic as the sensor, is believed over the declaration.
  return {
    value: data.value,
    ts: timeOf(data.ts ?? data.timestamp),
    channel: channelOf(data.channel),
    quality: qualityOf(data.quality),
    unit: unitOf(data.unit),
  };
}

/** The JSON value of `text`, or undefined when it is not JSON. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function fromJson(text: string): Decoded | undefined {
  const data = parseJson(text);
  if (typeof data === 'number') return { value: data };
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return undefined;
  }
  return fromObject(data as Record<string, unknown>);
}

function fromLine(text: string): Decoded | undefined {
  const fields = text.split(',');
  if (fields.length !== 5) return undefined;
  const value = Number(fields[4]);
  if (!Number.isFinite(value)) return undefined;
  return {
    value,
    ts: timeOf(fields[0]),
    channel: fields[2].trim() === 'simulation' ? 'simulated' : undefined,
    unit: unitOf(fields[3]),
  };
}

/** The value and time in a payload, or undefined when it is not one. */
export function decodePayload(text: string): Decoded | undefined {
  return fromJson(text.trim()) ?? fromLine(text.trim());
}

/**
 * A sample for `path` from a payload, or undefined when it is unreadable.
 * `twinId` names the twin whose declaration lists the path, when the source
 * knows it.
 */
type SampleFromArgs = [
  path: string,
  text: string,
  channel: Channel,
  now: number,
  twinId?: string,
];

export function sampleFrom(
  ...[path, text, channel, now, twinId = '']: SampleFromArgs
): SignalSample | undefined {
  const decoded = decodePayload(text);
  if (!decoded) return undefined;
  return {
    twinId,
    signalPath: path,
    channel: decoded.channel ?? channel,
    ts: decoded.ts ?? now,
    value: decoded.value,
    quality: decoded.quality,
    unit: decoded.unit,
  };
}
