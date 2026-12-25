import { resolve } from 'node:path';
import { loadConfig } from '../../core/config.ts';
import { changeSummary, formatBytes, formatDuration, renderCallDetail } from '../../core/render/report.ts';
import { renderStatusline } from '../../core/render/statusline.ts';
import type { CallRecord } from '../../core/record.ts';
import { findCall, listCalls, readChanges } from '../../core/store.ts';

export type CallView = {
  index: number;
  id: string;
  title: string;
  summary: string;
  detail: string;
};

export type MonitorView = {
  statusLine: string;
  calls: CallView[];
  selectedIndex: number;
  detail: string;
};

export function buildMonitorView(dataDir: string, cwd: string, selected = 1): MonitorView {
  const statusLine = renderStatusline(dataDir, cwd);
  const all = listCalls(dataDir, 50);
  const normalizedCwd = cwd ? resolve(cwd) : '';
  const scoped = normalizedCwd ? all.filter((r) => resolve(r.cwd) === normalizedCwd) : [];
  const records = scoped.length > 0 ? scoped : all;

  const calls: CallView[] = records.slice(0, 8).map((r, i) => {
    const found = findCall(dataDir, r.id);
    const changes = found ? (readChanges(found.dir) ?? r.changes) : r.changes;
    const full: CallRecord = { ...r, changes };
    return {
      index: i + 1,
      id: r.id,
      title: `#${i + 1} ${r.toolName || 'tool'} · ${formatDuration(r.durationMs)} · ${changeSummary(full)}`,
      summary: [
        `CPU ${r.summary.peakCpuSystemPct ?? 'n/a'}%`,
        `RAM ${formatBytes(r.summary.peakMemUsedBytes)}`,
        `tree ${r.summary.peakTreeCpuPct ?? 'n/a'}%/${formatBytes(r.summary.peakTreeMemBytes)}`,
        changeSummary(full),
      ].join(' · '),
      detail: renderCallDetail(full).trimEnd(),
    };
  });

  const selectedIndex = calls.length === 0 ? 0 : Math.min(Math.max(1, Math.floor(selected)), calls.length);
  const detail = selectedIndex > 0 ? calls[selectedIndex - 1].detail : 'No calls recorded yet.';
  return { statusLine, calls, selectedIndex, detail };
}

export function readOpenCodeView(cwd: string, selected = 1): MonitorView {
  return buildMonitorView(loadConfig().dataDir, cwd, selected);
}
