import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { finishCall, startCall } from '../../src/core/call.ts';
import { loadConfig } from '../../src/core/config.ts';

const execFileAsync = promisify(execFile);
const cli = fileURLToPath(new URL('../../src/cli/index.ts', import.meta.url));

function makeTmp(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

test('CLI report lists calls and prints full detail for the last call', async () => {
  const ws = makeTmp('ahm-report-ws-');
  const dataDir = makeTmp('ahm-report-data-');
  try {
    const config = loadConfig(dataDir);
    const empty = await execFileAsync(process.execPath, [cli, 'report', '--data-dir', dataDir]);
    assert.match(empty.stdout, /No calls recorded yet/);

    await startCall({
      platform: 'test-platform',
      sessionId: 's',
      toolUseId: 't-report',
      toolName: 'bash',
      cwd: ws,
      command: 'node build.js',
      agentPid: process.pid,
      config,
    });
    writeFileSync(join(ws, 'built.txt'), 'one\ntwo\n');
    await finishCall({
      platform: 'test-platform',
      sessionId: 's',
      toolUseId: 't-report',
      output: { text: 'build finished OK', exitCode: 0 },
      config,
    });

    const list = await execFileAsync(process.execPath, [cli, 'report', '--data-dir', dataDir]);
    assert.match(list.stdout, /test-platform/);
    assert.match(list.stdout, /bash/);
    assert.match(list.stdout, /Δ 1 file \(\+2 -0\)/);

    const detail = await execFileAsync(process.execPath, [cli, 'report', '--last', '--data-dir', dataDir]);
    assert.match(detail.stdout, /Call /);
    assert.match(detail.stdout, /Command: node build\.js/);
    assert.match(detail.stdout, /\+one/);
    assert.match(detail.stdout, /build finished OK/);
    assert.match(detail.stdout, /Unavailable:/);

    const json = await execFileAsync(process.execPath, [cli, 'report', '--last', '--json', '--data-dir', dataDir]);
    const parsed = JSON.parse(json.stdout) as { platform: string; changes: { files: unknown[] } };
    assert.equal(parsed.platform, 'test-platform');
    assert.equal(parsed.changes.files.length, 1);
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});
