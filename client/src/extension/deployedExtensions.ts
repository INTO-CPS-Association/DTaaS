/**
 * Deployed extensions: bundles an operator places next to the client and
 * lists in `REACT_APP_EXTENSIONS_DEPLOYED` in `env.js`, loaded when the client
 * starts, without a rebuild (K9).
 *
 * A bundle is built with `kitBuildConfig` from `@into-cps-association/dtaas-extensions/deploy`.
 * It is a classic script that registers `{ extension }` on `DTAAS_EXTENSIONS`
 * and takes React, the router, MUI, zod and the contract from `DTAAS_SHARED`,
 * which this module fills before the first bundle runs.
 *
 * A bundle runs with the rights of the client itself, as a compiled-in
 * extension does. That is why only paths under `extensions/<id>/` on the
 * client's own origin are accepted: the operator who writes `env.js` also
 * decides which files the web server holds there. An entry may end in
 * `#sha384-<hash>`, and the browser then refuses a file that does not match
 * the hash the operator wrote down. A web address is never accepted.
 */

import {
  DEPLOYED_EXTENSIONS_GLOBAL,
  deployedKeyOf,
  EXTENSIONS_DEPLOYED_KEY,
  SHARED_MODULES,
  SHARED_MODULES_GLOBAL,
  type DtaasExtension,
  type EnvRecord,
} from '@into-cps-association/dtaas-extensions';
import type { ExtensionProblem } from 'extension/createExtensionHost';

/**
 * `extensions/<id>/<file>.js`, with an id as `validateExtension` takes it,
 * and an optional `#sha384-<hash>`: the 64 base64 characters of a SHA-384
 * digest, as Subresource Integrity writes it.
 */
const DEPLOYED_PATH =
  /^(extensions\/([a-z][a-z0-9-]*)\/[\w.-]+\.js)(?:#(sha384-[A-Za-z0-9+/]{64}))?$/;

type SharedKey = (typeof SHARED_MODULES)[keyof typeof SHARED_MODULES];

/**
 * The host's own copy of each shared module. Each import is dynamic, so a
 * deployment without deployed extensions never downloads the namespaces.
 */
const SHARED_IMPORTS: Record<SharedKey, () => Promise<unknown>> = {
  react: () => import('react'),
  reactJsxRuntime: () => import('react/jsx-runtime'),
  reactDom: () => import('react-dom'),
  reactDomClient: () => import('react-dom/client'),
  reactRouterDom: () => import('react-router-dom'),
  muiMaterial: () => import('@mui/material'),
  dtaasExtensions: () => import('@into-cps-association/dtaas-extensions'),
  dtaasExtensionsCore: () =>
    import('@into-cps-association/dtaas-extensions/core'),
  dtaasExtensionsReact: () =>
    import('@into-cps-association/dtaas-extensions/react'),
  dtaasExtensionsSchema: () =>
    import('@into-cps-association/dtaas-extensions/schema'),
  zod: () => import('zod'),
};

export interface DeployedPath {
  readonly id: string;
  readonly path: string;
  /** The hash the file must have, when the operator listed one. */
  readonly integrity?: string;
}

export interface DeployedResult {
  readonly extensions: readonly DtaasExtension[];
  readonly problems: readonly ExtensionProblem[];
}

/** The entries of the deployed list, trimmed, without empty ones. */
function listedEntries(env: EnvRecord): string[] {
  const list = env[EXTENSIONS_DEPLOYED_KEY];
  if (typeof list !== 'string') return [];
  return list
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/** One listed entry as a deployed path, or undefined when it is malformed. */
function deployedPathOf(entry: string): DeployedPath | undefined {
  const match = DEPLOYED_PATH.exec(entry);
  if (!match) return undefined;
  const [, path, id, integrity] = match;
  return integrity ? { id, path, integrity } : { id, path };
}

const malformed = (entry: string): ExtensionProblem => ({
  id: entry,
  reason: `${EXTENSIONS_DEPLOYED_KEY} accepts only extensions/<id>/<file>.js, with an optional #sha384-<hash>`,
});

/** The listed paths that are well formed, and a problem for each other one. */
export function deployedPaths(env: EnvRecord): {
  paths: DeployedPath[];
  problems: ExtensionProblem[];
} {
  const entries = listedEntries(env);
  const paths: DeployedPath[] = [];
  const problems: ExtensionProblem[] = [];
  entries.forEach((entry) => {
    const deployed = deployedPathOf(entry);
    if (deployed) paths.push(deployed);
    else problems.push(malformed(entry));
  });
  return { paths, problems };
}

/** Fill `DTAAS_SHARED` with the host's copy of every shared module. */
export async function provideSharedModules(
  target: Record<string, unknown> = globalThis,
): Promise<void> {
  const keys = Object.keys(SHARED_IMPORTS) as SharedKey[];
  const modules = await Promise.all(keys.map((key) => SHARED_IMPORTS[key]()));
  target[SHARED_MODULES_GLOBAL] = Object.fromEntries(
    keys.map((key, index) => [key, modules[index]]),
  );
}

/**
 * Run one classic script from the client's origin. With a hash, the browser
 * runs the file only when its content matches.
 */
export function loadScript(url: string, integrity?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.async = false;
    if (integrity) {
      script.integrity = integrity;
      // The integrity check needs a CORS-mode request. On the client's own
      // origin it still carries the session cookie of the sign-in proxy.
      script.crossOrigin = 'anonymous';
    }
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`${url} could not be loaded`));
    document.head.appendChild(script);
  });
}

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export interface LoadOptions {
  readonly load?: (url: string, integrity?: string) => Promise<void>;
  readonly provide?: () => Promise<void>;
  readonly registry?: () => Record<string, unknown> | undefined;
}

const globalRegistry = () =>
  (globalThis as Record<string, unknown>)[DEPLOYED_EXTENSIONS_GLOBAL] as
    Record<string, unknown> | undefined;

/** The extension a loaded bundle registered, or why it is not usable. */
function registered(
  { id, path }: DeployedPath,
  registry: Record<string, unknown> | undefined,
): DtaasExtension | string {
  const entry = registry?.[deployedKeyOf(id)] as
    { extension?: DtaasExtension } | undefined;
  const extension = entry?.extension;
  if (!extension) return `${path} registered no extension`;
  if (extension.id !== id) {
    return `${path} declares the id ${String(extension.id)}, not ${id}`;
  }
  return extension;
}

type Loaders = Required<Pick<LoadOptions, 'load' | 'registry'>>;

/** Load one bundle: the extension it registered, or why it is not usable. */
async function loadOne(
  deployed: DeployedPath,
  { load, registry }: Loaders,
): Promise<DtaasExtension | string> {
  try {
    await load(`/${deployed.path}`, deployed.integrity);
    return registered(deployed, registry());
  } catch (error) {
    return reasonOf(error);
  }
}

/** Load the bundles one after another, keeping a problem for each failure. */
async function loadInOrder(
  paths: readonly DeployedPath[],
  loaders: Loaders,
): Promise<DeployedResult> {
  const extensions: DtaasExtension[] = [];
  const problems: ExtensionProblem[] = [];
  for (const deployed of paths) {
    // Sequential, so the menu follows the order of the list.
    // eslint-disable-next-line no-await-in-loop
    const result = await loadOne(deployed, loaders);
    if (typeof result === 'string') {
      problems.push({ id: deployed.id, reason: result });
    } else extensions.push(result);
  }
  return { extensions, problems };
}

/**
 * Load every listed bundle, in order, and return the extensions they
 * registered. A bundle that fails is reported and the others still load.
 */
export async function loadDeployedExtensions(
  env: EnvRecord,
  {
    load = loadScript,
    provide = provideSharedModules,
    registry = globalRegistry,
  }: LoadOptions = {},
): Promise<DeployedResult> {
  const { paths, problems } = deployedPaths(env);
  if (paths.length === 0) return { extensions: [], problems };
  await provide();
  const loaded = await loadInOrder(paths, { load, registry });
  return {
    extensions: loaded.extensions,
    problems: [...problems, ...loaded.problems],
  };
}

let deployed: DeployedResult = { extensions: [], problems: [] };

/** Keep what the start-up loaded, for the registry to read. */
export function setDeployedExtensions(result: DeployedResult): void {
  deployed = result;
}

/** What the start-up loaded. Empty before it ran and in the tests. */
export function deployedExtensions(): DeployedResult {
  return deployed;
}

/**
 * Load the deployed extensions and keep the result. A fault in the loading
 * itself is kept as one problem, so the client starts without the bundles
 * and the registry reports the reason with the other problems.
 */
export async function prepareDeployedExtensions(
  env: EnvRecord,
  load: (env: EnvRecord) => Promise<DeployedResult> = loadDeployedExtensions,
): Promise<void> {
  try {
    setDeployedExtensions(await load(env));
  } catch (error) {
    setDeployedExtensions({
      extensions: [],
      problems: [{ id: EXTENSIONS_DEPLOYED_KEY, reason: reasonOf(error) }],
    });
  }
}
