import { debugLog } from './log.ts';
import { listProcesses } from './metrics/process-tree.ts';

const SHELLS = new Set([
  'sh',
  'bash',
  'zsh',
  'fish',
  'dash',
  'ksh',
  'cmd',
  'cmd.exe',
  'powershell',
  'powershell.exe',
  'pwsh',
  'pwsh.exe',
]);

function normalizeName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  return base.replace(/^-/, '').toLowerCase();
}

function isShell(name: string): boolean {
  return SHELLS.has(normalizeName(name));
}

/**
 * Walk up from a hook process to the first non-shell ancestor: the agent process.
 * In-process plugins pass their own pid instead.
 */
export async function findAgentPid(startPid: number = process.ppid): Promise<number> {
  try {
    const procs = await listProcesses();
    const byPid = new Map<number, { pid: number; parentPid: number; name: string }>();
    for (const p of procs) byPid.set(p.pid, p);
    let current = byPid.get(startPid);
    const seen = new Set<number>();
    while (current && !seen.has(current.pid)) {
      seen.add(current.pid);
      if (!isShell(current.name)) return current.pid;
      current = byPid.get(current.parentPid);
    }
  } catch (err) {
    debugLog('core/attribution', err);
  }
  return startPid;
}
