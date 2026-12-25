import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openCodeAdapter, openCodeConfigPath } from '../../src/adapters/opencode/index.ts';
import { createOpenCodeServerPlugin, extractOpenCodeOutput, type OpenCodePluginContext } from '../../src/adapters/opencode/server.ts';
import { buildMonitorView } from '../../src/adapters/opencode/view.ts';
import { adapterRegistry } from '../../src/adapters/registry.ts';
import { loadConfig } from '../../src/core/config.ts';
import { installPlatforms, makeCliCommands, uninstallPlatforms } from '../../src/installer/index.ts';

type Captured = { before?: (event: unknown) => Promise<void> | void; after?: (event: unknown) => Promise<void> | void };

function mockContext(cwd: string): { ctx: OpenCodePluginContext; captured: Captured } {
  const captured: Captured = {};
  const ctx: OpenCodePluginContext = {
    location: { directory: cwd },
    tool: {
      async hook(name, callback) {
        const cb = callback as (event: unknown) => Promise<void> | void;
        if (name === 'execute.before') captured.before = cb;
        if (name === 'execute.after') captured.after = cb;
        return { dispose: () => undefined };
      },
    },
  };
  return { ctx, captured };
}

test('OpenCode server plugin records tool calls with changes and output from execute hooks', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'ahm-oc-ws-'));
  const dataDir = mkdtempSync(join(tmpdir(), 'ahm-oc-data-'));
  try {
    const config = loadConfig(dataDir);
    writeFileSync(join(ws, 'index.js'), 'console.log(1)\n');
    const { ctx, captured } = mockContext(ws);
    const plugin = createOpenCodeServerPlugin(() => config);
    const cleanup = await plugin.setup(ctx);
    assert.equal(plugin.id, 'agent-hw-monitor');
    assert.ok(captured.before && captured.after);

    await captured.before!({
      tool: 'bash',
      sessionID: 'oc-session',
      id: 'call-1',
      input: { command: 'node index.js' },
      codemode: false,
    });
    await new Promise((resolve) => setTimeout(resolve, 600));
    writeFileSync(join(ws, 'index.js'), 'console.log(1)\nconsole.log(2)\n');
    await captured.after!({
      tool: 'bash',
      sessionID: 'oc-session',
      id: 'call-1',
      input: { command: 'node index.js' },
      status: 'completed',
      result: { content: '1\n2\n', metadata: { exitCode: 0 } },
    });

    const view = buildMonitorView(dataDir, ws, 1);
    assert.equal(view.calls.length, 1);
    assert.match(view.calls[0].title, /bash/);
    assert.match(view.calls[0].title, /\+1 -0/);
    assert.match(view.detail, /Command: node index\.js/);
    assert.match(view.detail, /\+console\.log\(2\)/);
    assert.match(view.detail, /1\n2/);
    assert.match(view.statusLine, /no changes|Δ 1 file/);

    await cleanup();
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('OpenCode read-only tools record an empty change set; error results are captured', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'ahm-oc-ro-'));
  const dataDir = mkdtempSync(join(tmpdir(), 'ahm-oc-data-'));
  try {
    const config = loadConfig(dataDir);
    const { ctx, captured } = mockContext(ws);
    await createOpenCodeServerPlugin(() => config).setup(ctx);

    await captured.before!({ tool: 'read', sessionID: 's', id: 'ro-1', input: { filePath: 'a.txt' } });
    await captured.after!({ tool: 'read', sessionID: 's', id: 'ro-1', input: { filePath: 'a.txt' }, status: 'completed', result: { content: 'text' } });

    await captured.before!({ tool: 'bash', sessionID: 's', id: 'err-1', input: { command: 'false' } });
    await captured.after!({ tool: 'bash', sessionID: 's', id: 'err-1', input: { command: 'false' }, status: 'error', error: { message: 'command failed', metadata: { exitCode: 2 } } });

    const view = buildMonitorView(dataDir, ws, 1);
    assert.equal(view.calls.length, 2);
    assert.match(view.calls[0].title, /#1 bash/);
    assert.match(view.detail, /command failed/);
    assert.match(view.detail, /Exit code: 2/);
    const ro = view.calls.find((c) => c.title.includes('read'));
    assert.ok(ro, 'read call should be listed');
    assert.match(ro.detail, /Changes: no changes/);
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('extractOpenCodeOutput handles text content, string content and error results', () => {
  assert.deepEqual(
    extractOpenCodeOutput({ tool: 'bash', sessionID: 's', id: '1', input: {}, status: 'completed', result: { content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }], metadata: { exitCode: 0 } } }),
    { text: 'ab', exitCode: 0 },
  );
  assert.deepEqual(
    extractOpenCodeOutput({ tool: 'bash', sessionID: 's', id: '1', input: {}, status: 'completed', result: { content: 'plain' } }),
    { text: 'plain', exitCode: null },
  );
  assert.deepEqual(
    extractOpenCodeOutput({ tool: 'bash', sessionID: 's', id: '1', input: {}, status: 'error', error: { message: 'boom' } }),
    { text: 'boom', exitCode: 1 },
  );
});

test('OpenCode installer adds the package path to opencode.json and uninstall restores it', () => {
  const home = mkdtempSync(join(tmpdir(), 'ahm-oc-home-'));
  const cmd = makeCliCommands('node', '/opt/agent-hw-monitor/src/cli/index.ts');
  try {
    const path = openCodeConfigPath(home);
    mkdirSync(join(home, '.config', 'opencode'), { recursive: true });
    const original = '{\n  // keep my comment\n  "model": "x",\n  "plugins": ["existing-plugin"],\n}\n';
    writeFileSync(path, original);

    installPlatforms(adapterRegistry, 'opencode', home, cmd);
    const installed = JSON.parse(readFileSync(path, 'utf8')) as { model: string; plugins: string[] };
    assert.equal(installed.model, 'x');
    assert.deepEqual(installed.plugins, ['existing-plugin', cmd.packageRoot]);
    assert.equal(readFileSync(`${path}.ahm-backup`, 'utf8'), original);

    installPlatforms(adapterRegistry, 'opencode', home, cmd);
    const twice = JSON.parse(readFileSync(path, 'utf8')) as { plugins: string[] };
    assert.deepEqual(twice.plugins, ['existing-plugin', cmd.packageRoot]);

    uninstallPlatforms(adapterRegistry, 'opencode', home);
    assert.equal(readFileSync(path, 'utf8'), original);
    assert.equal(openCodeAdapter.supportsStatusline, false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
