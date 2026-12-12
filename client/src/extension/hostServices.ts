/**
 * What this client gives an extension: the `HostServices` of dtaas-extensions.
 *
 * One set is shared by every extension (user, library, workspace files,
 * GitLab, snackbar, page frame, settings). `servicesFor` then adds what is
 * per extension: a logger that names it, and `config()`, which reads only its
 * own `REACT_APP_EXT_<ID>_*` keys from `env.js`, and the services of the
 * other extensions it requires. These services are what an extension is
 * meant to use, and the ESLint rules of dtaas-extensions hold an extension's source to
 * them. They guard against the mistakes of a trusted extension. They do not
 * confine a hostile one, since the code of an extension runs in the page
 * with the rights of the client.
 */

import {
  readExtensionConfig,
  type EnvRecord,
  type ExtensionServices,
  type HostServices,
  type LibraryService,
  type SnackbarSeverity,
} from '@into-cps-association/dtaas-extensions';
import PageShell from 'components/PageShell';
import HostTheme from 'theme/HostTheme';
import {
  cleanUsername,
  libraryURLFor,
  useURLforLIB,
  useUsername,
} from 'util/envUtil';
import createContentsService, {
  assertWorkspacePath,
  workspaceUrl,
} from 'extension/contentsClient';
import createGitService from 'extension/gitClient';
import { assertAllowedSource } from 'extension/allowedOrigins';

/** The parts of the client store the services read and write. */
export interface HostStore {
  getState(): {
    auth: { userName?: string };
    settings: object;
  };
  notify(message: string, severity: SnackbarSeverity): void;
}

export type SharedServices = Omit<
  HostServices,
  'config' | 'logger' | 'extensions'
>;

/** The services the common core provides, which the host only passes on. */
export type CoreServices = Pick<HostServices, 'signals' | 'viz'>;

function userName(store: HostStore): Promise<string> {
  const name = cleanUsername(store.getState().auth.userName);
  if (!name) return Promise.reject(new Error('No user is signed in'));
  return Promise.resolve(name);
}

/**
 * The library folders DTaaS keeps by convention. Building models live in the
 * shared `common` library, so every user of a twin sees the same ones, and a
 * visualisation.json sits in the folder of the twin it draws.
 */
const CONVENTIONS = {
  modelsDirectory: 'common/models',
  digitalTwinsDirectory: 'digital_twins',
  visualisationsDirectory: 'digital_twins',
};

/**
 * `lib://<path>` is a file of the user's library, and a web address passes
 * through when its origin is allowed. Anything else is refused instead of
 * guessed.
 */
function resolver(baseUrl: () => Promise<string>) {
  return async (url: string) => {
    if (url.startsWith('lib://')) {
      const path = url.slice('lib://'.length);
      assertWorkspacePath(path);
      return workspaceUrl(await baseUrl(), 'files', path);
    }
    if (/^https?:\/\//.test(url)) {
      assertAllowedSource(url);
      return url;
    }
    throw new Error(`${url} is not a lib:// or web address`);
  };
}

function library(store: HostStore): LibraryService {
  const baseUrl = async () => libraryURLFor(await userName(store));
  return {
    baseUrl,
    useBaseUrl: () => {
      const url = useURLforLIB();
      return useUsername() ? url : null;
    },
    conventions: CONVENTIONS,
    resolve: resolver(baseUrl),
  };
}

/** The platform half of the shared services, before the core joins them. */
export function createPlatformServices(
  store: HostStore,
): Omit<SharedServices, keyof CoreServices> {
  const lib = library(store);
  return {
    auth: {
      user: async () => ({ username: await userName(store) }),
      useUser: () => {
        const username = useUsername();
        return username ? { username } : null;
      },
    },
    library: lib,
    contents: createContentsService(lib.baseUrl),
    git: createGitService(),
    ui: { snackbar: store.notify, Page: PageShell, Theme: HostTheme },
    // Settings are read by name, so the typed slice is read as a record.
    settings: {
      get: <T>(key: string) =>
        (store.getState().settings as Record<string, unknown>)[key] as
          T | undefined,
    },
  };
}

/**
 * Every shared service. The core reads and writes visualisations through the
 * platform's workspace files, so it is built from them.
 */
export function createSharedServices(
  store: HostStore,
  createCore: (contents: SharedServices['contents']) => CoreServices,
): SharedServices {
  const platform = createPlatformServices(store);
  return { ...platform, ...createCore(platform.contents) };
}

/**
 * The services of one extension, by its id: the shared set, a logger that
 * names it, its config and the services of other extensions it requires.
 */
export function servicesFor(
  ...parameters: [
    id: string,
    shared: SharedServices,
    env: EnvRecord,
    extensions: ExtensionServices,
  ]
): HostServices {
  const [id, shared, env, extensions] = parameters;
  const tag = `[${id}]`;
  return {
    ...shared,
    extensions,
    // The browser console is where a developer looks for an extension's
    // output, and the tag says which extension wrote it.
    /* eslint-disable no-console */
    logger: {
      debug: (...args) => console.debug(tag, ...args),
      info: (...args) => console.info(tag, ...args),
      warn: (...args) => console.warn(tag, ...args),
      error: (...args) => console.error(tag, ...args),
    },
    /* eslint-enable no-console */
    config: (schema) => {
      const result = readExtensionConfig(id, schema, env);
      if (!result.success) throw result.error;
      return result.data;
    },
  };
}
