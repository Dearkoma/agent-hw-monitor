#!/usr/bin/env node
import { debugLog } from '../core/log.ts';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { adapterRegistry } from '../adapters/registry.ts';
import { readStdin, runHook } from '../adapters/shared/hooks.ts';
import { PLATFORM_IDS, type PlatformId } from '../adapters/types.ts';
import { loadConfig } from '../core/config.ts';
import { renderCallDetail, renderCallList } from '../core/render/report.ts';
import { renderStatusline } from '../core/render/statusline.ts';
import { runSampler } from '../core/sampler.ts';
import { findCall, latestCall, listCalls, readChanges } from '../core/store.ts';
import { installPlatforms, makeCliCommands, selectPlatforms, uninstallPlatforms } from '../installer/index.ts';

function parseFlags(args: string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = 'true';
      }
    }
  }
  return flags;
}

function isPlatformId(value: string): value is PlatformId {
  return (PLATFORM_IDS as readonly string[]).includes(value);
}

function cmdSample(flags: Record<string, string>): Promise<void> | void {
  const callDir = flags['call-dir'];
  const stopFile = flags['stop-file'];
  const agentPid = Number(flags['agent-pid']);
  const intervalMs = Number(flags['interval'] ?? 500);
  if (!callDir || !stopFile || !Number.isFinite(agentPid) || agentPid <= 0) {
    process.stderr.write('sample requires --call-dir, --stop-file and a positive --agent-pid\n');
    process.exitCode = 1;
    return;
  }
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    process.stderr.write('sample --interval must be a positive number of milliseconds\n');
    process.exitCode = 1;
    return;
  }
  const excludePids = (flags['exclude-pids'] ?? '')
    .split(',')
    .map((s) => Number(s))
    .filter((n) => Number.isFinite(n) && n > 0);
  return runSampler({
    callDir,
    agentPid,
    intervalMs,
    stopFile,
    excludePids,
  }).then(() => undefined);
}

function cmdReport(flags: Record<string, string>): void {
  const config = loadConfig(flags['data-dir']);
  const dataDir = config.dataDir;

  if (flags['call'] || flags['last']) {
    const found = flags['call'] ? findCall(dataDir, flags['call']) : latestCall(dataDir);
    if (!found) {
      process.stdout.write(flags['call'] ? `No call matches "${flags['call']}".\n` : 'No calls recorded yet.\n');
      process.exitCode = 1;
      return;
    }
    const record = { ...found.record, changes: readChanges(found.dir) ?? found.record.changes };
    if (flags['json']) process.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
    else process.stdout.write(renderCallDetail(record));
    return;
  }

  const records = listCalls(dataDir, 20);
  if (flags['json']) process.stdout.write(`${JSON.stringify(records, null, 2)}\n`);
  else process.stdout.write(renderCallList(records));
}

async function cmdHook(phase: string, flags: Record<string, string>): Promise<void> {
  if (phase !== 'pre' && phase !== 'post') {
    process.stderr.write('usage: agent-hw-monitor hook <pre|post> --platform <id>\n');
    return;
  }
  const platform = flags['platform'];
  if (!platform || !isPlatformId(platform)) {
    process.stderr.write(`unknown platform: ${platform ?? ''}\n`);
    return;
  }
  const agentPid = flags['agent-pid'] ? Number(flags['agent-pid']) : undefined;
  try {
    await runHook(phase, platform, { agentPid, dataDir: flags['data-dir'] });
  } catch (err) {
    // never block the agent because of a monitoring failure
    process.stderr.write(`agent-hw-monitor hook ${phase} failed: ${String(err)}\n`);
  }
}

async function cmdStatusline(flags: Record<string, string>): Promise<void> {
  let cwd = process.cwd();
  try {
    const raw = await readStdin();
    if (raw.trim()) {
      const payload = JSON.parse(raw) as Record<string, unknown>;
      const workspace = (payload.workspace as Record<string, unknown> | undefined) ?? {};
      const candidate = payload.cwd ?? workspace.current_dir ?? workspace.project_dir;
      if (typeof candidate === 'string' && candidate.length > 0) cwd = candidate;
    }
  } catch (err) {
    debugLog('cli/index', err);
    // fall back to process.cwd()
  }
  const config = loadConfig(flags['data-dir']);
  const line = renderStatusline(config.dataDir, cwd);
  if (line) process.stdout.write(`${line}\n`);
}

function cmdInstall(flags: Record<string, string>): void {
  const home = flags['home'] ?? homedir();
  const cliPath = fileURLToPath(import.meta.url);
  const cmd = makeCliCommands(process.execPath, cliPath);
  let targets: PlatformId[];
  try {
    targets = selectPlatforms(adapterRegistry, flags['platform'] ?? 'all');
  } catch (err) {
    process.stderr.write(`${String(err instanceof Error ? err.message : err)}\n`);
    process.exitCode = 1;
    return;
  }
  let failed = 0;
  for (const id of targets) {
    try {
      const [r] = installPlatforms(adapterRegistry, id, home, cmd);
      process.stdout.write(`installed ${r.platform}: ${r.files.join(', ')}\n`);
    } catch (err) {
      // one platform failing (e.g. dsh not installed) must not stop the others
      failed += 1;
      process.stderr.write(`failed to install ${id}: ${String(err)}\n`);
    }
  }
  if (failed > 0) process.exitCode = 1;
}

function cmdUninstall(flags: Record<string, string>): void {
  const home = flags['home'] ?? homedir();
  let targets: PlatformId[];
  try {
    targets = selectPlatforms(adapterRegistry, flags['platform'] ?? 'all');
  } catch (err) {
    process.stderr.write(`${String(err instanceof Error ? err.message : err)}\n`);
    process.exitCode = 1;
    return;
  }
  let failed = 0;
  for (const id of targets) {
    try {
      const [r] = uninstallPlatforms(adapterRegistry, id, home);
      process.stdout.write(`uninstalled ${r.platform}: ${r.files.join(', ')}\n`);
    } catch (err) {
      failed += 1;
      process.stderr.write(`failed to uninstall ${id}: ${String(err)}\n`);
    }
  }
  if (failed > 0) process.exitCode = 1;
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);
  if (command === 'sample') {
    await cmdSample(flags);
    return;
  }
  if (command === 'report') {
    cmdReport(flags);
    return;
  }
  if (command === 'hook') {
    await cmdHook(rest[0], flags);
    return;
  }
  if (command === 'statusline') {
    await cmdStatusline(flags);
    return;
  }
  if (command === 'install') {
    cmdInstall(flags);
    return;
  }
  if (command === 'uninstall') {
    cmdUninstall(flags);
    return;
  }
  if (command === 'platforms') {
    process.stdout.write(`${Object.keys(adapterRegistry).join('\n')}\n`);
    return;
  }
  process.stdout.write('usage: agent-hw-monitor <sample|report|hook|statusline|install|uninstall|platforms> [options]\n');
  process.exitCode = command ? 1 : 0;
}

await main();
