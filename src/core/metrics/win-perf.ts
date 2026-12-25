import { debugLog } from '../log.ts';
import { spawn, type ChildProcess } from 'node:child_process';

export type WinPerfLatest = {
  diskRead: number | null;
  diskWrite: number | null;
  netRx: number | null;
  netTx: number | null;
  pagingPct: number | null;
};

export function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function toNumber(value: string | undefined): number | null {
  if (value == null) return null;
  const n = Number(value.trim());
  return Number.isFinite(n) ? n : null;
}

export class WinPerfStream {
  latest: WinPerfLatest = { diskRead: null, diskWrite: null, netRx: null, netTx: null, pagingPct: null };
  private child: ChildProcess | null = null;
  private buffer = '';
  private idx = { diskRead: -1, diskWrite: -1, label: false, netRx: [] as number[], netTx: [] as number[], paging: -1 };

  start(): void {
    const counters = [
      '\\PhysicalDisk(_Total)\\Disk Read Bytes/sec',
      '\\PhysicalDisk(_Total)\\Disk Write Bytes/sec',
      '\\Network Interface(*)\\Bytes Received/sec',
      '\\Network Interface(*)\\Bytes Sent/sec',
      '\\Paging File(_Total)\\% Usage',
    ];
    try {
      // typeperf only accepts whole-second intervals, so Windows perf counters refresh every 1s
      const child = spawn('typeperf', [...counters, '-si', '1'], {
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      });
      this.child = child;
      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => this.onData(chunk));
      child.on('error', () => {
        this.child = null;
      });
      child.on('exit', () => {
        this.child = null;
      });
    } catch (err) {
      debugLog('core/metrics/win-perf', err);
      this.child = null;
    }
  }

  stop(): void {
    try {
      this.child?.kill();
    } catch (err) {
      debugLog('core/metrics/win-perf', err);
      // already gone
    }
    this.child = null;
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    const lines = this.buffer.split(/\r?\n/);
    this.buffer = lines.pop() ?? '';
    for (const line of lines) this.onLine(line.trim());
  }

  private onLine(line: string): void {
    if (!line.startsWith('"')) return;
    const cells = parseCsvLine(line);
    if (line.startsWith('"(PDH-CSV')) {
      this.idx = { diskRead: -1, diskWrite: -1, label: false, netRx: [], netTx: [], paging: -1 };
      for (let i = 1; i < cells.length; i += 1) {
        const name = cells[i].toLowerCase();
        if (name.includes('physicaldisk(_total)\\disk read bytes/sec')) this.idx.diskRead = i;
        else if (name.includes('physicaldisk(_total)\\disk write bytes/sec')) this.idx.diskWrite = i;
        else if (name.includes('network interface') && name.includes('bytes received/sec')) this.idx.netRx.push(i);
        else if (name.includes('network interface') && name.includes('bytes sent/sec')) this.idx.netTx.push(i);
        else if (name.includes('paging file(_total)\\% usage')) this.idx.paging = i;
      }
      this.idx.label = true;
      return;
    }
    if (!this.idx.label) return;
    const diskRead = toNumber(cells[this.idx.diskRead]);
    const diskWrite = toNumber(cells[this.idx.diskWrite]);
    const sum = (indices: number[]): number | null => {
      let total = 0;
      let seen = false;
      for (const i of indices) {
        const v = toNumber(cells[i]);
        if (v != null) {
          total += v;
          seen = true;
        }
      }
      return seen ? total : null;
    };
    this.latest = {
      diskRead,
      diskWrite,
      netRx: sum(this.idx.netRx),
      netTx: sum(this.idx.netTx),
      pagingPct: toNumber(cells[this.idx.paging]),
    };
  }
}
