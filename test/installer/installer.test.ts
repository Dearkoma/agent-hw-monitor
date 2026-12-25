import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildClaudeSettings, claudeCodeAdapter } from '../../src/adapters/claude-code/index.ts';
import { adapterRegistry } from '../../src/adapters/registry.ts';
import { installPlatforms, makeCliCommands, uninstallPlatforms } from '../../src/installer/index.ts';

const cmd = makeCliCommands('node', '/opt/agent-hw-monitor/src/cli/index.ts');

test('Claude Code install writes hooks, statusLine and slash command with backup; uninstall restores bytes', () => {
  const home = mkdtempSync(join(tmpdir(), 'ahm-home-'));
  try {
    const settingsPath = join(home, '.claude', 'settings.json');
    const commandPath = join(home, '.claude', 'commands', 'hw-report.md');
    mkdirSync(join(home, '.claude'), { recursive: true });
    const original = JSON.stringify(
      {
        theme: 'dark',
        hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo existing' }] }] },
      },
      null,
      2,
    );
    writeFileSync(settingsPath, original);

    const reports = installPlatforms(adapterRegistry, 'claude-code', home, cmd);
    assert.equal(reports.length, 1);
    assert.deepEqual(reports[0].files, [settingsPath, commandPath]);

    const installed = JSON.parse(readFileSync(settingsPath, 'utf8')) as {
      theme: string;
      hooks: { PreToolUse: Array<{ hooks: Array<{ command: string }> }>; PostToolUse: Array<{ hooks: Array<{ command: string }> }> };
      statusLine: { type: string; command: string; refreshInterval: number };
    };
    assert.equal(installed.theme, 'dark');
    assert.equal(installed.hooks.PreToolUse.length, 2);
    assert.equal(installed.hooks.PreToolUse[0].hooks[0].command, 'echo existing');
    assert.match(installed.hooks.PreToolUse[1].hooks[0].command, /hook pre --platform claude-code/);
    assert.match(installed.hooks.PostToolUse[0].hooks[0].command, /hook post --platform claude-code/);
    assert.equal(installed.statusLine.type, 'command');
    assert.match(installed.statusLine.command, /statusline --platform claude-code/);
    assert.equal(installed.statusLine.refreshInterval, 1);

    assert.equal(readFileSync(`${settingsPath}.ahm-backup`, 'utf8'), original);
    assert.ok(existsSync(`${settingsPath}.ahm-created`) === false);

    const command = readFileSync(commandPath, 'utf8');
    assert.match(command, /report --last/);
    assert.equal(existsSync(`${commandPath}.ahm-created`), true);

    // installing twice keeps the original backup and does not duplicate our hook entries
    installPlatforms(adapterRegistry, 'claude-code', home, cmd);
    assert.equal(readFileSync(`${settingsPath}.ahm-backup`, 'utf8'), original);
    const installedTwice = JSON.parse(readFileSync(settingsPath, 'utf8')) as {
      hooks: { PreToolUse: unknown[]; PostToolUse: unknown[] };
    };
    assert.equal(installedTwice.hooks.PreToolUse.length, 2);
    assert.equal(installedTwice.hooks.PostToolUse.length, 1);

    uninstallPlatforms(adapterRegistry, 'claude-code', home);
    assert.equal(readFileSync(settingsPath, 'utf8'), original);
    assert.equal(existsSync(commandPath), false);
    assert.equal(existsSync(`${settingsPath}.ahm-backup`), false);
    assert.equal(existsSync(`${commandPath}.ahm-created`), false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('install into an empty home creates settings and uninstall removes them', () => {
  const home = mkdtempSync(join(tmpdir(), 'ahm-home-'));
  try {
    const settingsPath = join(home, '.claude', 'settings.json');
    claudeCodeAdapter.install(home, cmd);
    assert.equal(existsSync(settingsPath), true);
    const parsed = JSON.parse(readFileSync(settingsPath, 'utf8')) as Record<string, unknown>;
    assert.ok(parsed.hooks);
    claudeCodeAdapter.uninstall(home);
    assert.equal(existsSync(settingsPath), false);
    assert.equal(existsSync(join(home, '.claude', 'commands', 'hw-report.md')), false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('buildClaudeSettings preserves unrelated hooks and rejects unknown platforms', () => {
  const built = buildClaudeSettings({ model: 'x' }, cmd);
  assert.equal(built.model, 'x');
  assert.ok((built.statusLine as { command: string }).command.includes('statusline'));
  assert.throws(() => installPlatforms(adapterRegistry, 'nope', '/tmp', cmd), /Unknown or unsupported platform/);
});
