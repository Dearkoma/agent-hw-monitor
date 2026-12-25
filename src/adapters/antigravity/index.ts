import { join } from 'node:path';
import { readJsonObject, restoreBackup, writeJson } from '../../installer/backup.ts';
import type { Adapter, CliCommands } from '../types.ts';

export function antigravityHooksPath(home: string): string {
  return join(home, '.gemini', 'config', 'hooks.json');
}

export function antigravitySettingsPath(home: string): string {
  return join(home, '.gemini', 'antigravity-cli', 'settings.json');
}

export function buildAntigravityHooks(existing: Record<string, unknown>, cmd: CliCommands): Record<string, unknown> {
  return {
    ...existing,
    'agent-hw-monitor': {
      PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: cmd.hookPre('antigravity') }] }],
      PostToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: cmd.hookPost('antigravity') }] }],
    },
  };
}

export const antigravityAdapter: Adapter = {
  id: 'antigravity',
  displayName: 'Antigravity CLI',
  supportsStatusline: true,
  install(home: string, cmd: CliCommands): string[] {
    const hooksPath = antigravityHooksPath(home);
    const settingsPath = antigravitySettingsPath(home);
    writeJson(hooksPath, buildAntigravityHooks(readJsonObject(hooksPath), cmd));
    const settings = readJsonObject(settingsPath);
    settings.statusLine = { type: 'command', command: cmd.statusline('antigravity') };
    writeJson(settingsPath, settings);
    return [hooksPath, settingsPath];
  },
  uninstall(home: string): string[] {
    const hooksPath = antigravityHooksPath(home);
    const settingsPath = antigravitySettingsPath(home);
    restoreBackup(hooksPath);
    restoreBackup(settingsPath);
    return [hooksPath, settingsPath];
  },
};
