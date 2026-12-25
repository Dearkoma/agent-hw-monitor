import { debugLog } from '../log.ts';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { projectHash, type Sample } from '../record.ts';
import { projectDir } from '../store.ts';
import { formatBytes } from './report.ts';
import { sparkline } from './sparkline.ts';

function readSamples(path: string): Sample[] {
  if (!existsSync(path)) return [];
  const out: Sample[] = [];
  try {
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        out.push(JSON.parse(line) as Sample);
      } catch (err) {
        debugLog('core/render/statusline', err);
        // skip partial lines written while sampling
      }
    }
  } catch (err) {
    debugLog('core/render/statusline', err);
    return [];
  }
  return out;
}

export function renderStatusline(dataDir: string, cwd: string): string {
  const projDir = projectDir(dataDir, projectHash(resolve(cwd)));
  const parts: string[] = [];
  let samples: Sample[] = [];
  let ended = false;
  const activePath = join(projDir, 'active.json');
  if (existsSync(activePath)) {
    try {
      const active = JSON.parse(readFileSync(activePath, 'utf8')) as { callDir?: string; endedAt?: string };
      if (active.callDir) samples = readSamples(join(active.callDir, 'samples.jsonl'));
      ended = typeof active.endedAt === 'string';
    } catch (err) {
      debugLog('core/render/statusline', err);
      // ignore corrupt active marker
    }
  }
  if (ended) parts.push('idle');
  const last = samples[samples.length - 1];
  if (last) {
    const spark = sparkline(
      samples.map((s) => s.system.cpuPct),
      100,
      20,
    );
    parts.push(`${ended ? 'CPU(last)' : 'CPU'} ${spark} ${last.system.cpuPct.toFixed(0)}%`);
    parts.push(`RAM ${formatBytes(last.system.memUsedBytes)}/${formatBytes(last.system.memTotalBytes)}`);
    if (last.gpu && last.gpu.utilPct != null) parts.push(`GPU ${last.gpu.utilPct}%`);
    if (last.tree) parts.push(`tree ${last.tree.cpuPct.toFixed(0)}%/${formatBytes(last.tree.memRssBytes)}`);
  }
  const lastChangePath = join(projDir, 'last-change.txt');
  if (existsSync(lastChangePath)) {
    try {
      const text = readFileSync(lastChangePath, 'utf8').trim();
      if (text) parts.push(text);
    } catch (err) {
      debugLog('core/render/statusline', err);
      // ignore unreadable summary
    }
  }
  return parts.join(' │ ');
}
