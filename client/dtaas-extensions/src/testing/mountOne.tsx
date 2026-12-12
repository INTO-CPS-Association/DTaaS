import { type RenderOptions, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import type { HostServices } from '../host/hostServices.types';
import type { Mountable } from './collectMountables';
import ConformanceBoundary from './ConformanceBoundary';
import messageOf from './messageOf';
import renderWithHost from './renderWithHost';
import { SocketBlockedError } from './socketGuard';

const PENDING = 'data-conformance-pending';

/**
 * Errors are reported in the conformance result, so React's console report of
 * boundary-caught errors is silenced. The cast works around @testing-library/
 * react typing `onCaughtError` as unusable when React's option is optional.
 */
const quietErrors = { onCaughtError: () => undefined } as unknown as Pick<
  RenderOptions,
  'onCaughtError'
>;

const render = (
  host: HostServices,
  { element: Element, path, props, route }: Mountable,
  onError: (error: unknown) => void,
) =>
  renderWithHost(
    <ConformanceBoundary onError={onError}>
      <Routes>
        <Route path={path} element={<Element {...props} />} />
      </Routes>
    </ConformanceBoundary>,
    { host, route, fallback: <span {...{ [PENDING]: '' }} />, ...quietErrors },
  );

const isPending = (container: HTMLElement) =>
  container.querySelector(`[${PENDING}]`) !== null;

/** Throws while the element is still loading, so `waitFor` tries again. */
const assertSettled = (container: HTMLElement, failed: () => boolean) => {
  if (!failed() && isPending(container)) throw new Error('still loading');
};

/** Resolves `true` once the element has loaded or failed, `false` on timeout. */
const settles = async (
  container: HTMLElement,
  failed: () => boolean,
  timeoutMs: number,
) => {
  try {
    await waitFor(() => assertSettled(container, failed), {
      timeout: timeoutMs,
    });
    return true;
  } catch {
    return false;
  }
};

/** A blocked socket is reported by the socket guard, not here. */
const caughtErrors = (label: string, caught: unknown): string[] =>
  caught === undefined || caught instanceof SocketBlockedError
    ? []
    : [`${label}: ${messageOf(caught)}`];

/** Mounts one element, waits for lazy loading, and reports what went wrong. */
const mountOne = async (
  host: HostServices,
  mountable: Mountable,
  timeoutMs: number,
): Promise<string[]> => {
  let caught: unknown;
  const view = render(host, mountable, (error) => {
    caught ??= error;
  });
  const loaded = await settles(
    view.container,
    () => caught !== undefined,
    timeoutMs,
  );
  view.unmount();
  if (!loaded) {
    return [
      `${mountable.label}: did not finish loading within ${timeoutMs} ms`,
    ];
  }
  return caughtErrors(mountable.label, caught);
};

export default mountOne;
