import { debugLog } from '../log.ts';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TemperatureMetrics } from '../record.ts';

function readMillidegrees(path: string): number | null {
  try {
    const raw = Number(readFileSync(path, 'utf8').trim());
    if (!Number.isFinite(raw) || raw <= 0 || raw > 150_000) return null;
    return raw / 1000;
  } catch (err) {
    debugLog('core/metrics/temperature', err);
    return null;
  }
}

function readLinuxTemperature(): number | null {
  const values: number[] = [];
  try {
    for (const zone of readdirSync('/sys/class/thermal')) {
      if (!zone.startsWith('thermal_zone')) continue;
      const t = readMillidegrees(join('/sys/class/thermal', zone, 'temp'));
      if (t != null) values.push(t);
    }
  } catch (err) {
    debugLog('core/metrics/temperature', err);
    // no thermal zones
  }
  try {
    for (const hw of readdirSync('/sys/class/hwmon')) {
      for (const name of ['temp1_input', 'temp2_input']) {
        const t = readMillidegrees(join('/sys/class/hwmon', hw, name));
        if (t != null) values.push(t);
      }
    }
  } catch (err) {
    debugLog('core/metrics/temperature', err);
    // no hwmon
  }
  return values.length > 0 ? Math.max(...values) : null;
}

export function createTemperatureMeter() {
  return {
    async collect(): Promise<TemperatureMetrics | null> {
      if (process.platform !== 'linux') return null;
      const cpuC = readLinuxTemperature();
      return cpuC != null ? { cpuC } : null;
    },
  };
}

export async function collectTemperature(): Promise<TemperatureMetrics | null> {
  return createTemperatureMeter().collect();
}
