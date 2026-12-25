import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { restoreBackup } from '../../installer/backup.ts';
import type { Adapter, CliCommands } from '../types.ts';

export const dshRunner = {
  run(args: string[], home: string): void {
    execFileSync('dsh', args, {
      env: { ...process.env, HOME: home, USERPROFILE: home },
      stdio: 'pipe',
      timeout: 180_000,
      shell: process.platform === 'win32',
    });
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
    dshRunner.run(['plugin', '--profile', 'web', 'add', `link:${cmd.packageRoot}`], home);
    return [profilePkg];
  },
  uninstall(home: string): string[] {
    const profilePkg = dshProfilePackagePath(home);
    dshRunner.run(['plugin', '--profile', 'web', 'remove', 'agent-hw-monitor'], home);
    restoreBackup(profilePkg);
    return [profilePkg];
  },
};
