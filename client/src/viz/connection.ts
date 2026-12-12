/**
 * Whether the transports behind some signals are delivering.
 *
 * Every live transport here serves any path it is asked for (the signals
 * gateway forwards any broker topic the user may read), so the state of a set
 * of paths is the worst state of all transports. With no transport configured
 * nothing can deliver, so every path is `down`. Asking about no paths at all is `live`, as the contract states.
 */

import { useSyncExternalStore } from 'react';
import {
  worstConnectionState,
  type ConnectionState,
  type ConnectionStatus,
} from '@into-cps-association/dtaas-extensions';
import type { LiveTransport } from 'viz/transport';

function stateOf(
  transports: readonly LiveTransport[],
  paths?: readonly string[],
): ConnectionState {
  if (paths?.length === 0) return 'live';
  if (transports.length === 0) return 'down';
  return worstConnectionState(transports.map((t) => t.state()));
}

/** Listen to the state of every transport, and stop listening to all. */
function subscriberOf(transports: readonly LiveTransport[]) {
  return (listener: () => void) => {
    const stops = transports.map((t) => t.onState(listener));
    return () => stops.forEach((stop) => stop());
  };
}

export default function connectionOf(
  transports: readonly LiveTransport[],
): ConnectionStatus {
  const get = (paths?: readonly string[]) => stateOf(transports, paths);
  const subscribe = subscriberOf(transports);
  return {
    get,
    use: (paths) => useSyncExternalStore(subscribe, () => get(paths)),
  };
}
