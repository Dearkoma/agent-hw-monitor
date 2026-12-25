import assert from 'node:assert/strict';
import test from 'node:test';
import { isShellProcessName } from '../../src/core/attribution.ts';
import { collectDisk, parseDiskstats, parseIoregBytes } from '../../src/core/metrics/disk.ts';
import { collectGpu, normalizeGraphics, parseNvidiaSmi, parseSystemProfilerGpu } from '../../src/core/metrics/gpu.ts';
import { collectNetwork, parseNetstatIb, parseProcNetDev } from '../../src/core/metrics/network.ts';
import { parsePsTime, sumProcessTree } from '../../src/core/metrics/process-tree.ts';
import { collectSystem, parseMeminfo, parseSwapusage } from '../../src/core/metrics/system.ts';
import { collectTemperature } from '../../src/core/metrics/temperature.ts';
import { parseCsvLine } from '../../src/core/metrics/win-perf.ts';

test('normalizeGraphics parses NVIDIA, AMD and Apple controller objects', () => {
  assert.deepEqual(
    normalizeGraphics([
      { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 3050', utilizationGpu: 28, memoryUsed: 958, memoryTotal: 4096 },
    ]),
    { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 3050', utilPct: 28, memUsedMb: 958, memTotalMb: 4096 },
  );
  assert.deepEqual(
    normalizeGraphics([{ vendor: 'AMD', model: 'Radeon RX 7900', vram: 16384, utilizationGpu: 12, memoryUsed: 1024 }]),
    { vendor: 'AMD', model: 'Radeon RX 7900', utilPct: 12, memUsedMb: 1024, memTotalMb: 16384 },
  );
  assert.deepEqual(
    normalizeGraphics([{ vendor: 'Apple', model: 'Apple M3 Max', utilizationGpu: 5, memoryUsed: 512, memoryTotal: 32768 }]),
    { vendor: 'Apple', model: 'Apple M3 Max', utilPct: 5, memUsedMb: 512, memTotalMb: 32768 },
  );
  assert.equal(normalizeGraphics([{ vendor: 'GameViewer', model: 'Virtual Display Adapter', vram: 0 }]), null);
  assert.equal(normalizeGraphics([]), null);
  assert.equal(normalizeGraphics(null), null);
});

test('parseNvidiaSmi parses csv output and N/A fields', () => {
  assert.deepEqual(parseNvidiaSmi('NVIDIA GeForce RTX 3050 Laptop GPU, 36, 958, 4096\n'), {
    vendor: 'NVIDIA',
    model: 'NVIDIA GeForce RTX 3050 Laptop GPU',
    utilPct: 36,
    memUsedMb: 958,
    memTotalMb: 4096,
  });
  assert.deepEqual(parseNvidiaSmi('NVIDIA A100, [N/A], 100, 40960'), {
    vendor: 'NVIDIA',
    model: 'NVIDIA A100',
    utilPct: null,
    memUsedMb: 100,
    memTotalMb: 40960,
  });
  assert.equal(parseNvidiaSmi(''), null);
});

test('parseSystemProfilerGpu parses Apple GPU json', () => {
  const json = JSON.stringify({
    SPDisplaysDataType: [{ sppci_model: 'Apple M3 Max', spdisplays_vram: '48 GB' }],
  });
  assert.deepEqual(parseSystemProfilerGpu(json), {
    vendor: 'Apple',
    model: 'Apple M3 Max',
    utilPct: null,
    memUsedMb: null,
    memTotalMb: 48 * 1024,
  });
  assert.equal(parseSystemProfilerGpu('not json'), null);
});

test('sumProcessTree attributes descendants and excludes sampler pids', () => {
  const procs = [
    { pid: 1, parentPid: 0, cpuPct: 1, memRssBytes: 100 },
    { pid: 2, parentPid: 1, cpuPct: 10, memRssBytes: 1024 },
    { pid: 3, parentPid: 2, cpuPct: 5, memRssBytes: 2048 },
    { pid: 4, parentPid: 1, cpuPct: 99, memRssBytes: 9999 },
    { pid: 5, parentPid: 99, cpuPct: 50, memRssBytes: 5000 },
  ];
  const tree = sumProcessTree(procs, 1, new Set([4]));
  assert.deepEqual(tree, { pids: [2, 3], cpuPct: 15, memRssBytes: 1024 + 2048 });
});

test('sumProcessTree falls back to the agent process for in-process tools', () => {
  const procs = [
    { pid: 1, parentPid: 0, cpuPct: 3, memRssBytes: 200 },
    { pid: 2, parentPid: 99, cpuPct: 50, memRssBytes: 5000 },
  ];
  assert.deepEqual(sumProcessTree(procs, 1, new Set()), { pids: [1], cpuPct: 3, memRssBytes: 200 });
  assert.equal(sumProcessTree(procs, 404, new Set()), null);
});

test('platform parsers handle fixtures', () => {
  assert.deepEqual(parsePsTime('0:00.12'), 0.12);
  assert.deepEqual(parsePsTime('1:02:03'), 3723);
  assert.deepEqual(parsePsTime('2-01:00:00'), 2 * 86400 + 3600);

  const diskstats = [
    '   8       0 sda 100 0 200 0 50 0 400 0 0 0 0',
    '   8       1 sda1 100 0 200 0 50 0 400 0 0 0 0',
    ' 259       0 nvme0n1 10 0 20 0 30 0 40 0 0 0 0',
    '   7       0 loop0 0 0 999 0 0 0 888 0 0 0 0',
  ].join('\n');
  assert.deepEqual(parseDiskstats(diskstats), { readSectors: 220, writeSectors: 440 });

  assert.deepEqual(parseIoregBytes('"Bytes (Read)"=1000 "Bytes (Write)"=2000'), { readBytes: 1000, writeBytes: 2000 });

  const netdev = [
    'Inter-|   Receive                                                |  Transmit',
    ' face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed',
    '    lo: 999 1 0 0 0 0 0 0 999 1 0 0 0 0 0 0',
    '  eth0: 1000 1 0 0 0 0 0 0 2000 1 0 0 0 0 0 0',
    '  eth1: 3000 1 0 0 0 0 0 0 4000 1 0 0 0 0 0 0',
  ].join('\n');
  assert.deepEqual(parseProcNetDev(netdev), { rxBytes: 4000, txBytes: 6000 });

  const netstat = [
    'Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll',
    'lo0        16384 <Link#1>                        100     0        999      100     0        999     0',
    'en0        1500  <Link#5>    aa:bb:cc:dd:ee:ff  100     0       1000      100     0       2000     0',
    'en0        1500  192.168.1.5 192.168.1.5         100     0       1000      100     0       2000     0',
  ].join('\n');
  assert.deepEqual(parseNetstatIb(netstat), { rxBytes: 1000, txBytes: 2000 });

  const meminfo = 'MemTotal:       16000000 kB\nMemAvailable:    8000000 kB\nSwapTotal:       2000000 kB\nSwapFree:        1500000 kB\n';
  assert.deepEqual(parseMeminfo(meminfo), {
    totalKb: 16000000,
    availKb: 8000000,
    swapTotalKb: 2000000,
    swapFreeKb: 1500000,
  });
  assert.deepEqual(parseSwapusage('total = 2048.00M  used = 1024.00M  free = 1024.00M  (encrypted)'), {
    usedBytes: 1024 * 1024 * 1024,
    totalBytes: 2048 * 1024 * 1024,
  });

  assert.deepEqual(parseCsvLine('"a","b,c","d""e"'), ['a', 'b,c', 'd"e']);
});

test('shell detection skips bash.exe/paths so the agent process is picked', () => {
  assert.equal(isShellProcessName('bash.exe'), true);
  assert.equal(isShellProcessName('C:\\Program Files\\Git\\bin\\bash.exe'), true);
  assert.equal(isShellProcessName('-bash'), true);
  assert.equal(isShellProcessName('cmd.exe'), true);
  assert.equal(isShellProcessName('powershell.exe'), true);
  assert.equal(isShellProcessName('claude.exe'), false);
  assert.equal(isShellProcessName('node.exe'), false);
});

test('collectSystem returns sane values', async () => {
  const s = await collectSystem();
  assert.ok(s.memTotalBytes > 0);
  assert.ok(s.cpuPct >= 0);
  assert.ok(s.memUsedBytes >= 0);
});

test('hardware collectors return a value or null without throwing', async () => {
  const [gpu, disk, network, temp] = await Promise.all([
    collectGpu(),
    collectDisk(),
    collectNetwork(),
    collectTemperature(),
  ]);
  assert.ok(gpu === null || typeof gpu.vendor === 'string');
  assert.ok(disk === null || disk.readBytesPerSec === null || typeof disk.readBytesPerSec === 'number');
  assert.ok(network === null || network.rxBytesPerSec === null || typeof network.rxBytesPerSec === 'number');
  assert.ok(temp === null || temp.cpuC === null || typeof temp.cpuC === 'number');
});
