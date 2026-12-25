import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { finishCall, startCall, summarizeSamples } from '../../src/core/call.ts';
import { loadConfig } from '../../src/core/config.ts';
import { cleanupExpired, findCall, latestCall, listCalls } from '../../src/core/store.ts';

function makeTmp(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

test('startCall/finishCall writes a complete record with changes and output', async () => {
  const ws = makeTmp('ahm-ws-');
  const dataDir = makeTmp('ahm-data-');
  try {
    const config = loadConfig(dataDir);
    writeFileSync(join(ws, 'app.txt'), 'hello\n');
    const started = await startCall({
      platform: 'test-platform',
      sessionId: 'sess-1',
      toolUseId: 'tool-1',
      toolName: 'bash',
      cwd: ws,
      command: 'echo hi > out.txt',
      agentPid: process.pid,
      config,
    });
    writeFileSync(join(ws, 'app.txt'), 'hello\nworld\n');
    writeFileSync(join(ws, 'out.txt'), 'hi\n');

    const record = await finishCall({
      platform: 'test-platform',
      sessionId: 'sess-1',
      toolUseId: 'tool-1',
      output: { text: 'hi\n', exitCode: 0 },
      config,
    });
    assert.ok(record, 'record should be produced');
    assert.equal(record.id, started.callId);
    assert.equal(record.platform, 'test-platform');
    assert.equal(record.toolName, 'bash');
    assert.equal(record.cwd, ws);
    assert.equal(record.command, 'echo hi > out.txt');
    assert.equal(record.output?.text, 'hi\n');
    assert.equal(record.output?.exitCode, 0);
    assert.equal(record.changes.mode, 'snapshot');
    assert.equal(record.changes.files.length, 2);
    assert.ok(record.changes.files.some((f) => f.path === 'app.txt' && f.status === 'modified'));
    assert.ok(record.changes.files.some((f) => f.path === 'out.txt' && f.status === 'added'));
    assert.ok(record.sampler && record.sampler.samples >= 1);
    assert.ok(Array.isArray(record.samples) && record.samples.length === record.sampler.samples);
    assert.ok(record.samples[0].system.memTotalBytes > 0);
    const activePath = join(dataDir, 'projects', record.projectHash, 'active.json');
    const active = JSON.parse(readFileSync(activePath, 'utf8')) as { callId: string; endedAt?: string };
    assert.equal(active.callId, started.callId);
    assert.ok(typeof active.endedAt === 'string' && active.endedAt.length > 0, 'active marker must record endedAt');
    assert.ok(existsSync(join(started.callDir, 'record.json')));
    assert.ok(existsSync(join(started.callDir, 'samples.jsonl')));
    assert.ok(existsSync(join(started.callDir, 'changes.json')));
    assert.equal(record.startedAt <= record.endedAt, true);

    const listed = listCalls(dataDir);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, started.callId);
    assert.equal(latestCall(dataDir)?.record.id, started.callId);
    assert.equal(findCall(dataDir, started.callId)?.record.id, started.callId);

    const again = await finishCall({ platform: 'test-platform', sessionId: 'sess-1', toolUseId: 'tool-1', config });
    assert.equal(again, null, 'second finish for the same tool call returns null');
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('data dir is configurable and different data dirs stay isolated', async () => {
  const ws = makeTmp('ahm-ws-');
  const dataA = makeTmp('ahm-data-a-');
  const dataB = makeTmp('ahm-data-b-');
  try {
    const configA = loadConfig(dataA);
    await startCall({
      platform: 'p',
      sessionId: 's',
      toolUseId: 't',
      toolName: 'read',
      cwd: ws,
      readOnly: true,
      agentPid: process.pid,
      config: configA,
    });
    await finishCall({ platform: 'p', sessionId: 's', toolUseId: 't', config: configA });
    assert.equal(listCalls(dataA).length, 1);
    assert.equal(listCalls(dataB).length, 0);
    assert.ok(existsSync(join(dataA, 'projects')));
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(dataA, { recursive: true, force: true });
    rmSync(dataB, { recursive: true, force: true });
  }
});

test('cleanupExpired removes records older than the retention window and keeps recent ones', () => {
  const dataDir = makeTmp('ahm-ret-');
  try {
    const calls = join(dataDir, 'projects', 'p1', 'sessions', 's1', 'calls');
    const oldDir = join(calls, 'old-call');
    const newDir = join(calls, 'new-call');
    mkdirSync(oldDir, { recursive: true });
    mkdirSync(newDir, { recursive: true });
    writeFileSync(join(oldDir, 'record.json'), JSON.stringify({ id: 'old-call' }));
    writeFileSync(join(newDir, 'record.json'), JSON.stringify({ id: 'new-call' }));
    const now = Date.now();
    const old = new Date(now - 4 * 24 * 60 * 60 * 1000);
    utimesSync(join(oldDir, 'record.json'), old, old);
    utimesSync(oldDir, old, old);

    const removed = cleanupExpired(dataDir, 3, now);
    assert.equal(removed, 1);
    assert.equal(existsSync(oldDir), false);
    assert.equal(existsSync(newDir), true);
    assert.equal(readFileSync(join(newDir, 'record.json'), 'utf8').includes('new-call'), true);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('summarizeSamples computes peaks and tolerates missing metrics', () => {
  const summary = summarizeSamples([
    {
      t: 1,
      system: { cpuPct: 10, memUsedBytes: 100, memTotalBytes: 1000, swapUsedBytes: null, swapTotalBytes: null },
      tree: { pids: [1], cpuPct: 5, memRssBytes: 50 },
      gpu: null,
      disk: { readBytesPerSec: 1, writeBytesPerSec: 2 },
      network: null,
      temp: null,
    },
    {
      t: 2,
      system: { cpuPct: 30, memUsedBytes: 200, memTotalBytes: 1000, swapUsedBytes: null, swapTotalBytes: null },
      tree: null,
      gpu: { vendor: 'NVIDIA', model: 'x', utilPct: 40, memUsedMb: 128, memTotalMb: 1024 },
      disk: null,
      network: null,
      temp: { cpuC: 55 },
    },
  ]);
  assert.deepEqual(summary, {
    peakCpuSystemPct: 30,
    peakMemUsedBytes: 200,
    peakTreeCpuPct: 5,
    peakTreeMemBytes: 50,
    peakGpuUtilPct: 40,
    peakGpuMemUsedMb: 128,
    peakTempC: 55,
  });
});
