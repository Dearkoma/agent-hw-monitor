import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { SamplerMeta } from '../../src/core/record.ts';

const cli = fileURLToPath(new URL('../../src/cli/index.ts', import.meta.url));

test('sampler process exits after stop and stays under 100MB RSS', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahm-mem-'));
  const callDir = join(dir, 'call');
  const stopFile = join(dir, 'stop');
  try {
    const child = spawn(
      process.execPath,
      [
        '--max-semi-space-size=2',
        '--max-old-space-size=64',
        cli,
        'sample',
        '--call-dir',
        callDir,
        '--agent-pid',
        String(process.pid),
        '--interval',
        '200',
        '--stop-file',
        stopFile,
        '--exclude-pids',
        '',
      ],
      { stdio: 'ignore' },
    );
    const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    writeFileSync(stopFile, '');
    const code = await Promise.race([
      exited,
      new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 8000)),
    ]);
    assert.notEqual(code, 'timeout', 'sampler did not exit after stop');
    const meta = JSON.parse(readFileSync(join(callDir, 'meta.json'), 'utf8')) as SamplerMeta;
    assert.ok(meta.samples >= 3, `expected at least 3 samples, got ${meta.samples}`);
    assert.ok(
      meta.peakRssBytes < 100 * 1024 * 1024,
      `peak RSS ${meta.peakRssBytes} bytes exceeds 100MB (start ${meta.startRssBytes}, peak ${JSON.stringify(meta.peakMemory)})`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('source has no network upload code', () => {
  const srcDir = fileURLToPath(new URL('../../src', import.meta.url));
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(entry.name)) files.push(p);
    }
  };
  walk(srcDir);
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    assert.ok(!/from ['"]node:(http|https|net|tls|dgram)['"]/.test(text), `${file} imports a network module`);
    assert.ok(!/\bfetch\s*\(/.test(text), `${file} calls fetch`);
    assert.ok(!/WebSocket/.test(text), `${file} uses WebSocket`);
  }
});
