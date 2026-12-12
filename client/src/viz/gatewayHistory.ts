/**
 * Past samples of signals from the signals gateway, which reads them from the
 * time-series database on the server.
 *
 * The gateway may cut a long range short and say so with `truncated`, which
 * the answer keeps so the page can say that older readings are missing.
 */

import type {
  Channel,
  SignalSample,
  SignalValue,
} from '@into-cps-association/dtaas-extensions';
import { isSignalValue, qualityOf, unitOf } from 'viz/payload';
import {
  authorization,
  endpoint,
  UNAUTHORISED,
  type GatewaySettings,
} from 'viz/gateway';

/** The samples of a range, and whether the gateway left some out. */
export interface HistoryAnswer {
  readonly samples: SignalSample[];
  readonly truncated: boolean;
}

export interface SignalHistory {
  range(
    paths: readonly string[],
    channel: Channel,
    from: number,
    to: number,
  ): Promise<HistoryAnswer>;
}

/** A row of the answer whose path, time and value can make a sample. */
interface Row {
  readonly path: string;
  readonly ts: number;
  readonly value: SignalValue;
  readonly quality?: unknown;
  readonly unit?: unknown;
}

function isRow(row: unknown): row is Row {
  if (!row || typeof row !== 'object') return false;
  const { path, ts, value } = row as Record<string, unknown>;
  const finiteTime = typeof ts === 'number' && Number.isFinite(ts);
  return typeof path === 'string' && finiteTime && isSignalValue(value);
}

/** One sample of the answer, or undefined when it is not one. */
function sampleOf(row: unknown, channel: Channel): SignalSample | undefined {
  if (!isRow(row)) return undefined;
  const { path, ts, value, quality, unit } = row;
  // The channel asked for, since the store keys samples by it.
  return {
    twinId: '',
    signalPath: path,
    channel,
    ts,
    value,
    quality: qualityOf(quality),
    unit: unitOf(unit),
  };
}

function answerOf(answer: unknown, channel: Channel): HistoryAnswer {
  const body = answer as { samples?: unknown; truncated?: unknown } | null;
  const rows = Array.isArray(body?.samples) ? body.samples : [];
  return {
    samples: rows.flatMap((row) => sampleOf(row, channel) ?? []),
    truncated: body?.truncated === true,
  };
}

/** Posts one range query to the gateway, with the user's token. */
function postRange(settings: GatewaySettings, query: object) {
  const request = settings.fetch ?? ((url, init) => fetch(url, init));
  return request(endpoint(settings, 'range'), {
    method: 'POST',
    headers: {
      ...authorization(settings),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(query),
  });
}

/** Throw before sending a token the gateway refused, since it is not sent again. */
function checkNotRefused(settings: GatewaySettings, token: string) {
  if (settings.session?.isRefused(token)) {
    throw new Error('The signals gateway refused the sign-in');
  }
}

/** Note a refused token, and throw for any answer that is not a success. */
function checkAnswer(
  settings: GatewaySettings,
  token: string,
  response: Response,
) {
  if (response.status === UNAUTHORISED) settings.session?.refuse(token);
  if (!response.ok) {
    throw new Error(
      `The signals gateway refused a range with ${response.status}`,
    );
  }
}

type RangeArgs = Parameters<SignalHistory['range']>;

async function rangeFrom(
  settings: GatewaySettings,
  ...[paths, channel, from, to]: RangeArgs
): Promise<HistoryAnswer> {
  const token = settings.token();
  checkNotRefused(settings, token);
  const response = await postRange(settings, { paths, channel, from, to });
  checkAnswer(settings, token, response);
  return answerOf(await response.json(), channel);
}

export default function createGatewayHistory(
  settings: GatewaySettings,
): SignalHistory {
  return {
    range: (...args) => rangeFrom(settings, ...args),
  };
}
