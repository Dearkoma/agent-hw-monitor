import { execFile } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { debugLog } from '../log.ts';
import { numOrNull, type GpuMetrics } from '../record.ts';

const execFileAsync = promisify(execFile);

type RawController = {
  vendor?: unknown;
  model?: unknown;
  name?: unknown;
  vram?: unknown;
  utilizationGpu?: unknown;
  memoryUsed?: unknown;
  memoryTotal?: unknown;
};

export function normalizeGraphics(controllers: RawController[] | null | undefined): GpuMetrics | null {
  if (!Array.isArray(controllers)) return null;
  const real = controllers.filter(
    (c) => c && (c.utilizationGpu != null || c.memoryUsed != null || c.memoryTotal != null),
  );
  if (real.length === 0) return null;
  const c = real[0];
  const vram = typeof c.vram === 'number' && c.vram > 0 ? c.vram : null;
  return {
    vendor: String(c.vendor ?? 'unknown'),
    model: String(c.model ?? c.name ?? 'unknown'),
    utilPct: numOrNull(c.utilizationGpu),
    memUsedMb: numOrNull(c.memoryUsed),
    memTotalMb: numOrNull(c.memoryTotal ?? vram),
  };
}

function parseNum(text: string | undefined): number | null {
  if (text == null) return null;
  const cleaned = text.trim();
  if (!cleaned || /n\/a/i.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export function parseNvidiaSmi(text: string): GpuMetrics | null {
  const line = text.split('\n').map((l) => l.trim()).find((l) => l.length > 0);
  if (!line) return null;
  const [model, util, used, total] = line.split(',').map((s) => s.trim());
  if (!model) return null;
  return {
    vendor: 'NVIDIA',
    model,
    utilPct: parseNum(util),
    memUsedMb: parseNum(used),
    memTotalMb: parseNum(total),
  };
}

function parseCapacityMb(text: string | undefined): number | null {
  if (!text) return null;
  const m = text.match(/([\d.]+)\s*(GB|MB|TB)/i);
  if (!m) return null;
  const value = Number(m[1]);
  const unit = m[2].toUpperCase();
  if (unit === 'TB') return Math.round(value * 1024 * 1024);
  if (unit === 'GB') return Math.round(value * 1024);
  return Math.round(value);
}

export function parseSystemProfilerGpu(text: string): GpuMetrics | null {
  try {
    const data = JSON.parse(text) as { SPDisplaysDataType?: Array<Record<string, unknown>> };
    const gpu = data.SPDisplaysDataType?.[0];
    if (!gpu) return null;
    const model = String(gpu.sppci_model ?? gpu._name ?? gpu.spdisplays_chipset_model ?? '').trim();
    if (!model) return null;
    const total =
      parseCapacityMb(typeof gpu.spdisplays_vram === 'string' ? gpu.spdisplays_vram : undefined) ??
      parseCapacityMb(typeof gpu.spdisplays_vram_shared === 'string' ? gpu.spdisplays_vram_shared : undefined);
    const lower = model.toLowerCase();
    const vendor = lower.includes('radeon') || lower.includes('amd')
      ? 'AMD'
      : lower.includes('intel')
        ? 'Intel'
        : 'Apple';
    return { vendor, model, utilPct: null, memUsedMb: null, memTotalMb: total };
  } catch (err) {
    debugLog('core/metrics/gpu', err);
    return null;
  }
}

function readNumberFile(path: string): number | null {
  try {
    return numOrNull(Number(readFileSync(path, 'utf8').trim()));
  } catch (err) {
    debugLog('core/metrics/gpu', err);
    return null;
  }
}

/** AMD/NVIDIA GPU on Linux from sysfs (no external tools or heavy modules). */
export function readLinuxSysfsGpu(root = '/sys/class/drm'): GpuMetrics | null {
  let cards: string[];
  try {
    cards = readdirSync(root).filter((name) => /^card\d+$/.test(name));
  } catch (err) {
    debugLog('core/metrics/gpu', err);
    return null;
  }
  for (const card of cards) {
    const base = `${root}/${card}/device`;
    let vendorId = '';
    try {
      vendorId = readFileSync(`${base}/vendor`, 'utf8').trim().toLowerCase();
    } catch (err) {
      debugLog('core/metrics/gpu', err);
      continue;
    }
    if (vendorId !== '0x1002' && vendorId !== '0x10de') continue;
    const vendor = vendorId === '0x1002' ? 'AMD' : 'NVIDIA';
    let label = vendor;
    try {
      const uevent = readFileSync(`${base}/uevent`, 'utf8');
      const pci = uevent.match(/^PCI_ID=([0-9A-Fa-f:]+)/m);
      if (pci) label = `${vendor} GPU (${pci[1]})`;
    } catch (err) {
      debugLog('core/metrics/gpu', err);
    }
    const utilPct = readNumberFile(`${base}/gpu_busy_percent`);
    const totalBytes = readNumberFile(`${base}/mem_info_vram_total`);
    const usedBytes = readNumberFile(`${base}/mem_info_vram_used`);
    const toMb = (bytes: number | null): number | null => (bytes == null ? null : Math.round(bytes / 1024 / 1024));
    return { vendor, model: label, utilPct, memUsedMb: toMb(usedBytes), memTotalMb: toMb(totalBytes) };
  }
  return null;
}

export function createGpuMeter() {
  let cached: GpuMetrics | null = null;
  let cachedAt = 0;
  let ttlMs = 2000;

  async function probe(): Promise<GpuMetrics | null> {
    try {
      const { stdout } = await execFileAsync(
        'nvidia-smi',
        ['--query-gpu=name,utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'],
        { timeout: 1500, windowsHide: true, maxBuffer: 64 * 1024 },
      );
      return parseNvidiaSmi(stdout);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') return null;
    }
    if (process.platform === 'linux') return readLinuxSysfsGpu();
    if (process.platform === 'darwin') {
      ttlMs = 60_000;
      try {
        const { stdout } = await execFileAsync('system_profiler', ['SPDisplaysDataType', '-json'], {
          timeout: 5000,
          maxBuffer: 512 * 1024,
        });
        return parseSystemProfilerGpu(stdout);
      } catch (err) {
        debugLog('core/metrics/gpu', err);
        return null;
      }
    }
    return null;
  }

  return {
    async collect(now: number = Date.now()): Promise<GpuMetrics | null> {
      if (cachedAt > 0 && now - cachedAt < ttlMs) return cached;
      const value = await probe();
      cached = value;
      cachedAt = now;
      return value;
    },
  };
}

export async function collectGpu(): Promise<GpuMetrics | null> {
  return createGpuMeter().collect();
}
