import { join } from 'node:path';
import { backupAndWrite, readJsonObject, restoreBackup, writeJson } from '../../installer/backup.ts';
import type { Adapter, CliCommands } from '../types.ts';

type HookEntry = { matcher?: string; hooks?: Array<{ type?: string; command?: string }> };

function isOurHook(entry: unknown): boolean {
  const hooks = (entry as HookEntry | null)?.hooks;
  return Array.isArray(hooks) && hooks.some((h) => typeof h?.command === 'string' && /hook (pre|post) --platform claude-code\b/.test(h.command));
}

export function buildClaudeSettings(existing: Record<string, unknown>, cmd: CliCommands): Record<string, unknown> {
  const settings: Record<string, unknown> = { ...existing };
  const hooks: Record<string, unknown> = {
    ...((existing.hooks as Record<string, unknown> | undefined) ?? {}),
  };
  const merge = (event: 'PreToolUse' | 'PostToolUse', command: string): void => {
    const current = Array.isArray(hooks[event]) ? (hooks[event] as unknown[]) : [];
    const kept = current.filter((entry) => !isOurHook(entry));
    kept.push({ matcher: '*', hooks: [{ type: 'command', command }] });
    hooks[event] = kept;
  };
  merge('PreToolUse', cmd.hookPre('claude-code'));
  merge('PostToolUse', cmd.hookPost('claude-code'));
  settings.hooks = hooks;
  settings.statusLine = {
    type: 'command',
    command: cmd.statusline('claude-code'),
    refreshInterval: 1,
  };
  return settings;
}

export function reportCommandPrompt(cmd: CliCommands): string {
  return [
    '---',
    'description: Show the latest agent-hw-monitor call record (hardware peaks, full diff, command output)',
    'allowed-tools: Bash',
    '---',
    'Run this command and show its full output verbatim:',
    '',
    '```',
    cmd.report(),
    '```',
    '',
  ].join('\n');
}

export const claudeCodeAdapter: Adapter = {
  id: 'claude-code',
  displayName: 'Claude Code',
  supportsStatusline: true,
  install(home: string, cmd: CliCommands): string[] {
    const settingsPath = join(home, '.claude', 'settings.json');
    const commandPath = join(home, '.claude', 'commands', 'hw-report.md');
    const existing = readJsonObject(settingsPath);
    writeJson(settingsPath, buildClaudeSettings(existing, cmd));
    backupAndWrite(commandPath, reportCommandPrompt(cmd));
    return [settingsPath, commandPath];
  },
  uninstall(home: string): string[] {
    const settingsPath = join(home, '.claude', 'settings.json');
    const commandPath = join(home, '.claude', 'commands', 'hw-report.md');
    restoreBackup(settingsPath);
    restoreBackup(commandPath);
    return [settingsPath, commandPath];
  },
};
