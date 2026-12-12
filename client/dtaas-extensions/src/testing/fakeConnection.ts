import { useSyncExternalStore } from 'react';
import worstConnectionState from '../host/connection';
import type {
  ConnectionState,
  ConnectionStatus,
} from '../host/visualisation.types';

export interface FakeConnection extends ConnectionStatus {
  /** Set `paths`, or every path (clearing overrides) when omitted. */
  set(state: ConnectionState, paths?: readonly string[]): void;
}

/** A tiny listener registry: subscribe to changes, notify everyone. */
const createListenerSet = () => {
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify: () => listeners.forEach((listener) => listener()),
  };
};

/** The state of every path without an override, and the overrides. */
interface ConnectionStates {
  fallback: ConnectionState;
  readonly byPath: Map<string, ConnectionState>;
}

const stateOf = (states: ConnectionStates, path: string) =>
  states.byPath.get(path) ?? states.fallback;

const worstOf = (states: ConnectionStates, paths?: readonly string[]) =>
  worstConnectionState(
    paths === undefined
      ? [states.fallback, ...states.byPath.values()]
      : paths.map((path) => stateOf(states, path)),
  );

const setStates = (
  states: ConnectionStates,
  state: ConnectionState,
  paths?: readonly string[],
) => {
  if (paths === undefined) {
    states.fallback = state;
    states.byPath.clear();
  } else paths.forEach((path) => states.byPath.set(path, state));
};

/** Connection state a test controls; every path starts `live`. */
const createFakeConnection = (): FakeConnection => {
  const states: ConnectionStates = { fallback: 'live', byPath: new Map() };
  const { subscribe, notify } = createListenerSet();
  const get = (paths?: readonly string[]) => worstOf(states, paths);
  const set = (state: ConnectionState, paths?: readonly string[]) => {
    setStates(states, state, paths);
    notify();
  };
  return {
    get,
    set,
    use: (paths) => useSyncExternalStore(subscribe, () => get(paths)),
  };
};

export default createFakeConnection;
