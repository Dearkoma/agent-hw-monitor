import { antigravityAdapter } from './antigravity/index.ts';
import { claudeCodeAdapter } from './claude-code/index.ts';
import { codeBuddyAdapter } from './codebuddy/index.ts';
import { codexAdapter } from './codex/index.ts';
import { deepSeekHarnessAdapter } from './deepseek-harness/adapter.ts';
import { geminiAdapter } from './gemini/index.ts';
import { kimiAdapter } from './kimi/index.ts';
import { openCodeAdapter } from './opencode/index.ts';
import { qwenAdapter } from './qwen/index.ts';
import type { Adapter, PlatformId } from './types.ts';

export const adapterRegistry: Partial<Record<PlatformId, Adapter>> = {
  opencode: openCodeAdapter,
  'claude-code': claudeCodeAdapter,
  codex: codexAdapter,
  gemini: geminiAdapter,
  antigravity: antigravityAdapter,
  'deepseek-harness': deepSeekHarnessAdapter,
  kimi: kimiAdapter,
  qwen: qwenAdapter,
  codebuddy: codeBuddyAdapter,
};
