import { appendFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { debugLog } from './log.ts';
import { listProcesses } from './metrics/process-tree.ts';

const SHELLS = new Set(['sh', 'bash', 'zsh', 'fish', 'dash', 'ksh', 'cmd', 'powershell', 'pwsh']);

function normalizeName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  // Git Bash ships as bash.exe; strip .exe so the shell check works on Windows too
  return base.replace(/^-/, '').replace(/\.exe$/i, '').toLowerCase();
}

export function isShellProcessName(name: string): boolean {
  return SHELLS.has(normalizeName(name));
}

const isShell = isShellProcessName;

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
    const chain: string[] = [];
    let picked: number | null = null;
    while (current && !seen.has(current.pid)) {
      seen.add(current.pid);
      chain.push(`${current.pid}:${current.name}`);
      if (!isShell(current.name)) {
        picked = current.pid;
        break;
      }
      current = byPid.get(current.parentPid);
    }
    if (process.env.AGENT_HW_MONITOR_DEBUG === '1') {
      try {
        const dir = join(homedir(), '.agent-hw-monitor');
        mkdirSync(dir, { recursive: true });
        appendFileSync(join(dir, 'agent-pid-debug.log'), `${new Date().toISOString()} start=${startPid} chain=${chain.join(' <- ')} picked=${picked}\n`);
      } catch (err) {
        debugLog('core/attribution', err);
      }
    }
    if (picked != null) return picked;
  } catch (err) {
    debugLog('core/attribution', err);
  }
  return startPid;
}
