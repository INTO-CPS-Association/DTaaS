/**
 * The `git` host service: GitLab under the signed-in user's OAuth session.
 *
 * The client already signs in to GitLab, keeps the access token in the core
 * credential store (`util/auth/credentials`) and reads the GitLab address from
 * `env.js`. This service reuses both, so an extension never handles a token.
 * Content travels base64 encoded both ways, since a model or a binary asset is
 * not safe inside a JSON string.
 */

import { Gitlab } from '@gitbeaker/rest';
import { getAccessToken } from 'util/auth/credentials';
import GitSignInNeeded from 'extension/gitSignInNeeded';
import type {
  CommitResult,
  FileChange,
  GitService,
} from '@into-cps-association/dtaas-extensions';
import { getAuthority } from 'util/envUtil';
import { toBase64 } from 'extension/contentsUpload';

/** The part of the GitLab API this service uses, so tests can stand in. */
export interface GitApi {
  RepositoryFiles: {
    show(repo: string, path: string, ref: string): Promise<{ content: string }>;
  };
  Commits: {
    create(
      repo: string,
      branch: string,
      message: string,
      actions: Record<string, unknown>[],
    ): Promise<{ id: string }>;
  };
}

/** A GitLab client for the signed-in user, made when a call needs it. */
export function sessionApi(): GitApi {
  // Typed as unknown first so the narrowing to GitApi stays one explicit
  // step, also for a linter that cannot resolve the gitbeaker types.
  const api: unknown = new Gitlab({
    host: getAuthority(),
    oauthToken: getAccessToken(),
  });
  return api as GitApi;
}

/** A file that is not in the repository at the ref asked for. */
export class GitFileMissing extends Error {
  constructor(repo: string, path: string, ref: string) {
    super(`${path} is not in ${repo} at ${ref}`);
    this.name = 'GitFileMissing';
  }
}

// GitLab answers a missing file, branch or project with 404 and a refused
// token with 401. Gitbeaker keeps the response on the error's cause, so the
// status is read from there.
function statusOf(error: unknown): unknown {
  const cause = (error as { cause?: { response?: { status?: unknown } } })
    ?.cause;
  return cause?.response?.status;
}

function fromBase64(content: string): Uint8Array {
  return Uint8Array.from(atob(content), (char) => char.codePointAt(0) ?? 0);
}

/** One file change in the shape the GitLab commits API takes. */
export function commitAction(change: FileChange): Record<string, unknown> {
  const action: Record<string, unknown> = {
    action: change.action,
    filePath: change.path,
  };
  if (change.previousPath) action.previousPath = change.previousPath;
  if (typeof change.content === 'string') {
    action.content = change.content;
  } else if (change.content) {
    action.content = toBase64(change.content);
    action.encoding = 'base64';
  }
  return action;
}

/** The error a failed read raises, named when GitLab's status says why. */
function readFailure(
  error: unknown,
  file: { repo: string; path: string; ref: string },
): unknown {
  const status = statusOf(error);
  if (status === 404) return new GitFileMissing(file.repo, file.path, file.ref);
  if (status === 401) return new GitSignInNeeded(file.repo);
  return error;
}

/**
 * The git service. `api` is made per call, so a token refreshed after sign-in
 * is the one used.
 */
export default function createGitService(
  api: () => GitApi = sessionApi,
): GitService {
  return {
    async read(repo, path, ref = 'main') {
      try {
        const file = await api().RepositoryFiles.show(repo, path, ref);
        return fromBase64(file.content);
      } catch (error) {
        throw readFailure(error, { repo, path, ref });
      }
    },
    // The arguments come as one tuple: the order is fixed by GitService.
    async commit(
      ...args: Parameters<GitService['commit']>
    ): Promise<CommitResult> {
      const [repo, branch, changes, message] = args;
      const commit = await api().Commits.create(
        repo,
        branch,
        message,
        changes.map(commitAction),
      );
      return { sha: commit.id };
    },
  };
}
