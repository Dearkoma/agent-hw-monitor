import type { CallRecord } from '../record.ts';

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes)) return 'n/a';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)}G`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)}M`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)}K`;
  return `${Math.round(bytes)}B`;
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes}m${seconds}s`;
}

export function changeSummary(record: CallRecord): string {
  const files = record.changes.files;
  if (files.length === 0) return 'no changes';
  const additions = files.reduce((sum, f) => sum + f.additions, 0);
  const deletions = files.reduce((sum, f) => sum + f.deletions, 0);
  return `${files.length} file${files.length === 1 ? '' : 's'} (+${additions} -${deletions})`;
}

export function renderCallList(records: CallRecord[]): string {
  if (records.length === 0) return 'No calls recorded yet.\n';
  const lines = records.map((r) => {
    const time = new Date(r.startedAt).toISOString().replace('T', ' ').slice(0, 19);
    const cpu = r.summary.peakCpuSystemPct != null ? `${r.summary.peakCpuSystemPct}%` : 'n/a';
    return [
      time,
      r.id,
      r.platform.padEnd(16),
      r.toolName.padEnd(10),
      formatDuration(r.durationMs).padStart(6),
      `CPU ${cpu}`.padEnd(9),
      `RAM ${formatBytes(r.summary.peakMemUsedBytes)}`.padEnd(14),
      `Δ ${changeSummary(r)}`,
    ].join('  ');
  });
  return `${lines.join('\n')}\n`;
}

export function renderCallDetail(record: CallRecord): string {
  const out: string[] = [];
  out.push(`Call ${record.id}  (${record.toolName} on ${record.platform})`);
  out.push(`Time: ${record.startedAt} → ${record.endedAt} (${formatDuration(record.durationMs)})`);
  out.push(`CWD: ${record.cwd}`);
  if (record.command) out.push(`Command: ${record.command}`);
  if (record.output?.exitCode != null) out.push(`Exit code: ${record.output.exitCode}`);
  const s = record.summary;
  out.push(
    [
      `Summary: CPU ${s.peakCpuSystemPct != null ? `${s.peakCpuSystemPct}%` : 'n/a'}`,
      `RAM ${formatBytes(s.peakMemUsedBytes)}`,
      `tree ${s.peakTreeCpuPct != null ? `${s.peakTreeCpuPct}%` : 'n/a'} / ${formatBytes(s.peakTreeMemBytes)}`,
      `GPU ${s.peakGpuUtilPct != null ? `${s.peakGpuUtilPct}%` : 'n/a'} / ${s.peakGpuMemUsedMb != null ? `${s.peakGpuMemUsedMb}M` : 'n/a'}`,
      `temp ${s.peakTempC != null ? `${s.peakTempC}C` : 'n/a'}`,
    ].join(' | '),
  );
  if (record.unavailable.length > 0) out.push(`Unavailable: ${record.unavailable.join(', ')}`);
  if (record.sampler) {
    out.push(
      `Sampler: ${record.sampler.samples} samples, peak RSS ${formatBytes(record.sampler.peakRssBytes)}${
        record.sampler.error ? ` (error: ${record.sampler.error})` : ''
      }`,
    );
  }
  out.push(`Changes: ${changeSummary(record)}`);
  for (const f of record.changes.files) {
    const status = f.status === 'added' ? 'A' : f.status === 'deleted' ? 'D' : 'M';
    out.push(`  ${status} ${f.path} (+${f.additions} -${f.deletions})`);
    if (f.diff) out.push(f.diff.trimEnd());
    else out.push(`    [diff unavailable: ${f.diffUnavailableReason ?? 'unknown'}]`);
  }
  if (record.output) {
    out.push(`Command output${record.output.truncated ? ' (truncated)' : ''}:`);
    out.push(record.output.text.length > 0 ? record.output.text.trimEnd() : '(empty)');
  }
  return `${out.join('\n')}\n`;
}
