import type {
  Channel,
  Sampled,
  SignalSample,
} from '../visualisation/signal.types';
import type { FakeSignals } from './fakeSignals';

export interface ReplayOptions {
  /** Playhead increment in milliseconds. */
  readonly step: number;
  /** First frame; defaults to the earliest sample. */
  readonly from?: number;
  /** Last frame; defaults to the latest sample. */
  readonly to?: number;
  /** Paths to sample; defaults to every path in the stream. */
  readonly paths?: readonly string[];
  readonly channel?: Channel;
}

export interface ReplayFrame {
  readonly t: number;
  readonly values: Readonly<Record<string, Sampled | undefined>>;
}

/**
 * The frame times from `from` to `to`. Each is computed from its index, so
 * rounding does not build up over many additions of a fractional `step`.
 */
const frameTimes = (from: number, to: number, step: number): number[] => {
  if (to < from) return [];
  const count = Math.floor((to - from) / step) + 1;
  return Array.from({ length: count }, (_, i) => from + i * step);
};

/** The fake signals and the samples still to emit, read path by path. */
interface Replay {
  readonly signals: FakeSignals;
  readonly pending: SignalSample[];
  readonly paths: readonly string[];
  readonly channel: Channel;
}

/** How many of the sorted `pending` samples the playhead reaches at `t`. */
const reachedCount = (pending: readonly SignalSample[], t: number) => {
  const firstAhead = pending.findIndex((s) => s.ts > t);
  return firstAhead === -1 ? pending.length : firstAhead;
};

const frameAt = (replay: Replay, t: number): ReplayFrame => {
  const { signals, pending, paths, channel } = replay;
  signals.emit(...pending.splice(0, reachedCount(pending, t)));
  signals.playhead.set(t);
  const values = Object.fromEntries(
    paths.map((path) => [path, signals.valueAt(path, channel, t)]),
  );
  return { t, values };
};

/** The frame times of `options`, defaulting to the span of the samples. */
const replayTimes = (
  sorted: readonly SignalSample[],
  options: ReplayOptions,
) => {
  const { from = sorted[0].ts, to = sorted[sorted.length - 1].ts } = options;
  return frameTimes(from, to, options.step);
};

const allPaths = (samples: readonly SignalSample[]) => [
  ...new Set(samples.map((s) => s.signalPath)),
];

/**
 * Replays a recorded stream through fake signals: before each frame, emits
 * the samples the playhead has reached, then reads every path at the
 * playhead. The core's fixture-replay test, runnable against a kit.
 */
const replayFixture = (
  host: { readonly signals: FakeSignals },
  samples: readonly SignalSample[],
  options: ReplayOptions,
): ReplayFrame[] => {
  if (!(options.step > 0)) throw new Error('step must be a positive number');
  if (samples.length === 0) return [];
  const pending = [...samples].sort((a, b) => a.ts - b.ts);
  const replay: Replay = {
    signals: host.signals,
    pending,
    paths: options.paths ?? allPaths(pending),
    channel: options.channel ?? 'measured',
  };
  return replayTimes(pending, options).map((t) => frameAt(replay, t));
};

export default replayFixture;
