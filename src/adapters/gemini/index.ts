import { join } from 'node:path';
import { backupAndWrite, readJsonObject, restoreBackup, writeJson } from '../../installer/backup.ts';
import { mergeHooksList, tomlReportCommand } from '../../installer/hooks-json.ts';
import type { Adapter, CliCommands } from '../types.ts';

const MARKER = /hook (pre|post) --platform gemini\b/;

export function geminiSettingsPath(home: string): string {
  return join(home, '.gemini', 'settings.json');
}

export function geminiCommandPath(home: string): string {
  return join(home, '.gemini', 'commands', 'hw-report.toml');
}

export function buildGeminiSettings(existing: Record<string, unknown>, cmd: CliCommands): Record<string, unknown> {
  let next = mergeHooksList(existing, 'BeforeTool', '*', cmd.hookPre('gemini'), MARKER);
  next = mergeHooksList(next, 'AfterTool', '*', cmd.hookPost('gemini'), MARKER);
  return next;
}

export const geminiAdapter: Adapter = {
  id: 'gemini',
  displayName: 'Gemini CLI',
  // Gemini CLI footer only supports built-in items, so no custom status line is written
  supportsStatusline: false,
  install(home: string, cmd: CliCommands): string[] {
    const settingsPath = geminiSettingsPath(home);
    const commandPath = geminiCommandPath(home);
    writeJson(settingsPath, buildGeminiSettings(readJsonObject(settingsPath), cmd));
    backupAndWrite(commandPath, tomlReportCommand(cmd, 'Show the latest agent-hw-monitor call record'));
    return [settingsPath, commandPath];
  },
  uninstall(home: string): string[] {
    const settingsPath = geminiSettingsPath(home);
    const commandPath = geminiCommandPath(home);
    restoreBackup(settingsPath);
    restoreBackup(commandPath);
    return [settingsPath, commandPath];
  },
};
