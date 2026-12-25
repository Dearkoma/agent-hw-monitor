import { debugLog } from './log.ts';
import si from 'systeminformation';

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

type Proc = { pid: number; parentPid: number; name: string; command?: string };

function isShell(name: string): boolean {
  return SHELLS.has(name.toLowerCase());
}

/**
 * Walk up from a hook process to the first non-shell ancestor: the agent process.
 * In-process plugins pass their own pid instead.
 */
export async function findAgentPid(startPid: number = process.ppid): Promise<number> {
  try {
    const data = await si.processes();
    const byPid = new Map<number, Proc>();
    for (const p of data.list as Proc[]) byPid.set(p.pid, p);
    let current = byPid.get(startPid);
    const seen = new Set<number>();
    while (current && !seen.has(current.pid)) {
      seen.add(current.pid);
      if (!isShell(current.name)) return current.pid;
      current = byPid.get(current.parentPid);
    }
  } catch (err) {
    debugLog('core/attribution', err);
    // fall through to the start pid
  }
  return startPid;
}
