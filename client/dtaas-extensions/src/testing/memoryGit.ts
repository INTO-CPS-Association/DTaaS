import type { FileChange, GitService } from '../host/storage.types';
import toBytes from './bytes';
import settle from './settle';

export interface RecordedCommit {
  readonly repo: string;
  readonly branch: string;
  readonly changes: FileChange[];
  readonly message: string;
  readonly sha: string;
}

export interface RecordedMergeRequest {
  readonly repo: string;
  readonly source: string;
  readonly target: string;
  readonly title: string;
}

export interface GitRecord {
  readonly commits: RecordedCommit[];
  readonly mergeRequests: RecordedMergeRequest[];
}

const DEFAULT_REF = 'main';

const fileKey = (repo: string, ref: string, path: string) =>
  `${repo}@${ref}:${path}`;

/** Actions after which the file is gone from its previous path. */
const REMOVES_PREVIOUS: ReadonlySet<FileChange['action']> = new Set([
  'delete',
  'move',
]);

const applyChange = (
  files: Map<string, Uint8Array>,
  key: (path: string) => string,
  change: FileChange,
) => {
  const previous = key(change.previousPath ?? change.path);
  const carried = files.get(previous);
  if (REMOVES_PREVIOUS.has(change.action)) files.delete(previous);
  if (change.action !== 'delete') {
    files.set(key(change.path), toBytes(change.content ?? carried ?? ''));
  }
};

type Files = Map<string, Uint8Array>;

const readFile = (files: Files, key: string) => {
  const bytes = files.get(key);
  if (!bytes) throw new Error(`No such file: ${key}`);
  return bytes;
};

// `GitService` methods take their arguments one by one; these tuples carry
// them to the helpers unchanged.
type CommitArgs = Parameters<GitService['commit']>;
type MergeRequestArgs = Parameters<NonNullable<GitService['openMergeRequest']>>;

const commitOf = ([repo, branch, changes, message]: CommitArgs) => ({
  repo,
  branch,
  changes,
  message,
});

const mergeRequestOf = ([
  repo,
  source,
  target,
  title,
]: MergeRequestArgs): RecordedMergeRequest => ({ repo, source, target, title });

const commitChanges = (
  files: Files,
  recorded: GitRecord,
  commit: Omit<RecordedCommit, 'sha'>,
) => {
  const key = (path: string) => fileKey(commit.repo, commit.branch, path);
  commit.changes.forEach((change) => applyChange(files, key, change));
  const sha = (recorded.commits.length + 1).toString(16).padStart(40, '0');
  recorded.commits.push({ ...commit, sha });
  return { sha };
};

const openMergeRequest = (
  recorded: GitRecord,
  request: RecordedMergeRequest,
) => {
  recorded.mergeRequests.push(request);
  const iid = recorded.mergeRequests.length;
  return {
    url: `https://gitlab.example/${request.repo}/-/merge_requests/${iid}`,
  };
};

/** An in-memory GitLab that records commits and merge requests. */
const createMemoryGit = (recorded: GitRecord): GitService => {
  const files: Files = new Map();
  return {
    read: (repo, path, ref = DEFAULT_REF) =>
      settle(() => readFile(files, fileKey(repo, ref, path))),
    commit: (...args) =>
      settle(() => commitChanges(files, recorded, commitOf(args))),
    openMergeRequest: (...args) =>
      settle(() => openMergeRequest(recorded, mergeRequestOf(args))),
  };
};

export default createMemoryGit;
