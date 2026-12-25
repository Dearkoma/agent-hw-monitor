import { join } from 'node:path';
import { backupAndWrite, readJsonObject, restoreBackup, writeJson } from '../../installer/backup.ts';
import { mergeHooksList, tomlReportCommand } from '../../installer/hooks-json.ts';
import type { Adapter, CliCommands } from '../types.ts';

const MARKER = /hook (pre|post) --platform qwen\b/;

export function qwenSettingsPath(home: string): string {
  return join(home, '.qwen', 'settings.json');
}

export function qwenCommandPath(home: string): string {
  return join(home, '.qwen', 'commands', 'hw-report.toml');
}

export function buildQwenSettings(existing: Record<string, unknown>, cmd: CliCommands): Record<string, unknown> {
  let next = mergeHooksList(existing, 'PreToolUse', '*', cmd.hookPre('qwen'), MARKER);
  next = mergeHooksList(next, 'PostToolUse', '*', cmd.hookPost('qwen'), MARKER);
  const ui: Record<string, unknown> = { ...((next.ui as Record<string, unknown> | undefined) ?? {}) };
  ui.statusLine = { type: 'command', command: cmd.statusline('qwen'), refreshInterval: 1 };
  next.ui = ui;
  return next;
}

export const qwenAdapter: Adapter = {
  id: 'qwen',
  displayName: 'Qwen Code',
  supportsStatusline: true,
  install(home: string, cmd: CliCommands): string[] {
    const settingsPath = qwenSettingsPath(home);
    const commandPath = qwenCommandPath(home);
    writeJson(settingsPath, buildQwenSettings(readJsonObject(settingsPath), cmd));
    backupAndWrite(commandPath, tomlReportCommand(cmd, 'Show the latest agent-hw-monitor call record'));
    return [settingsPath, commandPath];
  },
  uninstall(home: string): string[] {
    const settingsPath = qwenSettingsPath(home);
    const commandPath = qwenCommandPath(home);
    restoreBackup(settingsPath);
    restoreBackup(commandPath);
    return [settingsPath, commandPath];
  },
};
