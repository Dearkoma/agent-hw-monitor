import { debugLog } from '../log.ts';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import { round1 } from '../record.ts';

type Ticks = { idle: number; total: number };

function readTicks(): Ticks {
  if (process.platform === 'linux') {
    try {
      const line = readFileSync('/proc/stat', 'utf8').split('\n')[0];
      const parts = line.trim().split(/\s+/).slice(1).map(Number);
      const idle = (parts[3] ?? 0) + (parts[4] ?? 0);
      const total = parts.slice(0, 8).reduce((sum, n) => sum + (Number.isFinite(n) ? n : 0), 0);
      return { idle, total };
    } catch (err) {
      debugLog('core/metrics/cpu', err);
      // fall through to os.cpus()
    }
  }
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

export class CpuMeter {
  private prev: Ticks;

  constructor() {
    this.prev = readTicks();
  }

  sample(): number {
    const cur = readTicks();
    const dTotal = cur.total - this.prev.total;
    const dIdle = cur.idle - this.prev.idle;
    this.prev = cur;
    if (dTotal <= 0) return 0;
    return round1(Math.max(0, Math.min(100, (1 - dIdle / dTotal) * 100)));
  }
}
