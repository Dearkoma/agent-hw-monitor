#!/usr/bin/env node
// Command modules are imported lazily so the short-lived sampler process does not load adapters, installer or report code.
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import type { PlatformId } from '../adapters/types.ts';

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

async function cmdSample(flags: Record<string, string>): Promise<void> {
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
  const { runSampler } = await import('../core/sampler.ts');
  await runSampler({ callDir, agentPid, intervalMs, stopFile, excludePids });
}

async function cmdReport(flags: Record<string, string>): Promise<void> {
  const [{ loadConfig }, { renderCallDetail, renderCallList }, { findCall, latestCall, listCalls, readChanges }] =
    await Promise.all([import('../core/config.ts'), import('../core/render/report.ts'), import('../core/store.ts')]);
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
  const [{ PLATFORM_IDS }, { runHook }] = await Promise.all([
    import('../adapters/types.ts'),
    import('../adapters/shared/hooks.ts'),
  ]);
  const platform = flags['platform'];
  if (!platform || !(PLATFORM_IDS as readonly string[]).includes(platform)) {
    process.stderr.write(`unknown platform: ${platform ?? ''}\n`);
    return;
  }
  const agentPid = flags['agent-pid'] ? Number(flags['agent-pid']) : undefined;
  try {
    await runHook(phase, platform as PlatformId, { agentPid, dataDir: flags['data-dir'] });
  } catch (err) {
    // never block the agent because of a monitoring failure
    process.stderr.write(`agent-hw-monitor hook ${phase} failed: ${String(err)}\n`);
  }
}

async function cmdStatusline(flags: Record<string, string>): Promise<void> {
  let cwd = process.cwd();
  const [{ loadConfig }, { readStdin }, { renderStatusline }] = await Promise.all([
    import('../core/config.ts'),
    import('../adapters/shared/hooks.ts'),
    import('../core/render/statusline.ts'),
  ]);
  try {
    const raw = await readStdin();
    if (raw.trim()) {
      const payload = JSON.parse(raw) as Record<string, unknown>;
      const workspace = (payload.workspace as Record<string, unknown> | undefined) ?? {};
      const candidate = payload.cwd ?? workspace.current_dir ?? workspace.project_dir;
      if (typeof candidate === 'string' && candidate.length > 0) cwd = candidate;
    }
  } catch (err) {
    process.stderr.write(`agent-hw-monitor statusline: ignoring stdin (${String(err)})\n`);
  }
  const config = loadConfig(flags['data-dir']);
  const line = renderStatusline(config.dataDir, cwd);
  if (line) process.stdout.write(`${line}\n`);
}

async function cmdInstall(flags: Record<string, string>): Promise<void> {
  const [{ adapterRegistry }, { installPlatforms, makeCliCommands, selectPlatforms }] = await Promise.all([
    import('../adapters/registry.ts'),
    import('../installer/index.ts'),
  ]);
  const home = flags['home'] ?? homedir();
  const cmd = makeCliCommands(process.execPath, fileURLToPath(import.meta.url));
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

async function cmdUninstall(flags: Record<string, string>): Promise<void> {
  const [{ adapterRegistry }, { selectPlatforms, uninstallPlatforms }] = await Promise.all([
    import('../adapters/registry.ts'),
    import('../installer/index.ts'),
  ]);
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

async function cmdPlatforms(): Promise<void> {
  const { adapterRegistry } = await import('../adapters/registry.ts');
  process.stdout.write(`${Object.keys(adapterRegistry).join('\n')}\n`);
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);
  if (command === 'sample') return cmdSample(flags);
  if (command === 'report') return cmdReport(flags);
  if (command === 'hook') return cmdHook(rest[0], flags);
  if (command === 'statusline') return cmdStatusline(flags);
  if (command === 'install') return cmdInstall(flags);
  if (command === 'uninstall') return cmdUninstall(flags);
  if (command === 'platforms') return cmdPlatforms();
  process.stdout.write('usage: agent-hw-monitor <sample|report|hook|statusline|install|uninstall|platforms> [options]\n');
  process.exitCode = command ? 1 : 0;
}

await main();
