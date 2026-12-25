import { debugLog } from '../log.ts';
import { execFile } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { round1, type TreeMetrics } from '../record.ts';

const execFileAsync = promisify(execFile);
const PAGE_SIZE = 4096;

export type ProcInfo = {
  pid: number;
  parentPid: number;
  cpuPct: number;
  memRssBytes: number;
};

export type RawProc = {
  pid: number;
  parentPid: number;
  name: string;
  cpuTimeMs: number;
  memRssBytes: number;
};

export function sumProcessTree(
  procs: ProcInfo[],
  agentPid: number,
  excludePids: Set<number>,
): TreeMetrics | null {
  const byParent = new Map<number, ProcInfo[]>();
  for (const p of procs) {
    const list = byParent.get(p.parentPid);
    if (list) list.push(p);
    else byParent.set(p.parentPid, [p]);
  }
  const descendants: ProcInfo[] = [];
  const queue = [...(byParent.get(agentPid) ?? [])];
  const seen = new Set<number>();
  while (queue.length > 0) {
    const p = queue.shift()!;
    if (seen.has(p.pid) || excludePids.has(p.pid)) continue;
    seen.add(p.pid);
    descendants.push(p);
    queue.push(...(byParent.get(p.pid) ?? []));
  }
  const chosen = descendants.length > 0 ? descendants : procs.filter((p) => p.pid === agentPid);
  if (chosen.length === 0) return null;
  return {
    pids: chosen.map((p) => p.pid),
    cpuPct: round1(chosen.reduce((sum, p) => sum + (Number.isFinite(p.cpuPct) ? p.cpuPct : 0), 0)),
    memRssBytes: chosen.reduce((sum, p) => sum + (Number.isFinite(p.memRssBytes) ? p.memRssBytes : 0), 0),
  };
}

export function parsePsTime(text: string): number {
  let s = text.trim();
  let days = 0;
  if (s.includes('-')) {
    const [d, rest] = s.split('-');
    days = Number(d) || 0;
    s = rest;
  }
  const parts = s.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  let seconds = 0;
  for (const part of parts) seconds = seconds * 60 + part;
  return days * 86400 + seconds;
}

function readLinuxProcesses(): RawProc[] {
  const result: RawProc[] = [];
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    const pid = Number(entry);
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
      const close = stat.lastIndexOf(')');
      if (close < 0) continue;
      const fields = stat.slice(close + 2).trim().split(/\s+/);
      // fields[0]=state, fields[1]=ppid, fields[11]=utime, fields[12]=stime (after comm)
      const parentPid = Number(fields[1]);
      const utime = Number(fields[11]);
      const stime = Number(fields[12]);
      let name = stat.slice(stat.indexOf('(') + 1, close);
      try {
        name = readFileSync(`/proc/${pid}/comm`, 'utf8').trim() || name;
      } catch (err) {
        debugLog('core/metrics/process-tree', err);
      }
      let memRssBytes = 0;
      try {
        const statm = readFileSync(`/proc/${pid}/statm`, 'utf8').trim().split(/\s+/);
        memRssBytes = Number(statm[1]) * PAGE_SIZE;
      } catch (err) {
        debugLog('core/metrics/process-tree', err);
        // rss stays 0
      }
      result.push({
        pid,
        parentPid,
        name,
        // USER_HZ is 100 on Linux: ticks * 10ms
        cpuTimeMs: (utime + stime) * 10,
        memRssBytes,
      });
    } catch (err) {
      debugLog('core/metrics/process-tree', err);
      // process exited while scanning
    }
  }
  return result;
}

async function readDarwinProcesses(): Promise<RawProc[]> {
  const { stdout } = await execFileAsync('ps', ['-axo', 'pid=,ppid=,time=,rss=,comm='], {
    timeout: 2000,
    maxBuffer: 512 * 1024,
  });
  const result: RawProc[] = [];
  for (const line of stdout.split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 4) continue;
    const pid = Number(parts[0]);
    const parentPid = Number(parts[1]);
    if (!Number.isFinite(pid) || !Number.isFinite(parentPid)) continue;
    const comm = parts.slice(4).join(' ');
    result.push({
      pid,
      parentPid,
      name: comm.split('/').pop() ?? comm,
      cpuTimeMs: parsePsTime(parts[2]) * 1000,
      memRssBytes: (Number(parts[3]) || 0) * 1024,
    });
  }
  return result;
}

async function readWindowsProcesses(): Promise<RawProc[]> {
  // koffi is only needed on Windows; load it lazily so other platforms keep a small RSS baseline
  const { winSnapshot } = await import('./win32.ts');
  return winSnapshot().map((p) => ({
    pid: p.pid,
    parentPid: p.parentPid,
    name: p.name,
    cpuTimeMs: p.cpuTimeMs,
    memRssBytes: p.workingSetBytes,
  }));
}

async function readProcesses(): Promise<RawProc[]> {
  if (process.platform === 'linux') return readLinuxProcesses();
  if (process.platform === 'darwin') return readDarwinProcesses();
  if (process.platform === 'win32') return readWindowsProcesses();
  return [];
}

export async function listProcesses(): Promise<RawProc[]> {
  return readProcesses();
}

export function createProcessTreeMeter() {
  let prev = new Map<number, { cpuTimeMs: number; at: number }>();
  return {
    async collect(agentPid: number, excludePids: Set<number>): Promise<TreeMetrics | null> {
      try {
        const raw = await readProcesses();
        const now = Date.now();
        const next = new Map<number, { cpuTimeMs: number; at: number }>();
        const procs: ProcInfo[] = raw.map((p) => {
          const old = prev.get(p.pid);
          let cpuPct = 0;
          if (old && now > old.at) {
            cpuPct = Math.max(0, ((p.cpuTimeMs - old.cpuTimeMs) / (now - old.at)) * 100);
          }
          next.set(p.pid, { cpuTimeMs: p.cpuTimeMs, at: now });
          return { pid: p.pid, parentPid: p.parentPid, cpuPct, memRssBytes: p.memRssBytes };
        });
        prev = next;
        return sumProcessTree(procs, agentPid, excludePids);
      } catch (err) {
        debugLog('core/metrics/process-tree', err);
        return null;
      }
    },
  };
}

export async function collectProcessTree(
  agentPid: number,
  excludePids: Set<number>,
): Promise<TreeMetrics | null> {
  return createProcessTreeMeter().collect(agentPid, excludePids);
}
