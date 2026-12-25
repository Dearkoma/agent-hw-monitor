import { debugLog } from '../log.ts';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import { promisify } from 'node:util';
import { numOrNull, type SystemMetrics } from '../record.ts';
import { CpuMeter } from './cpu.ts';

const execFileAsync = promisify(execFile);

export type SystemDeps = { pagingPct?: () => number | null };

export function parseMeminfo(text: string): { totalKb: number; availKb: number; swapTotalKb: number; swapFreeKb: number } | null {
  const get = (key: string): number | null => {
    const m = text.match(new RegExp(`^${key}:\\s+(\\d+)`, 'm'));
    return m ? Number(m[1]) : null;
  };
  const total = get('MemTotal');
  const avail = get('MemAvailable');
  const swapTotal = get('SwapTotal');
  const swapFree = get('SwapFree');
  if (total == null || avail == null || swapTotal == null || swapFree == null) return null;
  return { totalKb: total, availKb: avail, swapTotalKb: swapTotal, swapFreeKb: swapFree };
}

export function parseSwapusage(text: string): { usedBytes: number; totalBytes: number } | null {
  const total = text.match(/total\s*=\s*([\d.]+)([KMGTP]?)/i);
  const used = text.match(/used\s*=\s*([\d.]+)([KMGTP]?)/i);
  if (!total || !used) return null;
  const unit: Record<string, number> = { '': 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4, P: 1024 ** 5 };
  const toBytes = (value: string, suffix: string): number => Number(value) * (unit[suffix.toUpperCase()] ?? 1);
  return { usedBytes: toBytes(used[1], used[2]), totalBytes: toBytes(total[1], total[2]) };
}

export function createSystemMeter(deps: SystemDeps = {}) {
  const cpu = new CpuMeter();
  return {
    async collect(): Promise<SystemMetrics> {
      const cpuPct = cpu.sample();
      const memTotalBytes = os.totalmem();
      const memFreeBytes = os.freemem();
      let memUsedBytes = memTotalBytes - memFreeBytes;
      let swapUsedBytes: number | null = null;
      let swapTotalBytes: number | null = null;

      if (process.platform === 'linux') {
        try {
          const info = parseMeminfo(readFileSync('/proc/meminfo', 'utf8'));
          if (info) {
            memUsedBytes = (info.totalKb - info.availKb) * 1024;
            swapTotalBytes = info.swapTotalKb * 1024;
            swapUsedBytes = (info.swapTotalKb - info.swapFreeKb) * 1024;
          }
        } catch (err) {
          debugLog('core/metrics/system', err);
          // keep os fallbacks
        }
      } else if (process.platform === 'darwin') {
        try {
          const { stdout } = await execFileAsync('sysctl', ['-n', 'vm.swapusage'], {
            timeout: 1500,
            maxBuffer: 64 * 1024,
          });
          const swap = parseSwapusage(stdout);
          if (swap) {
            swapUsedBytes = swap.usedBytes;
            swapTotalBytes = swap.totalBytes;
          }
        } catch (err) {
          debugLog('core/metrics/system', err);
          // swap stays unavailable
        }
      } else if (process.platform === 'win32') {
        try {
          const { winMemory } = await import('./win32.ts');
          const mem = winMemory();
          swapTotalBytes = Math.max(0, mem.totalPageFile - mem.totalPhys);
          const pct = numOrNull(deps.pagingPct?.());
          swapUsedBytes = pct != null && swapTotalBytes != null ? Math.round((pct / 100) * swapTotalBytes) : null;
        } catch (err) {
          debugLog('core/metrics/system', err);
          // swap stays unavailable
        }
      }

      return {
        cpuPct,
        memUsedBytes,
        memTotalBytes,
        swapUsedBytes,
        swapTotalBytes,
      };
    },
  };
}

export async function collectSystem(): Promise<SystemMetrics> {
  return createSystemMeter().collect();
}
