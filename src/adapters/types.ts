export const PLATFORM_IDS = [
  'opencode',
  'claude-code',
  'codex',
  'gemini',
  'antigravity',
  'deepseek-harness',
  'kimi',
  'qwen',
  'codebuddy',
] as const;

export type PlatformId = (typeof PLATFORM_IDS)[number];

export type CliCommands = {
  packageRoot: string;
  statusline(platform: PlatformId): string;
  hookPre(platform: PlatformId): string;
  hookPost(platform: PlatformId): string;
  report(): string;
};

export type Adapter = {
  id: PlatformId;
  displayName: string;
  supportsStatusline: boolean;
  install(home: string, cmd: CliCommands): string[];
  uninstall(home: string): string[];
};
