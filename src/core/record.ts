import { createHash } from 'node:crypto';

export type SystemMetrics = {
  cpuPct: number;
  memUsedBytes: number;
  memTotalBytes: number;
  swapUsedBytes: number | null;
  swapTotalBytes: number | null;
};

export type TreeMetrics = {
  pids: number[];
  cpuPct: number;
  memRssBytes: number;
};

export type GpuMetrics = {
  vendor: string;
  model: string;
  utilPct: number | null;
  memUsedMb: number | null;
  memTotalMb: number | null;
};

export type DiskMetrics = {
  readBytesPerSec: number | null;
  writeBytesPerSec: number | null;
};

export type NetworkMetrics = {
  rxBytesPerSec: number | null;
  txBytesPerSec: number | null;
};

export type TemperatureMetrics = {
  cpuC: number | null;
};

export type Sample = {
  t: number;
  system: SystemMetrics;
  tree: TreeMetrics | null;
  gpu: GpuMetrics | null;
  disk: DiskMetrics | null;
  network: NetworkMetrics | null;
  temp: TemperatureMetrics | null;
};

export type ChangeStatus = 'added' | 'modified' | 'deleted';

export type ChangeFile = {
  path: string;
  status: ChangeStatus;
  additions: number;
  deletions: number;
  diff: string | null;
  diffUnavailableReason?: string;
  binary?: boolean;
};

export type ChangeSet = {
  mode: 'git' | 'snapshot' | 'none';
  root: string;
  files: ChangeFile[];
  truncated: boolean;
};

export type OutputRecord = {
  command?: string;
  text: string;
  truncated: boolean;
  originalBytes: number;
  exitCode?: number | null;
};

export type SamplerMemory = {
  rss: number;
  heapTotal: number;
  heapUsed: number;
  external: number;
  arrayBuffers: number;
};

export type SamplerMeta = {
  startedAt: string;
  endedAt: string;
  samples: number;
  peakRssBytes: number;
  peakMemory?: SamplerMemory;
  startRssBytes?: number;
  unavailable: string[];
  error?: string;
};

export type CallSummary = {
  peakCpuSystemPct: number | null;
  peakMemUsedBytes: number;
  peakTreeCpuPct: number | null;
  peakTreeMemBytes: number | null;
  peakGpuUtilPct: number | null;
  peakGpuMemUsedMb: number | null;
  peakTempC: number | null;
};

export type CallRecord = {
  id: string;
  platform: string;
  sessionId: string;
  toolUseId: string;
  toolName: string;
  cwd: string;
  projectHash: string;
  startedAt: string;
  endedAt: string;
  durationMs: number;
  command?: string;
  output?: OutputRecord;
  changes: ChangeSet;
  samples: Sample[];
  summary: CallSummary;
  sampler: SamplerMeta | null;
  unavailable: string[];
};

export function projectHash(dir: string): string {
  return createHash('sha256').update(dir).digest('hex').slice(0, 16);
}

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function numOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
