import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { captureBeforeChanges, finalizeChanges } from '../../src/core/changes/index.ts';
import { stringifyPayload, truncateOutput } from '../../src/core/changes/output.ts';
import { loadConfig, type Config } from '../../src/core/config.ts';

function makeTmp(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function runGit(cwd: string, args: string[]): void {
  execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args], {
    cwd,
    stdio: 'ignore',
  });
}

function testConfig(dataDir: string): Config {
  const cfg = loadConfig(dataDir);
  return cfg;
}

test('git repo: change set lists modified and added files with line counts and full diff', async () => {
  const dir = makeTmp('ahm-git-');
  const dataDir = makeTmp('ahm-data-');
  try {
    runGit(dir, ['init']);
    writeFileSync(join(dir, 'a.txt'), 'line1\nline2\nline3\n');
    runGit(dir, ['add', 'a.txt']);
    runGit(dir, ['commit', '-m', 'init']);

    const callDir = join(dataDir, 'call');
    const cfg = testConfig(dataDir);
    await captureBeforeChanges(dir, callDir, cfg);

    writeFileSync(join(dir, 'a.txt'), 'line1\nchanged\nline3\nline4\n');
    writeFileSync(join(dir, 'b.txt'), 'new file\n');
    const changes = await finalizeChanges(callDir, cfg);

    assert.equal(changes.mode, 'git');
    const a = changes.files.find((f) => f.path === 'a.txt');
    assert.ok(a, 'a.txt should be in change set');
    assert.equal(a.status, 'modified');
    assert.equal(a.additions, 2);
    assert.equal(a.deletions, 1);
    assert.ok(a.diff?.includes('+changed'));
    assert.ok(a.diff?.includes('-line2'));

    const b = changes.files.find((f) => f.path === 'b.txt');
    assert.ok(b, 'b.txt should be in change set');
    assert.equal(b.status, 'added');
    assert.equal(b.additions, 1);
    assert.ok(b.diff?.includes('+new file'));

    // second window with no changes produces an empty change set
    const callDir2 = join(dataDir, 'call2');
    await captureBeforeChanges(dir, callDir2, cfg);
    const empty = await finalizeChanges(callDir2, cfg);
    assert.equal(empty.files.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('non-git dir: snapshot diff lists modified, added and deleted files with full diff', async () => {
  const dir = makeTmp('ahm-snap-');
  const dataDir = makeTmp('ahm-data-');
  try {
    writeFileSync(join(dir, 'keep.txt'), 'same\n');
    writeFileSync(join(dir, 'edit.txt'), 'one\ntwo\n');
    writeFileSync(join(dir, 'gone.txt'), 'bye\n');
    mkdirSync(join(dir, 'node_modules'));
    writeFileSync(join(dir, 'node_modules', 'dep.js'), 'x\n');

    const callDir = join(dataDir, 'call');
    const cfg = testConfig(dataDir);
    await captureBeforeChanges(dir, callDir, cfg);

    writeFileSync(join(dir, 'edit.txt'), 'one\nTWO\nthree\n');
    writeFileSync(join(dir, 'added.txt'), 'hello\n');
    unlinkSync(join(dir, 'gone.txt'));
    writeFileSync(join(dir, 'node_modules', 'dep.js'), 'changed\n');

    const changes = await finalizeChanges(callDir, cfg);
    assert.equal(changes.mode, 'snapshot');
    const byPath = new Map(changes.files.map((f) => [f.path, f]));

    const edit = byPath.get('edit.txt');
    assert.ok(edit);
    assert.equal(edit.status, 'modified');
    assert.equal(edit.additions, 2);
    assert.equal(edit.deletions, 1);
    assert.ok(edit.diff?.includes('+three'));

    const added = byPath.get('added.txt');
    assert.ok(added);
    assert.equal(added.status, 'added');
    assert.equal(added.additions, 1);
    assert.ok(added.diff?.includes('+hello'));

    const gone = byPath.get('gone.txt');
    assert.ok(gone);
    assert.equal(gone.status, 'deleted');
    assert.equal(gone.deletions, 1);

    assert.equal(byPath.has('keep.txt'), false);
    assert.equal(byPath.has('node_modules/dep.js'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('snapshot caps and binary files are reported without inventing diffs', async () => {
  const dir = makeTmp('ahm-cap-');
  const dataDir = makeTmp('ahm-data-');
  try {
    writeFileSync(join(dir, 'big.bin'), Buffer.alloc(300, 1));
    writeFileSync(join(dir, 'blob.data'), Buffer.from([0, 1, 2, 3, 0, 5]));
    const callDir = join(dataDir, 'call');
    const cfg: Config = {
      ...loadConfig(dataDir),
      snapshot: { maxFileSizeBytes: 64, maxTotalBytes: 1024 * 1024, exclude: [] },
    };
    await captureBeforeChanges(dir, callDir, cfg);
    writeFileSync(join(dir, 'big.bin'), Buffer.alloc(300, 2));
    writeFileSync(join(dir, 'blob.data'), Buffer.from([0, 9, 9, 9, 0, 5]));
    const changes = await finalizeChanges(callDir, cfg);
    const big = changes.files.find((f) => f.path === 'big.bin');
    assert.ok(big);
    assert.equal(big.diff, null);
    assert.match(big.diffUnavailableReason ?? '', /size limit/);
    const blob = changes.files.find((f) => f.path === 'blob.data');
    assert.ok(blob);
    assert.equal(blob.binary, true);
    assert.equal(blob.diff, null);
    assert.equal(changes.truncated, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('truncateOutput cuts long output and marks it', () => {
  const short = truncateOutput('ok', 100, 'echo ok', 0);
  assert.equal(short.truncated, false);
  assert.equal(short.text, 'ok');
  assert.equal(short.command, 'echo ok');
  assert.equal(short.exitCode, 0);
  assert.equal(short.originalBytes, 2);

  const long = truncateOutput('a'.repeat(200), 50, 'run', 1);
  assert.equal(long.truncated, true);
  assert.equal(long.originalBytes, 200);
  assert.ok(long.text.startsWith('a'));
  assert.match(long.text, /truncated \d+ bytes/);
  assert.ok(Buffer.byteLength(long.text, 'utf8') <= 50, 'truncated output plus marker stays within the byte cap');

  // multi-byte characters must not be split into replacement characters
  const cjk = truncateOutput('汉'.repeat(40), 40);
  assert.equal(cjk.truncated, true);
  assert.ok(!cjk.text.includes('\uFFFD'));
  assert.ok(Buffer.byteLength(cjk.text, 'utf8') <= 40);
});

test('stringifyPayload extracts text from common tool response shapes', () => {
  assert.equal(stringifyPayload('plain'), 'plain');
  assert.equal(stringifyPayload({ stdout: 'out', stderr: 'err' }), 'outerr');
  assert.equal(stringifyPayload([{ text: 'a' }, { text: 'b' }]), 'ab');
  assert.equal(stringifyPayload(42), '42');
});
