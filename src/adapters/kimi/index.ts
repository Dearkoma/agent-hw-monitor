import { join } from 'node:path';
import { appendBlock, restoreBackup } from '../../installer/backup.ts';
import { tomlBasicString } from '../../installer/hooks-json.ts';
import type { Adapter, CliCommands } from '../types.ts';

export function kimiConfigPath(home: string): string {
  return join(home, '.kimi-code', 'config.toml');
}

export function kimiTuiPath(home: string): string {
  return join(home, '.kimi-code', 'tui.toml');
}

export function kimiHooksBlock(cmd: CliCommands): string {
  return [
    '[[hooks]]',
    'event = "PreToolUse"',
    'matcher = ".*"',
    `command = ${tomlBasicString(cmd.hookPre('kimi'))}`,
    'timeout = 30',
    '',
    '[[hooks]]',
    'event = "PostToolUse"',
    'matcher = ".*"',
    `command = ${tomlBasicString(cmd.hookPost('kimi'))}`,
    'timeout = 30',
  ].join('\n');
}

export function kimiStatusLineBlock(cmd: CliCommands): string {
  return ['[status_line]', `command = ${tomlBasicString(cmd.statusline('kimi'))}`].join('\n');
}

export const kimiAdapter: Adapter = {
  id: 'kimi',
  displayName: 'Kimi Code CLI',
  supportsStatusline: true,
  install(home: string, cmd: CliCommands): string[] {
    const configPath = kimiConfigPath(home);
    const tuiPath = kimiTuiPath(home);
    appendBlock(configPath, kimiHooksBlock(cmd));
    appendBlock(tuiPath, kimiStatusLineBlock(cmd));
    return [configPath, tuiPath];
  },
  uninstall(home: string): string[] {
    const configPath = kimiConfigPath(home);
    const tuiPath = kimiTuiPath(home);
    restoreBackup(configPath);
    restoreBackup(tuiPath);
    return [configPath, tuiPath];
  },
};
