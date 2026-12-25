import { join } from 'node:path';
import { backupAndWrite, readJsonObject, restoreBackup, writeJson } from '../../installer/backup.ts';
import { mergeHooksList, reportPrompt } from '../../installer/hooks-json.ts';
import type { Adapter, CliCommands } from '../types.ts';

const MARKER = /hook (pre|post) --platform codex\b/;

export function codexHooksPath(home: string): string {
  return join(home, '.codex', 'hooks.json');
}

export function codexPromptPath(home: string): string {
  return join(home, '.codex', 'prompts', 'hw-report.md');
}

export function buildCodexHooks(existing: Record<string, unknown>, cmd: CliCommands): Record<string, unknown> {
  let next = mergeHooksList(existing, 'PreToolUse', '.*', cmd.hookPre('codex'), MARKER);
  next = mergeHooksList(next, 'PostToolUse', '.*', cmd.hookPost('codex'), MARKER);
  return next;
}

export const codexAdapter: Adapter = {
  id: 'codex',
  displayName: 'Codex CLI',
  // custom status line is an experimental MCP-provider feature (0.171+); not written by the installer
  supportsStatusline: false,
  install(home: string, cmd: CliCommands): string[] {
    const hooksPath = codexHooksPath(home);
    const promptPath = codexPromptPath(home);
    const existing = readJsonObject(hooksPath);
    writeJson(hooksPath, buildCodexHooks(existing, cmd));
    backupAndWrite(promptPath, reportPrompt(cmd, 'Show the latest agent-hw-monitor call record (hardware peaks, full diff, command output)'));
    return [hooksPath, promptPath];
  },
  uninstall(home: string): string[] {
    const hooksPath = codexHooksPath(home);
    const promptPath = codexPromptPath(home);
    restoreBackup(hooksPath);
    restoreBackup(promptPath);
    return [hooksPath, promptPath];
  },
};
