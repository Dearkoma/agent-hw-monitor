import { debugLog } from '../log.ts';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import type { NetworkMetrics } from '../record.ts';
import type { WinPerfLatest } from './win-perf.ts';

const execFileAsync = promisify(execFile);

export function parseProcNetDev(text: string): { rxBytes: number; txBytes: number } {
  let rxBytes = 0;
  let txBytes = 0;
  for (const line of text.split('\n').slice(2)) {
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const iface = line.slice(0, idx).trim();
    if (!iface || iface === 'lo') continue;
    const fields = line.slice(idx + 1).trim().split(/\s+/);
    rxBytes += Number(fields[0]) || 0;
    txBytes += Number(fields[8]) || 0;
  }
  return { rxBytes, txBytes };
}

export function parseNetstatIb(text: string): { rxBytes: number; txBytes: number } {
  let rxBytes = 0;
  let txBytes = 0;
  const seen = new Set<string>();
  for (const line of text.split('\n')) {
    const fields = line.trim().split(/\s+/);
    if (fields.length < 10) continue;
    const iface = fields[0];
    if (!iface || iface === 'Name' || iface === 'lo0' || seen.has(iface)) continue;
    const ib = Number(fields[6]);
    const ob = Number(fields[9]);
    if (!Number.isFinite(ib) || !Number.isFinite(ob)) continue;
    seen.add(iface);
    rxBytes += ib;
    txBytes += ob;
  }
  return { rxBytes, txBytes };
}

type Counter = { value: number; at: number };

function rate(prev: Counter | null, value: number, now: number): { rate: number; next: Counter } {
  if (!prev) return { rate: 0, next: { value, at: now } };
  const elapsed = Math.max(1, now - prev.at) / 1000;
  return { rate: Math.max(0, (value - prev.value) / elapsed), next: { value, at: now } };
}

export function createNetworkMeter(winLatest: () => WinPerfLatest | null = () => null) {
  let prev: { rx: Counter; tx: Counter } | null = null;

  return {
    async collect(now: number = Date.now()): Promise<NetworkMetrics | null> {
      try {
        if (process.platform === 'linux') {
          const cur = parseProcNetDev(readFileSync('/proc/net/dev', 'utf8'));
          const rx = rate(prev?.rx ?? null, cur.rxBytes, now);
          const tx = rate(prev?.tx ?? null, cur.txBytes, now);
          prev = { rx: rx.next, tx: tx.next };
          return { rxBytesPerSec: Math.round(rx.rate), txBytesPerSec: Math.round(tx.rate) };
        }
        if (process.platform === 'darwin') {
          const { stdout } = await execFileAsync('netstat', ['-ibn'], { timeout: 2500, maxBuffer: 256 * 1024 });
          const cur = parseNetstatIb(stdout);
          const rx = rate(prev?.rx ?? null, cur.rxBytes, now);
          const tx = rate(prev?.tx ?? null, cur.txBytes, now);
          prev = { rx: rx.next, tx: tx.next };
          return { rxBytesPerSec: Math.round(rx.rate), txBytesPerSec: Math.round(tx.rate) };
        }
        if (process.platform === 'win32') {
          const latest = winLatest();
          if (!latest || (latest.netRx == null && latest.netTx == null)) return null;
          return {
            rxBytesPerSec: latest.netRx != null ? Math.round(latest.netRx) : null,
            txBytesPerSec: latest.netTx != null ? Math.round(latest.netTx) : null,
          };
        }
        return null;
      } catch (err) {
        debugLog('core/metrics/network', err);
        return null;
      }
    },
  };
}

export async function collectNetwork(): Promise<NetworkMetrics | null> {
  return createNetworkMeter().collect();
}
