import { join } from 'node:path';
import { backupAndWrite, readJsonObject, restoreBackup, writeJson } from '../../installer/backup.ts';
import { mergeHooksList, reportPrompt } from '../../installer/hooks-json.ts';
import type { Adapter, CliCommands } from '../types.ts';

const MARKER = /hook (pre|post) --platform codebuddy\b/;

export function codeBuddySettingsPath(home: string): string {
  return join(home, '.codebuddy', 'settings.json');
}

export function codeBuddyCommandPath(home: string): string {
  return join(home, '.codebuddy', 'commands', 'hw-report.md');
}

export function buildCodeBuddySettings(existing: Record<string, unknown>, cmd: CliCommands): Record<string, unknown> {
  let next = mergeHooksList(existing, 'PreToolUse', '*', cmd.hookPre('codebuddy'), MARKER);
  next = mergeHooksList(next, 'PostToolUse', '*', cmd.hookPost('codebuddy'), MARKER);
  next.statusLine = { type: 'command', command: cmd.statusline('codebuddy') };
  return next;
}

export const codeBuddyAdapter: Adapter = {
  id: 'codebuddy',
  displayName: 'CodeBuddy Code',
  supportsStatusline: true,
  install(home: string, cmd: CliCommands): string[] {
    const settingsPath = codeBuddySettingsPath(home);
    const commandPath = codeBuddyCommandPath(home);
    writeJson(settingsPath, buildCodeBuddySettings(readJsonObject(settingsPath), cmd));
    backupAndWrite(commandPath, reportPrompt(cmd, 'Show the latest agent-hw-monitor call record'));
    return [settingsPath, commandPath];
  },
  uninstall(home: string): string[] {
    const settingsPath = codeBuddySettingsPath(home);
    const commandPath = codeBuddyCommandPath(home);
    restoreBackup(settingsPath);
    restoreBackup(commandPath);
    return [settingsPath, commandPath];
  },
};
