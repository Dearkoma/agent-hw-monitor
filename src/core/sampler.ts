import { debugLog } from './log.ts';
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCollectors } from './collectors.ts';
import type { Sample, SamplerMeta } from './record.ts';

export type SamplerOptions = {
  callDir: string;
  agentPid: number;
  intervalMs: number;
  stopFile: string;
  excludePids?: number[];
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForStop(stopFile: string, intervalMs: number): Promise<boolean> {
  const deadline = Date.now() + intervalMs;
  while (Date.now() < deadline) {
    if (existsSync(stopFile)) return true;
    await sleep(Math.min(50, Math.max(1, deadline - Date.now())));
  }
  return existsSync(stopFile);
}

export async function runSampler(opts: SamplerOptions): Promise<SamplerMeta> {
  mkdirSync(opts.callDir, { recursive: true });
  const samplesPath = join(opts.callDir, 'samples.jsonl');
  const metaPath = join(opts.callDir, 'meta.json');
  writeFileSync(samplesPath, '');
  const exclude = new Set<number>([process.pid, ...(opts.excludePids ?? [])]);
  const collectors = createCollectors(opts.agentPid, exclude);
  const startedAt = new Date().toISOString();
  let samples = 0;
  let peakRssBytes = 0;
  let peakMemory: SamplerMeta['peakMemory'];
  const startRssBytes = process.memoryUsage().rss;
  const available = new Set<string>();

  const record = (sample: Sample): void => {
    appendFileSync(samplesPath, JSON.stringify(sample) + '\n');
    samples += 1;
    const usage = process.memoryUsage();
    if (usage.rss > peakRssBytes) {
      peakRssBytes = usage.rss;
      peakMemory = {
        rss: usage.rss,
        heapTotal: usage.heapTotal,
        heapUsed: usage.heapUsed,
        external: usage.external,
        arrayBuffers: usage.arrayBuffers,
      };
    }
    if (sample.tree) available.add('processTree');
    if (sample.gpu) available.add('gpu');
    if (sample.disk) available.add('disk');
    if (sample.network) available.add('network');
    if (sample.temp) available.add('temperature');
  };

  try {
    while (true) {
      const tickStart = Date.now();
      const sample = await collectors.collect();
      // timestamp marks the start of the sampling tick so cadence stays at intervalMs even if a collector is slow
      sample.t = tickStart;
      record(sample);
      if (existsSync(opts.stopFile)) break;
      const remaining = Math.max(0, opts.intervalMs - (Date.now() - tickStart));
      if (await waitForStop(opts.stopFile, remaining)) break;
    }
  } finally {
    collectors.stop();
  }

  const allMetrics = ['gpu', 'disk', 'network', 'temperature', 'processTree'];
  const meta: SamplerMeta = {
    startedAt,
    endedAt: new Date().toISOString(),
    samples,
    peakRssBytes,
    ...(peakMemory ? { peakMemory } : {}),
    startRssBytes,
    unavailable: allMetrics.filter((name) => !available.has(name)).sort(),
  };
  // atomic replace so the post hook never reads a half-written meta.json
  const tmpPath = `${metaPath}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(meta, null, 2));
  renameSync(tmpPath, metaPath);
  return meta;
}

function cliPath(): string {
  return fileURLToPath(new URL('../cli/index.ts', import.meta.url));
}

export function spawnSampler(opts: SamplerOptions): number {
  mkdirSync(opts.callDir, { recursive: true });
  // smaller V8 young generation keeps the short-lived sampler under the 100MB RSS budget on macOS arm64
  const args = [
    '--max-semi-space-size=2',
    '--max-old-space-size=64',
    cliPath(),
    'sample',
    '--call-dir',
    opts.callDir,
    '--agent-pid',
    String(opts.agentPid),
    '--interval',
    String(opts.intervalMs),
    '--stop-file',
    opts.stopFile,
    '--exclude-pids',
    (opts.excludePids ?? []).join(','),
  ];
  const child = spawn(process.execPath, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
  return child.pid ?? 0;
}

export async function waitForMeta(callDir: string, timeoutMs: number): Promise<SamplerMeta | null> {
  const metaPath = join(callDir, 'meta.json');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(metaPath)) {
      try {
        return JSON.parse(readFileSync(metaPath, 'utf8')) as SamplerMeta;
      } catch (err) {
        debugLog('core/sampler', err);
        // file may still be mid-write; keep polling until the deadline
      }
    }
    await sleep(50);
  }
  return null;
}
