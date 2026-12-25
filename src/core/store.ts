import { debugLog } from './log.ts';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { CallRecord, ChangeSet } from './record.ts';

export function projectDir(dataDir: string, projHash: string): string {
  return join(dataDir, 'projects', projHash);
}

export function sessionDir(dataDir: string, projHash: string, sessionId: string): string {
  const safe = sessionId.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'default';
  return join(projectDir(dataDir, projHash), 'sessions', safe);
}

export function callsRoot(dataDir: string, projHash: string, sessionId: string): string {
  return join(sessionDir(dataDir, projHash, sessionId), 'calls');
}

export function callDir(dataDir: string, projHash: string, sessionId: string, callId: string): string {
  return join(callsRoot(dataDir, projHash, sessionId), callId);
}

export function pendingDir(dataDir: string): string {
  return join(dataDir, 'state', 'pending');
}

export function readRecord(dir: string): CallRecord | null {
  const p = join(dir, 'record.json');
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, 'utf8')) as CallRecord;
  } catch (err) {
    debugLog('core/store', err);
    return null;
  }
}

export function readChanges(dir: string): ChangeSet | null {
  const p = join(dir, 'changes.json');
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, 'utf8')) as ChangeSet;
  } catch (err) {
    debugLog('core/store', err);
    return null;
  }
}

function listDirs(dir: string): string[] {
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => join(dir, e.name));
  } catch (err) {
    debugLog('core/store', err);
    return [];
  }
}

export function listCallDirs(dataDir: string): string[] {
  const result: string[] = [];
  for (const proj of listDirs(join(dataDir, 'projects'))) {
    for (const sess of listDirs(join(proj, 'sessions'))) {
      for (const call of listDirs(join(sess, 'calls'))) result.push(call);
    }
  }
  return result;
}

export function listCalls(dataDir: string, limit = 20): CallRecord[] {
  const records: CallRecord[] = [];
  for (const dir of listCallDirs(dataDir)) {
    const rec = readRecord(dir);
    if (rec) records.push(rec);
  }
  records.sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0));
  return records.slice(0, limit);
}

export function findCall(dataDir: string, idOrPrefix: string): { record: CallRecord; dir: string } | null {
  let match: { record: CallRecord; dir: string } | null = null;
  for (const dir of listCallDirs(dataDir)) {
    const rec = readRecord(dir);
    if (!rec) continue;
    if (rec.id === idOrPrefix) return { record: rec, dir };
    if (rec.id.startsWith(idOrPrefix) && !match) match = { record: rec, dir };
  }
  return match;
}

export function latestCall(dataDir: string): { record: CallRecord; dir: string } | null {
  const [rec] = listCalls(dataDir, 1);
  if (!rec) return null;
  const found = findCall(dataDir, rec.id);
  return found;
}

export function cleanupExpired(dataDir: string, retentionDays: number, now: number = Date.now()): number {
  const cutoff = now - retentionDays * 24 * 60 * 60 * 1000;
  let removed = 0;
  for (const dir of listCallDirs(dataDir)) {
    const marker = join(dir, 'record.json');
    const fallback = join(dir, 'call.json');
    let mtime = 0;
    try {
      mtime = statSync(existsSync(marker) ? marker : fallback).mtimeMs;
    } catch (err) {
      debugLog('core/store', err);
      continue;
    }
    if (mtime < cutoff) {
      try {
        rmSync(dir, { recursive: true, force: true });
        removed += 1;
      } catch (err) {
        debugLog('core/store', err);
        // leave it for the next cleanup
      }
    }
  }
  // stale pending markers
  const pending = pendingDir(dataDir);
  if (existsSync(pending)) {
    try {
      for (const entry of readdirSync(pending)) {
        const p = join(pending, entry);
        try {
          if (statSync(p).mtimeMs < cutoff) rmSync(p, { force: true });
        } catch (err) {
          debugLog('core/store', err);
          // ignore
        }
      }
    } catch (err) {
      debugLog('core/store', err);
      // ignore
    }
  }
  return removed;
}

export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2));
}
