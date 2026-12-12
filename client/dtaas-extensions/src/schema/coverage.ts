import type { z } from 'zod';
import type { Channel } from '../visualisation/signal.types';
import type { encodingSchema } from './encoding.schema';
import type { transportSchema } from './transport.schema';

type Transport = z.infer<typeof transportSchema>;
type Encoding = z.infer<typeof encodingSchema>;

interface Binding {
  readonly target: string;
  readonly encoding?: Encoding;
  readonly preset?: string;
}

/** The channel a transport or an encoding uses when it names none. */
const DEFAULT_CHANNEL: Channel = 'measured';

/** What one transport delivers. */
interface Provider {
  readonly channel: Channel;
  /** Topic filters, or `undefined` when the transport can carry any path. */
  readonly topics?: readonly string[];
}

/** One signal an encoding reads, and the field of the binding that asks for it. */
interface Need {
  /** `undefined` when any channel will do, as for a preset binding. */
  readonly channel?: Channel;
  readonly path: (string | number)[];
}

const providerOf = (transport: Transport): Provider => {
  const channel =
    transport.adapter === 'influx' ? undefined : transport.channel;
  // An MQTT topic is the signal path, so only an MQTT transport lists its
  // paths. The other adapters name entities, buckets or files, whose signal
  // paths are known only once the host reads them.
  const topics = transport.adapter === 'mqtt' ? transport.topics : undefined;
  return { channel: channel ?? DEFAULT_CHANNEL, topics };
};

const levelMatches = (level: string, part: string) =>
  level === '+' || level === part;

/** Every filter level matches the path level at the same position. */
const leadingLevelsMatch = (levels: string[], parts: string[]) =>
  levels.length <= parts.length &&
  levels.every((level, i) => levelMatches(level, parts[i]));

/** MQTT topic filter matching: `+` is one level, `#` is the rest. */
export const matchesTopic = (filter: string, signalPath: string) => {
  const levels = filter.split('/');
  const parts = signalPath.split('/');
  const rest = levels.indexOf('#');
  if (rest === -1) {
    return levels.length === parts.length && leadingLevelsMatch(levels, parts);
  }
  // Levels after the first `#` are never compared.
  return leadingLevelsMatch(levels.slice(0, rest), parts);
};

const provides = (provider: Provider, signalPath: string, channel?: Channel) =>
  (channel === undefined || provider.channel === channel) &&
  (provider.topics === undefined ||
    provider.topics.some((topic) => matchesTopic(topic, signalPath)));

/** The path of a field of the `i`th binding. */
const fieldPath = (i: number, ...field: string[]) => ['encodings', i, ...field];

/** The channel an encoding names itself; only some encoding types can. */
const namedChannel = (encoding: Encoding): Channel | undefined =>
  encoding.type === 'ghost' || encoding.type === 'colorScale'
    ? encoding.channel
    : undefined;

const singleNeed = (encoding: Encoding, i: number): Need => {
  const channel = namedChannel(encoding);
  return channel === undefined
    ? { channel: DEFAULT_CHANNEL, path: fieldPath(i, 'target') }
    : { channel, path: fieldPath(i, 'encoding', 'channel') };
};

const encodingNeeds = (encoding: Encoding, i: number): Need[] =>
  encoding.type === 'residual'
    ? [
        { channel: DEFAULT_CHANNEL, path: fieldPath(i, 'target') },
        {
          channel: encoding.against,
          path: fieldPath(i, 'encoding', 'against'),
        },
      ]
    : [singleNeed(encoding, i)];

/** The signals one binding reads, each with the field that names it. */
const needsOf = (binding: Binding, i: number): Need[] =>
  binding.encoding === undefined
    ? [{ path: fieldPath(i, 'target') }]
    : encodingNeeds(binding.encoding, i);

const nameOf = (binding: Binding, i: number) =>
  binding.encoding === undefined
    ? `encodings[${i}] (preset "${binding.preset}")`
    : `encodings[${i}] (${binding.encoding.type})`;

const missingText = (binding: Binding, i: number, need: Need) => {
  const signal = `signal "${binding.target}"`;
  const wanted =
    need.channel === undefined
      ? signal
      : `${signal} on channel "${need.channel}"`;
  return `${nameOf(binding, i)} reads ${wanted}, which no transport provides`;
};

/**
 * Every signal an encoding reads, on the channel it reads it, must come from
 * at least one declared transport. Otherwise the binding renders nothing and
 * nothing tells the author why.
 */
export const checkCoverage = (
  transports: readonly Transport[],
  bindings: readonly Binding[],
  ctx: z.RefinementCtx,
) => {
  const providers = transports.map(providerOf);
  bindings.forEach((binding, i) => {
    needsOf(binding, i).forEach((need) => {
      const found = providers.some((p) =>
        provides(p, binding.target, need.channel),
      );
      if (!found) {
        ctx.addIssue({
          code: 'custom',
          path: need.path,
          message: missingText(binding, i, need),
        });
      }
    });
  });
};
