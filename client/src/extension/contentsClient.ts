/**
 * The `contents` host service: files in the signed-in user's workspace.
 *
 * The workspace is a Jupyter server, the same one the Library page embeds.
 * `api/contents/<path>` lists a directory and takes writes, and `files/<path>`
 * serves the bytes of a file. Every request is credentialed, so the session
 * cookie travels, and a write echoes the `_xsrf` cookie in `X-XSRFToken` when
 * the server set one. A write goes in pieces and under a temporary name, as
 * `contentsUpload.ts` explains, so a large model is stored whole or not at all.
 */

import type {
  ContentsEntry,
  ContentsService,
  PutOptions,
} from '@into-cps-association/dtaas-extensions';
import {
  PARTIAL_SUFFIX,
  checked,
  credentialed,
  discard,
  isFree,
  readXsrfToken,
  rename,
  writePartial,
} from 'extension/contentsUpload';

/** A workspace URL: the base, a server prefix, and an encoded path. */
export function workspaceUrl(base: string, prefix: string, path: string) {
  const root = base.endsWith('/') ? base : `${base}/`;
  const encoded = path.split('/').map(encodeURIComponent).join('/');
  return `${root}${prefix}/${encoded}`;
}

/** Refuse a path that could leave the workspace once a browser resolves it. */
export function assertWorkspacePath(path: string): void {
  const segments = path.split('/');
  if (
    path.startsWith('/') ||
    path.includes('\\') ||
    segments.some((segment) => segment === '..' || segment === '.')
  ) {
    throw new Error(`${path} is not a path inside the workspace`);
  }
}

interface JupyterEntry {
  name: string;
  path: string;
  type: string;
  size?: number | null;
  last_modified?: string;
}

function toEntry(entry: JupyterEntry): ContentsEntry {
  return {
    name: entry.name,
    path: entry.path,
    type: entry.type === 'directory' ? 'directory' : 'file',
    size: entry.size ?? undefined,
    lastModified: entry.last_modified,
  };
}

/** The headers of a write: JSON, and the XSRF token when the server set one. */
function writeHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const token = readXsrfToken();
  if (token) headers['X-XSRFToken'] = token;
  return headers;
}

/** A workspace address of a checked path, under one server prefix. */
type UrlOf = (prefix: string, path: string) => Promise<string>;

async function exists(url: UrlOf, path: string): Promise<boolean> {
  const target = `${await url('api/contents', path)}?content=0`;
  const response = await credentialed(target);
  if (response.status === 404) return false;
  if (!response.ok) {
    throw new Error(`${target} returned HTTP ${response.status}`);
  }
  return true;
}

async function list(url: UrlOf, path: string): Promise<ContentsEntry[]> {
  const response = await checked(await url('api/contents', path));
  const listing = (await response.json()) as { content?: JupyterEntry[] };
  return (listing.content ?? []).map(toEntry);
}

async function get(url: UrlOf, path: string): Promise<Uint8Array> {
  const response = await checked(await url('files', path));
  return new Uint8Array(await response.arrayBuffer());
}

/** The suffix the old file takes while an overwrite renames the new one in. */
const PREVIOUS_SUFFIX = '.previous';

/** One write in progress: the real path and the partial file it waits in. */
interface PartialWrite {
  readonly url: UrlOf;
  readonly path: string;
  readonly partial: string;
  readonly headers: Record<string, string>;
}

/**
 * Give the partial file the name of a file that exists. The rename refuses a
 * taken name, so the old file first moves aside, and it comes back when the
 * rename fails. Only after the rename is the old file deleted, so a failure
 * at any step leaves one of the two files under the real name.
 */
async function replace({
  url,
  path,
  partial,
  headers,
}: PartialWrite): Promise<void> {
  const target = await url('api/contents', path);
  const previousPath = `${path}${PREVIOUS_SUFFIX}`;
  const previous = await url('api/contents', previousPath);
  await rename(target, headers, previousPath);
  try {
    await rename(partial, headers, path);
  } catch (error) {
    await rename(previous, headers, path).catch(() => undefined);
    throw error;
  }
  // The new file is in place. An old copy that stays is only clutter.
  await discard(previous, headers);
}

/** Refuse to write over a file the caller asked to keep. */
async function assertMayWrite(
  target: string,
  path: string,
  overwrite: boolean,
): Promise<void> {
  if (!overwrite && !(await isFree(target))) {
    throw new Error(`${path} already exists`);
  }
}

/** Give the written partial file its real name. */
async function placeNew(write: PartialWrite): Promise<void> {
  await rename(write.partial, write.headers, write.path);
}

/** Give the written partial file its real name, over an old file if any. */
async function placeOver(write: PartialWrite, target: string): Promise<void> {
  if (await isFree(target)) {
    await placeNew(write);
  } else {
    await replace(write);
  }
}

/** What a caller of `put` asks to write. */
interface PutRequest {
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly options: PutOptions;
}

/** Write under a temporary name, then take the real one, or leave nothing. */
async function put(
  url: UrlOf,
  { path, bytes, options }: PutRequest,
): Promise<void> {
  const target = await url('api/contents', path);
  const partial = await url('api/contents', `${path}${PARTIAL_SUFFIX}`);
  const overwrite = options.overwrite ?? true;
  await assertMayWrite(target, path, overwrite);
  const write: PartialWrite = { url, path, partial, headers: writeHeaders() };
  try {
    await writePartial(partial, write.headers, bytes);
    if (overwrite) {
      await placeOver(write, target);
    } else {
      await placeNew(write);
    }
  } catch (error) {
    await discard(partial, write.headers);
    throw error;
  }
}

/**
 * The contents service of one host. `baseUrl` resolves the user's workspace
 * address, which is only known once the user has signed in.
 */
export default function createContentsService(
  baseUrl: () => Promise<string>,
): ContentsService {
  const url: UrlOf = async (prefix, path) => {
    assertWorkspacePath(path);
    return workspaceUrl(await baseUrl(), prefix, path);
  };
  return {
    exists: (path) => exists(url, path),
    list: (path) => list(url, path),
    get: (path) => get(url, path),
    put: (path, bytes, options = {}) => put(url, { path, bytes, options }),
  };
}
