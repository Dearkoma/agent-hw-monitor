import { debugLog } from '../core/log.ts';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export function backupAndWrite(filePath: string, content: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const backup = `${filePath}.ahm-backup`;
  const created = `${filePath}.ahm-created`;
  if (!existsSync(backup) && !existsSync(created)) {
    if (existsSync(filePath)) copyFileSync(filePath, backup);
    else writeFileSync(created, '');
  }
  writeFileSync(filePath, content);
}

export function restoreBackup(filePath: string): 'restored' | 'removed' | 'unchanged' {
  const backup = `${filePath}.ahm-backup`;
  const created = `${filePath}.ahm-created`;
  if (existsSync(backup)) {
    copyFileSync(backup, filePath);
    rmSync(backup, { force: true });
    return 'restored';
  }
  if (existsSync(created)) {
    rmSync(filePath, { force: true });
    rmSync(created, { force: true });
    return 'removed';
  }
  return 'unchanged';
}

export function readJsonObject(filePath: string): Record<string, unknown> {
  if (!existsSync(filePath)) return {};
  try {
    const data = JSON.parse(readFileSync(filePath, 'utf8')) as unknown;
    return data !== null && typeof data === 'object' && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {};
  } catch (err) {
    debugLog('installer/backup', err);
    return {};
  }
}

export function writeJson(filePath: string, value: unknown): string {
  const content = `${JSON.stringify(value, null, 2)}\n`;
  backupAndWrite(filePath, content);
  return content;
}

export function appendBlock(filePath: string, block: string, marker = 'agent-hw-monitor'): void {
  let existing = '';
  if (existsSync(filePath)) {
    try {
      existing = readFileSync(filePath, 'utf8');
    } catch (err) {
      debugLog('installer/backup', err);
      existing = '';
    }
  }
  const start = `# >>> ${marker} >>>`;
  const end = `# <<< ${marker} <<<`;
  const pattern = new RegExp(`${escapeRegExp(start)}[\\s\\S]*?${escapeRegExp(end)}\\n?`, 'g');
  const cleaned = existing.replace(pattern, '');
  const next = `${cleaned}${cleaned.length > 0 && !cleaned.endsWith('\n') ? '\n' : ''}${start}\n${block.trimEnd()}\n${end}\n`;
  backupAndWrite(filePath, next);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
