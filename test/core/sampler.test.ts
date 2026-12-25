import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadConfig } from '../../src/core/config.ts';
import type { Sample, SamplerMeta } from '../../src/core/record.ts';
import { runSampler } from '../../src/core/sampler.ts';

function makeTmp(): string {
  return mkdtempSync(join(tmpdir(), 'ahm-test-'));
}

test('loadConfig uses defaults and honors config file overrides', () => {
  const dir = makeTmp();
  try {
    const cfg = loadConfig(dir);
    assert.equal(cfg.dataDir, dir);
    assert.equal(cfg.sampleIntervalMs, 500);
    assert.equal(cfg.retentionDays, 3);
    assert.equal(cfg.maxOutputBytes, 65536);

    writeFileSync(join(dir, 'config.json'), JSON.stringify({ sampleIntervalMs: 200, retentionDays: 5 }));
    const cfg2 = loadConfig(dir);
    assert.equal(cfg2.sampleIntervalMs, 200);
    assert.equal(cfg2.retentionDays, 5);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('sampler records samples only inside the window and attributes the process tree', async () => {
  const dir = makeTmp();
  const callDir = join(dir, 'call');
  const stopFile = join(dir, 'stop');
  const burner = spawn(
    process.execPath,
    ['-e', 'const end=Date.now()+4000; let x=0; while(Date.now()<end){x+=Math.sqrt(x+1)}'],
    { stdio: 'ignore' },
  );
  try {
    const running = runSampler({ callDir, agentPid: process.pid, intervalMs: 200, stopFile });
    await new Promise((resolve) => setTimeout(resolve, 900));
    writeFileSync(stopFile, '');
    const meta: SamplerMeta = await running;
    const samples: Sample[] = readFileSync(join(callDir, 'samples.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Sample);

    assert.ok(samples.length >= 3, `expected at least 3 samples, got ${samples.length}`);
    assert.equal(meta.samples, samples.length);
    assert.ok(meta.peakRssBytes > 0);
    // every sample follows the configured cadence; no sample is taken after the stop marker appears
    for (let i = 1; i < samples.length; i += 1) {
      const delta = samples[i].t - samples[i - 1].t;
      assert.ok(delta >= 120 && delta <= 1500, `unexpected sample delta ${delta}ms`);
    }
    assert.ok(samples.every((s) => s.system.memTotalBytes > 0));
    const burnerPid = burner.pid;
    assert.ok(burnerPid != null, 'burner should have a pid');
    assert.ok(
      samples.some((s) => s.tree?.pids.includes(burnerPid)),
      'burner child process should be attributed to the tree',
    );

    const sizeAtEnd = statSync(join(callDir, 'samples.jsonl')).size;
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(statSync(join(callDir, 'samples.jsonl')).size, sizeAtEnd, 'no samples after window');
  } finally {
    burner.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});
