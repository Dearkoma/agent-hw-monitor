import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export type SnapshotConfig = {
  maxFileSizeBytes: number;
  maxTotalBytes: number;
  exclude: string[];
};

export type Config = {
  dataDir: string;
  sampleIntervalMs: number;
  retentionDays: number;
  maxOutputBytes: number;
  snapshot: SnapshotConfig;
};

export const DEFAULT_EXCLUDE = [
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  'target',
  '.next',
  '.nuxt',
  '.cache',
  'coverage',
  '.venv',
  'venv',
  '__pycache__',
];

export function resolveDataDir(override?: string): string {
  return override ?? process.env.AGENT_HW_MONITOR_DIR ?? join(homedir(), '.agent-hw-monitor');
}

export function loadConfig(override?: string): Config {
  const dataDir = resolveDataDir(override);
  let file: Partial<Config> = {};
  const filePath = join(dataDir, 'config.json');
  if (existsSync(filePath)) {
    try {
      file = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<Config>;
    } catch (err) {
      process.stderr.write(`agent-hw-monitor: ignoring invalid config ${filePath}: ${String(err)}\n`);
    }
  }
  return {
    dataDir,
    sampleIntervalMs: positiveInt(file.sampleIntervalMs, 500),
    retentionDays: positiveNumber(file.retentionDays, 3),
    maxOutputBytes: positiveInt(file.maxOutputBytes, 64 * 1024),
    snapshot: {
      maxFileSizeBytes: positiveInt(file.snapshot?.maxFileSizeBytes, 2 * 1024 * 1024),
      maxTotalBytes: positiveInt(file.snapshot?.maxTotalBytes, 200 * 1024 * 1024),
      exclude: Array.isArray(file.snapshot?.exclude) ? file.snapshot.exclude.map(String) : [],
    },
  };
}

function positiveInt(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function positiveNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}
