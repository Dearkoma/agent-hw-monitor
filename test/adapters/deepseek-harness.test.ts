import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { dshRunner, deepSeekHarnessAdapter } from '../../src/adapters/deepseek-harness/adapter.ts';
import {
  createDshPlugin,
  extractDshCall,
  extractDshOutput,
  type DshContext,
  type RouteHandler,
} from '../../src/adapters/deepseek-harness/index.ts';
import { loadConfig } from '../../src/core/config.ts';

const clientJs = fileURLToPath(new URL('../../src/adapters/deepseek-harness/client.js', import.meta.url));

type Listeners = Record<string, Array<(...args: unknown[]) => unknown>>;

function mockDshContext(): { ctx: DshContext; listeners: Listeners; route: () => { path: string; handler: RouteHandler } | null } {
  const listeners: Listeners = {};
  let registered: { path: string; handler: RouteHandler } | null = null;
  const webServer = {
    register(route: { kind: string; path: string; handler: RouteHandler }) {
      registered = { path: route.path, handler: route.handler };
      return () => undefined;
    },
  };
  const ctx: DshContext = {
    on(event, listener) {
      (listeners[event] ??= []).push(listener);
      return () => undefined;
    },
    get(name) {
      return name === 'webServer' ? webServer : undefined;
    },
    effect(fn) {
      return fn();
    },
  };
  return { ctx, listeners, route: () => registered };
}

test('DeepSeek Harness host plugin records tool calls and serves the view API', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'ahm-dsh-ws-'));
  const dataDir = mkdtempSync(join(tmpdir(), 'ahm-dsh-data-'));
  try {
    const config = loadConfig(dataDir);
    const { ctx, listeners, route } = mockDshContext();
    createDshPlugin(() => config).apply(ctx);

    assert.equal(listeners['tools/pre-execute']?.length, 1);
    assert.equal(listeners['tools/post-execute']?.length, 1);
    assert.equal(route()?.path, '/agent-hw-monitor/api');

    writeFileSync(join(ws, 'app.js'), 'let a = 1\n');
    const execution = {
      name: 'bash',
      id: 'dsh-call-1',
      sessionID: 'dsh-session',
      arguments: JSON.stringify({ command: 'node app.js' }),
      cwd: ws,
    };
    const nextPre = (): { kind: string } => ({ kind: 'allow' });
    const preResult = await listeners['tools/pre-execute'][0](execution, nextPre);
    assert.deepEqual(preResult, { kind: 'allow' });

    await new Promise((resolve) => setTimeout(resolve, 600));
    writeFileSync(join(ws, 'app.js'), 'let a = 1\nlet b = 2\n');
    const postResult = await listeners['tools/post-execute'][0](
      execution,
      { content: 'raw tool result' },
      () => ({ kind: 'allow', result: { content: 'app ran fine', metadata: { exitCode: 0 } } }),
    );
    assert.equal((postResult as { kind: string }).kind, 'allow');

    const handler = route()!.handler;
    const callApi = (url: string, headers: Record<string, string> = { host: '127.0.0.1:3080' }) => {
      let body = '';
      let status = 0;
      let contentType = '';
      handler(
        { url, headers },
        {
          set statusCode(v: number) {
            status = v;
          },
          get statusCode() {
            return status;
          },
          setHeader(name: string, value: string) {
            if (name.toLowerCase() === 'content-type') contentType = value;
          },
          end(chunk?: string) {
            body = chunk ?? '';
          },
        } as never,
      );
      return { status, body, contentType };
    };

    const ok = callApi('/agent-hw-monitor/api/view?selected=1&cwd=' + encodeURIComponent(ws));
    assert.equal(ok.status, 200);
    assert.match(ok.contentType, /application\/json/);
    const view = JSON.parse(ok.body) as {
      statusLine: string;
      selectedIndex: number;
      detail: string;
      calls: Array<{ index: number; title: string; summary: string }>;
    };
    assert.equal(view.selectedIndex, 1);
    assert.equal(view.calls.length, 1);
    assert.match(view.calls[0].title, /bash/);
    assert.match(view.detail, /Command: node app\.js/);
    assert.match(view.detail, /\+let b = 2/);
    assert.match(view.detail, /app ran fine/);

    const all = callApi('/agent-hw-monitor/api/view?selected=1');
    assert.equal(JSON.parse(all.body).calls.length, 1);

    const forbidden = callApi('/agent-hw-monitor/api/view', { host: 'evil.example.com' });
    assert.equal(forbidden.status, 403);
    const crossSite = callApi('/agent-hw-monitor/api/view', { host: '127.0.0.1:3080', 'sec-fetch-site': 'cross-site' });
    assert.equal(crossSite.status, 403);
    const wrongPort = callApi('/agent-hw-monitor/api/view', { host: '127.0.0.1:3080', origin: 'http://127.0.0.1:9999' });
    assert.equal(wrongPort.status, 403);
    const sameOrigin = callApi('/agent-hw-monitor/api/view', { host: '127.0.0.1:3080', origin: 'http://127.0.0.1:3080' });
    assert.equal(sameOrigin.status, 200);
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('DeepSeek Harness parsing handles string arguments, fallbacks and outputs', () => {
  const call = extractDshCall({ name: 'write', id: 'c1', sessionID: 's1', arguments: '{"command":"x"}', cwd: '/tmp/w' });
  assert.deepEqual(call, { sessionId: 's1', toolUseId: 'c1', toolName: 'write', cwd: '/tmp/w', command: 'x', readOnly: false });
  const fallback = extractDshCall({ name: 'unknown_tool', session: { id: 's2', cwd: '/tmp/w2' } });
  assert.equal(fallback.toolUseId, 'unknown_tool:s2');
  assert.equal(fallback.cwd, '/tmp/w2');
  assert.equal(fallback.readOnly, false);
  assert.deepEqual(extractDshOutput({ content: 'fallback' }, { kind: 'allow', result: { content: 'from decision', metadata: { exit_code: 3 } } }), {
    text: 'from decision',
    exitCode: 3,
  });
  assert.deepEqual(extractDshOutput('plain result', undefined), { text: 'plain result', exitCode: null });
  // a bare decision object is not tool output and must fall back to the tool result
  assert.deepEqual(extractDshOutput({ content: 'tool result text' }, { kind: 'allow' }), {
    text: 'tool result text',
    exitCode: null,
  });
});

test('DeepSeek Harness post-execute still finishes the call when the next waterfall throws', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'ahm-dsh-throw-'));
  const dataDir = mkdtempSync(join(tmpdir(), 'ahm-dsh-data-'));
  try {
    const config = loadConfig(dataDir);
    const { ctx, listeners } = mockDshContext();
    createDshPlugin(() => config).apply(ctx);
    const execution = { name: 'bash', id: 'dsh-throw-1', sessionID: 's', arguments: JSON.stringify({ command: 'false' }), cwd: ws };
    await listeners['tools/pre-execute'][0](execution, () => ({ kind: 'allow' }));
    await assert.rejects(
      Promise.resolve(
        listeners['tools/post-execute'][0](execution, { content: 'failed' }, () => {
          throw new Error('tool failed');
        }),
      ),
      /tool failed/,
    );
    const listed = (await import('../../src/core/store.ts')).listCalls(dataDir, 10);
    assert.equal(listed.length, 1, 'record must be written even when next() throws');
    assert.equal(listed[0].output?.text, 'failed');
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('DeepSeek Harness installer forwards to dsh plugin add/remove and backs up the profile package.json', () => {
  const home = mkdtempSync(join(tmpdir(), 'ahm-dsh-home-'));
  const calls: string[][] = [];
  const original = dshRunner.run;
  const profilePkg = join(home, '.dsh', 'profiles', 'web', 'package.json');
  mkdirSync(join(home, '.dsh', 'profiles', 'web'), { recursive: true });
  const originalPkg = JSON.stringify({ name: 'profile-web', dependencies: {} });
  writeFileSync(profilePkg, originalPkg);
  // simulate pnpm rewriting package.json during add/remove
  dshRunner.run = (args) => {
    calls.push(args);
    if (args.includes('add')) writeFileSync(profilePkg, JSON.stringify({ name: 'profile-web', dependencies: { 'agent-hw-monitor': `link:${home}` } }));
  };
  try {
    const cmd = {
      packageRoot: home,
      statusline: () => '',
      hookPre: () => '',
      hookPost: () => '',
      report: () => '',
    };
    const files = deepSeekHarnessAdapter.install(home, cmd);
    assert.deepEqual(files, [profilePkg]);
    assert.equal(readFileSync(`${profilePkg}.ahm-backup`, 'utf8'), originalPkg);
    deepSeekHarnessAdapter.uninstall(home);
    assert.deepEqual(calls, [
      ['plugin', '--profile', 'web', 'add', `link:${home}`],
      ['plugin', '--profile', 'web', 'remove', 'agent-hw-monitor'],
    ]);
    assert.equal(readFileSync(profilePkg, 'utf8'), originalPkg);
    assert.equal(existsSync(`${profilePkg}.ahm-backup`), false);
  } finally {
    dshRunner.run = original;
    rmSync(home, { recursive: true, force: true });
  }
});

test('DeepSeek Harness installer cleans up its backup marker when dsh fails', () => {
  const home = mkdtempSync(join(tmpdir(), 'ahm-dsh-fail-'));
  const profilePkg = join(home, '.dsh', 'profiles', 'web', 'package.json');
  const original = dshRunner.run;
  dshRunner.run = () => {
    throw new Error('dsh not found');
  };
  try {
    const cmd = { packageRoot: home, statusline: () => '', hookPre: () => '', hookPost: () => '', report: () => '' };
    assert.throws(() => deepSeekHarnessAdapter.install(home, cmd), /dsh not found/);
    assert.equal(existsSync(`${profilePkg}.ahm-created`), false);
    assert.equal(existsSync(`${profilePkg}.ahm-backup`), false);
  } finally {
    dshRunner.run = original;
    rmSync(home, { recursive: true, force: true });
  }
});

test('DeepSeek Harness client.js is valid syntax and package manifest wires the dsh halves', () => {
  execFileSync(process.execPath, ['--check', clientJs]);
  const client = readFileSync(clientJs, 'utf8');
  assert.match(client, /window\.__ModuleLoader__\.load/);
  assert.match(client, /id: 'agent-hw-monitor'/);
  assert.match(client, /\/agent-hw-monitor\/api\/view/);

  const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8')) as {
    exports: Record<string, string>;
    dsh: { bundle: { patch: string }; client: { platform: string } };
  };
  assert.equal(pkg.exports['./client'], './src/adapters/deepseek-harness/client.js');
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(pkg.dsh.client.platform, 'web');
});
