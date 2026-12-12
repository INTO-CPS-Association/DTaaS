/**
 * Mount the substrate of every pane of a visualisation, and resolve the
 * anchors its encodings target. Unmounting disposes every substrate, so a
 * twin switched for another leaves nothing behind.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ElementRef,
  SubstrateAdapter,
  VisualisationAsset,
  VizService,
} from '@into-cps-association/dtaas-extensions';

export interface MountedPane {
  readonly adapter: SubstrateAdapter;
  /** The element each target signal is drawn on, by signal path. */
  readonly refs: ReadonlyMap<string, ElementRef>;
}

/** The visualisation being mounted, and the service that mounts it. */
interface Source {
  readonly asset: VisualisationAsset;
  readonly viz: VizService;
}

async function mountPane(
  { asset, viz }: Source,
  pane: string,
  container: HTMLElement,
): Promise<MountedPane> {
  const descriptor = asset.substrates[pane];
  const adapter = await viz.substrates.get(descriptor.adapter);
  await adapter.mount(container, descriptor);
  const targets = new Set(
    asset.encodings.filter((e) => e.substrate === pane).map((e) => e.target),
  );
  const refs = new Map<string, ElementRef>();
  asset.anchors
    .filter((anchor) => targets.has(anchor.signalPath))
    .forEach((anchor) => {
      const ref = adapter.resolve(anchor);
      if (ref) refs.set(anchor.signalPath, ref);
    });
  return { adapter, refs };
}

type Setter<T> = (update: (current: Map<string, T>) => Map<string, T>) => void;

/** What a mount needs to report what it mounted or why it failed. */
interface Request extends Source {
  readonly setPanes: Setter<MountedPane>;
  readonly setProblems: Setter<string>;
}

/** A request, and the adapters it has mounted so far. */
interface Mounting extends Request {
  readonly mounted: SubstrateAdapter[];
  gone: boolean;
}

/** Mount one pane, and record it, its problem, or dispose of it when late. */
function mountInto(m: Mounting, pane: string, container: HTMLElement) {
  mountPane(m, pane, container)
    .then((result) => {
      // A pane that finishes mounting after the twin was left is removed at
      // once, since the cleanup has already run.
      if (m.gone) return result.adapter.dispose();
      m.mounted.push(result.adapter);
      return m.setPanes((current) => new Map(current).set(pane, result));
    })
    .catch((error: Error) =>
      m.setProblems((current) => new Map(current).set(pane, error.message)),
    );
}

/** Mount every pane that has a container, and return the cleanup. */
function mountAll(
  request: Request,
  containers: ReadonlyMap<string, HTMLElement>,
) {
  const m: Mounting = { ...request, mounted: [], gone: false };
  m.asset.layout.panes.forEach((pane) => {
    const container = containers.get(pane);
    if (container) mountInto(m, pane, container);
  });
  return () => {
    m.gone = true;
    m.mounted.forEach((adapter) => adapter.dispose());
  };
}

export default function usePanes(asset: VisualisationAsset, viz: VizService) {
  const containers = useRef(new Map<string, HTMLElement>());
  const [panes, setPanes] = useState(new Map<string, MountedPane>());
  const [problems, setProblems] = useState(new Map<string, string>());
  useEffect(
    () => mountAll({ asset, viz, setPanes, setProblems }, containers.current),
    [asset, viz],
  );
  // Each pane's element is kept as React attaches it, for the effect above.
  const register = useCallback(
    (pane: string) => (element: HTMLElement | null) => {
      if (element) containers.current.set(pane, element);
    },
    [],
  );
  return { register, panes, problems };
}
