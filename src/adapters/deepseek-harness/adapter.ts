import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { restoreBackup } from '../../installer/backup.ts';
import type { Adapter, CliCommands } from '../types.ts';

function quoteWin(value: string): string {
  return /[\s"&|<>^()%!]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;
}

export const dshRunner = {
  run(args: string[], home: string): void {
    const options = {
      env: { ...process.env, HOME: home, USERPROFILE: home },
      stdio: 'pipe' as const,
      timeout: 180_000,
      encoding: 'utf8' as const,
    };
    // Windows needs a shell to resolve dsh.cmd; pass a single quoted command string to avoid DEP0190
    const result =
      process.platform === 'win32'
        ? spawnSync(['dsh', ...args].map(quoteWin).join(' '), { ...options, shell: true })
        : spawnSync('dsh', args, options);
    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw new Error(`dsh ${args.join(' ')} exited with code ${String(result.status)}: ${String(result.stderr ?? '').trim()}`);
    }
  },
};

export function dshProfilePackagePath(home: string): string {
  const dshHome = process.env.DSH_HOME ?? join(home, '.dsh');
  return join(dshHome, 'profiles', 'web', 'package.json');
}

// dsh plugin add/remove rewrites the profile package.json through pnpm, so snapshot it first
function backupProfilePackage(path: string): void {
  if (existsSync(`${path}.ahm-backup`) || existsSync(`${path}.ahm-created`)) return;
  if (existsSync(path)) {
    copyFileSync(path, `${path}.ahm-backup`);
  } else {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.ahm-created`, '');
  }
}

export const deepSeekHarnessAdapter: Adapter = {
  id: 'deepseek-harness',
  displayName: 'DeepSeek Harness',
  supportsStatusline: false,
  install(home: string, cmd: CliCommands): string[] {
    const profilePkg = dshProfilePackagePath(home);
    backupProfilePackage(profilePkg);
    try {
      dshRunner.run(['plugin', '--profile', 'web', 'add', `link:${cmd.packageRoot}`], home);
    } catch (err) {
      restoreBackup(profilePkg);
      throw err;
    }
    return [profilePkg];
  },
  uninstall(home: string): string[] {
    const profilePkg = dshProfilePackagePath(home);
    try {
      dshRunner.run(['plugin', '--profile', 'web', 'remove', 'agent-hw-monitor'], home);
    } finally {
      restoreBackup(profilePkg);
    }
    return [profilePkg];
  },
};
