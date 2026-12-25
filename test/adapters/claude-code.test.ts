import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../../src/core/config.ts';
import { latestCall } from '../../src/core/store.ts';

const cli = fileURLToPath(new URL('../../src/cli/index.ts', import.meta.url));

function runCli(args: string[], stdin?: string): Promise<{ stdout: string; stderr: string; code: number | null }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d: string) => (stdout += d));
    child.stderr.on('data', (d: string) => (stderr += d));
    child.on('exit', (code) => resolve({ stdout, stderr, code }));
    if (stdin != null) child.stdin.end(stdin);
    else child.stdin.end();
  });
}

test('Claude Code hook payloads drive sampling, diff capture, output capture and statusline', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'ahm-cc-ws-'));
  const dataDir = mkdtempSync(join(tmpdir(), 'ahm-cc-data-'));
  try {
    writeFileSync(join(ws, 'main.txt'), 'before\n');
    const pre = {
      session_id: 'cc-session',
      tool_use_id: 'tool-bash-1',
      tool_name: 'Bash',
      tool_input: { command: 'node make.js' },
      cwd: ws,
    };
    const preRes = await runCli(
      ['hook', 'pre', '--platform', 'claude-code', '--agent-pid', String(process.pid), '--data-dir', dataDir],
      JSON.stringify(pre),
    );
    assert.equal(preRes.code, 0);
    assert.equal(preRes.stderr, '');

    await new Promise((resolve) => setTimeout(resolve, 700));
    writeFileSync(join(ws, 'main.txt'), 'before\nafter\n');

    const statusDuring = await runCli(['statusline', '--platform', 'claude-code', '--data-dir', dataDir], JSON.stringify({ cwd: ws }));
    assert.match(statusDuring.stdout, /CPU ▁|CPU ▂|CPU ▃|CPU ▄|CPU ▅|CPU ▆|CPU ▇|CPU █/);
    assert.match(statusDuring.stdout, /RAM /);

    const post = {
      session_id: 'cc-session',
      tool_use_id: 'tool-bash-1',
      tool_name: 'Bash',
      tool_response: { stdout: 'built ok\n', stderr: '', exitCode: 0 },
      cwd: ws,
    };
    const postRes = await runCli(
      ['hook', 'post', '--platform', 'claude-code', '--data-dir', dataDir],
      JSON.stringify(post),
    );
    assert.equal(postRes.code, 0);
    assert.equal(postRes.stderr, '');

    const config = loadConfig(dataDir);
    const found = latestCall(config.dataDir);
    assert.ok(found, 'call record should exist');
    const rec = found.record;
    assert.equal(rec.platform, 'claude-code');
    assert.equal(rec.toolName, 'Bash');
    assert.equal(rec.command, 'node make.js');
    assert.equal(rec.output?.text, 'built ok\n');
    assert.equal(rec.output?.exitCode, 0);
    assert.equal(rec.changes.files.length, 1);
    assert.equal(rec.changes.files[0].path, 'main.txt');
    assert.equal(rec.changes.files[0].additions, 1);
    assert.ok(rec.changes.files[0].diff?.includes('+after'));
    assert.ok(rec.sampler && rec.sampler.samples >= 1);

    const statusAfter = await runCli(['statusline', '--platform', 'claude-code', '--data-dir', dataDir], JSON.stringify({ cwd: ws }));
    assert.match(statusAfter.stdout, /^idle/);
    assert.match(statusAfter.stdout, /CPU\(last\)/);
    assert.match(statusAfter.stdout, /Δ 1 file \+1 -0/);

    const report = await runCli(['report', '--last', '--data-dir', dataDir]);
    assert.match(report.stdout, /\+after/);
    assert.match(report.stdout, /built ok/);
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('read-only tool calls are recorded without change snapshots', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'ahm-cc-ro-'));
  const dataDir = mkdtempSync(join(tmpdir(), 'ahm-cc-data-'));
  try {
    writeFileSync(join(ws, 'a.txt'), 'x\n');
    await runCli(
      ['hook', 'pre', '--platform', 'claude-code', '--agent-pid', String(process.pid), '--data-dir', dataDir],
      JSON.stringify({ session_id: 's', tool_use_id: 'ro-1', tool_name: 'Read', tool_input: { file_path: 'a.txt' }, cwd: ws }),
    );
    await runCli(
      ['hook', 'post', '--platform', 'claude-code', '--data-dir', dataDir],
      JSON.stringify({ session_id: 's', tool_use_id: 'ro-1', tool_response: 'file content' }),
    );
    const found = latestCall(loadConfig(dataDir).dataDir);
    assert.ok(found);
    assert.equal(found.record.changes.mode, 'none');
    assert.equal(found.record.changes.files.length, 0);
    assert.equal(found.record.output?.text, 'file content');
    assert.equal(found.record.command, undefined);
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});
