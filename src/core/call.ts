import { debugLog } from './log.ts';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { captureBeforeChanges, finalizeChanges } from './changes/index.ts';
import { truncateOutput } from './changes/output.ts';
import { loadConfig, type Config } from './config.ts';
import {
  projectHash,
  type CallRecord,
  type CallSummary,
  type ChangeSet,
  type OutputRecord,
  type Sample,
  type SamplerMeta,
} from './record.ts';
import { spawnSampler, waitForMeta } from './sampler.ts';
import {
  callsRoot,
  cleanupExpired,
  pendingDir,
  projectDir,
  readChanges,
  sessionDir,
  writeJson,
} from './store.ts';

export type StartCallInput = {
  platform: string;
  sessionId: string;
  toolUseId: string;
  toolName: string;
  cwd: string;
  command?: string;
  readOnly?: boolean;
  agentPid: number;
  excludePids?: number[];
  config?: Config;
};

export type StartCallResult = {
  callId: string;
  callDir: string;
  samplerPid: number;
};

export type FinishCallInput = {
  platform: string;
  sessionId: string;
  toolUseId: string;
  output?: { text: string; exitCode?: number | null };
  config?: Config;
};

type PendingMarker = {
  callDir: string;
  callId: string;
  platform: string;
  sessionId: string;
  toolUseId: string;
  samplerPid: number;
  startedAt: string;
};

function pendingKey(platform: string, sessionId: string, toolUseId: string): string {
  return createHash('sha1').update(`${platform}|${sessionId}|${toolUseId}`).digest('hex');
}

function pendingPath(dataDir: string, platform: string, sessionId: string, toolUseId: string): string {
  return join(pendingDir(dataDir), `${pendingKey(platform, sessionId, toolUseId)}.json`);
}

export function newCallId(now: number = Date.now()): string {
  return `${new Date(now).toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${randomBytes(3).toString('hex')}`;
}

export async function startCall(input: StartCallInput): Promise<StartCallResult> {
  const config = input.config ?? loadConfig();
  const cwd = resolve(input.cwd);
  const projHash = projectHash(cwd);
  const callId = newCallId();
  const dir = join(callsRoot(config.dataDir, projHash, input.sessionId), callId);
  mkdirSync(dir, { recursive: true });

  const startedAt = new Date().toISOString();
  writeJson(join(projectDir(config.dataDir, projHash), 'active.json'), {
    callDir: dir,
    callId,
    startedAt,
    platform: input.platform,
  });
  writeJson(join(dir, 'call.json'), {
    id: callId,
    platform: input.platform,
    sessionId: input.sessionId,
    toolUseId: input.toolUseId,
    toolName: input.toolName,
    cwd,
    projectHash: projHash,
    startedAt,
    agentPid: input.agentPid,
    command: input.command,
    status: 'running',
  });

  if (!input.readOnly) {
    await captureBeforeSafe(cwd, dir, config);
  }

  const stopFile = join(dir, 'stop');
  const samplerPid = spawnSampler({
    callDir: dir,
    agentPid: input.agentPid,
    intervalMs: config.sampleIntervalMs,
    stopFile,
    excludePids: input.excludePids ?? [],
  });

  const marker: PendingMarker = {
    callDir: dir,
    callId,
    platform: input.platform,
    sessionId: input.sessionId,
    toolUseId: input.toolUseId,
    samplerPid,
    startedAt,
  };
  mkdirSync(pendingDir(config.dataDir), { recursive: true });
  writeJson(pendingPath(config.dataDir, input.platform, input.sessionId, input.toolUseId), marker);
  return { callId, callDir: dir, samplerPid };
}

async function captureBeforeSafe(cwd: string, dir: string, config: Config): Promise<void> {
  try {
    await captureBeforeChanges(cwd, dir, config);
  } catch (err) {
    writeJson(join(dir, 'before-error.json'), { error: String(err) });
  }
}

function readMarker(dataDir: string, platform: string, sessionId: string, toolUseId: string): PendingMarker | null {
  const p = pendingPath(dataDir, platform, sessionId, toolUseId);
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, 'utf8')) as PendingMarker;
  } catch (err) {
    debugLog('core/call', err);
    return null;
  }
}

function readSamples(dir: string): Sample[] {
  const p = join(dir, 'samples.jsonl');
  if (!existsSync(p)) return [];
  const out: Sample[] = [];
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as Sample);
    } catch (err) {
      debugLog('core/call', err);
      // skip malformed line
    }
  }
  return out;
}

export function summarizeSamples(samples: Sample[]): CallSummary {
  const max = (values: Array<number | null | undefined>): number | null => {
    let best: number | null = null;
    for (const v of values) {
      if (v == null || !Number.isFinite(v)) continue;
      if (best == null || v > best) best = v;
    }
    return best;
  };
  return {
    peakCpuSystemPct: max(samples.map((s) => s.system.cpuPct)),
    peakMemUsedBytes: max(samples.map((s) => s.system.memUsedBytes)) ?? 0,
    peakTreeCpuPct: max(samples.map((s) => s.tree?.cpuPct ?? null)),
    peakTreeMemBytes: max(samples.map((s) => s.tree?.memRssBytes ?? null)),
    peakGpuUtilPct: max(samples.map((s) => s.gpu?.utilPct ?? null)),
    peakGpuMemUsedMb: max(samples.map((s) => s.gpu?.memUsedMb ?? null)),
    peakTempC: max(samples.map((s) => s.temp?.cpuC ?? null)),
  };
}

export async function finishCall(input: FinishCallInput): Promise<CallRecord | null> {
  const config = input.config ?? loadConfig();
  const marker = readMarker(config.dataDir, input.platform, input.sessionId, input.toolUseId);
  if (!marker) return null;
  const dir = marker.callDir;

  const stopFile = join(dir, 'stop');
  writeFileSync(stopFile, '');
  let meta: SamplerMeta | null = await waitForMeta(dir, 3000);
  if (!meta) {
    try {
      if (marker.samplerPid > 0) process.kill(marker.samplerPid);
    } catch (err) {
      debugLog('core/call', err);
      // sampler already gone
    }
    meta = await waitForMeta(dir, 1000);
    if (!meta) {
      const samples = readSamples(dir);
      meta = {
        startedAt: marker.startedAt,
        endedAt: new Date().toISOString(),
        samples: samples.length,
        peakRssBytes: 0,
        unavailable: [],
        error: 'sampler did not finish in time',
      };
    }
  }

  let changes: ChangeSet;
  try {
    changes = await finalizeChanges(dir, config);
  } catch (err) {
    changes = { mode: 'none', root: '', files: [], truncated: false };
    writeJson(join(dir, 'changes-error.json'), { error: String(err) });
  }

  const samples = readSamples(dir);
  const summary = summarizeSamples(samples);
  const endedAt = new Date().toISOString();
  const startedMs = Date.parse(marker.startedAt);
  const callMeta = readCallMeta(dir);

  let output: OutputRecord | undefined;
  if (input.output) {
    output = truncateOutput(input.output.text, config.maxOutputBytes, callMeta.command, input.output.exitCode);
    writeFileSync(join(dir, 'output.txt'), output.text);
  }

  const record: CallRecord = {
    id: marker.callId,
    platform: input.platform,
    sessionId: input.sessionId,
    toolUseId: input.toolUseId,
    toolName: callMeta.toolName ?? '',
    cwd: callMeta.cwd ?? '',
    projectHash: callMeta.projectHash ?? '',
    startedAt: marker.startedAt,
    endedAt,
    durationMs: Math.max(0, Date.now() - startedMs),
    ...(callMeta.command ? { command: callMeta.command } : {}),
    ...(output ? { output } : {}),
    changes,
    samples,
    summary,
    sampler: meta,
    unavailable: meta.unavailable,
  };

  writeJson(join(dir, 'record.json'), record);
  rmSync(pendingPath(config.dataDir, input.platform, input.sessionId, input.toolUseId), { force: true });
  cleanupExpired(config.dataDir, config.retentionDays);
  updateLastChange(config.dataDir, record.projectHash, changes);
  markActiveEnded(config.dataDir, record.projectHash, marker.callId, endedAt);
  return record;
}

function readCallMeta(dir: string): Partial<CallRecord> {
  const callJsonPath = join(dir, 'call.json');
  if (!existsSync(callJsonPath)) return {};
  try {
    return JSON.parse(readFileSync(callJsonPath, 'utf8')) as Partial<CallRecord>;
  } catch (err) {
    debugLog('core/call', err);
    return {};
  }
}

function updateLastChange(dataDir: string, projHash: string, changes: ChangeSet): void {
  try {
    const projDir = projectDir(dataDir, projHash);
    mkdirSync(projDir, { recursive: true });
    const files = changes.files;
    const additions = files.reduce((sum, f) => sum + f.additions, 0);
    const deletions = files.reduce((sum, f) => sum + f.deletions, 0);
    const text =
      files.length === 0
        ? 'no changes'
        : `Δ ${files.length} file${files.length === 1 ? '' : 's'} +${additions} -${deletions}`;
    writeFileSync(join(projDir, 'last-change.txt'), text);
  } catch (err) {
    debugLog('core/call', err);
    // statusline summary is best effort
  }
}

function markActiveEnded(dataDir: string, projHash: string, callId: string, endedAt: string): void {
  try {
    const activePath = join(projectDir(dataDir, projHash), 'active.json');
    if (!existsSync(activePath)) return;
    const active = JSON.parse(readFileSync(activePath, 'utf8')) as Record<string, unknown>;
    if (active.callId !== callId) return;
    writeJson(activePath, { ...active, endedAt });
  } catch (err) {
    debugLog('core/call', err);
    // active marker is best effort
  }
}
