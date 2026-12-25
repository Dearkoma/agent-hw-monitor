import { dirname, resolve } from 'node:path';
import { PLATFORM_IDS, type Adapter, type CliCommands, type PlatformId } from '../adapters/types.ts';

export const CLAUDE_CODE_MARKER = 'hook pre --platform claude-code';

export function quoteArg(value: string): string {
  // always quote: Windows hook commands are run through Git Bash, which strips backslashes from unquoted paths
  return `"${value.replace(/"/g, '\\"')}"`;
}

export function makeCliCommands(nodePath: string, cliPath: string): CliCommands {
  const base = `${quoteArg(nodePath)} ${quoteArg(cliPath)}`;
  return {
    packageRoot: resolve(dirname(cliPath), '..', '..'),
    statusline: (platform) => `${base} statusline --platform ${platform}`,
    hookPre: (platform) => `${base} hook pre --platform ${platform}`,
    hookPost: (platform) => `${base} hook post --platform ${platform}`,
    report: () => `${base} report --last`,
  };
}

export type InstallReport = { platform: PlatformId; files: string[] };
export type UninstallReport = { platform: PlatformId; files: string[] };

export type AdapterRegistry = Partial<Record<PlatformId, Adapter>>;

export function selectPlatforms(registry: AdapterRegistry, target: string): PlatformId[] {
  if (target === 'all') {
    const ids = PLATFORM_IDS.filter((id) => registry[id]);
    return ids;
  }
  if (!PLATFORM_IDS.includes(target as PlatformId) || !registry[target as PlatformId]) {
    throw new Error(`Unknown or unsupported platform "${target}". Available: ${Object.keys(registry).join(', ')}`);
  }
  return [target as PlatformId];
}

export function installPlatforms(
  registry: AdapterRegistry,
  target: string,
  home: string,
  cmd: CliCommands,
): InstallReport[] {
  return selectPlatforms(registry, target).map((id) => {
    const adapter = registry[id]!;
    return { platform: id, files: adapter.install(home, cmd) };
  });
}

export function uninstallPlatforms(registry: AdapterRegistry, target: string, home: string): UninstallReport[] {
  return selectPlatforms(registry, target).map((id) => {
    const adapter = registry[id]!;
    return { platform: id, files: adapter.uninstall(home) };
  });
}
