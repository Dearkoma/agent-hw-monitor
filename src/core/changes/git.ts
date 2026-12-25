import { debugLog } from '../log.ts';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { DEFAULT_EXCLUDE, type Config } from '../config.ts';
import type { ChangeFile, ChangeSet } from '../record.ts';
import { emptyChange, isBinaryBuffer, parseUnifiedGitDiff, textDiff } from './diff.ts';
import { captureEntries, captureSnapshot, entryChanged, readObject, walkWorkspace, type SnapshotManifest } from './snapshot.ts';

const execFileAsync = promisify(execFile);

async function git(cwd: string, args: string[], timeoutMs = 15000): Promise<{ stdout: string; ok: boolean }> {
  try {
    const { stdout } = await execFileAsync('git', ['-c', 'core.quotepath=false', ...args], {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 128 * 1024 * 1024,
      windowsHide: true,
    });
    return { stdout, ok: true };
  } catch (err) {
    const e = err as { stdout?: string };
    return { stdout: typeof e.stdout === 'string' ? e.stdout : '', ok: false };
  }
}

export async function gitRoot(cwd: string): Promise<string | null> {
  const res = await git(cwd, ['rev-parse', '--show-toplevel'], 5000);
  const out = res.stdout.trim();
  return res.ok && out ? resolve(out) : null;
}

export async function gitHead(root: string): Promise<string | null> {
  const res = await git(root, ['rev-parse', '--verify', 'HEAD'], 5000);
  const out = res.stdout.trim();
  return res.ok && out ? out : null;
}

async function gitStashCreate(root: string): Promise<string | null> {
  const res = await git(root, ['stash', 'create'], 15000);
  const out = res.stdout.trim();
  return res.ok && out ? out : null;
}

async function untrackedPaths(root: string, exclude: string[]): Promise<string[]> {
  const res = await git(root, ['ls-files', '--others', '--exclude-standard', '-z'], 10000);
  if (!res.ok) return [];
  const skip = new Set([...DEFAULT_EXCLUDE, ...exclude]);
  return res.stdout
    .split('\0')
    .filter((s) => s.length > 0 && !s.split('/').some((segment) => skip.has(segment)));
}

export type GitBefore = {
  root: string;
  beforeRef: string;
  head: string | null;
  untracked: SnapshotManifest;
};

export async function captureGitBefore(
  root: string,
  objectsDir: string,
  config: Config,
): Promise<GitBefore | { snapshotFallback: true }> {
  const head = await gitHead(root);
  if (!head) return { snapshotFallback: true };
  const stash = await gitStashCreate(root);
  const untracked = captureEntries(root, objectsDir, await untrackedPaths(root, config.snapshot.exclude), config);
  return { root, beforeRef: stash ?? head, head, untracked };
}

export async function finalizeGit(
  before: GitBefore,
  objectsDir: string,
  config: Config,
): Promise<ChangeSet> {
  const { root } = before;
  const headNow = await gitHead(root);
  const stashNow = await gitStashCreate(root);
  const afterRef = stashNow ?? headNow ?? before.head ?? before.beforeRef;
  const files: ChangeFile[] = [];
  const gitPaths = new Set<string>();

  if (afterRef !== before.beforeRef) {
    const diffRes = await git(root, ['diff', '--no-color', '--no-ext-diff', before.beforeRef, afterRef]);
    if (diffRes.ok) {
      for (const f of parseUnifiedGitDiff(diffRes.stdout)) {
        files.push(f);
        gitPaths.add(f.path);
      }
    }
  }

  const afterUntracked = captureEntries(
    root,
    objectsDir,
    await untrackedPaths(root, config.snapshot.exclude),
    config,
  );
  const paths = new Set([...Object.keys(before.untracked.entries), ...Object.keys(afterUntracked.entries)]);
  for (const rel of [...paths].sort()) {
    if (gitPaths.has(rel)) continue;
    const oldEntry = before.untracked.entries[rel];
    const newEntry = afterUntracked.entries[rel];
    if (!entryChanged(oldEntry, newEntry)) continue;
    let status: ChangeFile['status'] = 'modified';
    if (!oldEntry) status = 'added';
    else if (!newEntry) status = 'deleted';
    if ((oldEntry && oldEntry.hash == null) || (newEntry && newEntry.hash == null)) {
      files.push(emptyChange(rel, status, 'file exceeds snapshot size limit'));
      continue;
    }
    const oldBuf = oldEntry?.hash ? readObject(objectsDir, oldEntry.hash) : Buffer.alloc(0);
    if (oldEntry?.hash && oldBuf == null) {
      files.push(emptyChange(rel, status, 'snapshot content missing'));
      continue;
    }
    let newBuf: Buffer = Buffer.alloc(0);
    if (newEntry) {
      try {
        newBuf = readFileSync(resolve(root, rel));
      } catch (err) {
        debugLog('core/changes/git', err);
        files.push(emptyChange(rel, status, 'file unreadable'));
        continue;
      }
    }
    const oldContent = oldBuf ?? Buffer.alloc(0);
    if (isBinaryBuffer(oldContent) || isBinaryBuffer(newBuf)) {
      files.push(emptyChange(rel, status, 'binary file', true));
      continue;
    }
    files.push(textDiff(rel, oldContent.toString('utf8'), newBuf.toString('utf8'), status));
  }

  files.sort((a, b) => a.path.localeCompare(b.path));
  return {
    mode: 'git',
    root,
    files,
    truncated: before.untracked.truncated || afterUntracked.truncated,
  };
}

export function snapshotModeChangeSet(root: string, manifest: SnapshotManifest, files: ChangeFile[]): ChangeSet {
  return { mode: 'snapshot', root, files, truncated: manifest.truncated };
}

export { captureSnapshot, walkWorkspace };
