import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { adapterRegistry } from '../../src/adapters/registry.ts';
import { handleHookPost, handleHookPre } from '../../src/adapters/shared/hooks.ts';
import type { PlatformId } from '../../src/adapters/types.ts';
import { loadConfig } from '../../src/core/config.ts';
import { listCalls } from '../../src/core/store.ts';
import { installPlatforms, makeCliCommands, uninstallPlatforms } from '../../src/installer/index.ts';

const cmd = makeCliCommands('node', '/opt/agent-hw-monitor/src/cli/index.ts');

function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

test('Codex adapter writes hooks.json and prompt with backup; uninstall restores', () => {
  const home = mkdtempSync(join(tmpdir(), 'ahm-codex-'));
  try {
    const hooksPath = join(home, '.codex', 'hooks.json');
    const promptPath = join(home, '.codex', 'prompts', 'hw-report.md');
    mkdirSync(join(home, '.codex'), { recursive: true });
    const original = JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo old' }] }] } }, null, 2);
    writeFileSync(hooksPath, original);
    installPlatforms(adapterRegistry, 'codex', home, cmd);
    installPlatforms(adapterRegistry, 'codex', home, cmd);
    const parsed = JSON.parse(readText(hooksPath)) as { hooks: Record<string, Array<{ hooks: Array<{ command: string }> }>> };
    assert.equal(parsed.hooks.PreToolUse.length, 2);
    assert.equal(parsed.hooks.PreToolUse[0].hooks[0].command, 'echo old');
    assert.match(parsed.hooks.PreToolUse[1].hooks[0].command, /hook pre --platform codex/);
    assert.match(parsed.hooks.PostToolUse[0].hooks[0].command, /hook post --platform codex/);
    assert.match(readText(promptPath), /report --last/);
    assert.equal(readText(`${hooksPath}.ahm-backup`), original);
    uninstallPlatforms(adapterRegistry, 'codex', home);
    assert.equal(readText(hooksPath), original);
    assert.equal(existsSync(promptPath), false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('Antigravity adapter writes named hooks and statusLine; uninstall restores', () => {
  const home = mkdtempSync(join(tmpdir(), 'ahm-agy-'));
  try {
    const hooksPath = join(home, '.gemini', 'config', 'hooks.json');
    const settingsPath = join(home, '.gemini', 'antigravity-cli', 'settings.json');
    mkdirSync(join(home, '.gemini', 'antigravity-cli'), { recursive: true });
    writeFileSync(settingsPath, JSON.stringify({ theme: 'dark' }));
    installPlatforms(adapterRegistry, 'antigravity', home, cmd);
    const hooks = JSON.parse(readText(hooksPath)) as Record<string, { PreToolUse: Array<{ hooks: Array<{ command: string }> }>; PostToolUse: Array<{ hooks: Array<{ command: string }> }> }>;
    assert.match(hooks['agent-hw-monitor'].PreToolUse[0].hooks[0].command, /hook pre --platform antigravity/);
    assert.match(hooks['agent-hw-monitor'].PostToolUse[0].hooks[0].command, /hook post --platform antigravity/);
    const settings = JSON.parse(readText(settingsPath)) as { theme: string; statusLine: { type: string; command: string } };
    assert.equal(settings.theme, 'dark');
    assert.equal(settings.statusLine.type, 'command');
    assert.match(settings.statusLine.command, /statusline --platform antigravity/);
    uninstallPlatforms(adapterRegistry, 'antigravity', home);
    assert.equal(existsSync(hooksPath), false);
    assert.equal(readText(settingsPath), JSON.stringify({ theme: 'dark' }));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('Kimi adapter appends hooks and status_line blocks with backup; uninstall restores', () => {
  const home = mkdtempSync(join(tmpdir(), 'ahm-kimi-'));
  try {
    const configPath = join(home, '.kimi-code', 'config.toml');
    const tuiPath = join(home, '.kimi-code', 'tui.toml');
    mkdirSync(join(home, '.kimi-code'), { recursive: true });
    const originalConfig = 'model = "kimi-k2"\n';
    writeFileSync(configPath, originalConfig);
    installPlatforms(adapterRegistry, 'kimi', home, cmd);
    installPlatforms(adapterRegistry, 'kimi', home, cmd);
    const config = readText(configPath);
    assert.match(config, /model = "kimi-k2"/);
    assert.match(config, /\[\[hooks\]\]/);
    assert.match(config, /event = "PreToolUse"/);
    assert.match(config, /hook pre --platform kimi/);
    assert.match(config, /hook post --platform kimi/);
    assert.equal(config.match(/event = "PreToolUse"/g)?.length, 1, 'installing twice must not duplicate hooks');
    const tui = readText(tuiPath);
    assert.match(tui, /\[status_line\]/);
    assert.match(tui, /statusline --platform kimi/);
    uninstallPlatforms(adapterRegistry, 'kimi', home);
    assert.equal(readText(configPath), originalConfig);
    assert.equal(existsSync(tuiPath), false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('Qwen adapter writes hooks, ui.statusLine and command toml; uninstall restores', () => {
  const home = mkdtempSync(join(tmpdir(), 'ahm-qwen-'));
  try {
    const settingsPath = join(home, '.qwen', 'settings.json');
    const commandPath = join(home, '.qwen', 'commands', 'hw-report.toml');
    mkdirSync(join(home, '.qwen'), { recursive: true });
    const original = JSON.stringify({ ui: { theme: 'dark' }, model: 'qwen' });
    writeFileSync(settingsPath, original);
    installPlatforms(adapterRegistry, 'qwen', home, cmd);
    installPlatforms(adapterRegistry, 'qwen', home, cmd);
    const parsed = JSON.parse(readText(settingsPath)) as {
      model: string;
      ui: { theme: string; statusLine: { type: string; command: string; refreshInterval: number } };
      hooks: { PreToolUse: unknown[]; PostToolUse: unknown[] };
    };
    assert.equal(parsed.model, 'qwen');
    assert.equal(parsed.ui.theme, 'dark');
    assert.equal(parsed.ui.statusLine.type, 'command');
    assert.match(parsed.ui.statusLine.command, /statusline --platform qwen/);
    assert.equal(parsed.ui.statusLine.refreshInterval, 1);
    assert.equal(parsed.hooks.PreToolUse.length, 1);
    assert.equal(parsed.hooks.PostToolUse.length, 1);
    const toml = readText(commandPath);
    assert.match(toml, /prompt = '''/);
    assert.match(toml, /report --last/);
    uninstallPlatforms(adapterRegistry, 'qwen', home);
    assert.equal(readText(settingsPath), original);
    assert.equal(existsSync(commandPath), false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('CodeBuddy adapter writes hooks, statusLine and command md; uninstall restores', () => {
  const home = mkdtempSync(join(tmpdir(), 'ahm-cb-'));
  try {
    const settingsPath = join(home, '.codebuddy', 'settings.json');
    const commandPath = join(home, '.codebuddy', 'commands', 'hw-report.md');
    installPlatforms(adapterRegistry, 'codebuddy', home, cmd);
    const parsed = JSON.parse(readText(settingsPath)) as {
      statusLine: { type: string; command: string };
      hooks: { PreToolUse: Array<{ hooks: Array<{ command: string }> }> };
    };
    assert.match(parsed.statusLine.command, /statusline --platform codebuddy/);
    assert.match(parsed.hooks.PreToolUse[0].hooks[0].command, /hook pre --platform codebuddy/);
    assert.match(readText(commandPath), /report --last/);
    uninstallPlatforms(adapterRegistry, 'codebuddy', home);
    assert.equal(existsSync(settingsPath), false);
    assert.equal(existsSync(commandPath), false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('Gemini adapter writes BeforeTool/AfterTool hooks and command toml, no statusLine; uninstall restores', () => {
  const home = mkdtempSync(join(tmpdir(), 'ahm-gem-'));
  try {
    const settingsPath = join(home, '.gemini', 'settings.json');
    const commandPath = join(home, '.gemini', 'commands', 'hw-report.toml');
    installPlatforms(adapterRegistry, 'gemini', home, cmd);
    installPlatforms(adapterRegistry, 'gemini', home, cmd);
    const parsed = JSON.parse(readText(settingsPath)) as {
      statusLine?: unknown;
      hooks: { BeforeTool: Array<{ hooks: Array<{ command: string }> }>; AfterTool: Array<{ hooks: Array<{ command: string }> }> };
    };
    assert.equal(parsed.statusLine, undefined);
    assert.equal(parsed.hooks.BeforeTool.length, 1);
    assert.equal(parsed.hooks.AfterTool.length, 1);
    assert.match(parsed.hooks.BeforeTool[0].hooks[0].command, /hook pre --platform gemini/);
    assert.match(parsed.hooks.AfterTool[0].hooks[0].command, /hook post --platform gemini/);
    const toml = readText(commandPath);
    assert.match(toml, /prompt = '''/);
    assert.match(toml, /report --last/);
    uninstallPlatforms(adapterRegistry, 'gemini', home);
    assert.equal(existsSync(settingsPath), false);
    assert.equal(existsSync(commandPath), false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('hooks without tool_use_id still correlate pre and post through the fallback key', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'ahm-noid-ws-'));
  const dataDir = mkdtempSync(join(tmpdir(), 'ahm-noid-data-'));
  try {
    const config = loadConfig(dataDir);
    await handleHookPre('kimi', { session_id: 'no-id-session', tool_name: 'Bash', cwd: ws, tool_input: { command: 'ls' } }, { agentPid: process.pid, config });
    const rec = await handleHookPost('kimi', { session_id: 'no-id-session', tool_name: 'Bash', tool_response: 'ok' }, { config });
    assert.ok(rec, 'post must find the pending marker created by pre');
    assert.equal(rec.toolName, 'Bash');
    assert.equal(rec.output?.text, 'ok');
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('shared hook handlers record calls for every hook platform from snake_case payloads', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'ahm-hooks-ws-'));
  const dataDir = mkdtempSync(join(tmpdir(), 'ahm-hooks-data-'));
  try {
    const config = loadConfig(dataDir);
    const platforms: PlatformId[] = ['codex', 'antigravity', 'kimi', 'qwen', 'codebuddy', 'gemini'];
    for (const platform of platforms) {
      const toolUseId = `${platform}-call-1`;
      const pre = {
        hook_event_name: 'PreToolUse',
        session_id: `session-${platform}`,
        cwd: ws,
        tool_name: 'Bash',
        tool_use_id: toolUseId,
        tool_input: { command: `run-${platform}` },
      };
      await handleHookPre(platform, pre, { agentPid: process.pid, config });
      await handleHookPost(
        platform,
        {
          hook_event_name: 'PostToolUse',
          session_id: `session-${platform}`,
          tool_name: 'Bash',
          tool_use_id: toolUseId,
          tool_response: { stdout: `out-${platform}`, exitCode: 0 },
        },
        { config },
      );
    }
    const records = listCalls(dataDir, 50);
    assert.equal(records.length, platforms.length);
    for (const platform of platforms) {
      const rec = records.find((r) => r.platform === platform);
      assert.ok(rec, `record for ${platform}`);
      assert.equal(rec.command, `run-${platform}`);
      assert.equal(rec.output?.text, `out-${platform}`);
      assert.equal(rec.toolName, 'Bash');
    }
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});
