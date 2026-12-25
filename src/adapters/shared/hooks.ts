import { debugLog } from '../../core/log.ts';
import type { Config } from '../../core/config.ts';
import { loadConfig } from '../../core/config.ts';
import { findAgentPid } from '../../core/attribution.ts';
import { finishCall, startCall, type StartCallResult } from '../../core/call.ts';
import { stringifyPayload } from '../../core/changes/output.ts';
import type { CallRecord } from '../../core/record.ts';
import type { PlatformId } from '../types.ts';

const READ_ONLY_TOOLS = new Set([
  'read',
  'read_file',
  'readfile',
  'view',
  'grep',
  'glob',
  'list',
  'ls',
  'list_dir',
  'search',
  'find',
  'webfetch',
  'web_fetch',
  'websearch',
  'web_search',
  'todowrite',
  'todo_write',
  'notebookread',
  'notebook_read',
  'fetch',
  'codebase_search',
  'grep_search',
  'file_search',
  'think',
]);

export function isReadOnlyTool(name: string): boolean {
  return READ_ONLY_TOOLS.has(name.toLowerCase());
}

export type HookPayload = Record<string, unknown>;

function asObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

// platforms that omit tool_use_id still correlate pre/post through the same fallback key
function fallbackToolUseId(platform: PlatformId, sessionId: string): string {
  return `${platform}:${sessionId}:last`;
}

export type ParsedPre = {
  sessionId: string;
  toolUseId: string;
  toolName: string;
  cwd: string;
  command?: string;
  readOnly: boolean;
};

export function parseHookPre(platform: PlatformId, payload: HookPayload, fallbackCwd: string): ParsedPre {
  const sessionId =
    asString(payload.session_id) ??
    asString(payload.sessionId) ??
    asString(payload.conversation_id) ??
    asString(payload.thread_id) ??
    'default';
  const toolUseId =
    asString(payload.tool_use_id) ??
    asString(payload.toolUseId) ??
    asString(payload.call_id) ??
    asString(payload.callId) ??
    fallbackToolUseId(platform, sessionId);
  const toolName =
    asString(payload.tool_name) ?? asString(payload.toolName) ?? asString(payload.name) ?? asString(payload.tool) ?? 'unknown';
  const toolInput = asObject(payload.tool_input ?? payload.toolInput ?? payload.input ?? payload.arguments ?? payload.args);
  const workspace = asObject(payload.workspace);
  const cwd = asString(payload.cwd) ?? asString(workspace.current_dir) ?? asString(workspace.project_dir) ?? fallbackCwd;
  const command =
    asString(toolInput.command) ??
    asString(toolInput.cmd) ??
    asString(toolInput.CommandLine) ??
    asString(toolInput.command_line);
  return { sessionId, toolUseId, toolName, cwd, command, readOnly: isReadOnlyTool(toolName) };
}

export type ParsedPost = {
  sessionId: string;
  toolUseId: string;
  outputText: string;
  exitCode: number | null;
};

export function parseHookPost(payload: HookPayload, platform: PlatformId = 'claude-code'): ParsedPost {
  const sessionId =
    asString(payload.session_id) ??
    asString(payload.sessionId) ??
    asString(payload.conversation_id) ??
    asString(payload.thread_id) ??
    'default';
  const toolUseId =
    asString(payload.tool_use_id) ??
    asString(payload.toolUseId) ??
    asString(payload.call_id) ??
    asString(payload.callId) ??
    fallbackToolUseId(platform, sessionId);
  const raw = payload.tool_response ?? payload.toolResponse ?? payload.tool_output ?? payload.toolOutput ?? payload.result;
  const responseObj = asObject(raw);
  const exitCode =
    asNumber(responseObj.exitCode) ??
    asNumber(responseObj.exit_code) ??
    asNumber(responseObj.returnCode) ??
    asNumber(responseObj.return_code) ??
    null;
  return { sessionId, toolUseId, outputText: stringifyPayload(raw), exitCode };
}

export async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return '';
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer));
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function handleHookPre(
  platform: PlatformId,
  payload: HookPayload,
  opts: { agentPid: number; cwd?: string; config?: Config; excludePids?: number[] },
): Promise<StartCallResult> {
  const config = opts.config ?? loadConfig();
  const parsed = parseHookPre(platform, payload, opts.cwd ?? process.cwd());
  return startCall({
    platform,
    sessionId: parsed.sessionId,
    toolUseId: parsed.toolUseId,
    toolName: parsed.toolName,
    cwd: parsed.cwd,
    command: parsed.command,
    readOnly: parsed.readOnly,
    agentPid: opts.agentPid,
    excludePids: opts.excludePids,
    config,
  });
}

export async function handleHookPost(
  platform: PlatformId,
  payload: HookPayload,
  opts: { config?: Config } = {},
): Promise<CallRecord | null> {
  const config = opts.config ?? loadConfig();
  const parsed = parseHookPost(payload, platform);
  return finishCall({
    platform,
    sessionId: parsed.sessionId,
    toolUseId: parsed.toolUseId,
    output: { text: parsed.outputText, exitCode: parsed.exitCode },
    config,
  });
}

export async function runHook(
  phase: 'pre' | 'post',
  platform: PlatformId,
  opts: { agentPid?: number; dataDir?: string } = {},
): Promise<void> {
  const raw = await readStdin();
  let payload: HookPayload = {};
  if (raw.trim()) {
    try {
      payload = JSON.parse(raw) as HookPayload;
    } catch (err) {
      debugLog('adapters/shared/hooks', err);
      payload = {};
    }
  }
  const config = opts.dataDir ? loadConfig(opts.dataDir) : loadConfig();
  if (phase === 'pre') {
    const agentPid = opts.agentPid ?? (await findAgentPid(process.ppid));
    await handleHookPre(platform, payload, { agentPid, config });
  } else {
    await handleHookPost(platform, payload, { config });
  }
}
