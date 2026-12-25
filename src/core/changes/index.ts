import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Config } from '../config.ts';
import type { ChangeSet } from '../record.ts';
import { captureGitBefore, finalizeGit, gitRoot, type GitBefore } from './git.ts';
import { captureSnapshot, finalizeSnapshot, type SnapshotManifest } from './snapshot.ts';

export type BeforeState =
  | { mode: 'snapshot'; root: string; manifest: SnapshotManifest }
  | ({ mode: 'git' } & GitBefore);

export function objectsDir(callDir: string): string {
  return join(callDir, 'objects');
}

export async function captureBeforeChanges(cwd: string, callDir: string, config: Config): Promise<BeforeState> {
  mkdirSync(callDir, { recursive: true });
  const objects = objectsDir(callDir);
  const root = await gitRoot(cwd);
  let state: BeforeState;
  if (root) {
    const gitState = await captureGitBefore(root, objects, config);
    if ('snapshotFallback' in gitState) {
      state = { mode: 'snapshot', root, manifest: captureSnapshot(root, objects, config) };
    } else {
      state = { mode: 'git', ...gitState };
    }
  } else {
    const snapRoot = resolve(cwd);
    state = { mode: 'snapshot', root: snapRoot, manifest: captureSnapshot(snapRoot, objects, config) };
  }
  writeFileSync(join(callDir, 'before.json'), JSON.stringify(state));
  return state;
}

export async function finalizeChanges(callDir: string, config: Config): Promise<ChangeSet> {
  const beforePath = join(callDir, 'before.json');
  let changes: ChangeSet;
  if (!existsSync(beforePath)) {
    changes = { mode: 'none', root: '', files: [], truncated: false };
  } else {
    const state = JSON.parse(readFileSync(beforePath, 'utf8')) as BeforeState;
    if (state.mode === 'git') {
      changes = await finalizeGit(state, objectsDir(callDir), config);
    } else {
      changes = finalizeSnapshot(state.root, objectsDir(callDir), state.manifest, config);
    }
  }
  writeFileSync(join(callDir, 'changes.json'), JSON.stringify(changes, null, 2));
  return changes;
}
