/**
 * The hot tier of the temporal store: recent samples of each signal, in time
 * order, so any part of the client can read a signal at any instant.
 *
 * Keeping only the latest value could not be undone later, since a scrubbed
 * playhead and a history both need the past, so every sample is kept, up to a
 * bound per signal, and read by time. Samples may arrive out of order from a broker, so each is
 * inserted at its place instead of appended.
 */

import type {
  Channel,
  Sampled,
  SignalSample,
} from '@into-cps-association/dtaas-extensions';

/** How many samples of one signal and channel stay in memory. */
export const SAMPLES_PER_SIGNAL = 10_000;

const keyOf = (path: string, channel: Channel) => `${channel} ${path}`;

/** The index of the first sample later than `t`, by binary search. */
function firstAfter(samples: readonly SignalSample[], t: number): number {
  let low = 0;
  let high = samples.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (samples[middle].ts <= t) low = middle + 1;
    else high = middle;
  }
  return low;
}

export interface SampleStore {
  insert(sample: SignalSample): void;
  valueAt(path: string, channel: Channel, t: number): Sampled | undefined;
  range(
    path: string,
    channel: Channel,
    from: number,
    to: number,
  ): SignalSample[];
}

type Series = Map<string, SignalSample[]>;

/**
 * Put a sample at its place in time, and drop the oldest past `capacity`.
 *
 * A sample at an instant the series already holds replaces the one there, so
 * a history read twice, or over samples that arrived live, keeps each instant
 * once. The latest sample at an instant was already the one read there.
 */
function insertInto(series: Series, sample: SignalSample, capacity: number) {
  const key = keyOf(sample.signalPath, sample.channel);
  const samples = series.get(key) ?? [];
  const at = firstAfter(samples, sample.ts);
  const same = at > 0 && samples[at - 1].ts === sample.ts;
  samples.splice(same ? at - 1 : at, same ? 1 : 0, sample);
  if (samples.length > capacity) samples.shift();
  series.set(key, samples);
}

/** The latest sample at or before `t`, without its path and channel. */
function latestAt(samples: readonly SignalSample[], t: number) {
  const latest = samples[firstAfter(samples, t) - 1];
  return (
    latest && {
      value: latest.value,
      ts: latest.ts,
      quality: latest.quality,
      unit: latest.unit,
    }
  );
}

/** The samples from `from` to `to`, both included. */
function between(samples: readonly SignalSample[], from: number, to: number) {
  return samples.slice(firstAfter(samples, from - 1), firstAfter(samples, to));
}

export default function createSampleStore(
  capacity = SAMPLES_PER_SIGNAL,
): SampleStore {
  const series: Series = new Map();
  const of = (path: string, channel: Channel) =>
    series.get(keyOf(path, channel)) ?? [];
  return {
    insert: (sample) => insertInto(series, sample, capacity),
    valueAt: (path, channel, t) => latestAt(of(path, channel), t),
    range: (...[path, channel, from, to]) =>
      between(of(path, channel), from, to),
  };
}
