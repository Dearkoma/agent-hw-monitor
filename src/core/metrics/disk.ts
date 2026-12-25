import { debugLog } from '../log.ts';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import type { DiskMetrics } from '../record.ts';
import type { WinPerfLatest } from './win-perf.ts';

const execFileAsync = promisify(execFile);

export function parseDiskstats(text: string): { readSectors: number; writeSectors: number } {
  let readSectors = 0;
  let writeSectors = 0;
  for (const line of text.split('\n')) {
    const f = line.trim().split(/\s+/);
    if (f.length < 14) continue;
    const name = f[2];
    if (!/^(sd[a-z]+|vd[a-z]+|xvd[a-z]+|hd[a-z]+|nvme\d+n\d+)$/.test(name)) continue;
    readSectors += Number(f[5]) || 0;
    writeSectors += Number(f[9]) || 0;
  }
  return { readSectors, writeSectors };
}

export function parseIoregBytes(text: string): { readBytes: number; writeBytes: number } {
  let readBytes = 0;
  let writeBytes = 0;
  for (const m of text.matchAll(/"?Bytes \(Read\)"?\s*=\s*(\d+)/g)) readBytes += Number(m[1]);
  for (const m of text.matchAll(/"?Bytes \(Write\)"?\s*=\s*(\d+)/g)) writeBytes += Number(m[1]);
  return { readBytes, writeBytes };
}

type Counter = { value: number; at: number };

function rate(prev: Counter | null, value: number, now: number, scale: number): { rate: number; next: Counter } {
  if (!prev) return { rate: 0, next: { value, at: now } };
  const elapsed = Math.max(1, now - prev.at) / 1000;
  const rateValue = Math.max(0, ((value - prev.value) * scale) / elapsed);
  return { rate: rateValue, next: { value, at: now } };
}

export function createDiskMeter(winLatest: () => WinPerfLatest | null = () => null) {
  let prev: { read: Counter; write: Counter } | null = null;

  return {
    async collect(now: number = Date.now()): Promise<DiskMetrics | null> {
      try {
        if (process.platform === 'linux') {
          const cur = parseDiskstats(readFileSync('/proc/diskstats', 'utf8'));
          const read = rate(prev?.read ?? null, cur.readSectors, now, 512);
          const write = rate(prev?.write ?? null, cur.writeSectors, now, 512);
          prev = { read: read.next, write: write.next };
          return { readBytesPerSec: Math.round(read.rate), writeBytesPerSec: Math.round(write.rate) };
        }
        if (process.platform === 'darwin') {
          // -d 1 + capped maxBuffer keep ioreg's recursive registry dump from ballooning sampler RSS
          const { stdout } = await execFileAsync(
            'ioreg',
            ['-c', 'IOBlockStorageDriver', '-r', '-d', '1', '-w', '0', '-k', 'Statistics'],
            { timeout: 2500, maxBuffer: 256 * 1024 },
          );
          const cur = parseIoregBytes(stdout);
          const read = rate(prev?.read ?? null, cur.readBytes, now, 1);
          const write = rate(prev?.write ?? null, cur.writeBytes, now, 1);
          prev = { read: read.next, write: write.next };
          return { readBytesPerSec: Math.round(read.rate), writeBytesPerSec: Math.round(write.rate) };
        }
        if (process.platform === 'win32') {
          const latest = winLatest();
          if (!latest || (latest.diskRead == null && latest.diskWrite == null)) return null;
          return {
            readBytesPerSec: latest.diskRead != null ? Math.round(latest.diskRead) : null,
            writeBytesPerSec: latest.diskWrite != null ? Math.round(latest.diskWrite) : null,
          };
        }
        return null;
      } catch (err) {
        debugLog('core/metrics/disk', err);
        return null;
      }
    },
  };
}

export async function collectDisk(): Promise<DiskMetrics | null> {
  return createDiskMeter().collect();
}
