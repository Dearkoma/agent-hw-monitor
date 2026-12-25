import { createDiskMeter } from './metrics/disk.ts';
import { createGpuMeter } from './metrics/gpu.ts';
import { createNetworkMeter } from './metrics/network.ts';
import { createProcessTreeMeter } from './metrics/process-tree.ts';
import { createSystemMeter } from './metrics/system.ts';
import { createTemperatureMeter } from './metrics/temperature.ts';
import { WinPerfStream } from './metrics/win-perf.ts';
import type { Sample } from './record.ts';

export type Collectors = {
  collect(): Promise<Sample>;
  stop(): void;
};

export function createCollectors(agentPid: number, excludePids: Set<number>): Collectors {
  const winPerf = process.platform === 'win32' ? new WinPerfStream() : null;
  winPerf?.start();
  const winLatest = () => winPerf?.latest ?? null;
  const system = createSystemMeter({ pagingPct: () => winLatest()?.pagingPct ?? null });
  const tree = createProcessTreeMeter();
  const disk = createDiskMeter(winLatest);
  const network = createNetworkMeter(winLatest);
  const gpu = createGpuMeter();
  const temp = createTemperatureMeter();

  return {
    async collect(): Promise<Sample> {
      const t = Date.now();
      const [sys, treeMetrics, gpuMetrics, diskMetrics, networkMetrics, tempMetrics] = await Promise.all([
        system.collect(),
        tree.collect(agentPid, excludePids),
        gpu.collect(t),
        disk.collect(t),
        network.collect(t),
        temp.collect(),
      ]);
      return {
        t: Date.now(),
        system: sys,
        tree: treeMetrics,
        gpu: gpuMetrics,
        disk: diskMetrics,
        network: networkMetrics,
        temp: tempMetrics,
      };
    },
    stop(): void {
      winPerf?.stop();
    },
  };
}
