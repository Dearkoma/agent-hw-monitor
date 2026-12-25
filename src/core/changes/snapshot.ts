import { debugLog } from '../log.ts';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { DEFAULT_EXCLUDE, type Config } from '../config.ts';
import type { ChangeFile, ChangeSet } from '../record.ts';
import { emptyChange, isBinaryBuffer, textDiff } from './diff.ts';

export type SnapshotEntry = {
  hash: string | null;
  size: number;
  mtimeMs: number;
  stored: boolean;
};

export type SnapshotManifest = {
  entries: Record<string, SnapshotEntry>;
  truncated: boolean;
};

function toPosix(p: string): string {
  return p.split(sep).join('/');
}

export function walkWorkspace(root: string, exclude: string[]): string[] {
  const skip = new Set([...DEFAULT_EXCLUDE, ...exclude]);
  const result: string[] = [];
  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      debugLog('core/changes/snapshot', err);
      return;
    }
    for (const entry of entries) {
      if (skip.has(entry.name)) continue;
      if (entry.isSymbolicLink()) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) result.push(toPosix(relative(root, full)));
    }
  };
  walk(root);
  return result;
}

export function hashBuffer(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

export function captureEntries(
  root: string,
  objectsDir: string,
  relPaths: string[],
  config: Config,
): SnapshotManifest {
  mkdirSync(objectsDir, { recursive: true });
  const entries: Record<string, SnapshotEntry> = {};
  let storedBytes = 0;
  let truncated = false;
  const maxFile = config.snapshot.maxFileSizeBytes;
  const maxTotal = config.snapshot.maxTotalBytes;

  for (const rel of relPaths) {
    const full = resolve(root, rel);
    let stat;
    try {
      stat = statSync(full);
    } catch (err) {
      debugLog('core/changes/snapshot', err);
      continue;
    }
    if (stat.size > maxFile) {
      entries[rel] = { hash: null, size: stat.size, mtimeMs: stat.mtimeMs, stored: false };
      truncated = true;
      continue;
    }
    let buf: Buffer;
    try {
      buf = readFileSync(full);
    } catch (err) {
      debugLog('core/changes/snapshot', err);
      continue;
    }
    const hash = hashBuffer(buf);
    const objectPath = join(objectsDir, hash);
    let stored = existsSync(objectPath);
    if (!stored) {
      if (storedBytes + buf.length <= maxTotal) {
        writeFileSync(objectPath, buf);
        storedBytes += buf.length;
        stored = true;
      } else {
        truncated = true;
      }
    }
    entries[rel] = { hash, size: stat.size, mtimeMs: stat.mtimeMs, stored };
  }
  return { entries, truncated };
}

export function captureSnapshot(
  root: string,
  objectsDir: string,
  config: Config,
): SnapshotManifest {
  return captureEntries(root, objectsDir, walkWorkspace(root, config.snapshot.exclude), config);
}

export function readObject(objectsDir: string, hash: string): Buffer | null {
  const p = join(objectsDir, hash);
  if (!existsSync(p)) return null;
  try {
    return readFileSync(p);
  } catch (err) {
    debugLog('core/changes/snapshot', err);
    return null;
  }
}

export function entryChanged(oldEntry: SnapshotEntry | undefined, newEntry: SnapshotEntry | undefined): boolean {
  if (!oldEntry || !newEntry) return true;
  if (oldEntry.hash != null && newEntry.hash != null) return oldEntry.hash !== newEntry.hash;
  return oldEntry.size !== newEntry.size || oldEntry.mtimeMs !== newEntry.mtimeMs;
}

export interface ChangeCapture {
  before: { mode: 'git' | 'snapshot'; root: string; manifest?: SnapshotManifest; git?: { beforeRef: string; head: string | null; untracked: SnapshotManifest } };
  finalize(): ChangeSet;
}

export function finalizeSnapshot(
  root: string,
  objectsDir: string,
  before: SnapshotManifest,
  config: Config,
): ChangeSet {
  const after = captureSnapshot(root, objectsDir, config);
  const files: ChangeFile[] = [];
  const paths = new Set([...Object.keys(before.entries), ...Object.keys(after.entries)]);
  for (const rel of [...paths].sort()) {
    const oldEntry = before.entries[rel];
    const newEntry = after.entries[rel];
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
        debugLog('core/changes/snapshot', err);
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
  return { mode: 'snapshot', root, files, truncated: before.truncated || after.truncated };
}
