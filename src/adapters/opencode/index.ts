import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { backupAndWrite, restoreBackup } from '../../installer/backup.ts';
import { parseJsonc } from '../../installer/jsonc.ts';
import type { Adapter, CliCommands } from '../types.ts';

export function openCodeConfigPath(home: string): string {
  return join(home, '.config', 'opencode', 'opencode.json');
}

export function addPluginEntry(existing: Record<string, unknown>, packageRoot: string): Record<string, unknown> {
  const root = resolve(packageRoot);
  const plugins: unknown[] = Array.isArray(existing.plugins) ? [...(existing.plugins as unknown[])] : [];
  const already = plugins.some(
    (p) => p === root || (p !== null && typeof p === 'object' && (p as { package?: unknown }).package === root),
  );
  if (!already) plugins.push(root);
  return { ...existing, plugins };
}

export const openCodeAdapter: Adapter = {
  id: 'opencode',
  displayName: 'OpenCode',
  supportsStatusline: false,
  install(home: string, cmd: CliCommands): string[] {
    const path = openCodeConfigPath(home);
    let existing: Record<string, unknown> = {};
    if (existsSync(path)) {
      const raw = readFileSync(path, 'utf8');
      if (raw.trim()) {
        let parsed: unknown;
        try {
          parsed = parseJsonc(raw);
        } catch (err) {
          throw new Error(`agent-hw-monitor: cannot parse ${path}: ${String(err)}`);
        }
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
          existing = parsed as Record<string, unknown>;
        }
      }
    }
    const next = addPluginEntry(existing, cmd.packageRoot);
    backupAndWrite(path, `${JSON.stringify(next, null, 2)}\n`);
    return [path];
  },
  uninstall(home: string): string[] {
    const path = openCodeConfigPath(home);
    restoreBackup(path);
    return [path];
  },
};
