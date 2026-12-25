import { debugLog } from '../log.ts';
import type { OutputRecord } from '../record.ts';

export function truncateOutput(
  text: string,
  maxBytes: number,
  command?: string,
  exitCode?: number | null,
): OutputRecord {
  const original = text ?? '';
  const buf = Buffer.from(original, 'utf8');
  const originalBytes = buf.length;
  const base = {
    ...(command ? { command } : {}),
    ...(exitCode !== undefined ? { exitCode } : {}),
  };
  if (originalBytes <= maxBytes) {
    return { ...base, text: original, truncated: false, originalBytes };
  }
  // reserve room for the marker and never split a UTF-8 sequence
  const markerBudget = Math.min(maxBytes, Buffer.byteLength('\n...[truncated 9999999999 bytes]', 'utf8'));
  const keep = Math.max(0, maxBytes - markerBudget);
  const kept = keep > 0 ? buf.subarray(0, keep).toString('utf8').replace(/\uFFFD+$/, '') : '';
  const keptBytes = Buffer.byteLength(kept, 'utf8');
  return {
    ...base,
    text: `${kept}\n...[truncated ${originalBytes - keptBytes} bytes]`,
    truncated: true,
    originalBytes,
  };
}

export function stringifyPayload(raw: unknown): string {
  if (raw == null) return '';
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
  if (Array.isArray(raw)) return raw.map((item) => stringifyPayload(item)).join('');
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const parts: string[] = [];
    if (typeof obj.stdout === 'string') parts.push(obj.stdout);
    if (typeof obj.stderr === 'string' && obj.stderr.length > 0) parts.push(obj.stderr);
    if (typeof obj.output === 'string') parts.push(obj.output);
    if (typeof obj.text === 'string') parts.push(obj.text);
    if (typeof obj.content === 'string') parts.push(obj.content);
    if (Array.isArray(obj.content)) parts.push(stringifyPayload(obj.content));
    if (parts.length > 0) return parts.join('');
    try {
      return JSON.stringify(raw);
    } catch (err) {
      debugLog('core/changes/output', err);
      return String(raw);
    }
  }
  return String(raw);
}
